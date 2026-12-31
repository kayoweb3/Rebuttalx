"use server";

import { randomUUID } from "node:crypto";

import { headers } from "next/headers";
import { z } from "zod";

import { writeAuditLog } from "@/lib/audit";
import { resolveGeo } from "@/lib/constants/geo";
import { checkAndIncrementQuota, getUserEntitlements, releaseQuota } from "@/lib/billing/entitlements";
import { resolveCaseRef } from "@/lib/cases/lookup";
import { serverEnv } from "@/lib/env";
import { buildMediaRefs } from "@/lib/media/server";
import { CONTRACT_VERSION, escalationCreatedEvent } from "@/lib/n8n/contracts";
import { dispatchToN8n } from "@/lib/n8n/dispatch";
import { guardSubmission } from "@/lib/security/guard";
import { clientIp } from "@/lib/security/rate-limit";
import { attachMediaOrRollback } from "@/lib/submissions";
import { createClient } from "@/lib/supabase/server";
import { requestNow } from "@/lib/time";
import { escalationInputSchema, type ActionResult, type EscalationInput } from "@/lib/validation/schemas";

export async function createEscalation(input: EscalationInput, captchaToken?: string): Promise<ActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Your session expired. Please sign in again." };

  const parsed = escalationInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: z.flattenError(parsed.error).fieldErrors as Record<string, string[]> };
  }
  const v = parsed.data;

  const guard = await guardSubmission("escalation", {
    userId: user.id,
    ip: clientIp(await headers()),
    captchaToken,
    failOpenOnCaptchaOutage: true,
  });
  if (!guard.ok) return { ok: false, error: guard.error + " If anyone is in immediate danger, contact local emergency services now." };

  const linkedCase = await resolveCaseRef(supabase, v.case_ref);
  if (v.case_ref && !linkedCase) {
    return { ok: false, error: "Case reference not found.", fieldErrors: { case_ref: ["We couldn't find that case. Check the reference or leave it blank."] } };
  }

  // Plan quota (server-side, atomic). Every plan includes some escalations.
  // Fails OPEN: an unrest-risk report must never be lost to a billing outage.
  const entitlements = await getUserEntitlements(user.id, await requestNow(), supabase);
  let quota: Awaited<ReturnType<typeof checkAndIncrementQuota>> | null = null;
  try {
    quota = await checkAndIncrementQuota(entitlements, user.id, { escalations: 1 });
  } catch (err) {
    console.error("[escalate] quota check failed; accepting the escalation uncounted", err instanceof Error ? err.message : err);
  }
  if (quota && !quota.ok) {
    return {
      ok: false,
      error: `${quota.message} If anyone is in immediate danger, contact local emergency services now. To send more escalations, upgrade at /pricing or use the contact page.`,
    };
  }
  const consumed = quota?.ok ? quota : null;
  const giveBack = async () => {
    if (consumed) await releaseQuota(user.id, consumed);
  };

  // Escalations keep their free-text city/area; location_label is the readable combination.
  const geo = resolveGeo({ ...v, location_label: [v.city, v.location_region].filter(Boolean).join(", ") || null });

  const { data: escalation, error } = await supabase
    .from("escalations")
    .insert({
      id: v.escalation_id,
      submitted_by: user.id,
      case_id: linkedCase?.id ?? null,
      narrative_reference: v.narrative_reference ?? null,
      x_url: v.x_url ?? null,
      location_region: v.location_region ?? null,
      city: v.city ?? null,
      observed_spread: v.observed_spread ?? null,
      harm_rationale: v.harm_rationale,
      priority: v.priority,
      contact_name: v.contact_name ?? null,
      contact_email: v.contact_email ?? null,
      contact_phone: v.contact_phone ?? null,
      contact_handle: v.contact_handle ?? null,
      ...geo,
    })
    .select("*")
    .single();

  if (error || !escalation) {
    await giveBack();
    if (error?.code === "23505") return { ok: true, message: "This escalation was already received." };
    console.error("[escalate] insert failed", error?.message);
    return { ok: false, error: "Could not submit the escalation. Please try again." };
  }

  const media = await attachMediaOrRollback(supabase, user.id, { table: "escalations", key: "escalation_id", id: escalation.id }, v.media);
  if (!media.ok) {
    await giveBack();
    return { ok: false, error: media.error };
  }

  await writeAuditLog({
    case_id: escalation.case_id,
    entity_type: "escalation",
    entity_id: escalation.id,
    actor_id: user.id,
    actor_kind: "user",
    workflow_step: "escalation",
    action: "escalation.created",
    status: "success",
    details: { priority: escalation.priority, media_count: media.rows.length },
  });

  const env = serverEnv();
  const configured = Boolean(env.n8n.escalationUrl && env.n8n.outboundSecret);
  const dispatch = await dispatchToN8n({
    url: env.n8n.escalationUrl,
    secret: env.n8n.outboundSecret,
    schema: escalationCreatedEvent,
    event: {
      event: "escalation.created",
      contract_version: CONTRACT_VERSION,
      event_id: randomUUID(),
      occurred_at: new Date().toISOString(),
      data: {
        escalation_id: escalation.id,
        case_id: escalation.case_id,
        case_ref: linkedCase?.case_ref ?? null,
        priority: escalation.priority,
        location_region: escalation.location_region,
        city: escalation.city,
        observed_spread: escalation.observed_spread,
        harm_rationale: escalation.harm_rationale,
        x_url: escalation.x_url,
        media: configured ? await buildMediaRefs(media.rows).catch(() => []) : [],
        geo,
        submitter: { profile_id: user.id },
      },
    },
  });

  await writeAuditLog({
    case_id: escalation.case_id,
    entity_type: "escalation",
    entity_id: escalation.id,
    actor_id: user.id,
    actor_kind: "system",
    n8n_execution_id: dispatch.status === "sent" ? dispatch.executionId : null,
    workflow_step: "escalation",
    action: "n8n.escalation.dispatch",
    status: dispatch.status === "sent" ? "success" : dispatch.status,
    details: dispatch.status === "skipped" ? { reason: dispatch.reason } : { http_status: dispatch.httpStatus },
    error_message: dispatch.status === "failed" ? dispatch.error : null,
  });

  return {
    ok: true,
    message:
      dispatch.status === "sent"
        ? "Escalation received. The on-call reviewer has been alerted."
        : "Escalation received and queued for the review team.",
  };
}
