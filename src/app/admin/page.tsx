import Link from "next/link";
import { Suspense } from "react";

import { StatCard } from "@/components/action-feedback";
import { Card, Skeleton } from "@/components/ui";
import { requireStaffPage } from "@/lib/auth";
import { NARRATIVE_CATEGORIES } from "@/lib/constants/categories";
import { AFRICAN_REGIONS, CONTENT_LANGUAGES } from "@/lib/constants/geo";
import { CASE_STATUSES, CASE_STATUS_LABELS } from "@/lib/constants/statuses";
import { formatDateTime } from "@/lib/format";
import { REPORT_META, REPORT_TYPES } from "@/lib/reports/types";
import { cleanupOrphanUploads, formatBytes } from "@/lib/storage/orphans";
import { createClient } from "@/lib/supabase/server";
import { requestNow } from "@/lib/time";

import { StorageCleanupForm } from "./storage-cleanup-form";

export const metadata = { title: "Overview" };

export default function AdminOverviewPage() {
  return (
    <Suspense fallback={<Skeleton className="h-[36rem]" />}>
      <Overview />
    </Suspense>
  );
}

async function Overview() {
  const ctx = await requireStaffPage("/admin");
  const supabase = await createClient();
  const now = await requestNow();
  const since24h = new Date(now.getTime() - 86_400_000).toISOString();
  const head = { count: "exact" as const, head: true };

  const [statuses, triggered24h, publishFailed, escOpen, escCritical, fbOpen, inqOpen, factsVerified, factsReview, failures, recentCases] =
    await Promise.all([
      supabase.from("cases").select("status, category, region, language_code").limit(5000),
      supabase.from("cases").select("id", head).gte("created_at", since24h),
      supabase.from("rebuttal_drafts").select("id", head).eq("publication_status", "failed_quote_restricted"),
      supabase.from("escalations").select("id", head).in("status", ["open", "triaging", "in_progress"]),
      supabase.from("escalations").select("id", head).in("status", ["open", "triaging"]).eq("priority", "critical"),
      supabase.from("public_feedback").select("id", head).in("status", ["new", "in_review"]),
      supabase.from("inquiries").select("id", head).in("status", ["new", "in_review"]),
      supabase.from("fact_bank_items").select("id", head).eq("status", "verified"),
      supabase.from("fact_bank_items").select("id", head).eq("status", "needs_review"),
      supabase.from("audit_workflow_logs").select("id, action, workflow_step, error_message, created_at, case_id").eq("status", "failed").order("created_at", { ascending: false }).limit(8),
      supabase.from("cases").select("id, case_ref, status, claim_summary, created_at").order("created_at", { ascending: false }).limit(6),
    ]);

  const rows = statuses.data ?? [];
  const byStatus = (s: string) => rows.filter((r) => r.status === s).length;

  return (
    <div className="space-y-8">
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Awaiting human approval" value={byStatus("awaiting_human_approval")} />
        <StatCard label="Approved, publishing" value={byStatus("approved_for_quote_post")} />
        <StatCard label="Published quote posts" value={byStatus("quote_post_published")} />
        <StatCard label="Triggers (last 24 h)" value={triggered24h.count ?? 0} />
        <StatCard label="Critical escalations open" value={escCritical.count ?? 0} tone={(escCritical.count ?? 0) > 0 ? "alert" : "default"} hint={`${escOpen.count ?? 0} escalations open in total`} />
        <StatCard label="Publish failures / restricted" value={publishFailed.count ?? 0} tone={(publishFailed.count ?? 0) > 0 ? "alert" : "default"} />
        <StatCard label="Feedback + enquiries open" value={(fbOpen.count ?? 0) + (inqOpen.count ?? 0)} hint={`${fbOpen.count ?? 0} feedback · ${inqOpen.count ?? 0} enquiries`} />
        <StatCard label="Verified facts" value={factsVerified.count ?? 0} hint={`${factsReview.count ?? 0} need review`} />
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="font-bold">Pipeline</h2>
          <ul className="mt-3 space-y-1.5 text-sm">
            {CASE_STATUSES.map((s) => (
              <li key={s} className="flex items-center gap-3">
                <span className="w-72 truncate text-slate-600">{CASE_STATUS_LABELS[s]}</span>
                <span className="h-2 flex-1 overflow-hidden rounded bg-slate-100">
                  <span className="block h-full bg-brand-600" style={{ width: `${rows.length ? (byStatus(s) / rows.length) * 100 : 0}%` }} />
                </span>
                <span className="w-10 text-right font-semibold tabular-nums">{byStatus(s)}</span>
              </li>
            ))}
          </ul>
          <h3 className="mt-6 font-semibold">By category</h3>
          <ul className="mt-2 grid grid-cols-2 gap-1.5 text-sm">
            {NARRATIVE_CATEGORIES.map((c) => (
              <li key={c.slug} className="flex justify-between gap-2 rounded bg-slate-50 px-2 py-1">
                <span className="truncate">{c.label}</span>
                <span className="font-semibold tabular-nums">{rows.filter((r) => r.category === c.slug).length}</span>
              </li>
            ))}
          </ul>
          <div className="mt-6 grid gap-6 sm:grid-cols-2">
            <div>
              <h3 className="font-semibold">By region</h3>
              <ul className="mt-2 space-y-1.5 text-sm">
                {[...AFRICAN_REGIONS.map((r) => ({ key: r.slug as string | null, label: r.label })), { key: null, label: "Unspecified" }].map((r) => (
                  <li key={r.key ?? "none"} className="flex justify-between gap-2 rounded bg-slate-50 px-2 py-1">
                    <span className="truncate">{r.label}</span>
                    <span className="font-semibold tabular-nums">{rows.filter((x) => (x.region ?? null) === r.key).length}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="font-semibold">By language</h3>
              <ul className="mt-2 space-y-1.5 text-sm">
                {[...CONTENT_LANGUAGES.map((l) => ({ key: l.code as string | null, label: l.label })), { key: null, label: "Unspecified" }]
                  .map((l) => ({ ...l, n: rows.filter((x) => (x.language_code ?? null) === l.key).length }))
                  .filter((l) => l.n > 0 || l.key === null)
                  .map((l) => (
                    <li key={l.key ?? "none"} className="flex justify-between gap-2 rounded bg-slate-50 px-2 py-1">
                      <span className="truncate">{l.label}</span>
                      <span className="font-semibold tabular-nums">{l.n}</span>
                    </li>
                  ))}
              </ul>
            </div>
          </div>
        </Card>

        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="font-bold">Recent cases</h2>
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {(recentCases.data ?? []).map((c) => (
                <li key={c.id} className="py-2">
                  <Link href={`/review/${c.id}`} className="font-mono font-semibold text-brand-700 hover:underline">{c.case_ref}</Link>
                  <span className="ml-2 text-xs text-slate-500">{CASE_STATUS_LABELS[c.status]} · {formatDateTime(c.created_at)}</span>
                  <p className="line-clamp-1 text-slate-600">{c.claim_summary}</p>
                </li>
              ))}
              {(recentCases.data ?? []).length === 0 && <li className="py-2 text-slate-500">No cases yet.</li>}
            </ul>
          </Card>
          <Card className="p-5">
            <h2 className="font-bold">Recent workflow failures</h2>
            <ul className="mt-3 space-y-2 text-xs">
              {(failures.data ?? []).map((f) => (
                <li key={f.id} className="flex gap-2">
                  <span className="text-danger-ink">●</span>
                  <span className="font-mono">{f.action}</span>
                  <span className="truncate text-slate-600" title={f.error_message ?? ""}>{f.error_message}</span>
                  <span className="ml-auto shrink-0 text-slate-400">{formatDateTime(f.created_at)}</span>
                </li>
              ))}
              {(failures.data ?? []).length === 0 && <li className="text-slate-500">No failures logged.</li>}
            </ul>
          </Card>
        </div>
      </div>

      {ctx.profile.role === "admin" && (
        <Suspense fallback={<Skeleton className="h-28" />}>
          <StorageHygiene />
        </Suspense>
      )}

      <Card className="p-5">
        <h2 className="font-bold">Reports</h2>
        <ul className="mt-3 grid gap-2 md:grid-cols-2 lg:grid-cols-3">
          {REPORT_TYPES.map((t) => (
            <li key={t}>
              <Link href={`/admin/reports?type=${t}`} className="block rounded-lg p-3 ring-1 ring-slate-200 hover:bg-slate-50">
                <span className="text-sm font-semibold">{REPORT_META[t].title}</span>
                <span className="mt-0.5 block text-xs text-slate-500">{REPORT_META[t].description}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

/** Admin only (checked by the caller): dry run of the daily orphan-upload cleanup. */
async function StorageHygiene() {
  let report: Awaited<ReturnType<typeof cleanupOrphanUploads>> | null = null;
  let problem: string | null = null;
  try {
    report = await cleanupOrphanUploads({ dryRun: true, trigger: "admin" });
  } catch (err) {
    problem = err instanceof Error ? err.message : "unknown error";
  }
  return (
    <Card className="p-5">
      <h2 className="font-bold">Storage hygiene</h2>
      {report ? (
        <>
          <p className="mt-1 text-sm text-slate-600">
            Uploads with no case, escalation, feedback or Fact Bank record, older than {report.maxAgeHours} h. Deleted automatically every day at 03:30 UTC.
          </p>
          <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            {report.buckets.map((b) => (
              <li key={b.bucket} className="rounded-lg bg-slate-50 px-3 py-2">
                <span className="font-mono text-xs">{b.bucket}</span>
                <span className="block font-semibold">{b.found}{b.found >= 500 ? "+" : ""} orphaned · {formatBytes(b.bytes)}</span>
                {b.oldest && <span className="text-xs text-slate-500">oldest {formatDateTime(b.oldest)}</span>}
              </li>
            ))}
          </ul>
          <div className="mt-3"><StorageCleanupForm count={report.totalFound} /></div>
        </>
      ) : (
        <p className="mt-2 text-sm text-caution-ink">Cleanup unavailable: {problem}. Apply migration 006_orphan_uploads.sql.</p>
      )}
    </Card>
  );
}
