import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { NARRATIVE_CATEGORIES } from "@/lib/constants/categories";
import { AFRICAN_REGIONS, AFRICAN_REGION_LABELS, CONTENT_LANGUAGE_LABELS, countryName } from "@/lib/constants/geo";
import { FEEDBACK_CATEGORY_LABELS, INQUIRY_CATEGORY_LABELS } from "@/lib/constants/forms";
import {
  ESCALATION_STATUS_LABELS,
  FACT_VERDICT_LABELS,
  FEEDBACK_STATUS_LABELS,
  HITL_STATUS_LABELS,
  PUBLICATION_STATUS_LABELS,
} from "@/lib/constants/statuses";
import { publicEnv, serverEnv } from "@/lib/env";
import type { Database, FactVerdict } from "@/types/database";

import { REPORT_META, type Period, type Report, type ReportTable, type ReportType } from "./types";

type DB = SupabaseClient<Database>;

/** Supabase Free tier storage quota used for capacity warnings (verify current limits). */
const FREE_TIER_STORAGE_BYTES = 1024 ** 3;
const ROW_LIMIT = 5000;

// ---------------------------------------------------------------------------
// Period helpers (pure; `today` is passed in, so no clock reads happen here)
// ---------------------------------------------------------------------------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function shiftDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Validates from/to (inclusive, UTC) or falls back to the report's default window ending `today`. */
export function resolvePeriod(type: ReportType, today: string, from?: string, to?: string): Period {
  const end = to && DATE_RE.test(to) ? to : today;
  const start = from && DATE_RE.test(from) ? from : shiftDays(end, -(REPORT_META[type].defaultDays - 1));
  return start <= end ? { from: start, to: end } : { from: end, to: start };
}

const bounds = (p: Period) => ({ gte: `${p.from}T00:00:00Z`, lt: `${shiftDays(p.to, 1)}T00:00:00Z` });

// ---------------------------------------------------------------------------
// Small aggregation helpers
// ---------------------------------------------------------------------------

function countBy<T>(rows: T[], key: (r: T) => string | null | undefined): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) {
    const k = key(r) ?? "—";
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

function table(title: string, columns: string[], map: Map<string, number>, label: (k: string) => string = (k) => k): ReportTable {
  return { title, columns, rows: [...map.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => [label(k), v]) };
}

// Pan-African breakdowns (migration 008). "—" = unspecified.
const regionLabel = (k: string) => (k === "—" ? "Unspecified" : (AFRICAN_REGION_LABELS[k as keyof typeof AFRICAN_REGION_LABELS] ?? k));
const countryLabel = (k: string) => (k === "—" ? "Unspecified" : (countryName(k) ?? k));
const languageLabel = (k: string) => (k === "—" ? "Unspecified" : (CONTENT_LANGUAGE_LABELS[k as keyof typeof CONTENT_LANGUAGE_LABELS] ?? k));
const top10 = (t: ReportTable): ReportTable => ({ ...t, rows: t.rows.slice(0, 10) });
const UTC_NOTE = "Periods are UTC days. Cases carry their country's timezone; convert when reading local-time patterns (Africa spans UTC−1 to UTC+4).";

function hoursBetween(a: string, b: string): number {
  return (new Date(b).getTime() - new Date(a).getTime()) / 3_600_000;
}

function stats(values: number[]): { avg: string; median: string; p90: string } {
  if (values.length === 0) return { avg: "—", median: "—", p90: "—" };
  const s = [...values].sort((x, y) => x - y);
  const pick = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))];
  const fmt = (h: number) => (h < 1 ? `${Math.round(h * 60)} min` : `${h.toFixed(1)} h`);
  return { avg: fmt(s.reduce((a, b) => a + b, 0) / s.length), median: fmt(pick(0.5)), p90: fmt(pick(0.9)) };
}

const mb = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`;
const pct = (n: number, d: number) => (d === 0 ? "—" : `${Math.round((n / d) * 100)}%`);

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

async function dailyRebuttalTrend(db: DB, p: Period): Promise<Omit<Report, "type" | "title" | "description" | "period" | "generatedAt">> {
  const r = bounds(p);
  const [cases, assessments, decisions, published, xPosts] = await Promise.all([
    db.from("cases").select("id, category, urgency, status, trigger_source, resolved_x_post_id, region, country_code, language_code").gte("created_at", r.gte).lt("created_at", r.lt).limit(ROW_LIMIT),
    db.from("fact_check_assessments").select("verdict").gte("created_at", r.gte).lt("created_at", r.lt).limit(ROW_LIMIT),
    db.from("rebuttal_drafts").select("hitl_status").gte("decided_at", r.gte).lt("decided_at", r.lt).limit(ROW_LIMIT),
    db.from("cases").select("id", { count: "exact", head: true }).gte("published_at", r.gte).lt("published_at", r.lt),
    db.from("x_posts").select("cluster_key").not("cluster_key", "is", null).gte("captured_at", r.gte).lt("captured_at", r.lt).limit(ROW_LIMIT),
  ]);
  const c = cases.data ?? [];
  const d = decisions.data ?? [];
  const approved = d.filter((x) => x.hitl_status === "approved" || x.hitl_status === "edited_and_approved").length;
  const clusters = countBy(xPosts.data ?? [], (x) => x.cluster_key);

  return {
    metrics: [
      { label: "Triggers received", value: c.length },
      { label: "Website / X monitor", value: `${c.filter((x) => x.trigger_source === "website_trigger").length} / ${c.filter((x) => x.trigger_source === "x_monitor").length}` },
      { label: "Target posts resolved", value: c.filter((x) => x.resolved_x_post_id).length, hint: "of cases triggered in period" },
      { label: "Fact-checks completed", value: (assessments.data ?? []).length },
      { label: "Drafts approved", value: approved },
      { label: "Quote posts published", value: published.count ?? 0 },
      { label: "Rejected", value: d.filter((x) => x.hitl_status === "rejected").length },
      { label: "High / critical triggers", value: c.filter((x) => x.urgency === "high" || x.urgency === "critical").length },
    ],
    tables: [
      table("Triggers by category", ["Category", "Cases"], countBy(c, (x) => x.category), (k) => NARRATIVE_CATEGORIES.find((n) => n.slug === k)?.label ?? k),
      table("Triggers by region", ["Region", "Cases"], countBy(c, (x) => x.region), regionLabel),
      top10(table("Triggers by country (top 10)", ["Country", "Cases"], countBy(c, (x) => x.country_code), countryLabel)),
      table("Triggers by language", ["Language", "Cases"], countBy(c, (x) => x.language_code), languageLabel),
      table("Verdicts issued", ["Verdict", "Assessments"], countBy(assessments.data ?? [], (x) => x.verdict), (k) => FACT_VERDICT_LABELS[k as FactVerdict] ?? k),
      { ...table("Top trending clusters (X monitor)", ["Cluster", "Posts captured"], clusters), rows: table("", [], clusters).rows.slice(0, 10) },
    ],
    notes: [UTC_NOTE],
  };
}

async function weeklyNarrativeCategory(db: DB, p: Period) {
  const r = bounds(p);
  const { data: cases } = await db
    .from("cases")
    .select("id, category, status, urgency, region, language_code")
    .gte("created_at", r.gte)
    .lt("created_at", r.lt)
    .limit(ROW_LIMIT);
  const c = cases ?? [];
  const ids = c.map((x) => x.id);
  const { data: assessments } = ids.length
    ? await db.from("fact_check_assessments").select("case_id, verdict").eq("is_current", true).in("case_id", ids.slice(0, 1000))
    : { data: [] };
  const verdictByCase = new Map((assessments ?? []).map((a) => [a.case_id, a.verdict]));

  const rows = NARRATIVE_CATEGORIES.map(({ slug, label }) => {
    const inCat = c.filter((x) => x.category === slug);
    const v = (verdict: FactVerdict) => inCat.filter((x) => verdictByCase.get(x.id) === verdict).length;
    return [
      label,
      slug,
      inCat.length,
      inCat.filter((x) => x.status === "quote_post_published").length,
      inCat.filter((x) => x.status === "rejected_no_rebuttal").length,
      inCat.filter((x) => !["quote_post_published", "rejected_no_rebuttal"].includes(x.status)).length,
      inCat.filter((x) => x.urgency === "high" || x.urgency === "critical").length,
      v("false"),
      v("misleading"),
      v("out_of_context"),
      v("unverified"),
      v("true_nuanced"),
    ];
  });
  const top = [...rows].sort((a, b) => Number(b[2]) - Number(a[2]))[0];

  return {
    metrics: [
      { label: "Cases in period", value: c.length },
      { label: "Most active category", value: top && Number(top[2]) > 0 ? String(top[0]) : "—" },
      { label: "Published", value: c.filter((x) => x.status === "quote_post_published").length },
      { label: "Still open", value: c.filter((x) => !["quote_post_published", "rejected_no_rebuttal"].includes(x.status)).length },
    ],
    tables: [
      {
        title: "Category breakdown",
        columns: ["Category", "Slug", "Triggered", "Published", "Rejected", "Open", "High/critical", "False", "Misleading", "Out of context", "Unverified", "True/nuanced"],
        rows,
      },
      {
        title: "Region × category",
        columns: ["Region", ...NARRATIVE_CATEGORIES.map((n) => n.label), "Total"],
        rows: [...AFRICAN_REGIONS.map((x) => x.slug as string), "—"]
          .map((reg) => {
            const inReg = c.filter((x) => (x.region ?? "—") === reg);
            return [regionLabel(reg), ...NARRATIVE_CATEGORIES.map((n) => inReg.filter((x) => x.category === n.slug).length), inReg.length];
          })
          .filter((row) => Number(row[row.length - 1]) > 0),
      },
      {
        title: "Language breakdown",
        columns: ["Language", "Triggered", "Published", "High/critical"],
        rows: [...countBy(c, (x) => x.language_code).entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([k, n]) => {
            const inLang = c.filter((x) => (x.language_code ?? "—") === k);
            return [languageLabel(k), n, inLang.filter((x) => x.status === "quote_post_published").length, inLang.filter((x) => x.urgency === "high" || x.urgency === "critical").length];
          }),
      },
    ],
    notes: [UTC_NOTE],
  };
}

async function mediaArchiveStorage(db: DB, p: Period) {
  const r = bounds(p);
  const { data } = await db
    .from("media_assets")
    .select("bucket, kind, role, size_bytes, duration_seconds, extraction_status, verification_status, created_at")
    .limit(ROW_LIMIT);
  const m = data ?? [];
  const total = m.reduce((s, x) => s + x.size_bytes, 0);
  const recent = m.filter((x) => x.created_at >= r.gte && x.created_at < r.lt);
  const maxVideo = publicEnv.maxVideoSeconds;
  const maxBytes = publicEnv.maxUploadBytes;
  const bytesBy = (key: (x: (typeof m)[number]) => string) => {
    const acc = new Map<string, { n: number; b: number }>();
    for (const x of m) {
      const k = key(x);
      const cur = acc.get(k) ?? { n: 0, b: 0 };
      acc.set(k, { n: cur.n + 1, b: cur.b + x.size_bytes });
    }
    return [...acc.entries()].sort((a, b) => b[1].b - a[1].b).map(([k, v]) => [k, v.n, mb(v.b)]);
  };

  return {
    metrics: [
      { label: "Registered files (all time)", value: m.length },
      { label: "Storage used", value: mb(total), hint: `${pct(total, FREE_TIER_STORAGE_BYTES)} of 1 GB free tier` },
      { label: "New files in period", value: recent.length, hint: mb(recent.reduce((s, x) => s + x.size_bytes, 0)) },
      { label: "Videos", value: m.filter((x) => x.kind === "video").length },
      { label: `Videos over ${maxVideo}s cap`, value: m.filter((x) => x.kind === "video" && (x.duration_seconds ?? 0) > maxVideo).length },
      { label: "Files ≥ 90% of size cap", value: m.filter((x) => x.size_bytes >= maxBytes * 0.9).length, hint: `cap ${mb(maxBytes)}` },
      { label: "Avg file size", value: m.length ? mb(total / m.length) : "—" },
      { label: "Pending extraction", value: m.filter((x) => x.extraction_status === "pending" || x.extraction_status === "processing").length },
    ],
    tables: [
      { title: "By media kind", columns: ["Kind", "Files", "Size"], rows: bytesBy((x) => x.kind) },
      { title: "By bucket / role", columns: ["Bucket · role", "Files", "Size"], rows: bytesBy((x) => `${x.bucket} · ${x.role}`) },
      table("Extraction status", ["Status", "Files"], countBy(m, (x) => x.extraction_status)),
      table("Verification status", ["Status", "Files"], countBy(m, (x) => x.verification_status)),
    ],
    notes: [
      "Counts registered media_assets rows. Orphaned uploads (abandoned forms) also use Storage but are not listed here; check the Supabase dashboard for the authoritative bucket size.",
      total >= FREE_TIER_STORAGE_BYTES * 0.8 ? "⚠ Storage is above 80% of the free-tier quota." : "",
    ].filter(Boolean),
  };
}

async function hitlTurnaround(db: DB, p: Period) {
  const r = bounds(p);
  const [{ data: decided }, { count: backlog }] = await Promise.all([
    db
      .from("rebuttal_drafts")
      .select("id, hitl_status, created_at, decided_at, reviewer_id, author_kind, parent_draft_id")
      .neq("hitl_status", "pending_review")
      .gte("decided_at", r.gte)
      .lt("decided_at", r.lt)
      .limit(ROW_LIMIT),
    db.from("cases").select("id", { count: "exact", head: true }).eq("status", "awaiting_human_approval"),
  ]);
  const d = decided ?? [];
  // Edited versions are created at decision time: measure from their parent (AI) draft instead.
  const parentIds = [...new Set(d.map((x) => x.parent_draft_id).filter((v): v is string => Boolean(v)))];
  const { data: parents } = parentIds.length
    ? await db.from("rebuttal_drafts").select("id, created_at").in("id", parentIds)
    : { data: [] };
  const parentCreated = new Map((parents ?? []).map((x) => [x.id, x.created_at]));
  const tat = (x: (typeof d)[number]) =>
    x.decided_at ? hoursBetween((x.parent_draft_id && parentCreated.get(x.parent_draft_id)) || x.created_at, x.decided_at) : 0;

  const reviewerIds = [...new Set(d.map((x) => x.reviewer_id).filter((v): v is string => Boolean(v)))];
  const { data: people } = reviewerIds.length ? await db.from("profiles").select("id, display_name").in("id", reviewerIds) : { data: [] };
  const name = new Map((people ?? []).map((x) => [x.id, x.display_name ?? x.id.slice(0, 8)]));
  const all = stats(d.map(tat));
  const approvedish = d.filter((x) => x.hitl_status === "approved" || x.hitl_status === "edited_and_approved");

  return {
    metrics: [
      { label: "Decisions", value: d.length },
      { label: "Approved (as drafted)", value: d.filter((x) => x.hitl_status === "approved").length },
      { label: "Edited & approved", value: d.filter((x) => x.hitl_status === "edited_and_approved").length, hint: `edit rate ${pct(d.filter((x) => x.hitl_status === "edited_and_approved").length, approvedish.length)}` },
      { label: "Rejected / needs evidence", value: `${d.filter((x) => x.hitl_status === "rejected").length} / ${d.filter((x) => x.hitl_status === "needs_more_evidence").length}` },
      { label: "Median turnaround", value: all.median, hint: `avg ${all.avg} · p90 ${all.p90}` },
      { label: "Awaiting approval now", value: backlog ?? 0 },
    ],
    tables: [
      table("Decisions by outcome", ["Outcome", "Drafts"], countBy(d, (x) => x.hitl_status), (k) => HITL_STATUS_LABELS[k as keyof typeof HITL_STATUS_LABELS] ?? k),
      {
        title: "By reviewer",
        columns: ["Reviewer", "Decisions", "Approved", "Edited", "Rejected", "Needs evidence", "Median turnaround"],
        rows: reviewerIds.map((id) => {
          const mine = d.filter((x) => x.reviewer_id === id);
          return [
            name.get(id) ?? id.slice(0, 8),
            mine.length,
            mine.filter((x) => x.hitl_status === "approved").length,
            mine.filter((x) => x.hitl_status === "edited_and_approved").length,
            mine.filter((x) => x.hitl_status === "rejected").length,
            mine.filter((x) => x.hitl_status === "needs_more_evidence").length,
            stats(mine.map(tat)).median,
          ];
        }),
      },
    ],
    notes: ["Turnaround = AI draft creation → reviewer decision (edited versions are measured from their parent draft)."],
  };
}

async function xPublicationOutreach(db: DB, p: Period) {
  const r = bounds(p);
  const [{ data: pubs }, { data: logs }, { data: targets }] = await Promise.all([
    db
      .from("rebuttal_drafts")
      .select("case_id, publication_status, fallback_mode, published_x_post_id, published_thread_ids, published_url, published_at, quoted_post_id, updated_at")
      .not("publication_status", "is", null)
      .gte("updated_at", r.gte)
      .lt("updated_at", r.lt)
      .limit(ROW_LIMIT),
    db
      .from("audit_workflow_logs")
      .select("x_api_endpoint, x_api_calls, x_api_cost_usd, status, created_at")
      .gt("x_api_calls", 0)
      .gte("created_at", r.gte)
      .lt("created_at", r.lt)
      .limit(ROW_LIMIT),
    db.from("x_posts").select("x_post_id, author_handle, metrics").eq("rebuttal_published", true).limit(200),
  ]);
  const d = pubs ?? [];
  const posted = d.filter((x) => x.publication_status === "posted_quote_post" || x.publication_status === "partially_posted_thread");
  const l = logs ?? [];
  const calls = l.reduce((s, x) => s + x.x_api_calls, 0);
  const cost = l.reduce((s, x) => s + Number(x.x_api_cost_usd ?? 0), 0);

  const perDay = countBy(posted.filter((x) => x.published_at), (x) => x.published_at!.slice(0, 10));
  const peak = Math.max(0, ...perDay.values());
  const budget = serverEnv().xBudget.maxPostsPerDay;

  const byEndpoint = new Map<string, { calls: number; cost: number; failed: number }>();
  for (const x of l) {
    const k = x.x_api_endpoint ?? "unknown";
    const cur = byEndpoint.get(k) ?? { calls: 0, cost: 0, failed: 0 };
    byEndpoint.set(k, { calls: cur.calls + x.x_api_calls, cost: cur.cost + Number(x.x_api_cost_usd ?? 0), failed: cur.failed + (x.status === "failed" ? 1 : 0) });
  }

  const caseIds = [...new Set(posted.map((x) => x.case_id))];
  const { data: refs } = caseIds.length ? await db.from("cases").select("id, case_ref").in("id", caseIds) : { data: [] };
  const refOf = new Map((refs ?? []).map((x) => [x.id, x.case_ref]));
  const metric = (m: unknown, k: string) => (m && typeof m === "object" && k in m ? Number((m as Record<string, unknown>)[k]) || 0 : 0);

  return {
    metrics: [
      { label: "Quote posts published", value: d.filter((x) => x.publication_status === "posted_quote_post").length },
      { label: "Partially posted threads", value: d.filter((x) => x.publication_status === "partially_posted_thread").length },
      { label: "Failed / quote-restricted", value: d.filter((x) => x.publication_status === "failed_quote_restricted").length },
      { label: "Queued / uploading", value: d.filter((x) => x.publication_status === "queued" || x.publication_status === "uploading_media").length },
      { label: "Fallbacks approved", value: d.filter((x) => x.fallback_mode !== "none").length },
      { label: "Thread replies posted", value: posted.reduce((s, x) => s + x.published_thread_ids.length, 0) },
      { label: "X API calls", value: calls, hint: `est. $${cost.toFixed(2)}` },
      { label: "Peak posts / day", value: peak, hint: `budget ${budget}/day` },
    ],
    tables: [
      table("Publication status", ["Status", "Drafts"], countBy(d, (x) => x.publication_status), (k) => PUBLICATION_STATUS_LABELS[k as keyof typeof PUBLICATION_STATUS_LABELS] ?? k),
      {
        title: "X API usage by endpoint",
        columns: ["Endpoint", "Calls", "Est. cost (USD)", "Failed steps"],
        rows: [...byEndpoint.entries()].map(([k, v]) => [k, v.calls, v.cost.toFixed(4), v.failed]),
      },
      {
        title: "Published rebuttals",
        columns: ["Case", "Quoted post", "Rebuttal post", "Threads", "Published (UTC)", "URL"],
        rows: posted.map((x) => [refOf.get(x.case_id) ?? x.case_id.slice(0, 8), x.quoted_post_id ?? "—", x.published_x_post_id ?? "—", x.published_thread_ids.length, x.published_at?.slice(0, 16).replace("T", " ") ?? "—", x.published_url ?? ""]),
      },
      {
        title: "Reach of rebutted target posts (last captured metrics)",
        columns: ["Target post", "Author", "Views", "Likes", "Reposts", "Replies", "Quotes"],
        rows: (targets ?? []).map((t) => [t.x_post_id, t.author_handle ? `@${t.author_handle}` : "—", metric(t.metrics, "impression_count"), metric(t.metrics, "like_count"), metric(t.metrics, "repost_count"), metric(t.metrics, "reply_count"), metric(t.metrics, "quote_count")]),
      },
    ],
    notes: [
      "X API usage/cost comes from n8n workflow.log entries (x_api_calls, x_api_cost_usd); costs are estimates.",
      peak > budget ? `⚠ Peak day exceeded the X_MAX_POSTS_PER_DAY budget (${budget}).` : "",
    ].filter(Boolean),
  };
}

async function feedbackEscalation(db: DB, p: Period) {
  const r = bounds(p);
  const [{ data: fb }, { data: esc }, { data: inq }, { count: openEsc }] = await Promise.all([
    db.from("public_feedback").select("category, status, rating, created_at, resolved_at").gte("created_at", r.gte).lt("created_at", r.lt).limit(ROW_LIMIT),
    db.from("escalations").select("priority, status, created_at, resolved_at, city, region, country_code").gte("created_at", r.gte).lt("created_at", r.lt).limit(ROW_LIMIT),
    db.from("inquiries").select("category, status").gte("created_at", r.gte).lt("created_at", r.lt).limit(ROW_LIMIT),
    db.from("escalations").select("id", { count: "exact", head: true }).in("status", ["open", "triaging", "in_progress"]),
  ]);
  const f = fb ?? [];
  const e = esc ?? [];
  const ratings = f.map((x) => x.rating).filter((v): v is number => typeof v === "number");
  const escRes = stats(e.filter((x) => x.resolved_at).map((x) => hoursBetween(x.created_at, x.resolved_at!)));
  const fbRes = stats(f.filter((x) => x.resolved_at).map((x) => hoursBetween(x.created_at, x.resolved_at!)));

  return {
    metrics: [
      { label: "Feedback received", value: f.length },
      { label: "Corrections requested", value: f.filter((x) => x.category === "correction_request").length },
      { label: "Avg rating", value: ratings.length ? (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(1) : "—", hint: `${ratings.length} ratings` },
      { label: "Feedback median resolution", value: fbRes.median },
      { label: "Escalations received", value: e.length, hint: `${e.filter((x) => x.priority === "critical").length} critical` },
      { label: "Escalations open (all time)", value: openEsc ?? 0 },
      { label: "Escalation median resolution", value: escRes.median, hint: `p90 ${escRes.p90}` },
      { label: "Enquiries", value: (inq ?? []).length },
    ],
    tables: [
      table("Feedback by category", ["Category", "Items"], countBy(f, (x) => x.category), (k) => FEEDBACK_CATEGORY_LABELS[k as keyof typeof FEEDBACK_CATEGORY_LABELS] ?? k),
      table("Feedback by status", ["Status", "Items"], countBy(f, (x) => x.status), (k) => FEEDBACK_STATUS_LABELS[k as keyof typeof FEEDBACK_STATUS_LABELS] ?? k),
      table("Escalations by priority", ["Priority", "Escalations"], countBy(e, (x) => x.priority)),
      table("Escalations by status", ["Status", "Escalations"], countBy(e, (x) => x.status), (k) => ESCALATION_STATUS_LABELS[k as keyof typeof ESCALATION_STATUS_LABELS] ?? k),
      table("Escalations by region", ["Region", "Escalations"], countBy(e, (x) => x.region), regionLabel),
      top10(table("Escalations by country (top 10)", ["Country", "Escalations"], countBy(e, (x) => x.country_code), countryLabel)),
      { ...table("Escalations by city", ["City", "Escalations"], countBy(e, (x) => x.city)), rows: table("", [], countBy(e, (x) => x.city)).rows.slice(0, 10) },
      table("Enquiries by topic", ["Topic", "Enquiries"], countBy(inq ?? [], (x) => x.category), (k) => INQUIRY_CATEGORY_LABELS[k as keyof typeof INQUIRY_CATEGORY_LABELS] ?? k),
    ],
    notes: [],
  };
}

const BUILDERS: Record<ReportType, (db: DB, p: Period) => Promise<Pick<Report, "metrics" | "tables" | "notes">>> = {
  daily_rebuttal_trend: dailyRebuttalTrend,
  weekly_narrative_category: weeklyNarrativeCategory,
  media_archive_storage: mediaArchiveStorage,
  hitl_approval_turnaround: hitlTurnaround,
  x_publication_outreach: xPublicationOutreach,
  feedback_escalation: feedbackEscalation,
};

/**
 * Builds a report with the caller's (staff) RLS client. `generatedAt` is
 * supplied by the caller after the request is established, so nothing here
 * reads the clock during prerendering.
 */
export async function buildReport(db: DB, type: ReportType, period: Period, generatedAt: string): Promise<Report> {
  const body = await BUILDERS[type](db, period);
  return { type, ...REPORT_META[type], period, generatedAt, ...body };
}

/** RFC 4180 CSV: metrics block, then each table separated by a blank line. */
export function reportToCsv(report: Report): string {
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines: string[] = [
    esc(report.title),
    `Period,${report.period.from},${report.period.to}`,
    `Generated (UTC),${esc(report.generatedAt)}`,
    "",
    "Metric,Value,Note",
    ...report.metrics.map((m) => [m.label, m.value, m.hint ?? ""].map(esc).join(",")),
  ];
  for (const t of report.tables) {
    lines.push("", esc(t.title), t.columns.map(esc).join(","), ...t.rows.map((r) => r.map(esc).join(",")));
  }
  if (report.notes.length) lines.push("", "Notes", ...report.notes.map(esc));
  return lines.join("\r\n");
}
