import Link from "next/link";
import { Suspense } from "react";

import { CategoryBadge } from "@/components/badges";
import { Alert, Button, ButtonLink, Input, Select, Skeleton } from "@/components/ui";
import { requireStaffPage } from "@/lib/auth";
import { NARRATIVE_CATEGORIES, NARRATIVE_CATEGORY_SLUGS } from "@/lib/constants/categories";
import { AFRICAN_REGIONS, AFRICAN_REGION_LABELS, AFRICAN_REGION_SLUGS, countryName } from "@/lib/constants/geo";
import { FACT_STATUSES, FACT_STATUS_LABELS } from "@/lib/constants/statuses";
import { formatDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import type { AfricanRegion, FactStatus, NarrativeCategory } from "@/types/database";

export const metadata = { title: "Verified Fact Bank" };

export default function FactBankPage(props: PageProps<"/admin/fact-bank">) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Verified Fact Bank</h1>
          <p className="text-sm text-slate-600">Facts the pipeline may cite. Only <strong>verified</strong> entries are used for fact-checks and shown publicly.</p>
        </div>
        <ButtonLink href="/admin/fact-bank/new">+ New fact</ButtonLink>
      </div>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <FactList searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const PAGE = 50;

async function FactList({ searchParams }: { searchParams: PageProps<"/admin/fact-bank">["searchParams"] }) {
  await requireStaffPage("/admin/fact-bank");
  const sp = await searchParams;
  const status = (FACT_STATUSES as string[]).includes(one(sp.status)) ? (one(sp.status) as FactStatus) : "";
  const category = (NARRATIVE_CATEGORY_SLUGS as string[]).includes(one(sp.category)) ? (one(sp.category) as NarrativeCategory) : "";
  const region = (AFRICAN_REGION_SLUGS as string[]).includes(one(sp.region)) ? (one(sp.region) as AfricanRegion) : "";
  const q = one(sp.q).trim().slice(0, 100);
  const page = Math.max(1, Number.parseInt(one(sp.page), 10) || 1);

  const supabase = await createClient();
  let query = supabase
    .from("fact_bank_items")
    .select("id, fact_ref, title, topic, category, status, tags, effective_date, verified_at, updated_at, primary_sources, region, country_code, language_code", { count: "exact" })
    .order("updated_at", { ascending: false })
    .range((page - 1) * PAGE, page * PAGE - 1);
  if (status) query = query.eq("status", status);
  if (category) query = query.eq("category", category);
  if (region) query = query.eq("region", region);
  if (q) query = /^FB-\d+$/i.test(q) ? query.eq("fact_ref", q.toUpperCase()) : query.textSearch("search_vector", q, { type: "websearch", config: "english" });
  const { data, count, error } = await query;
  const facts = data ?? [];
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE));
  const qs = (p: number) => {
    const u = new URLSearchParams();
    if (q) u.set("q", q);
    if (status) u.set("status", status);
    if (category) u.set("category", category);
    if (region) u.set("region", region);
    u.set("page", String(p));
    return `/admin/fact-bank?${u}`;
  };

  return (
    <div className="space-y-4">
      <form key={qs(page)} action="/admin/fact-bank" method="get" role="search" className="grid gap-3 rounded-xl bg-white p-4 ring-1 ring-slate-200 md:grid-cols-[2fr_1fr_1.5fr_1.2fr_auto]">
        <Input name="q" type="search" defaultValue={q} placeholder="Search statements, titles… or FB-00012" aria-label="Search" />
        <Select name="status" defaultValue={status} aria-label="Status">
          <option value="">Any status</option>
          {FACT_STATUSES.map((s) => <option key={s} value={s}>{FACT_STATUS_LABELS[s]}</option>)}
        </Select>
        <Select name="category" defaultValue={category} aria-label="Category">
          <option value="">All categories</option>
          {NARRATIVE_CATEGORIES.map((c) => <option key={c.slug} value={c.slug}>{c.label}</option>)}
        </Select>
        <Select name="region" defaultValue={region} aria-label="Region">
          <option value="">All regions</option>
          {AFRICAN_REGIONS.map((r) => <option key={r.slug} value={r.slug}>{r.label}</option>)}
        </Select>
        <Button type="submit">Filter</Button>
      </form>

      {error && <Alert tone="error">Could not load facts: {error.message}</Alert>}

      <div className="overflow-x-auto rounded-xl bg-white ring-1 ring-slate-200">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr><th className="px-4 py-2">Ref</th><th className="px-4 py-2">Title</th><th className="px-4 py-2">Category</th><th className="px-4 py-2">Scope</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Sources</th><th className="px-4 py-2">Effective</th><th className="px-4 py-2">Updated</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {facts.map((f) => (
              <tr key={f.id} className="hover:bg-slate-50">
                <td className="px-4 py-2 font-mono"><Link className="font-semibold text-brand-700 hover:underline" href={`/admin/fact-bank/${f.id}`}>{f.fact_ref}</Link></td>
                <td className="max-w-md px-4 py-2">
                  <span className="line-clamp-1 font-medium">{f.title}</span>
                  {f.tags.length > 0 && <span className="text-xs text-slate-500">{f.tags.map((t) => `#${t}`).join(" ")}</span>}
                </td>
                <td className="px-4 py-2"><CategoryBadge category={f.category} /></td>
                <td className="px-4 py-2 text-xs text-slate-600">{countryName(f.country_code) ?? (f.region ? AFRICAN_REGION_LABELS[f.region] : "All")}{f.language_code ? ` · ${f.language_code.toUpperCase()}` : ""}</td>
                <td className="px-4 py-2"><span className={f.status === "verified" ? "font-semibold text-verified-ink" : f.status === "needs_review" ? "font-semibold text-caution-ink" : "text-slate-500"}>{FACT_STATUS_LABELS[f.status]}</span></td>
                <td className="px-4 py-2 tabular-nums">{Array.isArray(f.primary_sources) ? f.primary_sources.length : 0}</td>
                <td className="px-4 py-2 whitespace-nowrap">{f.effective_date ? formatDate(f.effective_date) : "—"}</td>
                <td className="px-4 py-2 whitespace-nowrap text-slate-500">{formatDate(f.updated_at)}</td>
              </tr>
            ))}
            {facts.length === 0 && <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-500">No facts match.</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <nav className="flex items-center justify-between text-sm" aria-label="Pagination">
          {page > 1 ? <Link className="font-semibold text-brand-700" href={qs(page - 1)}>← Previous</Link> : <span />}
          <span className="text-slate-500">Page {page} of {pages} · {count} facts</span>
          {page < pages ? <Link className="font-semibold text-brand-700" href={qs(page + 1)}>Next →</Link> : <span />}
        </nav>
      )}
    </div>
  );
}
