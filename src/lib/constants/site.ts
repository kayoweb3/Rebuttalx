export const SITE = {
  name: "RebuttalX",
  tagline: "Evidence-first rebuttals for false narratives on X, across Africa. Every rebuttal is checked by a human before it is published.",
  description:
    "RebuttalX helps communities across Africa answer false narratives on X. Send a capture and the fact that disproves it; we check it against primary sources, a human reviewer approves the rebuttal, and we publish a calm, sourced quote post.",
  xHandle: process.env.NEXT_PUBLIC_X_ACCOUNT_HANDLE ?? "RebuttalX",
  contactEmail: process.env.NEXT_PUBLIC_CONTACT_EMAIL ?? "contact@example.org",
} as const;

export const OPERATING_HOURS = [
  { label: "Intake & automated analysis", value: "24/7" },
  { label: "Human review (standard)", value: "Daily, 08:00–22:00 local time" },
  { label: "Priority escalations", value: "On-call reviewer, target response under 2 hours" },
] as const;

export const COVERAGE_SCOPE = [
  "Public posts and replies on X (formerly Twitter).",
  "Claims that can be checked against primary sources, official records, or verifiable media.",
  "Priority given to narratives with risk of unrest, violence, or public-health harm.",
  "We rebut claims, not people. We do not target private individuals.",
] as const;

export const NAV_LINKS = [
  { href: "/tracker", label: "Tracker" },
  { href: "/submit", label: "Trigger a Rebuttal" },
  { href: "/escalate", label: "Escalate" },
  { href: "/feedback", label: "Feedback" },
  { href: "/pricing", label: "Pricing" },
  { href: "/contact", label: "Contact" },
] as const;
