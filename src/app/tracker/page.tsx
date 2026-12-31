import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { CaseCard } from "@/components/case-card";
import { EmptyArchiveIcon } from "@/components/rebuttal-visuals";
import { Alert, Button, ButtonLink, Container, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { listPublicCases, TRACKER_PAGE_SIZE, type TrackerFilters } from "@/lib/cases/public";
import { NARRATIVE_CATEGORIES, NARRATIVE_CATEGORY_SLUGS } from "@/lib/constants/categories";
import { AFRICAN_COUNTRIES, AFRICAN_COUNTRY_CODES, AFRICAN_REGIONS, AFRICAN_REGION_SLUGS, CONTENT_LANGUAGES, CONTENT_LANGUAGE_CODES } from "@/lib/constants/geo";
import { CASE_STATUSES, CASE_STATUS_LABELS } from "@/lib/constants/statuses";
import type { AfricanRegion, CaseStatus, ContentLanguage, NarrativeCategory } from "@/types/database";

export const metadata: Metadata = {
  title: "Live rebuttal tracker & verified archive",
  description: "Search verified and published rebuttals of false narratives on X by category, date and status.",
};

type SearchParams = PageProps<"/tracker">["searchParams"];

export default function TrackerPage(props: PageProps<"/tracker">) {
  return (
    <Container className="py-12">
      <PageHeader eyebrow="Live tracker" title="Rebuttal tracker & verified archive">
        Narratives we are tracking and rebuttals we have published, with the evidence side by side. Only verified or
        published cases appear here.
      </PageHeader>
      <Suspense fallback={<TrackerSkeleton />}>
        <TrackerResults searchParams={props.searchParams} />
      </Suspense>
    </Container>
  );
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

function parseFilters(params: Awaited<SearchParams>): TrackerFilters {
  const category = one(params.category);
  const status = one(params.status);
  const region = one(params.region);
  const country = one(params.country).toUpperCase();
  const language = one(params.language);
  const from = one(params.from);
  const to = one(params.to);
  const page = Number.parseInt(one(params.page), 10);
  return {
    q: one(params.q).slice(0, 100) || undefined,
    category: (NARRATIVE_CATEGORY_SLUGS as string[]).includes(category) ? (category as NarrativeCategory) : undefined,
    status: (CASE_STATUSES as string[]).includes(status) ? (status as CaseStatus) : undefined,
    region: (AFRICAN_REGION_SLUGS as string[]).includes(region) ? (region as AfricanRegion) : undefined,
    country: (AFRICAN_COUNTRY_CODES as string[]).includes(country) ? country : undefined,
    language: (CONTENT_LANGUAGE_CODES as string[]).includes(language) ? (language as ContentLanguage) : undefined,
    from: DATE_RE.test(from) ? from : undefined,
    to: DATE_RE.test(to) ? to : undefined,
    page: Number.isFinite(page) && page > 0 ? Math.min(page, 500) : 1,
  };
}

function pageHref(filters: TrackerFilters, page: number): string {
  const qs = new URLSearchParams();
  if (filters.q) qs.set("q", filters.q);
  if (filters.category) qs.set("category", filters.category);
  if (filters.status) qs.set("status", filters.status);
  if (filters.region) qs.set("region", filters.region);
  if (filters.country) qs.set("country", filters.country);
  if (filters.language) qs.set("language", filters.language);
  if (filters.from) qs.set("from", filters.from);
  if (filters.to) qs.set("to", filters.to);
  if (page > 1) qs.set("page", String(page));
  const s = qs.toString();
  return s ? `/tracker?${s}` : "/tracker";
}

async function TrackerResults({ searchParams }: { searchParams: SearchParams }) {
  const filters = parseFilters(await searchParams);
  const { cases, total, error } = await listPublicCases(filters);
  const pages = Math.max(1, Math.ceil(total / TRACKER_PAGE_SIZE));
  const hasFilters = Boolean(filters.q || filters.category || filters.status || filters.region || filters.country || filters.language || filters.from || filters.to);

  return (
    <div className="space-y-6">
      {/* key resets the uncontrolled inputs when the URL changes */}
      <form key={pageHref(filters, 1)} action="/tracker" method="get" className="grid gap-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200 md:grid-cols-3 lg:grid-cols-[2fr_1.3fr_1.3fr_1.2fr_1.2fr_1.1fr_1fr_1fr_auto]" role="search">
        <label className="sr-only" htmlFor="q">Search</label>
        <Input id="q" name="q" type="search" placeholder="Search claims or case ref…" defaultValue={filters.q} />
        <label className="sr-only" htmlFor="category">Category</label>
        <Select id="category" name="category" defaultValue={filters.category ?? ""}>
          <option value="">All categories</option>
          {NARRATIVE_CATEGORIES.map((c) => <option key={c.slug} value={c.slug}>{c.label}</option>)}
        </Select>
        <label className="sr-only" htmlFor="status">Status</label>
        <Select id="status" name="status" defaultValue={filters.status ?? ""}>
          <option value="">All statuses</option>
          {CASE_STATUSES.map((s) => <option key={s} value={s}>{CASE_STATUS_LABELS[s]}</option>)}
        </Select>
        <label className="sr-only" htmlFor="region">Region</label>
        <Select id="region" name="region" defaultValue={filters.region ?? ""}>
          <option value="">All regions</option>
          {AFRICAN_REGIONS.map((r) => <option key={r.slug} value={r.slug}>{r.label}</option>)}
        </Select>
        <label className="sr-only" htmlFor="country">Country</label>
        <Select id="country" name="country" defaultValue={filters.country ?? ""}>
          <option value="">All countries</option>
          {AFRICAN_COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
        </Select>
        <label className="sr-only" htmlFor="language">Language</label>
        <Select id="language" name="language" defaultValue={filters.language ?? ""}>
          <option value="">All languages</option>
          {CONTENT_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
        </Select>
        <label className="sr-only" htmlFor="from">From date</label>
        <Input id="from" name="from" type="date" defaultValue={filters.from} title="From date" />
        <label className="sr-only" htmlFor="to">To date</label>
        <Input id="to" name="to" type="date" defaultValue={filters.to} title="To date" />
        <div className="flex gap-2">
          <Button type="submit">Filter</Button>
          {hasFilters && <ButtonLink href="/tracker" variant="ghost">Reset</ButtonLink>}
        </div>
      </form>

      {error && <Alert tone="error" title="The tracker is temporarily unavailable">Please try again in a moment.</Alert>}

      <p className="text-sm text-slate-600" aria-live="polite">
        {total === 0 ? "No cases match." : `${total} case${total === 1 ? "" : "s"}${pages > 1 ? ` · page ${filters.page} of ${pages}` : ""}`}
      </p>

      {cases.length === 0 && !error ? (
        <div className="rounded-xl bg-white p-10 text-center ring-1 ring-slate-200">
          {hasFilters ? null : <EmptyArchiveIcon className="mx-auto mb-4 size-16" />}
          <p className="font-semibold">Nothing here yet</p>
          <p className="mt-1 text-sm text-slate-600">
            {hasFilters ? "Try widening your filters." : "Verified and published rebuttals will appear here."}
          </p>
          <ButtonLink href="/submit" variant="signal" className="mt-4">Trigger a rebuttal</ButtonLink>
        </div>
      ) : (
        <div className="space-y-6">
          {cases.map((c) => <CaseCard key={c.id} item={c} />)}
        </div>
      )}

      {pages > 1 && (
        <nav aria-label="Pagination" className="flex items-center justify-between">
          {filters.page > 1 ? <Link className="font-semibold text-brand-700 hover:underline" href={pageHref(filters, filters.page - 1)}>← Newer</Link> : <span />}
          {filters.page < pages ? <Link className="font-semibold text-brand-700 hover:underline" href={pageHref(filters, filters.page + 1)}>Older →</Link> : <span />}
        </nav>
      )}
    </div>
  );
}

function TrackerSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-16" />
      <Skeleton className="h-72" />
      <Skeleton className="h-72" />
    </div>
  );
}
