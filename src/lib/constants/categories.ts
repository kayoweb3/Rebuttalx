import type { NarrativeCategory } from "@/types/database";

/**
 * Canonical narrative categories. Slugs MUST match the `narrative_category`
 * Postgres enum, n8n payloads, UI filters and reports exactly.
 */
export const NARRATIVE_CATEGORIES = [
  { slug: "public-safety-unrest", label: "Public Safety & Civil Unrest" },
  { slug: "politics-governance", label: "Politics, Elections & Governance" },
  { slug: "economy-cost-of-living", label: "Economy, Cost of Living & Subsidies" },
  { slug: "health-public-services", label: "Health, Science & Public Alerts" },
  { slug: "manipulated-media", label: "Manipulated & Out-of-Context Media" },
  { slug: "viral-rumors-community", label: "Viral Rumors & Community Clashes" },
] as const satisfies ReadonlyArray<{ slug: NarrativeCategory; label: string }>;

export const NARRATIVE_CATEGORY_SLUGS = NARRATIVE_CATEGORIES.map((c) => c.slug) as [
  NarrativeCategory,
  ...NarrativeCategory[],
];

export const NARRATIVE_CATEGORY_LABELS: Record<NarrativeCategory, string> = Object.fromEntries(
  NARRATIVE_CATEGORIES.map((c) => [c.slug, c.label]),
) as Record<NarrativeCategory, string>;
