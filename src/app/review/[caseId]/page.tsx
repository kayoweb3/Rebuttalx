import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { CaseStatusBadge, CategoryBadge, GeoTag, UrgencyBadge, VerdictBadge } from "@/components/badges";
import { JsonBlock } from "@/components/json-block";
import { Alert, Card, Container, Skeleton } from "@/components/ui";
import { requireStaffPage } from "@/lib/auth";
import { MEDIA_KIND_LABELS } from "@/lib/constants/forms";
import { FALLBACK_MODE_LABELS, HITL_STATUS_LABELS, PUBLICATION_STATUS_LABELS } from "@/lib/constants/statuses";
import { serverEnv } from "@/lib/env";
import { SUBMITTER_REVIEW_LABELS } from "@/lib/cases/submitter-review";
import { AFRICAN_REGION_LABELS, CONTENT_LANGUAGE_LABELS, countryName } from "@/lib/constants/geo";
import { formatDateTime, xPostUrl } from "@/lib/format";
import { getReviewPacket, type ReviewMedia } from "@/lib/review/queries";
import type { Json } from "@/types/database";

import { DecisionForm } from "./decision-form";

export const metadata: Metadata = { title: "Review case", robots: { index: false } };

export default function ReviewCasePage(props: PageProps<"/review/[caseId]">) {
  return (
    <Container className="py-8">
      <Link href="/review" className="text-sm font-semibold text-brand-700 hover:underline">← Review queue</Link>
      <Suspense fallback={<Skeleton className="mt-6 h-[40rem]" />}>
        <Packet params={props.params} />
      </Suspense>
    </Container>
  );
}

const asStrings = (v: Json): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

function asCandidates(v: Json): { x_post_id: string; score?: number; reason?: string }[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((c) =>
    c && typeof c === "object" && !Array.isArray(c) && typeof c.x_post_id === "string"
      ? [{ x_post_id: c.x_post_id, score: typeof c.score === "number" ? c.score : undefined, reason: typeof c.reason === "string" ? c.reason : undefined }]
      : [],
  );
}

function sourcesOf(v: Json): { url: string; title?: string; note?: string }[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((s) =>
    s && typeof s === "object" && !Array.isArray(s) && typeof s.url === "string"
      ? [{ url: s.url, title: typeof s.title === "string" ? s.title : undefined, note: typeof s.note === "string" ? s.note : undefined }]
      : [],
  );
}

function bytes(n: number) {
  return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
}

function MediaPanel({ m }: { m: ReviewMedia }) {
  return (
    <div className="space-y-2 rounded-lg p-3 ring-1 ring-slate-200">
      {m.url && m.mime_type.startsWith("image/") && (
        <a href={m.url} target="_blank" rel="noopener noreferrer" className="relative block aspect-video overflow-hidden rounded bg-slate-100">
          <Image src={m.url} alt={m.alt_text ?? "Evidence"} fill unoptimized className="object-contain" sizes="(min-width: 1024px) 40vw, 100vw" />
        </a>
      )}
      {m.url && m.mime_type.startsWith("video/") && (
        <video controls preload="metadata" className="aspect-video w-full rounded bg-black">
          <source src={m.url} type={m.mime_type === "video/quicktime" ? "video/mp4" : m.mime_type} />
        </video>
      )}
      {m.url && !m.mime_type.startsWith("image/") && !m.mime_type.startsWith("video/") && (
        <a href={m.url} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-brand-700 hover:underline">Open {m.original_filename ?? "document"} ↗</a>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        <dt className="text-slate-500">Role / kind</dt><dd>{m.role.replace(/_/g, " ")} · {MEDIA_KIND_LABELS[m.kind]}</dd>
        <dt className="text-slate-500">File</dt><dd className="truncate">{m.original_filename ?? "—"} · {m.mime_type} · {bytes(m.size_bytes)}</dd>
        {(m.width || m.duration_seconds) && (
          <><dt className="text-slate-500">Dimensions</dt><dd>{m.width && m.height ? `${m.width}×${m.height}` : ""}{m.duration_seconds ? ` · ${m.duration_seconds}s` : ""}</dd></>
        )}
        <dt className="text-slate-500">SHA-256</dt><dd className="truncate font-mono" title={m.sha256 ?? ""}>{m.sha256 ?? "—"}</dd>
        <dt className="text-slate-500">pHash</dt><dd className="font-mono">{m.phash ?? "—"}</dd>
        <dt className="text-slate-500">Extraction</dt><dd>{m.extraction_status} · verification: {m.verification_status.replace(/_/g, " ")}</dd>
      </dl>
      {m.ocr_text && (
        <details open><summary className="cursor-pointer text-xs font-semibold">OCR text</summary><p className="mt-1 text-xs whitespace-pre-wrap text-slate-700">{m.ocr_text}</p></details>
      )}
      {m.transcript && (
        <details><summary className="cursor-pointer text-xs font-semibold">Transcript</summary><p className="mt-1 text-xs whitespace-pre-wrap text-slate-700">{m.transcript}</p></details>
      )}
      <JsonBlock label="Extracted X clues" value={m.extracted_x_clues} />
      <JsonBlock label="Video frame notes" value={m.frame_notes} />
      <JsonBlock label="Manipulation flags" value={m.manipulation_flags} />
    </div>
  );
}

async function Packet({ params }: { params: PageProps<"/review/[caseId]">["params"] }) {
  const { caseId } = await params;
  await requireStaffPage(`/review/${caseId}`);
  if (!/^[0-9a-f-]{36}$/i.test(caseId)) notFound();
  const packet = await getReviewPacket(caseId);
  if (!packet) notFound();

  const { caseRow: c, media, xPost, assessments, drafts, logs, people } = packet;
  const latest = drafts[0] ?? null;
  const assessment = assessments.find((a) => a.is_current) ?? assessments[0] ?? null;
  const captures = media.filter((m) => m.role === "false_claim_capture");
  const counter = media.filter((m) => m.role === "counterproof_evidence");
  const decidable = latest && latest.hitl_status === "pending_review" && c.status === "awaiting_human_approval";
  const targetId = latest?.quoted_post_id ?? c.quoted_post_id ?? xPost?.x_post_id ?? c.target_post_id;

  return (
    <div className="mt-4 space-y-6">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 font-mono text-2xl font-bold">{c.case_ref}</h1>
        <CaseStatusBadge status={c.status} />
        <CategoryBadge category={c.category} />
        <UrgencyBadge urgency={c.urgency} />
        {c.urgency_score !== null && <span className="text-xs text-slate-500">score {c.urgency_score}/100</span>}
        {(c.country_code || c.region || c.location_label) && (
          <GeoTag>
            {[c.location_label, countryName(c.country_code), c.region ? AFRICAN_REGION_LABELS[c.region] : null].filter(Boolean).join(" · ")}
            {c.timezone && <span className="font-mono font-normal opacity-80"> · {c.timezone}</span>}
          </GeoTag>
        )}
        {c.language_code && <GeoTag lang={c.language_code}>Post language: {CONTENT_LANGUAGE_LABELS[c.language_code]}</GeoTag>}
        <span className="ml-auto text-xs text-slate-500">Triggered {formatDateTime(c.created_at)} via {c.trigger_source.replace("_", " ")}</span>
      </header>

      <div className="grid gap-6 xl:grid-cols-[1fr_1fr_1.1fr]">
        {/* Column 1: claim + visual proof */}
        <Card className="space-y-4 p-5">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Alleged claim & visual proof</h2>
          <p className="text-sm font-medium">{c.claim_summary}</p>
          {captures.length === 0 && <p className="text-sm text-slate-500">No capture uploaded.</p>}
          {captures.map((m) => <MediaPanel key={m.id} m={m} />)}
        </Card>

        {/* Column 2: target post + counterproof + assessment */}
        <div className="space-y-6">
          <Card className="space-y-2 p-5">
            <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Target X post</h2>
            {targetId ? (
              <a className="font-mono text-sm text-brand-700 hover:underline" href={xPost?.source_url ?? xPostUrl(targetId, xPost?.author_handle ?? c.target_author_handle)} target="_blank" rel="noopener noreferrer">
                {targetId} ↗
              </a>
            ) : (
              <Alert tone="warning">No target resolved yet. Confirm one in the decision panel or use the standalone fallback.</Alert>
            )}
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-slate-500">Author</dt><dd>{xPost?.author_handle ?? c.target_author_handle ? `@${xPost?.author_handle ?? c.target_author_handle}` : "—"}</dd>
              <dt className="text-slate-500">Resolution</dt><dd>{c.resolution_method?.replace(/_/g, " ") ?? "pending"}</dd>
              <dt className="text-slate-500">Submitted URL</dt><dd className="truncate">{c.target_post_url ?? "—"}</dd>
              {xPost && (<><dt className="text-slate-500">Flags</dt><dd>{xPost.is_quote_restricted ? "⚠ quote-restricted " : ""}{xPost.is_deleted ? "⚠ deleted" : ""}{!xPost.is_quote_restricted && !xPost.is_deleted ? "none" : ""}</dd></>)}
            </dl>
            {xPost?.post_text && <blockquote className="border-l-2 border-slate-300 pl-3 text-sm text-slate-700">{xPost.post_text}</blockquote>}
            <JsonBlock label="Resolution candidates" value={c.resolution_candidates} />
          </Card>

          <Card className="space-y-3 p-5">
            <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Submitter counterproof</h2>
            <p className="text-sm whitespace-pre-line">{c.counterproof_text ?? "—"}</p>
            <ul className="space-y-1 text-sm">
              {sourcesOf(c.counterproof_sources).map((s) => (
                <li key={s.url} className="truncate"><a className="text-brand-700 hover:underline" href={s.url} target="_blank" rel="noopener noreferrer">↗ {s.title ?? s.url}</a></li>
              ))}
            </ul>
            {counter.map((m) => <MediaPanel key={m.id} m={m} />)}
          </Card>

          <Card className="space-y-2 p-5">
            <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Fact-check assessment</h2>
            {assessment ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <VerdictBadge verdict={assessment.verdict} />
                  {assessment.confidence !== null && <span className="text-sm font-semibold">{Math.round(assessment.confidence * 100)}% confidence</span>}
                  {assessment.evidence_gap && <span className="text-xs font-semibold text-caution-ink">⚠ evidence gap</span>}
                  <span className="text-xs text-slate-500">v{assessment.version} · {assessment.generated_by}{assessment.model ? ` · ${assessment.model}` : ""}</span>
                </div>
                <p className="text-sm"><span className="font-semibold">Claim:</span> {assessment.extracted_claim}</p>
                {assessment.counterproof_evaluation && <p className="text-sm"><span className="font-semibold">Counterproof check:</span> {assessment.counterproof_evaluation}</p>}
                {assessment.evidence_summary && <p className="text-sm text-slate-700">{assessment.evidence_summary}</p>}
                <JsonBlock label="Citations" value={assessment.citations} />
              </>
            ) : (
              <p className="text-sm text-slate-500">No assessment yet.</p>
            )}
          </Card>
        </div>

        {/* Column 3: decision */}
        <Card className="p-5">
          <h2 className="mb-4 text-sm font-bold uppercase tracking-wide text-slate-500">Decision</h2>
          {!latest && c.status === "awaiting_human_approval" && (
            <Alert tone="info" title="AI recommends no rebuttal">
              The fact-check produced no draft. If you agree, confirm <strong>Rejected / No Rebuttal</strong> for this case in{" "}
              <Link className="font-semibold underline" href="/admin/triage?tab=cases">Admin → Triage</Link>.
            </Alert>
          )}
          {!latest && c.status !== "awaiting_human_approval" && <p className="text-sm text-slate-500">No draft has been generated for this case yet.</p>}
          {c.submitter_review_status && c.submitter_review_status !== "not_requested" && (
            <div
              className={`mb-4 space-y-1 rounded-lg p-3 text-sm ring-1 ${c.submitter_review_status === "changes_requested" ? "bg-caution/10 text-ink ring-caution/30" : c.submitter_review_status === "confirmed" ? "bg-verified/10 text-ink ring-verified/30" : "bg-canvas text-ink ring-line"}`}
            >
              <p className="font-semibold">
                {SUBMITTER_REVIEW_LABELS[c.submitter_review_status]}
                {c.submitter_reviewed_at && <span className="font-normal text-slate-600"> · {formatDateTime(c.submitter_reviewed_at)}</span>}
              </p>
              {c.submitter_reviewed_draft_id && latest && c.submitter_reviewed_draft_id !== latest.id && (
                <p className="text-xs">They reviewed an earlier draft version, not v{latest.version}.</p>
              )}
              {c.submitter_notes && <blockquote className="whitespace-pre-line rounded bg-white/70 p-2 text-xs">“{c.submitter_notes}”</blockquote>}
              <p className="text-xs text-slate-600">Context only: the submitter can&apos;t approve or block publication. Your decision is final.</p>
            </div>
          )}
          {latest?.language_code && latest.language_code !== "en" && (
            <div className="mb-4 space-y-2 rounded-lg bg-caution/10 p-3 text-sm text-ink ring-1 ring-caution/30">
              <p className="font-semibold">Draft language: {CONTENT_LANGUAGE_LABELS[latest.language_code]}</p>
              {latest.translation_note ? (
                <>
                  <p className="text-xs">English translation for review (AI-generated, not published):</p>
                  <blockquote className="whitespace-pre-line rounded bg-white/70 p-2 text-xs">{latest.translation_note}</blockquote>
                </>
              ) : (
                <p className="text-xs">No English translation attached. Have a reviewer who reads this language check the wording before approving.</p>
              )}
            </div>
          )}
          {latest && decidable && (
            <DecisionForm
              caseId={c.id}
              draft={{
                id: latest.id,
                version: latest.version,
                main_text: latest.main_text,
                thread_replies: asStrings(latest.thread_replies),
                attached_media_ids: latest.attached_media_ids,
                quoted_post_id: latest.quoted_post_id,
                fallback_mode: latest.fallback_mode,
                archive_media_id: latest.archive_media_id,
              }}
              candidates={asCandidates(c.resolution_candidates)}
              mediaOptions={media
                .filter((m) => m.bucket === "evidence-media")
                .map((m) => ({ id: m.id, role: m.role, label: `${MEDIA_KIND_LABELS[m.kind]}: ${m.original_filename ?? m.id.slice(0, 8)}` }))}
              postMaxChars={serverEnv().xBudget.postMaxChars}
            />
          )}
          {latest && !decidable && (
            <div className="space-y-3 text-sm">
              <p>
                Latest draft v{latest.version} is <strong>{HITL_STATUS_LABELS[latest.hitl_status]}</strong>
                {latest.reviewer_id ? ` by ${people[latest.reviewer_id] ?? "a reviewer"}` : ""}
                {latest.decided_at ? ` on ${formatDateTime(latest.decided_at)}` : ""}.
              </p>
              {latest.hitl_status === "pending_review" && (
                <Alert tone="info">The case is “{c.status.replace(/_/g, " ")}”, so decisions open once it reaches Awaiting Human Approval.</Alert>
              )}
              <blockquote className="rounded-lg bg-slate-50 p-3 whitespace-pre-line ring-1 ring-slate-200">{latest.main_text}</blockquote>
              {asStrings(latest.thread_replies).map((t, i) => <blockquote key={i} className="ml-4 rounded-lg bg-slate-50 p-3 ring-1 ring-slate-200">{t}</blockquote>)}
              {latest.publication_status && <p>Publication: <strong>{PUBLICATION_STATUS_LABELS[latest.publication_status]}</strong>{latest.published_url && <> · <a className="text-brand-700 hover:underline" href={latest.published_url} target="_blank" rel="noopener noreferrer">view ↗</a></>}</p>}
              <p className="text-slate-600">Fallback: {FALLBACK_MODE_LABELS[latest.fallback_mode]}</p>
              {latest.reviewer_notes && <p className="text-slate-600">Notes: {latest.reviewer_notes}</p>}
              <JsonBlock label="Publish error" value={latest.publish_error} />
            </div>
          )}
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Draft revision history</h2>
          <ol className="mt-3 space-y-3">
            {drafts.map((d) => (
              <li key={d.id} className="rounded-lg p-3 text-sm ring-1 ring-slate-200">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-semibold text-ink">v{d.version}</span>
                  <span>{d.author_kind === "human" ? "human edit" : "AI draft"}</span>
                  <span>· {HITL_STATUS_LABELS[d.hitl_status]}</span>
                  {d.reviewer_id && <span>· {people[d.reviewer_id] ?? "reviewer"}</span>}
                  <span className="ml-auto">{formatDateTime(d.decided_at ?? d.created_at)}</span>
                </div>
                <p className="mt-1 line-clamp-3 whitespace-pre-line">{d.main_text}</p>
                {d.quoted_post_id && <p className="mt-1 font-mono text-xs text-slate-500">quotes {d.quoted_post_id}</p>}
              </li>
            ))}
            {drafts.length === 0 && <li className="text-sm text-slate-500">No drafts yet.</li>}
          </ol>
        </Card>
        <Card className="p-5">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Audit & workflow log</h2>
          <ol className="mt-3 max-h-[28rem] space-y-2 overflow-auto text-xs">
            {logs.map((l) => (
              <li key={l.id} className="flex gap-2">
                <span className={l.status === "failed" ? "text-danger-ink" : l.status === "skipped" ? "text-caution-ink" : "text-verified-ink"}>●</span>
                <span className="font-mono">{l.action}</span>
                <span className="text-slate-500">{l.actor_id ? people[l.actor_id] ?? l.actor_kind : l.actor_kind}</span>
                {l.error_message && <span className="truncate text-danger-ink" title={l.error_message}>{l.error_message}</span>}
                <span className="ml-auto shrink-0 text-slate-400">{formatDateTime(l.created_at)}</span>
              </li>
            ))}
            {logs.length === 0 && <li className="text-slate-500">No log entries.</li>}
          </ol>
        </Card>
      </div>
    </div>
  );
}
