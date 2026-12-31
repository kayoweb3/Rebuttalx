import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { PLANS, type Plan, type PlanLimits } from "@/lib/billing/plans";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { Database, Subscription, SubscriptionTier, UsageCounter, UserRole } from "@/types/database";

export type QuotaMetric = "submissions" | "video_uploads" | "escalations";
export type QuotaAmounts = Partial<Record<QuotaMetric, number>>;

export type Entitlements = {
  /** Tier whose limits apply right now (may be `free` while a paid row is lapsed). */
  tier: SubscriptionTier;
  plan: Plan;
  subscription: Subscription | null;
  /** Reviewers/admins: usage is counted but never blocked. */
  unlimited: boolean;
  periodYm: string;
  usage: Record<QuotaMetric, number>;
};

const LIMIT_KEY: Record<QuotaMetric, keyof PlanLimits> = {
  submissions: "submissions",
  video_uploads: "videoUploads",
  escalations: "escalations",
};

export function periodYm(now: Date): string {
  return now.toISOString().slice(0, 7);
}

/** Days a paid tier survives past `current_period_end` while a renewal is retried. */
export const RENEWAL_GRACE_DAYS = 3;

/**
 * Paid tiers apply while active/trialing/past_due until the period end plus a
 * short renewal grace, and after cancellation until the paid period ends.
 * A paid row without a period end (open-ended manual grant) stays active.
 */
export function effectiveTier(sub: Pick<Subscription, "tier" | "status" | "current_period_end"> | null, now: Date): SubscriptionTier {
  if (!sub || sub.tier === "free") return "free";
  const end = sub.current_period_end ? new Date(sub.current_period_end).getTime() : null;
  switch (sub.status) {
    case "active":
    case "trialing":
    case "past_due":
      return end === null || end + RENEWAL_GRACE_DAYS * 86_400_000 > now.getTime() ? sub.tier : "free";
    case "canceled":
      return end !== null && end > now.getTime() ? sub.tier : "free";
    default:
      return "free";
  }
}

export function limitFor(ent: Pick<Entitlements, "plan" | "unlimited">, metric: QuotaMetric): number | null {
  return ent.unlimited ? null : ent.plan.limits[LIMIT_KEY[metric]];
}

/**
 * Reads the user's subscription, role and this month's usage. Uses the caller's
 * RLS client by default (own rows; staff read all). `now` must come from
 * `requestNow()` in Server Components / route handlers.
 */
export async function getUserEntitlements(
  userId: string,
  now: Date,
  client?: SupabaseClient<Database>,
): Promise<Entitlements> {
  const supabase = client ?? (await createClient());
  const period = periodYm(now);
  const [subRes, profileRes, usageRes] = await Promise.all([
    supabase.from("subscriptions").select("*").eq("profile_id", userId).maybeSingle(),
    supabase.from("profiles").select("role").eq("id", userId).maybeSingle(),
    supabase.from("usage_counters").select("*").eq("profile_id", userId).eq("period_ym", period).maybeSingle(),
  ]);
  const subscription = subRes.data ?? null;
  const tier = effectiveTier(subscription, now);
  const role: UserRole = profileRes.data?.role ?? "user";
  const u: UsageCounter | null = usageRes.data ?? null;
  return {
    tier,
    plan: PLANS[tier],
    subscription,
    unlimited: role === "reviewer" || role === "admin",
    periodYm: period,
    usage: { submissions: u?.submissions ?? 0, video_uploads: u?.video_uploads ?? 0, escalations: u?.escalations ?? 0 },
  };
}

export type QuotaResult =
  | { ok: true; periodYm: string; consumed: Required<QuotaAmounts> }
  | { ok: false; metric: QuotaMetric; limit: number; used: number; tier: SubscriptionTier; message: string };

const METRIC_NOUN: Record<QuotaMetric, string> = {
  submissions: "rebuttal triggers",
  video_uploads: "video uploads",
  escalations: "priority escalations",
};

/**
 * Atomically checks and increments this month's usage (DB function
 * `consume_quota`, service_role only). Call ONLY after `getUser()` succeeded
 * for `userId`. All amounts succeed together or none is counted.
 */
export async function checkAndIncrementQuota(ent: Entitlements, userId: string, amounts: QuotaAmounts): Promise<QuotaResult> {
  const want: Required<QuotaAmounts> = {
    submissions: amounts.submissions ?? 0,
    video_uploads: amounts.video_uploads ?? 0,
    escalations: amounts.escalations ?? 0,
  };

  // A feature the plan doesn't include at all fails fast, before touching the DB.
  for (const metric of Object.keys(want) as QuotaMetric[]) {
    const limit = limitFor(ent, metric);
    if (want[metric] > 0 && limit === 0) {
      return { ok: false, metric, limit, used: 0, tier: ent.tier, message: `${capitalize(METRIC_NOUN[metric])} aren't included in the ${ent.plan.name} plan.` };
    }
  }

  const { data, error } = await createAdminClient().rpc("consume_quota", {
    p_profile_id: userId,
    p_submissions: want.submissions,
    p_video_uploads: want.video_uploads,
    p_escalations: want.escalations,
    p_max_submissions: limitFor(ent, "submissions"),
    p_max_video_uploads: limitFor(ent, "video_uploads"),
    p_max_escalations: limitFor(ent, "escalations"),
  });
  if (error || !data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`consume_quota failed: ${error?.message ?? "no result"}`);
  }
  const r = data as { ok: boolean; period_ym: string } & Record<QuotaMetric, number | null>;
  if (r.ok) return { ok: true, periodYm: r.period_ym, consumed: want };

  const metric = (Object.keys(want) as QuotaMetric[]).find((m) => {
    const limit = limitFor(ent, m);
    return want[m] > 0 && limit !== null && (r[m] ?? 0) + want[m] > limit;
  }) ?? "submissions";
  const limit = limitFor(ent, metric) ?? 0;
  const used = r[metric] ?? 0;
  return {
    ok: false,
    metric,
    limit,
    used,
    tier: ent.tier,
    message: `You've used ${used} of ${limit} ${METRIC_NOUN[metric]} included in the ${ent.plan.name} plan this month.`,
  };
}

/** Gives back usage counted for a request that failed afterwards. Never throws. */
export async function releaseQuota(userId: string, consumed: Extract<QuotaResult, { ok: true }>): Promise<void> {
  const { error } = await createAdminClient().rpc("release_quota", {
    p_profile_id: userId,
    p_period_ym: consumed.periodYm,
    p_submissions: consumed.consumed.submissions,
    p_video_uploads: consumed.consumed.video_uploads,
    p_escalations: consumed.consumed.escalations,
  });
  if (error) console.error("[billing] release_quota failed", error.message);
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
