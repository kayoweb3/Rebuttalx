import "server-only";

import { connection } from "next/server";

import { createPublicClient } from "@/lib/supabase/public";
import type { AfricanRegion, CaseRow, CaseStatus, ContentLanguage, FactCheckAssessmentRow, Json, MediaAssetRow, NarrativeCategory, XPostRow } from "@/types/database";

const SIGNED_URL_TTL_SECONDS = 3600;
export const TRACKER_PAGE_SIZE = 12;

/** Columns safe for public display (no submitted_by / execution ids). */
const BASE_CASE_COLUMNS =
  "id, case_ref, category, status, urgency, claim_summary, counterproof_text, counterproof_sources, target_post_url, target_post_id, target_author_handle, resolved_x_post_id, quoted_post_id, published_quote_post_id, published_quote_post_url, published_at, created_at";
const PUBLIC_CASE_COLUMNS = `${BASE_CASE_COLUMNS}, region, country_code, language_code, location_label` as const;

/** Postgres "undefined column": migration 008 not applied yet. */
export const isMissingColumn = (error: { code?: string; message?: string } | null) =>
  !!error && (error.code === "42703" || /column .* does not exist/i.test(error.message ?? ""));
const NO_GEO = { region: null, country_code: null, language_code: null, location_label: null } as const;

type PublicCaseBase = Pick<
  CaseRow,
  | "id"
  | "case_ref"
  | "category"
  | "status"
  | "urgency"
  | "claim_summary"
  | "counterproof_text"
  | "counterproof_sources"
  | "target_post_url"
  | "target_post_id"
  | "target_author_handle"
  | "resolved_x_post_id"
  | "quoted_post_id"
  | "published_quote_post_id"
  | "published_quote_post_url"
  | "published_at"
  | "created_at"
  | "region"
  | "country_code"
  | "language_code"
  | "location_label"
>;

export type PublicMedia = Pick<
  MediaAssetRow,
  "id" | "role" | "kind" | "mime_type" | "alt_text" | "original_filename"
> & { url: string | null };

export type PublicAssessment = Pick<
  FactCheckAssessmentRow,
  "verdict" | "confidence" | "evidence_summary" | "citations" | "extracted_claim"
>;

export type PublicXPost = Pick<XPostRow, "x_post_id" | "author_handle" | "post_text" | "source_url">;

export type SourceLink = { url: string; title?: string; note?: string };

export type PublicCase = PublicCaseBase & {
  sources: SourceLink[];
  media: PublicMedia[];
  assessment: PublicAssessment | null;
  quotedPost: PublicXPost | null;
};

export type TrackerFilters = {
  q?: string;
  category?: NarrativeCategory;
  status?: CaseStatus;
  region?: AfricanRegion;
  country?: string;
  language?: ContentLanguage;
  from?: string; // YYYY-MM-DD
  to?: string; // YYYY-MM-DD
  page: number;
};

function toSources(value: Json): SourceLink[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (item && typeof item === "object" && !Array.isArray(item) && typeof item.url === "string") {
      return [
        {
          url: item.url,
          title: typeof item.title === "string" ? item.title : undefined,
          note: typeof item.note === "string" ? item.note : undefined,
        },
      ];
    }
    return [];
  });
}

/** Strips characters that would break a PostgREST `or()` filter. */
function sanitizeSearch(q: string): string {
  return q.replace(/[,()%*\\:"']/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

/** Loads media (with signed URLs), current assessments and quoted posts for cases. */
async function hydrate(cases: PublicCaseBase[]): Promise<PublicCase[]> {
  if (cases.length === 0) return [];
  const supabase = createPublicClient();
  const ids = cases.map((c) => c.id);
  const xPostIds = cases.map((c) => c.resolved_x_post_id).filter((v): v is string => Boolean(v));

  const [mediaRes, assessRes, postsRes] = await Promise.all([
    supabase
      .from("media_assets")
      .select("id, case_id, role, kind, mime_type, alt_text, original_filename, storage_path, bucket")
      .in("case_id", ids)
      .in("role", ["false_claim_capture", "counterproof_evidence"])
      .order("created_at", { ascending: true }),
    supabase
      .from("fact_check_assessments")
      .select("case_id, verdict, confidence, evidence_summary, citations, extracted_claim")
      .in("case_id", ids)
      .eq("is_current", true),
    xPostIds.length
      ? supabase.from("x_posts").select("id, x_post_id, author_handle, post_text, source_url").in("id", xPostIds)
      : Promise.resolve({ data: [] as Pick<XPostRow, "id" | "x_post_id" | "author_handle" | "post_text" | "source_url">[] }),
  ]);

  const mediaRows = mediaRes.data ?? [];
  const evidencePaths = mediaRows.filter((m) => m.bucket === "evidence-media").map((m) => m.storage_path);
  const signed = new Map<string, string>();
  if (evidencePaths.length) {
    const { data } = await supabase.storage
      .from("evidence-media")
      .createSignedUrls(evidencePaths, SIGNED_URL_TTL_SECONDS);
    for (const entry of data ?? []) {
      if (entry.path && entry.signedUrl) signed.set(entry.path, entry.signedUrl);
    }
  }

  const assessments = new Map((assessRes.data ?? []).map((a) => [a.case_id, a]));
  const posts = new Map((postsRes.data ?? []).map((p) => [p.id, p]));

  return cases.map((c) => {
    const a = assessments.get(c.id);
    const p = c.resolved_x_post_id ? posts.get(c.resolved_x_post_id) : undefined;
    return {
      ...c,
      sources: toSources(c.counterproof_sources),
      media: mediaRows
        .filter((m) => m.case_id === c.id)
        .map((m) => ({
          id: m.id,
          role: m.role,
          kind: m.kind,
          mime_type: m.mime_type,
          alt_text: m.alt_text,
          original_filename: m.original_filename,
          url: signed.get(m.storage_path) ?? null,
        })),
      assessment: a
        ? {
            verdict: a.verdict,
            confidence: a.confidence,
            evidence_summary: a.evidence_summary,
            citations: a.citations,
            extracted_claim: a.extracted_claim,
          }
        : null,
      quotedPost: p
        ? { x_post_id: p.x_post_id, author_handle: p.author_handle, post_text: p.post_text, source_url: p.source_url }
        : null,
    };
  });
}

export async function listPublicCases(
  filters: TrackerFilters,
): Promise<{ cases: PublicCase[]; total: number; error: string | null }> {
  await connection(); // always request-time: never bake case data into the static shell
  const supabase = createPublicClient();
  const fromIdx = (filters.page - 1) * TRACKER_PAGE_SIZE;

  let query = supabase
    .from("cases")
    .select(PUBLIC_CASE_COLUMNS, { count: "exact" })
    .order("created_at", { ascending: false })
    .range(fromIdx, fromIdx + TRACKER_PAGE_SIZE - 1);

  if (filters.category) query = query.eq("category", filters.category);
  if (filters.status) query = query.eq("status", filters.status);
  if (filters.region) query = query.eq("region", filters.region);
  if (filters.country) query = query.eq("country_code", filters.country);
  if (filters.language) query = query.eq("language_code", filters.language);
  if (filters.from) query = query.gte("created_at", `${filters.from}T00:00:00Z`);
  if (filters.to) query = query.lte("created_at", `${filters.to}T23:59:59.999Z`);
  const q = filters.q ? sanitizeSearch(filters.q) : "";
  if (q) query = query.or(`claim_summary.ilike.*${q}*,case_ref.ilike.*${q}*`);

  const { data, count, error } = await query;
  if (isMissingColumn(error)) {
    // Civic access must not break on a deploy-order slip: serve the archive
    // without geo columns/filters until migration 008 is applied.
    console.error("[tracker] geo columns missing (apply migration 008); serving without geo filters");
    let legacy = supabase.from("cases").select(BASE_CASE_COLUMNS, { count: "exact" }).order("created_at", { ascending: false }).range(fromIdx, fromIdx + TRACKER_PAGE_SIZE - 1);
    if (filters.category) legacy = legacy.eq("category", filters.category);
    if (filters.status) legacy = legacy.eq("status", filters.status);
    if (filters.from) legacy = legacy.gte("created_at", `${filters.from}T00:00:00Z`);
    if (filters.to) legacy = legacy.lte("created_at", `${filters.to}T23:59:59.999Z`);
    if (q) legacy = legacy.or(`claim_summary.ilike.*${q}*,case_ref.ilike.*${q}*`);
    const r = await legacy;
    if (r.error) return { cases: [], total: 0, error: r.error.message };
    return { cases: await hydrate((r.data ?? []).map((row) => ({ ...row, ...NO_GEO }))), total: r.count ?? 0, error: null };
  }
  if (error) return { cases: [], total: 0, error: error.message };
  return { cases: await hydrate(data ?? []), total: count ?? 0, error: null };
}

/** Recently rebutted / publicly tracked narratives for the homepage. */
export async function listFeaturedCases(limit = 4): Promise<PublicCase[]> {
  await connection();
  const client = createPublicClient();
  const { data, error } = await client
    .from("cases")
    .select(PUBLIC_CASE_COLUMNS)
    .order("published_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(limit);
  if (isMissingColumn(error)) {
    const r = await client.from("cases").select(BASE_CASE_COLUMNS).order("published_at", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }).limit(limit);
    return hydrate((r.data ?? []).map((row) => ({ ...row, ...NO_GEO })));
  }
  return hydrate(data ?? []);
}

/** Open, high-harm narratives (public ones only) for the homepage alert strip. */
export async function listUrgentAlerts(limit = 3) {
  await connection();
  const { data } = await createPublicClient()
    .from("cases")
    .select("id, case_ref, category, urgency, status, claim_summary, created_at")
    .in("urgency", ["high", "critical"])
    .not("status", "in", "(quote_post_published,rejected_no_rebuttal)")
    .order("urgency", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit);
  return data ?? [];
}
