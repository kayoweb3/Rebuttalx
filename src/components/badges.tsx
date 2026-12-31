import type { ReactNode } from "react";

import { NARRATIVE_CATEGORY_LABELS } from "@/lib/constants/categories";
import { HARM_LEVEL_SHORT } from "@/lib/constants/forms";
import { CASE_STATUS_LABELS, FACT_VERDICT_LABELS } from "@/lib/constants/statuses";
import type { CaseStatus, FactVerdict, HarmLevel, NarrativeCategory, UserRole } from "@/types/database";

import { cx } from "./ui";

const pill = "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset";

export function CategoryBadge({ category }: { category: NarrativeCategory }) {
  return <span className={cx(pill, "bg-white text-slate-700 ring-line")}>{NARRATIVE_CATEGORY_LABELS[category]}</span>;
}

// Semantic tones (globals.css): verified = emerald, caution = amber, danger =
// crimson. Fills use the brand hue; text uses the deeper *-ink shade (WCAG AA).
const TONE = {
  neutral: "bg-slate-50 text-slate-700 ring-line",
  progress: "bg-brand-50 text-brand-700 ring-brand-100",
  verified: "bg-verified/10 text-verified-ink ring-verified/25",
  caution: "bg-caution/10 text-caution-ink ring-caution/25",
  danger: "bg-danger/10 text-danger-ink ring-danger/25",
  dangerSolid: "bg-danger text-white ring-danger",
  muted: "bg-zinc-100 text-zinc-600 ring-zinc-200",
} as const;

const STATUS_TONE: Record<CaseStatus, string> = {
  new_triggered: TONE.neutral,
  media_claim_analyzed: TONE.progress,
  target_resolved_pending_verification: TONE.progress,
  fact_checking_in_progress: TONE.progress,
  awaiting_human_approval: TONE.caution,
  approved_for_quote_post: TONE.verified,
  quote_post_published: TONE.verified,
  rejected_no_rebuttal: TONE.muted,
};

export function CaseStatusBadge({ status }: { status: CaseStatus }) {
  return <span className={cx(pill, STATUS_TONE[status])}>{CASE_STATUS_LABELS[status]}</span>;
}

const VERDICT_TONE: Record<FactVerdict, string> = {
  false: TONE.danger,
  misleading: TONE.caution,
  out_of_context: TONE.caution,
  unverified: TONE.neutral,
  true_nuanced: TONE.verified,
};

export function VerdictBadge({ verdict }: { verdict: FactVerdict }) {
  return <span className={cx(pill, VERDICT_TONE[verdict])}>Verdict: {FACT_VERDICT_LABELS[verdict]}</span>;
}

const URGENCY_TONE: Record<HarmLevel, string> = {
  low: TONE.neutral,
  medium: TONE.caution,
  high: TONE.danger,
  critical: TONE.dangerSolid,
};

export function UrgencyBadge({ urgency }: { urgency: HarmLevel }) {
  return <span className={cx(pill, URGENCY_TONE[urgency])}>{HARM_LEVEL_SHORT[urgency]} harm</span>;
}

/** Region / country / language tags (warm ochre). */
export function GeoTag({ children, lang }: { children: ReactNode; lang?: string }) {
  return (
    <span className={cx(pill, "bg-ochre/10 text-ochre-ink ring-ochre/25")} lang={lang}>
      {children}
    </span>
  );
}

/** Advisory submitter check (migration 009). */
export function SubmitterReviewBadge({ status, label }: { status: "pending_submitter" | "confirmed" | "changes_requested"; label: string }) {
  const tone = status === "confirmed" ? TONE.verified : status === "changes_requested" ? TONE.caution : TONE.neutral;
  return <span className={cx(pill, tone)}>{label}</span>;
}

export function RoleBadge({ role }: { role: UserRole }) {
  const tone = role === "admin" ? "bg-ink text-white ring-ink" : role === "reviewer" ? "bg-brand-50 text-brand-700 ring-brand-100" : "bg-slate-50 text-slate-700 ring-slate-200";
  return <span className={cx(pill, tone, "capitalize")}>{role}</span>;
}
