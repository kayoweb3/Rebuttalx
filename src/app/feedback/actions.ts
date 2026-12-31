"use server";

import { randomUUID } from "node:crypto";

import { headers } from "next/headers";
import { z } from "zod";

import { writeAuditLog } from "@/lib/audit";
import { resolveCaseRef } from "@/lib/cases/lookup";
import { serverEnv } from "@/lib/env";
import { buildMediaRefs } from "@/lib/media/server";
import { CONTRACT_VERSION, feedbackCreatedEvent } from "@/lib/n8n/contracts";
import { dispatchToN8n } from "@/lib/n8n/dispatch";
import { guardSubmission } from "@/lib/security/guard";
import { clientIp } from "@/lib/security/rate-limit";
import { attachMediaOrRollback } from "@/lib/submissions";
import { createClient } from "@/lib/supabase/server";
import { feedbackInputSchema, type ActionResult, type FeedbackInput } from "@/lib/validation/schemas";

export async function createFeedback(input: FeedbackInput, captchaToken?: string): Promise<ActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Your session expired. Please sign in again." };

  const parsed = feedbackInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: z.flattenError(parsed.error).fieldErrors as Record<string, string[]> };
  }
  const v = parsed.data;

  const guard = await guardSubmission("feedback", {
    userId: user.id,
    ip: clientIp(await headers()),
    captchaToken,
  });
  if (!guard.ok) return { ok: false, error: guard.error };

  const linkedCase = await resolveCaseRef(supabase, v.case_ref);
  if (v.case_ref && !linkedCase) {
    return { ok: false, error: "Case reference not found.", fieldErrors: { case_ref: ["We couldn't find that case. Check the reference or leave it blank."] } };
  }

  const { data: feedback, error } = await supabase
    .from("public_feedback")
    .insert({
      id: v.feedback_id,
      submitted_by: user.id,
      case_id: linkedCase?.id ?? null,
      category: v.category,
      rating: v.rating,
      message: v.message,
      contact_email: v.contact_email ?? null,
    })
    .select("*")
    .single();

  if (error || !feedback) {
    if (error?.code === "23505") return { ok: true, message: "This feedback was already received." };
    console.error("[feedback] insert failed", error?.message);
    return { ok: false, error: "Could not submit your feedback. Please try again." };
  }

  const media = await attachMediaOrRollback(supabase, user.id, { table: "public_feedback", key: "feedback_id", id: feedback.id }, v.media);
  if (!media.ok) return { ok: false, error: media.error };

  await writeAuditLog({
    case_id: feedback.case_id,
    entity_type: "public_feedback",
    entity_id: feedback.id,
    actor_id: user.id,
    actor_kind: "user",
    workflow_step: "feedback",
    action: "feedback.created",
    status: "success",
    details: { category: feedback.category, media_count: media.rows.length },
  });

  const env = serverEnv();
  const configured = Boolean(env.n8n.feedbackUrl && env.n8n.outboundSecret);
  const dispatch = await dispatchToN8n({
    url: env.n8n.feedbackUrl,
    secret: env.n8n.outboundSecret,
    schema: feedbackCreatedEvent,
    event: {
      event: "feedback.created",
      contract_version: CONTRACT_VERSION,
      event_id: randomUUID(),
      occurred_at: new Date().toISOString(),
      data: {
        feedback_id: feedback.id,
        case_id: feedback.case_id,
        case_ref: linkedCase?.case_ref ?? null,
        rebuttal_draft_id: null,
        category: feedback.category,
        rating: feedback.rating,
        message: feedback.message,
        media: configured ? await buildMediaRefs(media.rows).catch(() => []) : [],
        submitter: { profile_id: user.id },
      },
    },
  });

  await writeAuditLog({
    case_id: feedback.case_id,
    entity_type: "public_feedback",
    entity_id: feedback.id,
    actor_id: user.id,
    actor_kind: "system",
    n8n_execution_id: dispatch.status === "sent" ? dispatch.executionId : null,
    workflow_step: "feedback",
    action: "n8n.feedback.dispatch",
    status: dispatch.status === "sent" ? "success" : dispatch.status,
    details: dispatch.status === "skipped" ? { reason: dispatch.reason } : { http_status: dispatch.httpStatus },
    error_message: dispatch.status === "failed" ? dispatch.error : null,
  });

  return {
    ok: true,
    message: "Thank you. Your feedback was received. You can follow its status in your account.",
    reference: linkedCase?.case_ref,
  };
}
