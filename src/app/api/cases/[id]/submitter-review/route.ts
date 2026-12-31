import { randomUUID } from "node:crypto";

import { after, NextResponse } from "next/server";
import { z } from "zod";

import { writeAuditLog } from "@/lib/audit";
import { submitterReviewSchema, type SubmitterReviewResponse } from "@/lib/cases/submitter-review";
import { serverEnv } from "@/lib/env";
import { CONTRACT_VERSION, submitterReviewedEvent } from "@/lib/n8n/contracts";
import { dispatchToN8n } from "@/lib/n8n/dispatch";
import { SUBMISSION_LIMITS } from "@/lib/security/limits";
import { checkRateLimit, clientIp, formatRetry } from "@/lib/security/rate-limit";
import { createClient } from "@/lib/supabase/server";

function json(body: SubmitterReviewResponse, status: number, headers?: Record<string, string>) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

/** submit_case_review() raises these SQLSTATEs (migration 009). */
const DB_ERRORS: Record<string, { status: number; error: string }> = {
  P0002: { status: 404, error: "Case not found." },
  "55000": { status: 409, error: "This case is no longer open for your review: a reviewer may already have decided." },
  "22023": { status: 422, error: "Please check your note and try again." },
};

/**
 * POST /api/cases/[id]/submitter-review { decision, note? }
 *
 * The case owner confirms the extracted details or requests changes. ADVISORY
 * ONLY: this never changes hitl_status, publication_status or case status, and
 * never calls the HITL decision / publish webhook. Ownership, state and allowed
 * transitions are enforced in the database (submit_case_review, called with the
 * user's own session), not only here.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/cases/[id]/submitter-review">) {
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return json({ ok: false, error: "Case not found." }, 404);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ ok: false, error: "Please sign in." }, 401);

  const parsed = submitterReviewSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json({ ok: false, error: parsed.error.issues[0]?.message ?? "Invalid request." }, 422);
  }
  const { decision, note } = parsed.data;

  const limit = await checkRateLimit("submitter_review", { userId: user.id, ip: clientIp(request.headers) }, SUBMISSION_LIMITS.submitter_review);
  if (!limit.ok) {
    return json({ ok: false, error: `Too many updates. Try again in ${formatRetry(limit.retryAfterSeconds)}.` }, 429, { "retry-after": String(limit.retryAfterSeconds) });
  }

  const { data, error } = await supabase.rpc("submit_case_review", { p_case_id: id, p_decision: decision, p_note: note });
  if (error) {
    const known = error.code ? DB_ERRORS[error.code] : undefined;
    if (!known) console.error("[submitter-review] rpc failed", error.code, error.message);
    return json({ ok: false, error: known?.error ?? "Could not save your review. Please try again." }, known?.status ?? 500);
  }
  const r = data as { case_id: string; case_ref: string; previous: string; status: "confirmed" | "changes_requested"; draft_id: string; draft_version: number };

  await writeAuditLog({
    case_id: r.case_id,
    entity_type: "case",
    entity_id: r.case_id,
    actor_id: user.id,
    actor_kind: "user",
    workflow_step: "submitter_review",
    action: `case.submitter_review.${r.status}`,
    status: "success",
    details: { previous: r.previous, draft_id: r.draft_id, draft_version: r.draft_version, has_note: note !== null },
  });

  // Optional staff alert, after the response. Only the submitter-review webhook:
  // never the HITL decision/publish URL.
  const env = serverEnv();
  if (env.n8n.submitterReviewUrl && env.n8n.outboundSecret) {
    after(async () => {
      const dispatch = await dispatchToN8n({
        url: env.n8n.submitterReviewUrl,
        secret: env.n8n.outboundSecret,
        schema: submitterReviewedEvent,
        event: {
          event: "case.submitter_reviewed",
          contract_version: CONTRACT_VERSION,
          event_id: randomUUID(),
          occurred_at: new Date().toISOString(),
          data: {
            case_id: r.case_id,
            case_ref: r.case_ref,
            draft_id: r.draft_id,
            draft_version: r.draft_version,
            submitter_review_status: r.status,
            note,
            submitter: { profile_id: user.id },
          },
        },
      });
      await writeAuditLog({
        case_id: r.case_id,
        entity_type: "case",
        entity_id: r.case_id,
        actor_id: user.id,
        actor_kind: "system",
        n8n_execution_id: dispatch.status === "sent" ? dispatch.executionId : null,
        workflow_step: "submitter_review",
        action: "n8n.submitter_review.dispatch",
        status: dispatch.status === "sent" ? "success" : dispatch.status,
        details: dispatch.status === "skipped" ? { reason: dispatch.reason } : { http_status: dispatch.httpStatus },
        error_message: dispatch.status === "failed" ? dispatch.error : null,
      });
    });
  }

  return json(
    {
      ok: true,
      status: r.status,
      message: r.status === "confirmed" ? "Thanks, you confirmed the details. A reviewer makes the final decision." : "Thanks, your request was sent to the reviewer.",
    },
    200,
  );
}
