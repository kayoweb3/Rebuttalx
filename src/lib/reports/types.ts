export const REPORT_TYPES = [
  "daily_rebuttal_trend",
  "weekly_narrative_category",
  "media_archive_storage",
  "hitl_approval_turnaround",
  "x_publication_outreach",
  "feedback_escalation",
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const REPORT_META: Record<ReportType, { title: string; description: string; defaultDays: number }> = {
  daily_rebuttal_trend: {
    title: "Daily Rebuttal & Trend Report",
    description: "Triggers received, targets resolved, fact-checks, approvals, publications, rejections and trending clusters.",
    defaultDays: 1,
  },
  weekly_narrative_category: {
    title: "Weekly Narrative & Category Report",
    description: "Activity and verdicts across the six canonical narrative categories.",
    defaultDays: 7,
  },
  media_archive_storage: {
    title: "Media Archive & Storage Report",
    description: "Registered evidence and fact-bank files, storage use against free-tier caps, video limits and extraction status.",
    defaultDays: 30,
  },
  hitl_approval_turnaround: {
    title: "HITL Approval & Turnaround Report",
    description: "Reviewer decisions, edit rate and time from draft to decision.",
    defaultDays: 7,
  },
  x_publication_outreach: {
    title: "X Quote-Post Publication & Outreach Report",
    description: "Publication outcomes, fallbacks, X API usage/cost and reach of the rebutted posts.",
    defaultDays: 7,
  },
  feedback_escalation: {
    title: "Public Feedback & Escalation Report",
    description: "Corrections, feedback, priority escalations and enquiries by category, status and resolution time.",
    defaultDays: 30,
  },
};

export type Period = { from: string; to: string }; // inclusive YYYY-MM-DD (UTC)

export type ReportMetric = { label: string; value: string | number; hint?: string };
export type ReportTable = { title: string; columns: string[]; rows: (string | number)[][] };

export type Report = {
  type: ReportType;
  title: string;
  description: string;
  period: Period;
  generatedAt: string;
  metrics: ReportMetric[];
  tables: ReportTable[];
  notes: string[];
};
