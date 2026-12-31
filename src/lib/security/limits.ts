import type { RateRule } from "./rate-limit";

/**
 * Burst limits per submission type (single source of truth). These sit in
 * front of the monthly plan quotas (src/lib/billing/plans.ts) and only stop
 * floods; normal use never reaches them.
 */
export const SUBMISSION_LIMITS = {
  rebuttal_trigger: { user: { limit: 5, windowSeconds: 600 }, ip: { limit: 15, windowSeconds: 3600 } },
  escalation: { user: { limit: 5, windowSeconds: 600 }, ip: { limit: 20, windowSeconds: 3600 } },
  feedback: { user: { limit: 10, windowSeconds: 3600 }, ip: { limit: 30, windowSeconds: 3600 } },
  inquiry: { user: { limit: 5, windowSeconds: 3600 }, ip: { limit: 15, windowSeconds: 3600 } },
  submitter_review: { user: { limit: 10, windowSeconds: 3600 }, ip: { limit: 30, windowSeconds: 3600 } },
} as const satisfies Record<string, { user: RateRule; ip: RateRule }>;

export type SubmissionKind = keyof typeof SUBMISSION_LIMITS;
