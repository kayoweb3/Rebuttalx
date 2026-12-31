"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { writeAuditLog } from "@/lib/audit";
import { authorizeStaff } from "@/lib/auth";
import { serverEnv } from "@/lib/env";
import type { DispatchResult } from "@/lib/n8n/dispatch";
import { sendDecision } from "@/lib/n8n/outbound";
import { queueSubmitterEmail } from "@/lib/notifications/outbox";
import { reviewDecisionSchema, type ReviewDecisionInput, type ReviewDecisionResult } from "@/lib/review/schemas";
import { createClient } from "@/lib/supabase/server";
import { parseXStatusUrl } from "@/lib/validation/schemas";
import type { CaseStatus, HitlStatus, Json, RebuttalDraft } from "@/types/database";

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

function threadOf(value: Json): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

const NEXT_CASE_STATUS: Record<Exclude<HitlStatus, "pending_review">, CaseStatus> = {
  approved: "approved_for_quote_post",
  edited_and_approved: "approved_for_quote_post",
  rejected: "rejected_no_rebuttal",
  needs_more_evidence: "fact_checking_in_progress",
};

/**
 * HITL decision on the LATEST pending draft of a case.
 *
 *  approved             → same row marked approved (content must be unchanged)
 *  edited_and_approved  → NEW row version+1 (author_kind 'human'); the AI draft is never overwritten
 *  rejected             → draft rejected, case → rejected_no_rebuttal
 *  needs_more_evidence  → draft flagged, case → fact_checking_in_progress
 *
 * Then: audit log → signed `rebuttal.decision` to n8n (publish block only when
 * approved) → publication_status 'queued' if n8n accepted it.
 * Concurrency: every write is guarded on the expected previous state.
 */
export async function decideDraft(input: ReviewDecisionInput): Promise<ReviewDecisionResult> {
  const guard = await authorizeStaff("reviewer");
  if (!guard.ok) return { ok: false, error: guard.status === 401 ? "Your session expired. Sign in again." : "Only reviewers and admins can decide drafts." };
  const { ctx } = guard;

  const parsed = reviewDecisionSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: z.flattenError(parsed.error).fieldErrors };
  }
  const v = parsed.data;
  const env = serverEnv();
  const supabase = await createClient();

  // ---- Load + state checks ------------------------------------------------
  const [{ data: draft }, { data: caseRow }, { data: newer }] = await Promise.all([
    supabase.from("rebuttal_drafts").select("*").eq("id", v.draft_id).maybeSingle(),
    supabase.from("cases").select("*").eq("id", v.case_id).maybeSingle(),
    supabase.from("rebuttal_drafts").select("id").eq("case_id", v.case_id).order("version", { ascending: false }).limit(1),
  ]);
  if (!draft || !caseRow || draft.case_id !== caseRow.id) return { ok: false, error: "Draft or case not found." };
  if (newer?.[0]?.id !== draft.id) return { ok: false, error: "A newer version of this draft exists. Reload the case." };
  if (draft.hitl_status !== "pending_review") return { ok: false, error: `This draft was already decided (${draft.hitl_status}).` };
  if (caseRow.status !== "awaiting_human_approval") {
    return { ok: false, error: `The case is "${caseRow.status}", not awaiting human approval.` };
  }

  const approving = v.decision === "approved" || v.decision === "edited_and_approved";

  // ---- Target post (confirm / override) ---------------------------------------
  const override = v.target_override_url ? parseXStatusUrl(v.target_override_url) : null;
  const quotedPostId = override?.postId ?? v.quoted_post_id ?? null;
  const targetChanged = quotedPostId !== (draft.quoted_post_id ?? null);

  const contentChanged =
    v.main_text !== draft.main_text ||
    !sameList(v.thread_replies, threadOf(draft.thread_replies)) ||
    !sameList([...v.attached_media_ids].sort(), [...draft.attached_media_ids].sort()) ||
    targetChanged;

  if (v.decision === "approved" && contentChanged) {
    return { ok: false, error: "You changed the draft or target. Use “Edit & Approve” so the revision is versioned." };
  }
  if (v.decision === "edited_and_approved" && !contentChanged) {
    return { ok: false, error: "No edits detected. Use “Approve” to approve the draft as-is." };
  }
  if (approving) {
    const max = env.xBudget.postMaxChars;
    const tooLong = [v.main_text, ...v.thread_replies].findIndex((t) => t.length > max);
    if (tooLong !== -1) {
      return {
        ok: false,
        error: `${tooLong === 0 ? "The main post" : `Thread reply ${tooLong}`} exceeds ${max} characters.`,
        fieldErrors: tooLong === 0 ? { main_text: [`Max ${max} characters`] } : { thread_replies: [`Reply ${tooLong} is over ${max} characters`] },
      };
    }
  }

  // Attached / archive media must belong to this case.
  const mediaIds = [...new Set([...v.attached_media_ids, ...(v.archive_media_id ? [v.archive_media_id] : [])])];
  const { data: mediaRows } = mediaIds.length
    ? await supabase.from("media_assets").select("*").eq("case_id", caseRow.id).in("id", mediaIds)
    : { data: [] };
  if ((mediaRows ?? []).length !== mediaIds.length) return { ok: false, error: "Selected media does not belong to this case." };

  const decidedAt = new Date().toISOString();

  // ---- Target override: upsert x_posts + case resolution ------------------------
  let xPostRef = draft.x_post_ref;
  if (approving && targetChanged && quotedPostId) {
    const { data: existing } = await supabase.from("x_posts").select("id").eq("x_post_id", quotedPostId).maybeSingle();
    let xPost = existing;
    let xErr: { message: string } | null = null;
    if (!xPost) {
      const inserted = await supabase
        .from("x_posts")
        .insert({
          x_post_id: quotedPostId,
          author_handle: override?.handle ?? null,
          source_url: v.target_override_url ?? `https://x.com/i/status/${quotedPostId}`,
          captured_via: "manual",
        })
        .select("id")
        .single();
      xPost = inserted.data;
      xErr = inserted.error;
    }
    if (xErr || !xPost) return { ok: false, error: `Could not record the target post: ${xErr?.message ?? "unknown error"}` };
    xPostRef = xPost.id;
  }

  // ---- Draft write ----------------------------------------------------------------
  let decided: RebuttalDraft;
  if (v.decision === "edited_and_approved") {
    const { data, error } = await supabase
      .from("rebuttal_drafts")
      .insert({
        case_id: caseRow.id,
        version: draft.version + 1,
        parent_draft_id: draft.id,
        assessment_id: draft.assessment_id,
        quoted_post_id: quotedPostId,
        x_post_ref: xPostRef,
        main_text: v.main_text,
        thread_replies: v.thread_replies,
        attached_media_ids: v.attached_media_ids,
        author_kind: "human",
        hitl_status: "edited_and_approved",
        reviewer_id: ctx.user.id,
        reviewer_notes: v.reviewer_notes,
        decided_at: decidedAt,
        fallback_mode: v.fallback_mode,
        archive_media_id: v.archive_media_id,
        created_by: ctx.user.id,
        // Same language as the AI draft; its English gloss no longer matches edited text.
        language_code: draft.language_code,
        translation_note: null,
      })
      .select("*")
      .single();
    if (error || !data) {
      return { ok: false, error: error?.code === "23505" ? "Another reviewer just saved a new version. Reload the case." : "Could not save the edited draft." };
    }
    decided = data;
  } else {
    const { data, error } = await supabase
      .from("rebuttal_drafts")
      .update({
        hitl_status: v.decision,
        reviewer_id: ctx.user.id,
        reviewer_notes: v.reviewer_notes,
        decided_at: decidedAt,
        ...(approving ? { fallback_mode: v.fallback_mode, archive_media_id: v.archive_media_id } : {}),
      })
      .eq("id", draft.id)
      .eq("hitl_status", "pending_review")
      .select("*")
      .maybeSingle();
    if (error) return { ok: false, error: `Could not save the decision: ${error.message}` };
    if (!data) return { ok: false, error: "This draft was decided by someone else a moment ago. Reload the case." };
    decided = data;
  }

  // ---- Case write -------------------------------------------------------------------
  const nextStatus = NEXT_CASE_STATUS[v.decision];
  const { error: caseErr } = await supabase
    .from("cases")
    .update({
      status: nextStatus,
      ...(approving ? { quoted_post_id: quotedPostId } : {}),
      ...(approving && targetChanged && xPostRef ? { resolved_x_post_id: xPostRef, resolution_method: "manual" as const } : {}),
      ...(v.decision === "rejected" ? { closed_at: decidedAt } : {}),
    })
    .eq("id", caseRow.id)
    .eq("status", "awaiting_human_approval");
  if (caseErr) console.error("[review] case status update failed", caseErr.message);
  else if (v.decision === "rejected" || v.decision === "needs_more_evidence") {
    // The reviewer's note is written for the submitter (the form says so).
    await queueSubmitterEmail(
      v.decision === "rejected"
        ? { kind: "case_rejected", caseId: caseRow.id, dedupeKey: `case_rejected:${caseRow.id}`, payload: { reviewer_note: v.reviewer_notes ?? null } }
        : { kind: "case_needs_evidence", caseId: caseRow.id, dedupeKey: `case_needs_evidence:${decided.id}`, payload: { reviewer_note: v.reviewer_notes ?? null } },
    );
  }

  await writeAuditLog({
    case_id: caseRow.id,
    entity_type: "rebuttal_draft",
    entity_id: decided.id,
    actor_id: ctx.user.id,
    actor_kind: ctx.profile.role === "admin" ? "admin" : "reviewer",
    workflow_step: "hitl",
    action: "hitl.decision",
    status: "success",
    details: {
      decision: v.decision,
      draft_version: decided.version,
      previous_version: v.decision === "edited_and_approved" ? draft.version : null,
      content_changed: contentChanged,
      target_override: targetChanged ? { from: draft.quoted_post_id, to: quotedPostId } : null,
      fallback_mode: v.fallback_mode,
      case_status: { from: caseRow.status, to: nextStatus },
    },
  });

  // ---- n8n dispatch ---------------------------------------------------------------------
  const dispatch: DispatchResult = await sendDecision(
    caseRow,
    decided,
    mediaRows ?? [],
    ctx.profile.role === "admin" ? "admin" : "reviewer",
  );

  if (approving && dispatch.status === "sent") {
    // Allowed by the DB HITL gate because the draft is approved.
    await supabase.from("rebuttal_drafts").update({ publication_status: "queued", n8n_execution_id: dispatch.executionId }).eq("id", decided.id);
  }

  await writeAuditLog({
    case_id: caseRow.id,
    entity_type: "rebuttal_draft",
    entity_id: decided.id,
    actor_id: ctx.user.id,
    actor_kind: "system",
    n8n_execution_id: dispatch.status === "sent" ? dispatch.executionId : null,
    workflow_step: "hitl",
    action: approving ? "n8n.publish.dispatch" : "n8n.hitl.dispatch",
    status: dispatch.status === "sent" ? "success" : dispatch.status,
    details: dispatch.status === "skipped" ? { reason: dispatch.reason } : { http_status: dispatch.httpStatus },
    error_message: dispatch.status === "failed" ? dispatch.error : null,
  });

  refresh();

  const verb = { approved: "Approved", edited_and_approved: `Edited & approved (v${decided.version})`, rejected: "Rejected", needs_more_evidence: "Sent back for more evidence" }[v.decision];
  const tail = !approving
    ? dispatch.status === "sent" ? " Submitter notification sent." : ""
    : dispatch.status === "sent"
      ? " Queued for X publishing."
      : dispatch.status === "skipped"
        ? " n8n publishing isn't configured yet, so it was logged and NOT posted."
        : ` Publishing dispatch failed (${dispatch.error}); it's logged and NOT posted.`;

  return { ok: true, message: `${verb}.${tail}`, dispatch: dispatch.status, newVersion: v.decision === "edited_and_approved" ? decided.version : null };
}
