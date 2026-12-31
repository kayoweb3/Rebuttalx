import { randomUUID } from "node:crypto";

import { NextResponse } from "next/server";

import { writeAuditLog } from "@/lib/audit";
import { getUserEntitlements } from "@/lib/billing/entitlements";
import { BillingProviderError, checkoutProvider } from "@/lib/billing/providers";
import { checkoutRequestSchema, type BillingApiResponse } from "@/lib/billing/schemas";
import { publicEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { requestNow } from "@/lib/time";

function json(body: BillingApiResponse, status: number) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

/**
 * POST /api/billing/checkout { tier, interval } → { ok, url } (hosted checkout).
 * The plan is only activated by the signed provider webhook, never by this route
 * or by the browser returning from checkout.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ ok: false, error: "Please sign in to upgrade." }, 401);
  if (!user.email) return json({ ok: false, error: "Your account needs an email address to pay." }, 422);

  const parsed = checkoutRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, error: "Choose a plan and billing period." }, 422);
  const { tier, interval } = parsed.data;

  const ent = await getUserEntitlements(user.id, await requestNow(), supabase);
  const sub = ent.subscription;
  if (ent.tier === tier && sub?.provider !== "manual" && !sub?.cancel_at_period_end) {
    return json({ ok: false, error: "You're already on this plan. Use “Manage billing” on your account page." }, 409);
  }
  if (sub && sub.provider !== "manual" && ent.tier !== "free" && !sub.cancel_at_period_end) {
    // Two live provider subscriptions would double-charge. Change plans via the provider page.
    return json({ ok: false, error: "To change plans, cancel your current plan under “Manage billing” first; it stays active until the period ends." }, 409);
  }

  const provider = checkoutProvider();
  const status = provider.status(tier, interval);
  if (!status.ready) {
    console.warn("[billing] checkout unavailable:", status.reason);
    return json({ ok: false, error: "Online payment isn't available yet. Please contact us to upgrade." }, 503);
  }

  const reference = `tg247_${randomUUID()}`;
  try {
    const { url } = await provider.createCheckout({
      profileId: user.id,
      email: user.email,
      tier,
      interval,
      returnUrl: `${publicEnv.siteUrl}/account?billing=success`,
      reference,
    });
    await writeAuditLog({
      entity_type: "subscription",
      entity_id: user.id,
      actor_id: user.id,
      actor_kind: "user",
      workflow_step: "billing",
      action: "billing.checkout.started",
      status: "success",
      details: { provider: provider.id, tier, interval, reference },
    });
    return json({ ok: true, url }, 200);
  } catch (err) {
    const status = err instanceof BillingProviderError ? err.status : 500;
    return json({ ok: false, error: err instanceof BillingProviderError ? err.message : "Could not start checkout." }, status);
  }
}
