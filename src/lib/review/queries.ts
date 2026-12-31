import "server-only";

import { isMissingColumn } from "@/lib/cases/public";
import { createClient } from "@/lib/supabase/server";
import type { AfricanRegion, AuditWorkflowLog, Case, ContentLanguage, FactCheckAssessment, HarmLevel, HitlStatus, MediaAssetRow, NarrativeCategory, RebuttalDraft, XPost } from "@/types/database";

/**
 * Staff-only reads for /review. Every function runs with the caller's RLS
 * client; callers must already have passed requireStaffPage()/authorizeStaff(),
 * and RLS (is_staff) is the second line of defence.
 */

const QUEUE_SCAN_LIMIT = 300; // free-tier volumes; revisit with server-side "latest draft" view
const SIGNED_URL_TTL = 900;

export type QueueFilters = {
  hitl: HitlStatus;
  category?: NarrativeCategory;
  urgency?: HarmLevel;
  region?: AfricanRegion;
  country?: string;
  language?: ContentLanguage;
  q?: string;
};

export type QueueItem = {
  draft: Pick<RebuttalDraft, "id" | "case_id" | "version" | "hitl_status" | "created_at" | "decided_at" | "main_text" | "publication_status" | "author_kind">;
  case: Pick<Case, "id" | "case_ref" | "category" | "urgency" | "status" | "claim_summary" | "created_at" | "assigned_to" | "region" | "country_code" | "language_code" | "submitter_review_status">;
};

/** Latest draft version per case, filtered by HITL status (+ counts per status). */
export async function listReviewQueue(filters: QueueFilters): Promise<{
  items: QueueItem[];
  counts: Record<HitlStatus, number>;
  error: string | null;
}> {
  const supabase = await createClient();
  const counts: Record<HitlStatus, number> = {
    pending_review: 0,
    approved: 0,
    edited_and_approved: 0,
    rejected: 0,
    needs_more_evidence: 0,
  };

  const { data: drafts, error } = await supabase
    .from("rebuttal_drafts")
    .select("id, case_id, version, hitl_status, created_at, decided_at, main_text, publication_status, author_kind")
    .order("created_at", { ascending: false })
    .limit(QUEUE_SCAN_LIMIT);
  if (error) return { items: [], counts, error: error.message };

  const latest = new Map<string, QueueItem["draft"]>();
  for (const d of drafts ?? []) {
    const current = latest.get(d.case_id);
    if (!current || d.version > current.version) latest.set(d.case_id, d);
  }

  const caseIds = [...latest.keys()];
  if (caseIds.length === 0) return { items: [], counts, error: null };

  let { data: cases, error: caseError } = await supabase
    .from("cases")
    .select("id, case_ref, category, urgency, status, claim_summary, created_at, assigned_to, region, country_code, language_code, submitter_review_status")
    .in("id", caseIds);
  if (isMissingColumn(caseError)) {
    // Migration 008/009 not applied yet: keep the HITL queue working without those columns.
    const r = await supabase.from("cases").select("id, case_ref, category, urgency, status, claim_summary, created_at, assigned_to").in("id", caseIds);
    cases = (r.data ?? []).map((c) => ({ ...c, region: null, country_code: null, language_code: null, submitter_review_status: "not_requested" as const }));
    caseError = r.error;
  }
  if (caseError) return { items: [], counts, error: caseError.message };

  const q = filters.q?.trim().toLowerCase();
  const items: QueueItem[] = [];
  for (const c of cases ?? []) {
    const draft = latest.get(c.id);
    if (!draft) continue;
    if (filters.category && c.category !== filters.category) continue;
    if (filters.urgency && c.urgency !== filters.urgency) continue;
    if (filters.region && c.region !== filters.region) continue;
    if (filters.country && c.country_code !== filters.country) continue;
    if (filters.language && c.language_code !== filters.language) continue;
    if (q && !c.case_ref.toLowerCase().includes(q) && !c.claim_summary.toLowerCase().includes(q)) continue;
    counts[draft.hitl_status] += 1;
    if (draft.hitl_status === filters.hitl) items.push({ draft, case: c });
  }

  // Oldest pending first (FIFO), most recent decisions first otherwise; critical urgency floats up.
  const urgencyRank: Record<HarmLevel, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  items.sort((a, b) => {
    if (filters.hitl === "pending_review") {
      const u = urgencyRank[a.case.urgency] - urgencyRank[b.case.urgency];
      return u !== 0 ? u : a.draft.created_at.localeCompare(b.draft.created_at);
    }
    return (b.draft.decided_at ?? "").localeCompare(a.draft.decided_at ?? "");
  });

  return { items, counts, error: null };
}

export type ReviewMedia = MediaAssetRow & { url: string | null };

export type ReviewPacket = {
  caseRow: Case;
  media: ReviewMedia[];
  xPost: XPost | null;
  assessments: FactCheckAssessment[];
  drafts: RebuttalDraft[];
  logs: AuditWorkflowLog[];
  people: Record<string, string>;
};

export async function getReviewPacket(caseId: string): Promise<ReviewPacket | null> {
  const supabase = await createClient();
  const { data: caseRow } = await supabase.from("cases").select("*").eq("id", caseId).maybeSingle();
  if (!caseRow) return null;

  const [mediaRes, xPostRes, assessRes, draftsRes, logsRes] = await Promise.all([
    supabase.from("media_assets").select("*").eq("case_id", caseId).order("created_at", { ascending: true }),
    caseRow.resolved_x_post_id
      ? supabase.from("x_posts").select("*").eq("id", caseRow.resolved_x_post_id).maybeSingle()
      : Promise.resolve({ data: null }),
    supabase.from("fact_check_assessments").select("*").eq("case_id", caseId).order("version", { ascending: false }),
    supabase.from("rebuttal_drafts").select("*").eq("case_id", caseId).order("version", { ascending: false }),
    supabase.from("audit_workflow_logs").select("*").eq("case_id", caseId).order("created_at", { ascending: false }).limit(40),
  ]);

  const mediaRows = mediaRes.data ?? [];
  const signed = new Map<string, string>();
  for (const bucket of ["evidence-media", "fact-bank-assets"] as const) {
    const paths = mediaRows.filter((m) => m.bucket === bucket).map((m) => m.storage_path);
    if (paths.length === 0) continue;
    const { data } = await supabase.storage.from(bucket).createSignedUrls(paths, SIGNED_URL_TTL);
    for (const s of data ?? []) if (s.path && s.signedUrl) signed.set(`${bucket}/${s.path}`, s.signedUrl);
  }

  const drafts = draftsRes.data ?? [];
  const logs = logsRes.data ?? [];
  const personIds = [
    ...new Set(
      [...drafts.map((d) => d.reviewer_id), ...logs.map((l) => l.actor_id), caseRow.assigned_to].filter(
        (v): v is string => Boolean(v),
      ),
    ),
  ];
  const people: Record<string, string> = {};
  if (personIds.length) {
    const { data } = await supabase.from("profiles").select("id, display_name").in("id", personIds);
    for (const p of data ?? []) people[p.id] = p.display_name ?? `${p.id.slice(0, 8)}…`;
  }

  return {
    caseRow,
    media: mediaRows.map((m) => ({ ...m, url: signed.get(`${m.bucket}/${m.storage_path}`) ?? null })),
    xPost: xPostRes.data ?? null,
    assessments: assessRes.data ?? [],
    drafts,
    logs,
    people,
  };
}

/** Staff members for assignment dropdowns. */
export async function listStaff(): Promise<{ id: string; name: string; role: "reviewer" | "admin" }[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("profiles")
    .select("id, display_name, role")
    .in("role", ["reviewer", "admin"])
    .order("display_name");
  return (data ?? []).map((p) => ({
    id: p.id,
    name: p.display_name ?? `${p.id.slice(0, 8)}…`,
    role: p.role as "reviewer" | "admin",
  }));
}
