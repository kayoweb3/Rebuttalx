/**
 * Single source of truth for plans, limits and display prices.
 * Client-safe (no env, no secrets). Lemon Squeezy variant ids live in env (see
 * `serverEnv().billing`), and each variant's price must match `price`.
 *
 * Reading /tracker, verified rebuttals and the public archive is never metered.
 * Limits apply per UTC calendar month to signed-in intake only.
 */
import type { BillingInterval, SubscriptionTier } from "@/types/database";

export const SUBSCRIPTION_TIERS = ["free", "pro", "organization"] as const satisfies readonly SubscriptionTier[];
export const PAID_TIERS = ["pro", "organization"] as const satisfies readonly SubscriptionTier[];
export type PaidTier = (typeof PAID_TIERS)[number];
export const BILLING_INTERVALS = ["monthly", "annual"] as const satisfies readonly BillingInterval[];

export type PlanLimits = {
  /** Rebuttal triggers per month. `null` = unlimited. */
  submissions: number | null;
  /** Video files across this month's triggers. `0` = videos not included. */
  videoUploads: number | null;
  /** Priority escalations per month. Never 0: unrest-risk reports are a safety channel. */
  escalations: number | null;
};

export type PlanPermissions = {
  /** CSV/JSON export of the subscriber's own case history (subscriber export not built yet). */
  exports: boolean;
  /** Programmatic API access (not built yet; reserved). */
  api: boolean;
};

export type Plan = {
  tier: SubscriptionTier;
  name: string;
  tagline: string;
  /** Display price in whole units of BILLING_CURRENCY. Placeholder amounts: set real ones before launch. */
  price: Record<BillingInterval, number>;
  limits: PlanLimits;
  permissions: PlanPermissions;
  features: string[];
};

/** Must match the Lemon Squeezy store currency. */
export const BILLING_CURRENCY = "USD";

export const PLANS: Record<SubscriptionTier, Plan> = {
  free: {
    tier: "free",
    name: "Free",
    tagline: "For citizens flagging the occasional false post.",
    price: { monthly: 0, annual: 0 },
    limits: { submissions: 3, videoUploads: 0, escalations: 2 },
    permissions: { exports: false, api: false },
    features: ["3 rebuttal triggers / month", "Screenshots and images", "2 priority escalations / month", "Case tracking on your account"],
  },
  pro: {
    tier: "pro",
    name: "Pro",
    tagline: "For journalists, fact-checkers and active community moderators.",
    price: { monthly: 9, annual: 90 },
    limits: { submissions: 30, videoUploads: 20, escalations: 10 },
    permissions: { exports: true, api: false },
    features: ["30 rebuttal triggers / month", "Video captures (20 / month, up to 3 min each)", "10 priority escalations / month", "Export your case history"],
  },
  organization: {
    tier: "organization",
    name: "Organization",
    tagline: "For newsrooms, NGOs and public-information teams.",
    price: { monthly: 49, annual: 490 },
    limits: { submissions: 200, videoUploads: 100, escalations: null },
    permissions: { exports: true, api: true },
    features: ["200 rebuttal triggers / month", "Video captures (100 / month)", "Unlimited priority escalations", "Exports and API access (as released)"],
  },
};

export const SUBSCRIPTION_TIER_LABELS: Record<SubscriptionTier, string> = {
  free: "Free",
  pro: "Pro",
  organization: "Organization",
};

export function formatPrice(amount: number): string {
  if (amount === 0) return "Free";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: BILLING_CURRENCY, maximumFractionDigits: 0 }).format(amount);
}

/** Annual price as a share of 12 monthly payments, e.g. "2 months free". */
export function annualSavingMonths(plan: Plan): number {
  if (plan.price.monthly === 0) return 0;
  return Math.round(12 - plan.price.annual / plan.price.monthly);
}
