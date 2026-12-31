import Link from "next/link";
import { Suspense } from "react";

import { StatCard } from "@/components/action-feedback";
import { Alert, Button, Card, Input, Skeleton, buttonClass, cx } from "@/components/ui";
import { requireStaffPage } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { buildReport, resolvePeriod } from "@/lib/reports/compute";
import { REPORT_META, REPORT_TYPES, type ReportType } from "@/lib/reports/types";
import { createClient } from "@/lib/supabase/server";
import { requestNow } from "@/lib/time";

export const metadata = { title: "Reports" };

export default function ReportsPage(props: PageProps<"/admin/reports">) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Reports</h1>
        <p className="text-sm text-slate-600">Computed live from the database (UTC days). Export any report as CSV or JSON.</p>
      </div>
      <Suspense fallback={<Skeleton className="h-[32rem]" />}>
        <ReportView searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

async function ReportView({ searchParams }: { searchParams: PageProps<"/admin/reports">["searchParams"] }) {
  await requireStaffPage("/admin/reports");
  const sp = await searchParams;
  const type: ReportType = (REPORT_TYPES as readonly string[]).includes(one(sp.type)) ? (one(sp.type) as ReportType) : "daily_rebuttal_trend";

  const supabase = await createClient();
  const now = await requestNow();
  const period = resolvePeriod(type, now.toISOString().slice(0, 10), one(sp.from) || undefined, one(sp.to) || undefined);
  const report = await buildReport(supabase, type, period, now.toISOString());
  const exportHref = (format: "csv" | "json") => `/api/admin/reports/${type}?from=${period.from}&to=${period.to}&format=${format}`;

  return (
    <div className="space-y-6">
      <nav aria-label="Report type" className="flex flex-wrap gap-2">
        {REPORT_TYPES.map((t) => (
          <Link key={t} href={`/admin/reports?type=${t}`} aria-current={t === type ? "page" : undefined} className={cx("rounded-full px-3 py-1.5 text-xs font-semibold ring-1", t === type ? "bg-brand-900 text-white ring-brand-900" : "bg-white ring-slate-300 hover:bg-slate-50")}>
            {REPORT_META[t].title.replace(/ Report$/, "")}
          </Link>
        ))}
      </nav>

      <Card className="flex flex-wrap items-end justify-between gap-4 p-5">
        <div>
          <h2 className="text-lg font-bold">{report.title}</h2>
          <p className="text-sm text-slate-600">{report.description}</p>
          <p className="mt-1 text-xs text-slate-500">{period.from} → {period.to} (UTC) · generated {formatDateTime(report.generatedAt)}</p>
        </div>
        <form key={`${type}${period.from}${period.to}`} action="/admin/reports" method="get" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="type" value={type} />
          <label className="text-xs font-medium">From<Input type="date" name="from" defaultValue={period.from} className="mt-1" /></label>
          <label className="text-xs font-medium">To<Input type="date" name="to" defaultValue={period.to} className="mt-1" /></label>
          <Button type="submit" variant="secondary">Apply</Button>
          {/* Plain anchors: file downloads from a route handler, not client navigation. */}
          <a className={buttonClass("primary")} href={exportHref("csv")} download>Export CSV</a>
          <a className={buttonClass("secondary")} href={exportHref("json")} target="_blank" rel="noopener">JSON</a>
        </form>
      </Card>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {report.metrics.map((m) => <StatCard key={m.label} label={m.label} value={m.value} hint={m.hint} />)}
      </section>

      {report.tables.map((t) => (
        <Card key={t.title} className="overflow-x-auto p-0">
          <h3 className="px-5 pt-4 font-bold">{t.title}</h3>
          {t.rows.length === 0 ? (
            <p className="px-5 py-4 text-sm text-slate-500">No data in this period.</p>
          ) : (
            <table className="mt-2 w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>{t.columns.map((c) => <th key={c} className="px-5 py-2 whitespace-nowrap">{c}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {t.rows.map((r, i) => (
                  <tr key={i}>{r.map((v, j) => <td key={j} className={cx("px-5 py-2", typeof v === "number" && "tabular-nums")}>{typeof v === "string" && /^https?:\/\//.test(v) ? <a className="text-brand-700 hover:underline" href={v} target="_blank" rel="noopener noreferrer">link ↗</a> : v}</td>)}</tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      ))}

      {report.notes.map((n) => <Alert key={n} tone={n.startsWith("⚠") ? "warning" : "info"}>{n}</Alert>)}
    </div>
  );
}
