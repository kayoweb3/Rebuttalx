import type {
  CaseStatus,
  EscalationStatus,
  FactStatus,
  FactVerdict,
  FallbackMode,
  FeedbackStatus,
  HitlStatus,
  PublicationStatus,
} from "@/types/database";

/** Slug -> display label maps. Slugs match the Postgres enums exactly. */

export const CASE_STATUS_LABELS = {
  new_triggered: "New / Triggered",
  media_claim_analyzed: "Media & Claim Analyzed",
  target_resolved_pending_verification: "Target Post Resolved / Pending Verification",
  fact_checking_in_progress: "Fact-Checking in Progress",
  awaiting_human_approval: "Awaiting Human Approval",
  approved_for_quote_post: "Approved for Quote-Post Publishing",
  quote_post_published: "Quote-Post Rebuttal Published",
  rejected_no_rebuttal: "Rejected / No Rebuttal Needed",
} as const satisfies Record<CaseStatus, string>;

export const HITL_STATUS_LABELS = {
  pending_review: "Pending Review",
  approved: "Approved",
  edited_and_approved: "Edited & Approved",
  rejected: "Rejected",
  needs_more_evidence: "Needs More Evidence",
} as const satisfies Record<HitlStatus, string>;

export const PUBLICATION_STATUS_LABELS = {
  queued: "Queued",
  uploading_media: "Uploading Media",
  posted_quote_post: "Posted (Quote Post)",
  partially_posted_thread: "Partially Posted (Thread)",
  failed_quote_restricted: "Failed / Quote Restricted",
} as const satisfies Record<PublicationStatus, string>;

export const FACT_VERDICT_LABELS = {
  false: "False",
  misleading: "Misleading",
  out_of_context: "Out of Context",
  unverified: "Unverified",
  true_nuanced: "True / Nuanced",
} as const satisfies Record<FactVerdict, string>;

const keys = <T extends Record<string, string>>(o: T) =>
  Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

export const CASE_STATUSES = keys(CASE_STATUS_LABELS);
export const HITL_STATUSES = keys(HITL_STATUS_LABELS);
export const PUBLICATION_STATUSES = keys(PUBLICATION_STATUS_LABELS);
export const FACT_VERDICTS = keys(FACT_VERDICT_LABELS);

/** Only these HITL decisions may proceed to the X publishing node (also enforced by a DB trigger). */
export const PUBLISHABLE_HITL_STATUSES = ["approved", "edited_and_approved"] as const satisfies
  readonly HitlStatus[];

/**
 * Allowed forward transitions for case.status. Staff may also move any open
 * case to `rejected_no_rebuttal`. `awaiting_human_approval` may return to
 * `fact_checking_in_progress` on `needs_more_evidence`.
 */
export const CASE_STATUS_TRANSITIONS: Record<CaseStatus, readonly CaseStatus[]> = {
  new_triggered: ["media_claim_analyzed", "rejected_no_rebuttal"],
  media_claim_analyzed: ["target_resolved_pending_verification", "rejected_no_rebuttal"],
  target_resolved_pending_verification: ["fact_checking_in_progress", "rejected_no_rebuttal"],
  fact_checking_in_progress: ["awaiting_human_approval", "rejected_no_rebuttal"],
  awaiting_human_approval: [
    "approved_for_quote_post",
    "fact_checking_in_progress",
    "rejected_no_rebuttal",
  ],
  approved_for_quote_post: ["quote_post_published", "awaiting_human_approval"],
  quote_post_published: [],
  rejected_no_rebuttal: [],
};

export function canTransition(from: CaseStatus, to: CaseStatus): boolean {
  return CASE_STATUS_TRANSITIONS[from].includes(to);
}

export const FACT_STATUS_LABELS = {
  verified: "Verified",
  needs_review: "Needs Review",
  archived: "Archived",
  superseded: "Superseded",
} as const satisfies Record<FactStatus, string>;

export const ESCALATION_STATUS_LABELS = {
  open: "Open",
  triaging: "Triaging",
  in_progress: "In progress",
  resolved: "Resolved",
  dismissed: "Dismissed",
} as const satisfies Record<EscalationStatus, string>;

export const FEEDBACK_STATUS_LABELS = {
  new: "New",
  in_review: "In review",
  responded: "Responded",
  resolved: "Resolved",
  dismissed: "Dismissed",
} as const satisfies Record<FeedbackStatus, string>;

export const FALLBACK_MODE_LABELS = {
  none: "No fallback: return to review if quoting fails",
  reply: "Reply to the original post instead",
  standalone_with_archive: "Standalone post referencing the archived capture",
} as const satisfies Record<FallbackMode, string>;

export const FACT_STATUSES = keys(FACT_STATUS_LABELS);
export const ESCALATION_STATUSES = keys(ESCALATION_STATUS_LABELS);
export const FEEDBACK_STATUSES = keys(FEEDBACK_STATUS_LABELS);
export const FALLBACK_MODES = keys(FALLBACK_MODE_LABELS);
