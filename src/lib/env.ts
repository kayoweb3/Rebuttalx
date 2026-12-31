/**
 * Typed environment access.
 *
 * `publicEnv` is safe in the browser (NEXT_PUBLIC_* only; Next.js inlines these
 * at build time, so each must be referenced literally).
 * `serverEnv()` must only be called from server code; it throws if a required
 * secret is missing so misconfiguration fails loudly instead of silently.
 */

function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function intOr(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const publicEnv = {
  siteUrl: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  supabasePublishableKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  maxUploadBytes: intOr(process.env.NEXT_PUBLIC_MAX_UPLOAD_BYTES, 52_428_800),
  maxVideoSeconds: intOr(process.env.NEXT_PUBLIC_MAX_VIDEO_SECONDS, 180),
  /** Cloudflare Turnstile site key. Unset = CAPTCHA widget hidden and not required. */
  turnstileSiteKey: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || undefined,
} as const;

export function supabasePublicConfig(): { url: string; publishableKey: string } {
  return {
    url: required("NEXT_PUBLIC_SUPABASE_URL", publicEnv.supabaseUrl),
    publishableKey: required(
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      publicEnv.supabasePublishableKey,
    ),
  };
}

export function serverEnv() {
  if (typeof window !== "undefined") {
    throw new Error("serverEnv() was called in the browser");
  }
  return {
    supabaseSecretKey: required("SUPABASE_SECRET_KEY", process.env.SUPABASE_SECRET_KEY),
    n8n: {
      intakeUrl: process.env.N8N_WEBHOOK_INTAKE_URL,
      hitlDecisionUrl: process.env.N8N_WEBHOOK_HITL_DECISION_URL,
      escalationUrl: process.env.N8N_WEBHOOK_ESCALATION_URL,
      feedbackUrl: process.env.N8N_WEBHOOK_FEEDBACK_URL,
      /** Optional staff alert when a submitter confirms or requests changes. */
      submitterReviewUrl: process.env.N8N_WEBHOOK_SUBMITTER_REVIEW_URL,
      /** Signs Next.js -> n8n requests. */
      outboundSecret: process.env.N8N_OUTBOUND_SECRET,
      /** Verifies n8n -> Next.js callbacks. */
      callbackSecret: process.env.N8N_CALLBACK_SECRET,
    },
    /** Cloudflare Turnstile secret. Unset = server skips CAPTCHA verification. */
    turnstileSecretKey: process.env.TURNSTILE_SECRET_KEY || undefined,
    email: {
      /** Resend API key. Unset = emails are recorded as skipped, never sent. */
      resendApiKey: process.env.RESEND_API_KEY || undefined,
      /** Verified sender, e.g. "RebuttalX <notifications@your-domain>". */
      from: process.env.EMAIL_FROM || undefined,
      replyTo: process.env.EMAIL_REPLY_TO || undefined,
    },
    /** Bearer secret Vercel Cron sends to /api/cron/* (unset = cron routes answer 503). */
    cronSecret: process.env.CRON_SECRET || undefined,
    /** Orphaned uploads older than this are deleted (minimum 6, default 24). */
    orphanMaxAgeHours: Math.max(6, intOr(process.env.ORPHAN_UPLOAD_MAX_AGE_HOURS, 24)),
    signedUrlTtlSeconds: intOr(process.env.SIGNED_URL_TTL_SECONDS, 3600),
    billing: {
      /** Which adapter /pricing checkouts use: lemonsqueezy (default) or stripe. */
      provider: (process.env.BILLING_PROVIDER === "stripe" ? "stripe" : "lemonsqueezy") as "lemonsqueezy" | "stripe",
      lemonsqueezy: {
        apiKey: process.env.LEMONSQUEEZY_API_KEY,
        storeId: process.env.LEMONSQUEEZY_STORE_ID,
        /** Signing secret entered when creating the webhook in Lemon Squeezy. */
        webhookSecret: process.env.LEMONSQUEEZY_WEBHOOK_SECRET,
        /** Fallback "My Orders" portal, e.g. https://<store>.lemonsqueezy.com/billing */
        portalUrl: process.env.LEMONSQUEEZY_PORTAL_URL,
        variants: {
          pro: { monthly: process.env.LEMONSQUEEZY_PRO_MONTHLY_VARIANT_ID, annual: process.env.LEMONSQUEEZY_PRO_ANNUAL_VARIANT_ID },
          organization: { monthly: process.env.LEMONSQUEEZY_ORG_MONTHLY_VARIANT_ID, annual: process.env.LEMONSQUEEZY_ORG_ANNUAL_VARIANT_ID },
        },
      },
      stripe: {
        secretKey: process.env.STRIPE_SECRET_KEY,
        webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
      },
    },
    xBudget: {
      maxReadsPerDay: intOr(process.env.X_MAX_READS_PER_DAY, 100),
      maxPostsPerDay: intOr(process.env.X_MAX_POSTS_PER_DAY, 20),
      postMaxChars: intOr(process.env.X_POST_MAX_CHARS, 280),
    },
  } as const;
}
