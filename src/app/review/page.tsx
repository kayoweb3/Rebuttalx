import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { CaseStatusBadge, CategoryBadge, GeoTag, SubmitterReviewBadge, UrgencyBadge } from "@/components/badges";
import { Alert, Button, Container, Input, PageHeader, Select, Skeleton, cx } from "@/components/ui";
import { requireStaffPage } from "@/lib/auth";
import { SUBMITTER_REVIEW_LABELS } from "@/lib/cases/submitter-review";
import { NARRATIVE_CATEGORIES, NARRATIVE_CATEGORY_SLUGS } from "@/lib/constants/categories";
import { HARM_LEVELS, HARM_LEVEL_SHORT } from "@/lib/constants/forms";
import { AFRICAN_COUNTRIES, AFRICAN_COUNTRY_CODES, AFRICAN_REGIONS, AFRICAN_REGION_LABELS, AFRICAN_REGION_SLUGS, CONTENT_LANGUAGES, CONTENT_LANGUAGE_CODES, countryName } from "@/lib/constants/geo";
import { HITL_STATUSES, HITL_STATUS_LABELS, PUBLICATION_STATUS_LABELS } from "@/lib/constants/statuses";
import { formatDateTime } from "@/lib/format";
import { listReviewQueue, type QueueFilters } from "@/lib/review/queries";
import type { AfricanRegion, ContentLanguage, HarmLevel, HitlStatus, NarrativeCategory } from "@/types/database";

export const metadata: Metadata = { title: "HITL review queue", robots: { index: false } };

export default function ReviewPage(props: PageProps<"/review">) {
  return (
    <Container className="py-10">
      <PageHeader eyebrow="Human-in-the-loop" title="Review queue">
        Every quote-post rebuttal needs a human decision before it can be published on X.
      </PageHeader>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <Queue searchParams={props.searchParams} />
      </Suspense>
    </Container>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

function href(f: QueueFilters, patch: Partial<QueueFilters>): string {
  const next = { ...f, ...patch };
  const qs = new URLSearchParams({ hitl: next.hitl });
  if (next.category) qs.set("category", next.category);
  if (next.urgency) qs.set("urgency", next.urgency);
  if (next.region) qs.set("region", next.region);
  if (next.country) qs.set("country", next.country);
  if (next.language) qs.set("language", next.language);
  if (next.q) qs.set("q", next.q);
  return `/review?${qs.toString()}`;
}

async function Queue({ searchParams }: { searchParams: PageProps<"/review">["searchParams"] }) {
  await requireStaffPage("/review");
  const params = await searchParams;
  const hitl = one(params.hitl);
  const category = one(params.category);
  const urgency = one(params.urgency);
  const region = one(params.region);
  const country = one(params.country).toUpperCase();
  const language = one(params.language);
  const filters: QueueFilters = {
    hitl: (HITL_STATUSES as string[]).includes(hitl) ? (hitl as HitlStatus) : "pending_review",
    category: (NARRATIVE_CATEGORY_SLUGS as string[]).includes(category) ? (category as NarrativeCategory) : undefined,
    urgency: (HARM_LEVELS as string[]).includes(urgency) ? (urgency as HarmLevel) : undefined,
    region: (AFRICAN_REGION_SLUGS as string[]).includes(region) ? (region as AfricanRegion) : undefined,
    country: (AFRICAN_COUNTRY_CODES as string[]).includes(country) ? country : undefined,
    language: (CONTENT_LANGUAGE_CODES as string[]).includes(language) ? (language as ContentLanguage) : undefined,
    q: one(params.q).slice(0, 100) || undefined,
  };
  const { items, counts, error } = await listReviewQueue(filters);

  return (
    <div className="space-y-6">
      <nav aria-label="HITL status" className="flex flex-wrap gap-2">
        {HITL_STATUSES.map((s) => (
          <Link
            key={s}
            href={href(filters, { hitl: s })}
            aria-current={filters.hitl === s ? "page" : undefined}
            className={cx(
              "rounded-full px-4 py-1.5 text-sm font-semibold ring-1",
              filters.hitl === s ? "bg-brand-900 text-white ring-brand-900" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50",
            )}
          >
            {HITL_STATUS_LABELS[s]} <span className="ml-1 opacity-70">{counts[s]}</span>
          </Link>
        ))}
      </nav>

      <form key={href(filters, {})} action="/review" method="get" className="grid gap-3 rounded-xl bg-white p-4 ring-1 ring-slate-200 md:grid-cols-3 lg:grid-cols-[2fr_1.5fr_1fr_1.2fr_1.2fr_1.1fr_auto]" role="search">
        <input type="hidden" name="hitl" value={filters.hitl} />
        <Input name="q" type="search" placeholder="Case ref or claim…" defaultValue={filters.q} aria-label="Search" />
        <Select name="category" defaultValue={filters.category ?? ""} aria-label="Category">
          <option value="">All categories</option>
          {NARRATIVE_CATEGORIES.map((c) => <option key={c.slug} value={c.slug}>{c.label}</option>)}
        </Select>
        <Select name="urgency" defaultValue={filters.urgency ?? ""} aria-label="Urgency">
          <option value="">Any urgency</option>
          {HARM_LEVELS.map((h) => <option key={h} value={h}>{HARM_LEVEL_SHORT[h]}</option>)}
        </Select>
        <Select name="region" defaultValue={filters.region ?? ""} aria-label="Region">
          <option value="">All regions</option>
          {AFRICAN_REGIONS.map((r) => <option key={r.slug} value={r.slug}>{r.label}</option>)}
        </Select>
        <Select name="country" defaultValue={filters.country ?? ""} aria-label="Country">
          <option value="">All countries</option>
          {AFRICAN_COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
        </Select>
        <Select name="language" defaultValue={filters.language ?? ""} aria-label="Language">
          <option value="">All languages</option>
          {CONTENT_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
        </Select>
        <Button type="submit">Filter</Button>
      </form>

      {error && <Alert tone="error" title="Could not load the queue">{error}</Alert>}

      {items.length === 0 ? (
        <div className="rounded-xl bg-white p-10 text-center text-sm text-slate-600 ring-1 ring-slate-200">
          No drafts with status “{HITL_STATUS_LABELS[filters.hitl]}”{filters.category || filters.urgency || filters.region || filters.country || filters.language || filters.q ? " match these filters" : ""}.
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl bg-white ring-1 ring-slate-200">
          {items.map(({ draft, case: c }) => (
            <li key={draft.id}>
              <Link href={`/review/${c.id}`} className="block px-5 py-4 hover:bg-slate-50">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-bold">{c.case_ref}</span>
                  <UrgencyBadge urgency={c.urgency} />
                  <CategoryBadge category={c.category} />
                  <CaseStatusBadge status={c.status} />
                  {(c.country_code || c.region) && <GeoTag>{countryName(c.country_code) ?? (c.region ? AFRICAN_REGION_LABELS[c.region] : "")}</GeoTag>}
                  {c.language_code && <GeoTag lang={c.language_code}><span className="font-mono uppercase">{c.language_code}</span></GeoTag>}
                  {(c.submitter_review_status === "confirmed" || c.submitter_review_status === "changes_requested") && (
                    <SubmitterReviewBadge status={c.submitter_review_status} label={SUBMITTER_REVIEW_LABELS[c.submitter_review_status]} />
                  )}
                  <span className="text-xs text-slate-500">v{draft.version} · {draft.author_kind === "human" ? "human edit" : "AI draft"}</span>
                  {draft.publication_status && (
                    <span className="text-xs font-semibold text-verified-ink">{PUBLICATION_STATUS_LABELS[draft.publication_status]}</span>
                  )}
                  <span className="ml-auto text-xs text-slate-500">
                    {draft.decided_at ? `Decided ${formatDateTime(draft.decided_at)}` : `Drafted ${formatDateTime(draft.created_at)}`}
                  </span>
                </div>
                <p className="mt-1 line-clamp-1 text-sm text-slate-700">{c.claim_summary}</p>
                <p className="mt-1 line-clamp-1 text-sm text-slate-500">“{draft.main_text}”</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
