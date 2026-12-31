"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { triageCaseSchema, triageEscalationSchema, triageFeedbackSchema, type AdminActionState } from "@/lib/admin/schemas";
import { writeAuditLog } from "@/lib/audit";
import { authorizeStaff, type AuthContext } from "@/lib/auth";
import { canTransition } from "@/lib/constants/statuses";
import type { DispatchResult } from "@/lib/n8n/dispatch";
import { sendCaseIntake, sendDecision } from "@/lib/n8n/outbound";
import { queueSubmitterEmail } from "@/lib/notifications/outbox";
import { createClient } from "@/lib/supabase/server";
import type { CaseStatus } from "@/types/database";

/** Statuses only the HITL gate / n8n may set: never via triage. */
const GATED: CaseStatus[] = ["approved_for_quote_post", "quote_post_published"];

const actorKind = (ctx: AuthContext) => (ctx.profile.role === "admin" ? "admin" : "reviewer") as "admin" | "reviewer";

function fail(e: z.ZodError | string): AdminActionState {
  return typeof e === "string"
    ? { status: "error", message: e }
    : { status: "error", message: "Please fix the highlighted fields.", fieldErrors: z.flattenError(e).fieldErrors };
}

export async function updateEscalation(_prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const guard = await authorizeStaff("reviewer");
  if (!guard.ok) return fail(guard.error);
  const parsed = triageEscalationSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail(parsed.error);
  const v = parsed.data;
  const closed = v.status === "resolved" || v.status === "dismissed";

  const supabase = await createClient();
  const { error } = await supabase
    .from("escalations")
    .update({ status: v.status, assigned_to: v.assigned_to, resolution_notes: v.resolution_notes, resolved_at: closed ? new Date().toISOString() : null })
    .eq("id", v.id);
  if (error) return fail(error.message);
  await writeAuditLog({ entity_type: "escalation", entity_id: v.id, actor_id: guard.ctx.user.id, actor_kind: actorKind(guard.ctx), workflow_step: "triage", action: "escalation.updated", status: "success", details: { status: v.status, assigned_to: v.assigned_to } });
  refresh();
  return { status: "success", message: "Escalation updated." };
}

export async function updateFeedbackOrInquiry(_prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const guard = await authorizeStaff("reviewer");
  if (!guard.ok) return fail(guard.error);
  const parsed = triageFeedbackSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail(parsed.error);
  const v = parsed.data;
  const closed = v.status === "resolved" || v.status === "dismissed";
  const table = v.kind === "feedback" ? "public_feedback" : "inquiries";

  const supabase = await createClient();
  const { error } = await supabase
    .from(table)
    .update({ status: v.status, assigned_to: v.assigned_to, staff_response: v.staff_response, resolved_at: closed ? new Date().toISOString() : null })
    .eq("id", v.id);
  if (error) return fail(error.message);
  await writeAuditLog({ entity_type: table, entity_id: v.id, actor_id: guard.ctx.user.id, actor_kind: actorKind(guard.ctx), workflow_step: "triage", action: `${v.kind}.updated`, status: "success", details: { status: v.status, assigned_to: v.assigned_to } });
  refresh();
  return { status: "success", message: "Saved." };
}

export async function updateCaseTriage(_prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const guard = await authorizeStaff("reviewer");
  if (!guard.ok) return fail(guard.error);
  const parsed = triageCaseSchema.safeParse({ ...Object.fromEntries(formData), public_visible: formData.get("public_visible") === "on" });
  if (!parsed.success) return fail(parsed.error);
  const v = parsed.data;

  const supabase = await createClient();
  const { data: current } = await supabase.from("cases").select("status, case_ref").eq("id", v.id).maybeSingle();
  if (!current) return fail("Case not found.");
  if (v.status !== current.status) {
    if (GATED.includes(v.status)) return fail("Approval and publication statuses are set only by the HITL review gate and n8n.");
    if (!canTransition(current.status, v.status)) return fail(`Cannot move a case from “${current.status}” to “${v.status}”.`);
  }

  const { error } = await supabase
    .from("cases")
    .update({
      status: v.status,
      assigned_to: v.assigned_to,
      category: v.category,
      urgency: v.urgency,
      public_visible: v.public_visible,
      ...(v.status === "rejected_no_rebuttal" && current.status !== v.status ? { closed_at: new Date().toISOString() } : {}),
    })
    .eq("id", v.id)
    .eq("status", current.status);
  if (error) return fail(error.message);
  if (v.status === "rejected_no_rebuttal" && current.status !== v.status) {
    // Same dedupe key as a /review rejection: the submitter gets one email.
    await queueSubmitterEmail({ kind: "case_rejected", caseId: v.id, dedupeKey: `case_rejected:${v.id}` });
  }
  await writeAuditLog({ case_id: v.id, entity_type: "case", entity_id: v.id, actor_id: guard.ctx.user.id, actor_kind: actorKind(guard.ctx), workflow_step: "triage", action: "case.triaged", status: "success", details: { case_ref: current.case_ref, status: { from: current.status, to: v.status }, assigned_to: v.assigned_to, public_visible: v.public_visible, urgency: v.urgency, category: v.category } });
  refresh();
  return { status: "success", message: `${current.case_ref} updated.` };
}

/** Minimum age before a resend is offered: n8n must have had time to call back. */
const RESEND_INTAKE_AFTER_MS = 2 * 60_000;
const RESEND_DECISION_AFTER_MS = 10 * 60_000;

/**
 * Re-sends a case to n8n when the first dispatch never landed:
 *   - `new_triggered` website case (no analysis callback yet) → case.intake again
 *   - `approved_for_quote_post` whose approved draft was never queued → rebuttal.decision again
 * Guards against double processing: status checks plus a minimum age, and the
 * approved draft must have no publication_status (n8n sets one as soon as it runs).
 */
export async function resendToN8n(_prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const guard = await authorizeStaff("reviewer");
  if (!guard.ok) return fail(guard.error);
  const caseId = z.uuid().safeParse(formData.get("id"));
  if (!caseId.success) return fail("Invalid case.");

  const supabase = await createClient();
  const { data: caseRow } = await supabase.from("cases").select("*").eq("id", caseId.data).maybeSingle();
  if (!caseRow) return fail("Case not found.");
  const now = Date.now();
  let dispatch: DispatchResult;
  let kind: "intake" | "decision";

  if (caseRow.status === "new_triggered") {
    if (caseRow.trigger_source !== "website_trigger" || !caseRow.submitted_by) return fail("Only website-triggered cases can be re-sent.");
    if (now - new Date(caseRow.created_at).getTime() < RESEND_INTAKE_AFTER_MS) return fail("Wait 2 minutes after intake before re-sending.");
    const [{ data: media }, { data: submitter }] = await Promise.all([
      supabase.from("media_assets").select("*").eq("case_id", caseRow.id),
      supabase.from("profiles").select("notify_opt_in").eq("id", caseRow.submitted_by).maybeSingle(),
    ]);
    if (!media?.length) return fail("This case has no media rows to send.");
    kind = "intake";
    dispatch = await sendCaseIntake(caseRow, media, submitter?.notify_opt_in ?? false);
  } else if (caseRow.status === "approved_for_quote_post") {
    const { data: draft } = await supabase
      .from("rebuttal_drafts")
      .select("*")
      .eq("case_id", caseRow.id)
      .in("hitl_status", ["approved", "edited_and_approved"])
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!draft) return fail("No approved draft found.");
    if (draft.publication_status !== null) return fail(`n8n already picked this up (${draft.publication_status}). Check n8n → Executions instead.`);
    if (!draft.decided_at || now - new Date(draft.decided_at).getTime() < RESEND_DECISION_AFTER_MS) return fail("Wait 10 minutes after approval before re-sending.");
    const ids = [...new Set([...draft.attached_media_ids, ...(draft.archive_media_id ? [draft.archive_media_id] : [])])];
    const [{ data: media }, { data: reviewer }] = await Promise.all([
      ids.length ? supabase.from("media_assets").select("*").eq("case_id", caseRow.id).in("id", ids) : Promise.resolve({ data: [] }),
      supabase.from("profiles").select("role").eq("id", draft.reviewer_id ?? "").maybeSingle(),
    ]);
    kind = "decision";
    dispatch = await sendDecision(caseRow, draft, media ?? [], reviewer?.role === "admin" ? "admin" : "reviewer");
    if (dispatch.status === "sent") {
      await supabase.from("rebuttal_drafts").update({ publication_status: "queued", n8n_execution_id: dispatch.executionId }).eq("id", draft.id).is("publication_status", null);
    }
  } else {
    return fail("Only cases stuck at New / Triggered or Approved (not yet queued) can be re-sent.");
  }

  if (dispatch.status === "sent" && dispatch.executionId) {
    await supabase.from("cases").update({ last_n8n_execution_id: dispatch.executionId }).eq("id", caseRow.id);
  }
  await writeAuditLog({
    case_id: caseRow.id,
    entity_type: "case",
    entity_id: caseRow.id,
    actor_id: guard.ctx.user.id,
    actor_kind: actorKind(guard.ctx),
    n8n_execution_id: dispatch.status === "sent" ? dispatch.executionId : null,
    workflow_step: kind === "intake" ? "intake" : "publish",
    action: `n8n.${kind}.resend`,
    status: dispatch.status === "sent" ? "success" : dispatch.status,
    details: dispatch.status === "skipped" ? { reason: dispatch.reason } : { http_status: dispatch.httpStatus },
    error_message: dispatch.status === "failed" ? dispatch.error : null,
  });
  refresh();
  if (dispatch.status === "sent") return { status: "success", message: `Re-sent ${caseRow.case_ref} to n8n.` };
  if (dispatch.status === "skipped") return fail("n8n is not configured (webhook URL or N8N_OUTBOUND_SECRET missing).");
  return fail(`n8n did not accept it: ${dispatch.error}`);
}
