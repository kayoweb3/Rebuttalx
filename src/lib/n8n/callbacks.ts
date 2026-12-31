import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";

import { canTransition } from "@/lib/constants/statuses";
import type {
  CallbackEvent,
  caseAnalysisCompletedEvent,
  caseAssessmentReadyEvent,
  caseStatusUpdatedEvent,
  caseTargetResolvedEvent,
  publicationUpdatedEvent,
  reportGeneratedEvent,
  workflowLogEvent,
  xMonitorDiscoveredEvent,
  xPostSnapshot,
} from "@/lib/n8n/contracts";
import { resolveGeo } from "@/lib/constants/geo";
import { queueSubmitterEmail } from "@/lib/notifications/outbox";
import { createAdminClient } from "@/lib/supabase/admin";
import type { CaseRow, CaseStatus, Database, Json, TablesInsert } from "@/types/database";

/**
 * n8n -> Next.js callback handlers (CLAUDE.md §5.4 / §5.5).
 *
 * Runs with the admin client ONLY after receiveSignedWebhook() verified the
 * HMAC. Every status write is guarded on the expected current status, so
 * out-of-order or replayed events can never move a case backwards or skip the
 * HITL gate:
 *   - approved_for_quote_post is set only by /review (decideDraft)
 *   - quote_post_published is set only by publication.updated
 */

type DB = SupabaseClient<Database>;

export type Outcome = {
  /** 200 ok · 404/409/422 permanent (n8n must not retry) · 500 retryable */
  httpStatus: 200 | 404 | 409 | 422 | 500;
  message: string;
  caseId?: string | null;
  details?: Record<string, unknown>;
};

const ok = (message: string, caseId?: string | null, details?: Record<string, unknown>): Outcome => ({ httpStatus: 200, message, caseId, details });
const no = (httpStatus: Outcome["httpStatus"], message: string, caseId?: string | null, details?: Record<string, unknown>): Outcome => ({ httpStatus, message, caseId, details });

/** Statuses n8n may never set through case.status_updated. */
const NEXTJS_ONLY: CaseStatus[] = ["approved_for_quote_post", "quote_post_published"];
/** Before a human decision: pipeline output may still be (re)written. */
const PRE_DECISION: CaseStatus[] = [
  "new_triggered",
  "media_claim_analyzed",
  "target_resolved_pending_verification",
  "fact_checking_in_progress",
  "awaiting_human_approval",
];

async function loadCase(db: DB, caseId: string): Promise<CaseRow | null> {
  const { data } = await db.from("cases").select("*").eq("id", caseId).maybeSingle();
  return data;
}

/** Guarded forward move: only from the listed statuses. Returns true when the row changed. */
async function advance(db: DB, caseId: string, to: CaseStatus, from: CaseStatus[], extra: Partial<CaseRow> = {}): Promise<boolean> {
  const { data, error } = await db
    .from("cases")
    .update({ status: to, ...extra })
    .eq("id", caseId)
    .in("status", from)
    .select("id");
  if (error) throw new Error(`case status update failed: ${error.message}`);
  return (data ?? []).length > 0;
}

function snapshotRow(p: z.infer<typeof xPostSnapshot>, capturedVia: "website_trigger" | "x_monitor", nowIso: string, clusterKey?: string) {
  return {
    x_post_id: p.x_post_id,
    conversation_id: p.conversation_id,
    parent_x_post_id: p.parent_x_post_id ?? null,
    author_id: p.author_id,
    author_handle: p.author_handle?.replace(/^@/, "") ?? null,
    author_name: p.author_name ?? null,
    post_text: p.post_text,
    created_at_x: p.created_at_x,
    metrics: p.metrics as Json,
    metrics_captured_at: nowIso,
    media_urls: p.media_urls as Json,
    source_url: p.source_url,
    captured_via: capturedVia,
    is_quote_restricted: p.is_quote_restricted,
    is_deleted: p.is_deleted,
    ...(clusterKey ? { cluster_key: clusterKey } : {}),
  };
}

// ---------------------------------------------------------------------------
// case.status_updated
// ---------------------------------------------------------------------------
async function onStatusUpdated(db: DB, d: z.infer<typeof caseStatusUpdatedEvent>["data"]): Promise<Outcome> {
  const c = await loadCase(db, d.case_id);
  if (!c) return no(404, "Case not found", d.case_id);
  if (c.status === d.status) return ok("Already in that status", c.id, { status: d.status });
  if (NEXTJS_ONLY.includes(d.status)) return no(409, `n8n may not set "${d.status}"`, c.id);
  if (!canTransition(c.status, d.status)) return no(409, `Transition ${c.status} → ${d.status} is not allowed`, c.id);

  const moved = await advance(db, c.id, d.status, [c.status], {
    last_n8n_execution_id: d.n8n_execution_id,
    ...(d.status === "rejected_no_rebuttal" ? { closed_at: new Date().toISOString() } : {}),
  });
  return moved
    ? ok(`Status → ${d.status}`, c.id, { from: c.status, to: d.status, step: d.step, note: d.note })
    : no(409, "Case changed concurrently; status not applied", c.id);
}

// ---------------------------------------------------------------------------
// case.analysis_completed
// ---------------------------------------------------------------------------
async function onAnalysisCompleted(db: DB, d: z.infer<typeof caseAnalysisCompletedEvent>["data"]): Promise<Outcome> {
  const c = await loadCase(db, d.case_id);
  if (!c) return no(404, "Case not found", d.case_id);

  const { data: owned } = await db.from("media_assets").select("id").eq("case_id", c.id);
  const ownedIds = new Set((owned ?? []).map((m) => m.id));
  const unknown: string[] = [];

  for (const r of d.media_results) {
    if (!ownedIds.has(r.media_id)) {
      unknown.push(r.media_id);
      continue;
    }
    const { error } = await db
      .from("media_assets")
      .update({
        extraction_status: r.extraction_status,
        ocr_text: r.ocr_text,
        transcript: r.transcript,
        frame_notes: r.frame_notes as Json,
        extracted_x_clues: r.extracted_x_clues as Json,
        manipulation_flags: r.manipulation_flags as Json,
        phash: r.phash,
        ...(r.width ? { width: r.width } : {}),
        ...(r.height ? { height: r.height } : {}),
        ...(r.duration_seconds !== null ? { duration_seconds: r.duration_seconds } : {}),
        ...(Object.values(r.manipulation_flags).some((v) => v === true) ? { verification_status: "suspected_manipulated" as const } : {}),
      })
      .eq("id", r.media_id);
    if (error) throw new Error(`media update failed: ${error.message}`);
  }

  await db
    .from("cases")
    .update({ last_n8n_execution_id: d.n8n_execution_id, ...(d.urgency_score !== null ? { urgency_score: d.urgency_score } : {}) })
    .eq("id", c.id)
    .in("status", PRE_DECISION);
  // Detected language only fills a language the submitter left unspecified.
  let languageFilled = false;
  if (d.detected_language && !c.language_code) {
    const { data: filled } = await db.from("cases").update({ language_code: d.detected_language }).eq("id", c.id).is("language_code", null).select("id");
    languageFilled = (filled ?? []).length > 0;
  }
  const moved = await advance(db, c.id, "media_claim_analyzed", ["new_triggered"]);

  return ok("Analysis stored", c.id, {
    detected_language: d.detected_language ?? null,
    language_filled: languageFilled,
    country_suggestion: d.country_suggestion ?? null,
    media_updated: d.media_results.length - unknown.length,
    unknown_media_ids: unknown,
    status_advanced: moved,
    // Suggestions only: a reviewer re-categorizes in /admin/triage.
    category_suggestion: d.category_suggestion,
    urgency_score: d.urgency_score,
  });
}

// ---------------------------------------------------------------------------
// case.target_resolved
// ---------------------------------------------------------------------------
async function onTargetResolved(db: DB, d: z.infer<typeof caseTargetResolvedEvent>["data"]): Promise<Outcome> {
  const c = await loadCase(db, d.case_id);
  if (!c) return no(404, "Case not found", d.case_id);
  if (!PRE_DECISION.includes(c.status)) return no(409, `Case is "${c.status}"; target can no longer change`, c.id);

  let xPostRef: string | null = null;
  if (d.x_post) {
    const { data, error } = await db
      .from("x_posts")
      .upsert(snapshotRow(d.x_post, c.trigger_source === "x_monitor" ? "x_monitor" : "website_trigger", new Date().toISOString()), { onConflict: "x_post_id" })
      .select("id")
      .single();
    if (error || !data) throw new Error(`x_posts upsert failed: ${error?.message}`);
    xPostRef = data.id;
  }

  const { error } = await db
    .from("cases")
    .update({
      resolution_method: d.resolution_method,
      resolution_candidates: d.candidates as Json,
      last_n8n_execution_id: d.n8n_execution_id,
      ...(d.x_post && xPostRef
        ? {
            resolved_x_post_id: xPostRef,
            quoted_post_id: d.x_post.x_post_id,
            ...(c.target_author_handle ? {} : { target_author_handle: d.x_post.author_handle?.replace(/^@/, "") ?? null }),
          }
        : {}),
    })
    .eq("id", c.id)
    .in("status", PRE_DECISION);
  if (error) throw new Error(`case update failed: ${error.message}`);

  const moved = await advance(db, c.id, "target_resolved_pending_verification", ["new_triggered", "media_claim_analyzed"]);
  return ok(d.x_post ? `Target ${d.x_post.x_post_id} resolved` : "No confident target; candidates stored", c.id, {
    resolution_method: d.resolution_method,
    x_post_id: d.x_post?.x_post_id ?? null,
    conversation_id: d.x_post?.conversation_id ?? null,
    candidates: d.candidates.length,
    status_advanced: moved,
  });
}

// ---------------------------------------------------------------------------
// case.assessment_ready
// ---------------------------------------------------------------------------
async function onAssessmentReady(db: DB, d: z.infer<typeof caseAssessmentReadyEvent>["data"]): Promise<Outcome> {
  const c = await loadCase(db, d.case_id);
  if (!c) return no(404, "Case not found", d.case_id);
  const from: CaseStatus[] = ["new_triggered", "media_claim_analyzed", "target_resolved_pending_verification", "fact_checking_in_progress"];
  if (!from.includes(c.status)) return no(409, `Case is "${c.status}"; not expecting an assessment`, c.id);

  // New assessment version; previous ones stop being current.
  const { data: prevA } = await db.from("fact_check_assessments").select("version").eq("case_id", c.id).order("version", { ascending: false }).limit(1);
  await db.from("fact_check_assessments").update({ is_current: false }).eq("case_id", c.id).eq("is_current", true);
  const { data: assessment, error: aErr } = await db
    .from("fact_check_assessments")
    .insert({
      case_id: c.id,
      version: (prevA?.[0]?.version ?? 0) + 1,
      is_current: true,
      extracted_claim: d.assessment.extracted_claim,
      counterproof_evaluation: d.assessment.counterproof_evaluation,
      verdict: d.assessment.verdict,
      confidence: d.assessment.confidence,
      evidence_summary: d.assessment.evidence_summary,
      citations: d.assessment.citations as Json,
      fact_bank_item_ids: d.assessment.fact_bank_item_ids,
      evidence_gap: d.assessment.evidence_gap,
      generated_by: "ai",
      model: d.assessment.model,
    })
    .select("id, version")
    .single();
  if (aErr || !assessment) {
    if (aErr?.code === "23505") return no(409, "Concurrent assessment for this case; ignored", c.id);
    throw new Error(`assessment insert failed: ${aErr?.message}`);
  }

  let draftInfo: Record<string, unknown> | null = null;
  if (d.draft) {
    const { data: media } = await db.from("media_assets").select("id").eq("case_id", c.id);
    const owned = new Set((media ?? []).map((m) => m.id));
    const attached = d.draft.attached_media_ids.filter((id) => owned.has(id));
    const { data: prevD } = await db.from("rebuttal_drafts").select("id, version").eq("case_id", c.id).order("version", { ascending: false }).limit(1);
    const { data: draft, error: dErr } = await db
      .from("rebuttal_drafts")
      .insert({
        case_id: c.id,
        version: (prevD?.[0]?.version ?? 0) + 1,
        parent_draft_id: prevD?.[0]?.id ?? null,
        assessment_id: assessment.id,
        quoted_post_id: d.draft.quoted_post_id ?? c.quoted_post_id,
        x_post_ref: c.resolved_x_post_id,
        main_text: d.draft.main_text,
        thread_replies: d.draft.thread_replies,
        attached_media_ids: attached,
        author_kind: "ai",
        hitl_status: "pending_review",
        n8n_execution_id: d.n8n_execution_id,
        language_code: d.draft.language_code ?? c.language_code ?? null,
        translation_note: d.draft.translation_note ?? null,
      })
      .select("id, version")
      .single();
    if (dErr || !draft) {
      if (dErr?.code === "23505") return no(409, "Concurrent draft for this case; ignored", c.id);
      throw new Error(`draft insert failed: ${dErr?.message}`);
    }
    draftInfo = { draft_id: draft.id, draft_version: draft.version, dropped_media_ids: d.draft.attached_media_ids.filter((id) => !owned.has(id)) };
  }

  // With draft = null the AI recommends no rebuttal; the case still waits for a
  // human, who confirms "Rejected / No Rebuttal" in /admin/triage.
  const moved = await advance(db, c.id, "awaiting_human_approval", from, { last_n8n_execution_id: d.n8n_execution_id });

  // Advisory submitter check (migration 009): a new draft on a website case asks
  // its submitter to confirm the claim/target/draft. Never a gate on staff.
  let submitterReview = false;
  if (draftInfo && c.submitted_by && c.trigger_source === "website_trigger") {
    const { error: srErr } = await db.from("cases").update({ submitter_review_status: "pending_submitter" }).eq("id", c.id).eq("status", "awaiting_human_approval");
    submitterReview = !srErr;
    if (srErr) console.error("[n8n callback] submitter review request failed", srErr.message);
    else await queueSubmitterEmail({ kind: "case_review_requested", caseId: c.id, dedupeKey: `case_review_requested:${draftInfo.draft_id}` });
  }

  return ok(d.draft ? "Assessment + draft ready for review" : "Assessment ready; AI recommends no rebuttal", c.id, {
    submitter_review_requested: submitterReview,
    assessment_id: assessment.id,
    assessment_version: assessment.version,
    verdict: d.assessment.verdict,
    confidence: d.assessment.confidence,
    draft: draftInfo,
    status_advanced: moved,
  });
}

// ---------------------------------------------------------------------------
// publication.updated
// ---------------------------------------------------------------------------
async function onPublicationUpdated(db: DB, d: z.infer<typeof publicationUpdatedEvent>["data"]): Promise<Outcome> {
  const { data: draft } = await db.from("rebuttal_drafts").select("*").eq("id", d.draft_id).maybeSingle();
  if (!draft || draft.case_id !== d.case_id) return no(404, "Draft not found for this case", d.case_id);
  if (draft.hitl_status !== "approved" && draft.hitl_status !== "edited_and_approved") {
    return no(409, "HITL gate: draft is not approved; publication state refused", d.case_id);
  }
  const posted = d.publication_status === "posted_quote_post" || d.publication_status === "partially_posted_thread";
  if (posted && !d.published_x_post_id) return no(422, "published_x_post_id is required when posted", d.case_id);

  const { error } = await db
    .from("rebuttal_drafts")
    .update({
      publication_status: d.publication_status,
      n8n_execution_id: d.n8n_execution_id,
      ...(d.published_x_post_id ? { published_x_post_id: d.published_x_post_id } : {}),
      ...(d.published_thread_ids.length ? { published_thread_ids: d.published_thread_ids } : {}),
      ...(d.published_url ? { published_url: d.published_url } : {}),
      ...(d.published_at ? { published_at: d.published_at } : {}),
      publish_error: (d.error as Json) ?? null,
    })
    .eq("id", draft.id);
  if (error) {
    // P0001 = raise exception from the rebuttal_drafts_hitl_gate trigger.
    if (error.code === "P0001" || error.code === "23514") return no(409, `Rejected by HITL gate: ${error.message}`, d.case_id);
    throw new Error(`draft update failed: ${error.message}`);
  }

  const details: Record<string, unknown> = {
    draft_id: draft.id,
    publication_status: d.publication_status,
    fallback_used: d.fallback_used,
    published_x_post_id: d.published_x_post_id,
    error: d.error,
  };

  if (posted) {
    const publishedAt = d.published_at ?? new Date().toISOString();
    await db
      .from("cases")
      .update({
        published_quote_post_id: d.published_x_post_id,
        published_quote_post_url: d.published_url ?? `https://x.com/i/status/${d.published_x_post_id}`,
        published_at: publishedAt,
        last_n8n_execution_id: d.n8n_execution_id,
      })
      .eq("id", d.case_id)
      .in("status", ["approved_for_quote_post", "quote_post_published"]);
    details.status_advanced = await advance(db, d.case_id, "quote_post_published", ["approved_for_quote_post"]);
    if (details.status_advanced) {
      await queueSubmitterEmail({ kind: "case_published", caseId: d.case_id, dedupeKey: `case_published:${d.case_id}` });
    }
    const quoted = d.quoted_post_id ?? draft.quoted_post_id;
    if (quoted) {
      await db.from("x_posts").update({ rebuttal_published: true, rebuttal_x_post_id: d.published_x_post_id }).eq("x_post_id", quoted);
    }
    return ok(`Published ${d.published_x_post_id}`, d.case_id, details);
  }

  if (d.publication_status === "failed_quote_restricted") {
    const quoted = d.quoted_post_id ?? draft.quoted_post_id;
    const deleted = /deleted|not[_ ]?found|unavailable/i.test(`${d.error?.code ?? ""} ${d.error?.message ?? ""}`);
    if (quoted) {
      await db.from("x_posts").update(deleted ? { is_deleted: true } : { is_quote_restricted: true }).eq("x_post_id", quoted);
    }
    // Publish failure: 6 → 5. Clone the draft as a new pending version so a
    // reviewer can choose a fallback (approved drafts cannot be re-decided).
    const returned = await advance(db, d.case_id, "awaiting_human_approval", ["approved_for_quote_post"], { last_n8n_execution_id: d.n8n_execution_id });
    if (returned) {
      const { data: newer } = await db.from("rebuttal_drafts").select("id").eq("case_id", d.case_id).gt("version", draft.version).limit(1);
      if (!newer?.length) {
        const { data: clone } = await db
          .from("rebuttal_drafts")
          .insert({
            case_id: d.case_id,
            version: draft.version + 1,
            parent_draft_id: draft.id,
            assessment_id: draft.assessment_id,
            quoted_post_id: draft.quoted_post_id,
            x_post_ref: draft.x_post_ref,
            main_text: draft.main_text,
            thread_replies: draft.thread_replies,
            attached_media_ids: draft.attached_media_ids,
            author_kind: draft.author_kind,
            hitl_status: "pending_review",
            created_by: draft.created_by,
            language_code: draft.language_code,
            translation_note: draft.translation_note,
          })
          .select("id, version")
          .single();
        details.returned_to_review = clone ?? null;
      }
    }
    details.target_flag = deleted ? "is_deleted" : "is_quote_restricted";
    return ok("Publish failed; returned to review", d.case_id, details);
  }

  return ok(`Publication ${d.publication_status}`, d.case_id, details);
}

// ---------------------------------------------------------------------------
// x_monitor.discovered
// ---------------------------------------------------------------------------
async function onMonitorDiscovered(db: DB, d: z.infer<typeof xMonitorDiscoveredEvent>["data"]): Promise<Outcome> {
  const nowIso = new Date().toISOString();
  const rows = d.posts.map((p) => snapshotRow(p, "x_monitor", nowIso, d.cluster_key));
  const { data: upserted, error } = await db.from("x_posts").upsert(rows, { onConflict: "x_post_id" }).select("id, x_post_id, rebuttal_published");
  if (error) throw new Error(`x_posts upsert failed: ${error.message}`);

  const { data: cluster } = await db.from("x_posts").select("id, rebuttal_published").eq("cluster_key", d.cluster_key).limit(500);
  const clusterIds = (cluster ?? []).map((x) => x.id);
  if ((cluster ?? []).some((x) => x.rebuttal_published)) {
    return ok("Cluster already rebutted; posts recorded", null, { cluster_key: d.cluster_key, posts: rows.length, case_created: false, reason: "rebutted" });
  }
  const { data: open } = clusterIds.length
    ? await db.from("cases").select("id, case_ref").in("resolved_x_post_id", clusterIds).not("status", "in", "(quote_post_published,rejected_no_rebuttal)").limit(1)
    : { data: [] };
  if (open?.length) {
    return ok(`Cluster already open as ${open[0].case_ref}`, open[0].id, { cluster_key: d.cluster_key, posts: rows.length, case_created: false, reason: "open_case" });
  }

  // Lead post: the most-viewed one in this batch.
  const lead = [...d.posts].sort((a, b) => (b.metrics.impression_count ?? 0) - (a.metrics.impression_count ?? 0))[0];
  const leadRef = (upserted ?? []).find((u) => u.x_post_id === lead.x_post_id)?.id ?? null;
  const insert: TablesInsert<"cases"> = {
    trigger_source: "x_monitor",
    category: d.suggested_category,
    urgency: d.urgency,
    claim_summary: d.claim_summary.slice(0, 2000),
    target_post_url: lead.source_url,
    target_post_id: lead.x_post_id,
    target_author_handle: lead.author_handle?.replace(/^@/, "") ?? null,
    resolved_x_post_id: leadRef,
    quoted_post_id: lead.x_post_id,
    resolution_method: "x_monitor",
    last_n8n_execution_id: d.n8n_execution_id,
    urgency_score: d.urgency_score ?? null,
    // Scope from the monitor query tag; a country decides region + timezone.
    ...resolveGeo({ region: d.region ?? null, country_code: d.country_code ?? null, language_code: d.language_code ?? null }),
  };
  const { data: created, error: cErr } = await db.from("cases").insert(insert).select("id, case_ref").single();
  if (cErr || !created) throw new Error(`case insert failed: ${cErr?.message}`);
  return ok(`Case ${created.case_ref} opened from X monitor`, created.id, {
    cluster_key: d.cluster_key,
    posts: rows.length,
    case_created: true,
    case_ref: created.case_ref,
    urgency: d.urgency,
  });
}

// ---------------------------------------------------------------------------
// workflow.log / report.generated
// ---------------------------------------------------------------------------
async function onWorkflowLog(db: DB, d: z.infer<typeof workflowLogEvent>["data"]): Promise<Outcome> {
  const { error } = await db.from("audit_workflow_logs").insert(
    d.entries.map((e) => ({
      case_id: e.case_id,
      entity_type: e.entity_type,
      entity_id: e.entity_id,
      actor_kind: "n8n" as const,
      n8n_execution_id: e.n8n_execution_id,
      n8n_workflow: e.n8n_workflow,
      workflow_step: e.workflow_step,
      action: e.action,
      status: e.status,
      x_api_endpoint: e.x_api_endpoint,
      x_api_calls: e.x_api_calls,
      x_api_cost_usd: e.x_api_cost_usd,
      details: e.details as Json,
      error_message: e.error_message,
    })),
  );
  if (error) {
    // A case_id that does not exist is a permanent payload error.
    if (error.code === "23503") return no(422, `Log entry references an unknown row: ${error.message}`);
    throw new Error(`log insert failed: ${error.message}`);
  }
  return ok(`${d.entries.length} log entries stored`, null, {
    entries: d.entries.length,
    x_api_calls: d.entries.reduce((s, e) => s + e.x_api_calls, 0),
  });
}

function onReport(d: z.infer<typeof reportGeneratedEvent>["data"]): Outcome {
  // Stored on the receipt row (details) until a reports table exists (CLAUDE.md §5.5).
  return ok(`Report ${d.report_type} received`, null, { ...d });
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Applies a verified, deduplicated callback and records the receipt row that
 * carries `event_id` (the idempotency key). Retryable failures (500) record
 * nothing, so n8n's retry is processed again.
 */
export async function processCallback(event: CallbackEvent): Promise<Outcome> {
  const db = createAdminClient();
  let outcome: Outcome;
  try {
    switch (event.event) {
      case "case.status_updated":
        outcome = await onStatusUpdated(db, event.data);
        break;
      case "case.analysis_completed":
        outcome = await onAnalysisCompleted(db, event.data);
        break;
      case "case.target_resolved":
        outcome = await onTargetResolved(db, event.data);
        break;
      case "case.assessment_ready":
        outcome = await onAssessmentReady(db, event.data);
        break;
      case "publication.updated":
        outcome = await onPublicationUpdated(db, event.data);
        break;
      case "x_monitor.discovered":
        outcome = await onMonitorDiscovered(db, event.data);
        break;
      case "workflow.log":
        outcome = await onWorkflowLog(db, event.data);
        break;
      case "report.generated":
        outcome = onReport(event.data);
        break;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("[n8n callback]", event.event, event.event_id, message);
    return { httpStatus: 500, message };
  }

  const data = event.data as { n8n_execution_id?: string; n8n_workflow?: string; case_id?: string };
  const { error } = await db.from("audit_workflow_logs").insert({
    event_id: event.event_id,
    case_id: outcome.httpStatus === 404 ? null : (outcome.caseId ?? data.case_id ?? null),
    actor_kind: "n8n",
    n8n_execution_id: data.n8n_execution_id ?? null,
    n8n_workflow: data.n8n_workflow ?? null,
    workflow_step: "callback",
    action: event.event === "report.generated" ? "report.generated" : `n8n.callback.${event.event}`,
    status: outcome.httpStatus === 200 ? "success" : "failed",
    details: { message: outcome.message, occurred_at: event.occurred_at, ...(outcome.details ?? {}) } as Json,
    error_message: outcome.httpStatus === 200 ? null : outcome.message,
  });
  // 23505: a concurrent delivery of the same event_id already recorded it.
  if (error && error.code !== "23505") console.error("[n8n callback] receipt insert failed", error.message);
  if (error?.code === "23505") return { ...outcome, details: { ...(outcome.details ?? {}), duplicate: true } };
  return outcome;
}
