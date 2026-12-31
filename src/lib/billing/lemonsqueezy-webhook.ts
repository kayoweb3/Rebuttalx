import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { z } from "zod";

import { writeAuditLog } from "@/lib/audit";
import { effectiveTier } from "@/lib/billing/entitlements";
import { tierForVariant } from "@/lib/billing/providers/lemonsqueezy";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json, Subscription, SubscriptionStatus, TablesUpdate } from "@/types/database";

// ---------------------------------------------------------------------------
// Signature: X-Signature = hex(HMAC-SHA256(LEMONSQUEEZY_WEBHOOK_SECRET, raw body))
// ---------------------------------------------------------------------------

export function verifyLemonSqueezySignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  const given = Buffer.from(signature, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** No unique event id is sent: identical (re)deliveries share a body, so hash it. */
export function webhookEventKey(rawBody: string): string {
  return createHash("sha256").update(rawBody, "utf8").digest("hex");
}

// ---------------------------------------------------------------------------
// Payload shapes (JSON:API; only the fields we use)
// ---------------------------------------------------------------------------

export const lemonSqueezyEnvelope = z.looseObject({
  meta: z.looseObject({
    event_name: z.string().min(1).max(100),
    custom_data: z
      .looseObject({ user_id: z.string().optional() })
      .nullish()
      .transform((c) => (c?.user_id && z.uuid().safeParse(c.user_id).success ? c.user_id : null)),
  }),
  data: z.looseObject({ type: z.string(), id: z.coerce.string(), attributes: z.looseObject({}) }),
});
export type LemonSqueezyEnvelope = z.infer<typeof lemonSqueezyEnvelope>;

const subscriptionAttrs = z.looseObject({
  customer_id: z.coerce.string(),
  variant_id: z.coerce.string(),
  status: z.string(),
  cancelled: z.boolean().optional().default(false),
  renews_at: z.string().nullish(),
  ends_at: z.string().nullish(),
  trial_ends_at: z.string().nullish(),
  created_at: z.string(),
  updated_at: z.string(),
});
const invoiceAttrs = z.looseObject({
  subscription_id: z.coerce.string(),
  status: z.string().optional(),
  created_at: z.string().optional(),
});

/** Lemon Squeezy subscription status → ours. Paused/unpaid grant no access. */
const STATUS_MAP: Record<string, SubscriptionStatus> = {
  on_trial: "trialing",
  active: "active",
  past_due: "past_due",
  unpaid: "incomplete",
  paused: "incomplete",
  cancelled: "canceled",
  expired: "canceled",
};

export const HANDLED_EVENTS = [
  "subscription_created",
  "subscription_updated",
  "subscription_cancelled",
  "subscription_resumed",
  "subscription_expired",
  "subscription_payment_success",
  "subscription_payment_failed",
] as const;

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

export type HandlerOutcome =
  | { kind: "applied"; profileId: string; details: Record<string, Json> }
  | { kind: "ignored"; profileId: string | null; reason: string };

type Db = ReturnType<typeof createAdminClient>;

async function findBySubscription(db: Db, id: string): Promise<Subscription | null> {
  const { data } = await db.from("subscriptions").select("*").eq("provider", "lemonsqueezy").eq("provider_subscription_id", id).maybeSingle();
  return data ?? null;
}
async function findByProfile(db: Db, profileId: string): Promise<Subscription | null> {
  const { data } = await db.from("subscriptions").select("*").eq("profile_id", profileId).maybeSingle();
  return data ?? null;
}
async function update(db: Db, sub: Subscription, patch: TablesUpdate<"subscriptions">): Promise<void> {
  const { error } = await db.from("subscriptions").update(patch).eq("id", sub.id);
  if (error) throw new Error(`subscriptions update failed: ${error.message}`);
}

/** Every subscription_* event carries the full subscription object: sync it. */
async function syncSubscription(db: Db, event: LemonSqueezyEnvelope, now: Date): Promise<HandlerOutcome> {
  const a = subscriptionAttrs.safeParse(event.data.attributes);
  if (!a.success) return { kind: "ignored", profileId: null, reason: "unrecognised subscription payload" };
  const attrs = a.data;
  const subId = event.data.id;
  // Tier comes from OUR variant mapping, never from custom data.
  const planInfo = tierForVariant(attrs.variant_id);
  if (!planInfo) return { kind: "ignored", profileId: null, reason: `variant ${attrs.variant_id} is not a RebuttalX plan` };

  let sub = await findBySubscription(db, subId);
  const linking = !sub;
  if (!sub) {
    const userId = event.meta.custom_data;
    if (!userId) return { kind: "ignored", profileId: null, reason: "subscription not linked and no custom user_id" };
    sub = await findByProfile(db, userId);
    if (!sub) return { kind: "ignored", profileId: null, reason: "custom user_id has no profile" };
    // Never let a second subscription (e.g. someone else's checkout naming this
    // user) take over a profile whose current Lemon Squeezy plan is still live.
    const otherLive =
      sub.provider === "lemonsqueezy" && sub.provider_subscription_id && sub.provider_subscription_id !== subId &&
      sub.status !== "canceled" && !sub.cancel_at_period_end && effectiveTier(sub, now) !== "free";
    if (otherLive) return { kind: "ignored", profileId: sub.profile_id, reason: "profile already has a different live subscription" };
  }

  // Out-of-order delivery: an older snapshot never overwrites a newer one.
  if (!linking && sub.provider_updated_at && new Date(attrs.updated_at) < new Date(sub.provider_updated_at)) {
    return { kind: "ignored", profileId: sub.profile_id, reason: "stale subscription snapshot" };
  }

  const status = STATUS_MAP[attrs.status] ?? "incomplete";
  const ending = attrs.cancelled || attrs.status === "cancelled" || attrs.status === "expired";
  const periodEnd = ending ? attrs.ends_at ?? attrs.renews_at ?? null : attrs.renews_at ?? attrs.trial_ends_at ?? attrs.ends_at ?? null;

  await update(db, sub, {
    tier: planInfo.tier,
    status,
    provider: "lemonsqueezy",
    billing_interval: planInfo.interval,
    provider_customer_id: attrs.customer_id,
    provider_subscription_id: subId,
    plan_code: attrs.variant_id,
    provider_updated_at: attrs.updated_at,
    current_period_end: periodEnd,
    cancel_at_period_end: ending,
    ...(linking ? { current_period_start: attrs.created_at, manual_note: null, granted_by: null } : {}),
  });
  return {
    kind: "applied",
    profileId: sub.profile_id,
    details: { subscription_id: subId, tier: planInfo.tier, interval: planInfo.interval, ls_status: attrs.status, cancelled: attrs.cancelled },
  };
}

/** subscription_payment_* events carry a subscription invoice. */
async function onPayment(db: Db, event: LemonSqueezyEnvelope, success: boolean): Promise<HandlerOutcome> {
  const a = invoiceAttrs.safeParse(event.data.attributes);
  if (!a.success) return { kind: "ignored", profileId: null, reason: "unrecognised invoice payload" };
  const sub = await findBySubscription(db, a.data.subscription_id);
  // Status and period also arrive via subscription_updated, so an unlinked invoice is safe to skip.
  if (!sub) return { kind: "ignored", profileId: null, reason: "invoice for an unlinked subscription" };
  if (sub.status === "canceled") return { kind: "ignored", profileId: sub.profile_id, reason: "subscription already canceled" };

  if (success) {
    await update(db, sub, {
      ...(sub.status === "past_due" || sub.status === "incomplete" ? { status: "active" as const } : {}),
      ...(a.data.created_at ? { current_period_start: a.data.created_at } : {}),
    });
  } else {
    await update(db, sub, { status: "past_due" });
  }
  return { kind: "applied", profileId: sub.profile_id, details: { subscription_id: a.data.subscription_id, invoice_id: event.data.id, invoice_status: a.data.status ?? null } };
}

export async function handleLemonSqueezyEvent(event: LemonSqueezyEnvelope, now: Date): Promise<HandlerOutcome> {
  const db = createAdminClient();
  const name = event.meta.event_name;
  if (name === "subscription_payment_success") return onPayment(db, event, true);
  if (name === "subscription_payment_failed") return onPayment(db, event, false);
  if (name.startsWith("subscription_") && event.data.type === "subscriptions") return syncSubscription(db, event, now);
  return { kind: "ignored", profileId: null, reason: "event type not handled" };
}

/** Records the processed event (idempotency key) and an audit row. Returns false if it was a duplicate. */
export async function recordLemonSqueezyEvent(eventKey: string, event: LemonSqueezyEnvelope, outcome: HandlerOutcome): Promise<boolean> {
  const details: Record<string, Json> = outcome.kind === "applied" ? outcome.details : { reason: outcome.reason };
  const { error } = await createAdminClient().from("billing_events").insert({
    provider: "lemonsqueezy",
    event_key: eventKey,
    event_type: event.meta.event_name,
    profile_id: outcome.profileId,
    outcome: outcome.kind,
    details,
  });
  if (error?.code === "23505") return false;
  if (error) console.error("[billing] billing_events insert failed", error.message);

  if (outcome.kind === "applied") {
    await writeAuditLog({
      entity_type: "subscription",
      entity_id: outcome.profileId,
      actor_kind: "system",
      workflow_step: "billing",
      action: `billing.lemonsqueezy.${event.meta.event_name}`,
      status: "success",
      details,
    });
  }
  return true;
}
