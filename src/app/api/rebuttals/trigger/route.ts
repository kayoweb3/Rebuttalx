import { NextResponse } from "next/server";
import { z } from "zod";

import { writeAuditLog } from "@/lib/audit";
import { resolveGeo } from "@/lib/constants/geo";
import { checkAndIncrementQuota, getUserEntitlements, releaseQuota } from "@/lib/billing/entitlements";
import { verifyUploadedMedia } from "@/lib/media/server";
import type { DispatchResult } from "@/lib/n8n/dispatch";
import { sendCaseIntake } from "@/lib/n8n/outbound";
import { queueSubmitterEmail } from "@/lib/notifications/outbox";
import { guardSubmission } from "@/lib/security/guard";
import { clientIp } from "@/lib/security/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { requestNow } from "@/lib/time";
import {
  parseXStatusUrl,
  triggerRequestSchema,
  type TriggerResponse,
} from "@/lib/validation/schemas";

function json(body: TriggerResponse, status: number) {
  return NextResponse.json(body, { status });
}

/**
 * POST /api/rebuttals/trigger
 *
 * Body: TriggerRequest (JSON). Files are already in Storage at
 * `evidence-media/{userId}/{case_id}/…`, uploaded directly by the browser.
 *
 * 1. getUser() → 401          4. insert case (RLS, as the user) + media_assets (rolls back
 * 2. zod validate → 422          the case and the quota on failure)
 * 3. CAPTCHA → 400/503, burst  5. audit log
 *    limit → 429, verify uploads, 6. sign + dispatch
 *    plan quota → 402/429 `case.intake` to n8n (skipped/failed is
 *    (submission + videos)       recorded, never fatal), then return 201
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ ok: false, error: "Please sign in to trigger a rebuttal." }, 401);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Request body must be JSON." }, 400);
  }

  const parsed = triggerRequestSchema.safeParse(body);
  if (!parsed.success) {
    const flat = z.flattenError(parsed.error);
    return json(
      {
        ok: false,
        error: flat.formErrors[0] ?? "Some fields need attention.",
        fieldErrors: flat.fieldErrors as Record<string, string[]>,
      },
      422,
    );
  }
  const input = parsed.data;

  // CAPTCHA + burst limit (server-side; the token is not part of the zod schema).
  const captchaToken = typeof body === "object" && body !== null ? (body as { captcha_token?: unknown }).captcha_token : undefined;
  const guard = await guardSubmission("rebuttal_trigger", { userId: user.id, ip: clientIp(request.headers), captchaToken });
  if (!guard.ok) {
    return NextResponse.json({ ok: false, error: guard.error } satisfies TriggerResponse, {
      status: guard.status,
      headers: guard.retryAfterSeconds ? { "retry-after": String(guard.retryAfterSeconds) } : undefined,
    });
  }

  // Target reference: fill post id / handle from the URL when not given separately.
  const fromUrl = input.target_post_url ? parseXStatusUrl(input.target_post_url) : null;
  const targetPostId = input.target_post_id ?? fromUrl?.postId ?? null;
  const targetHandle = input.target_author_handle ?? fromUrl?.handle ?? null;

  const media = await verifyUploadedMedia(supabase, user.id, { case_id: input.case_id }, input.media);
  if (!media.ok) return json({ ok: false, error: media.error }, 422);

  // Plan quota (server-side, atomic): 1 submission + every video in this trigger.
  const entitlements = await getUserEntitlements(user.id, await requestNow(), supabase);
  const videos = media.rows.filter((m) => m.kind === "video").length;
  let quota;
  try {
    quota = await checkAndIncrementQuota(entitlements, user.id, { submissions: 1, video_uploads: videos });
  } catch (err) {
    console.error("[trigger] quota check failed", err instanceof Error ? err.message : err);
    return json({ ok: false, error: "Could not check your plan allowance. Please try again." }, 500);
  }
  if (!quota.ok) {
    const featureMissing = quota.limit === 0;
    return json(
      { ok: false, error: `${quota.message} ${featureMissing ? "Remove the video or upgrade" : "Upgrade"} at /pricing to continue.` },
      featureMissing ? 402 : 429,
    );
  }
  const consumed = quota;

  const counterproofText = input.context_notes
    ? `${input.counterproof_text}\n\nContext notes: ${input.context_notes}`
    : input.counterproof_text;

  const { data: createdCase, error: caseError } = await supabase
    .from("cases")
    .insert({
      id: input.case_id,
      submitted_by: user.id,
      trigger_source: "website_trigger",
      category: input.category,
      urgency: input.urgency,
      claim_summary: input.claim_summary,
      counterproof_text: counterproofText,
      counterproof_sources: input.sources,
      target_post_url: input.target_post_url ?? null,
      target_post_id: targetPostId,
      target_author_handle: targetHandle,
      // A chosen country decides region + timezone; everything may be unspecified.
      ...resolveGeo(input),
    })
    .select("*")
    .single();

  if (caseError || !createdCase) {
    await releaseQuota(user.id, consumed);
    if (caseError?.code === "23505") {
      return json({ ok: false, error: "This submission was already received. Check your account page." }, 409);
    }
    console.error("[trigger] case insert failed", caseError?.message);
    return json({ ok: false, error: "Could not create the case. Please try again." }, 500);
  }

  const { data: mediaRows, error: mediaError } = await supabase
    .from("media_assets")
    .insert(media.rows)
    .select("*");

  if (mediaError || !mediaRows) {
    console.error("[trigger] media insert failed", mediaError?.message);
    // Users have no delete policy on cases; roll back with the admin client (cascades media).
    await createAdminClient().from("cases").delete().eq("id", createdCase.id);
    await releaseQuota(user.id, consumed);
    return json({ ok: false, error: "Could not record your evidence files. Please try again." }, 500);
  }

  // Keep the notification preference in sync (RLS: own profile).
  await supabase.from("profiles").update({ notify_opt_in: input.notify_opt_in }).eq("id", user.id);

  await writeAuditLog({
    case_id: createdCase.id,
    entity_type: "case",
    entity_id: createdCase.id,
    actor_id: user.id,
    actor_kind: "user",
    workflow_step: "intake",
    action: "case.intake.created",
    status: "success",
    details: { case_ref: createdCase.case_ref, media_count: mediaRows.length, category: createdCase.category },
  });

  // Submitter email (sent after the response; skipped if they opted out).
  if (input.notify_opt_in) {
    await queueSubmitterEmail({ kind: "case_received", caseId: createdCase.id, dedupeKey: `case_received:${createdCase.id}` });
  }

  // ---- n8n dispatch (best effort; staff can re-send from /admin/triage) ----
  const dispatch: DispatchResult = await sendCaseIntake(createdCase, mediaRows, input.notify_opt_in);

  await writeAuditLog({
    case_id: createdCase.id,
    entity_type: "case",
    entity_id: createdCase.id,
    actor_id: user.id,
    actor_kind: "system",
    n8n_execution_id: dispatch.status === "sent" ? dispatch.executionId : null,
    workflow_step: "intake",
    action: "n8n.intake.dispatch",
    status: dispatch.status === "sent" ? "success" : dispatch.status,
    details:
      dispatch.status === "sent"
        ? { http_status: dispatch.httpStatus }
        : dispatch.status === "skipped"
          ? { reason: dispatch.reason }
          : { http_status: dispatch.httpStatus },
    error_message: dispatch.status === "failed" ? dispatch.error : null,
  });

  if (dispatch.status === "sent" && dispatch.executionId) {
    await createAdminClient()
      .from("cases")
      .update({ last_n8n_execution_id: dispatch.executionId })
      .eq("id", createdCase.id);
  }

  return json(
    { ok: true, case_id: createdCase.id, case_ref: createdCase.case_ref, dispatch: dispatch.status },
    201,
  );
}
