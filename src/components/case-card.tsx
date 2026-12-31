import Image from "next/image";
import Link from "next/link";

import type { PublicCase, PublicMedia } from "@/lib/cases/public";
import { MEDIA_KIND_LABELS } from "@/lib/constants/forms";
import { formatDate, formatDateTime, xPostUrl } from "@/lib/format";
import type { Json } from "@/types/database";

import { AFRICAN_REGION_LABELS, CONTENT_LANGUAGE_LABELS, countryName } from "@/lib/constants/geo";

import { CaseStatusBadge, CategoryBadge, GeoTag, UrgencyBadge, VerdictBadge } from "./badges";

function MediaPreview({ media, large }: { media: PublicMedia; large?: boolean }) {
  const label = media.alt_text ?? `${MEDIA_KIND_LABELS[media.kind]} submitted as evidence`;
  if (!media.url) {
    return <div className="grid aspect-video place-items-center rounded-lg bg-slate-100 text-xs text-slate-500">Preview unavailable</div>;
  }
  if (media.mime_type.startsWith("image/")) {
    return (
      <a href={media.url} target="_blank" rel="noopener noreferrer" className={`relative block overflow-hidden rounded-lg bg-slate-100 ring-1 ring-slate-200 ${large ? "aspect-video" : "aspect-square"}`}>
        {/* Signed, expiring Storage URL: serve directly instead of through the image optimizer. */}
        <Image src={media.url} alt={label} fill unoptimized className="object-contain" sizes={large ? "(min-width: 1024px) 33vw, 100vw" : "96px"} />
      </a>
    );
  }
  if (media.mime_type.startsWith("video/")) {
    return (
      <video controls preload="metadata" className="aspect-video w-full rounded-lg bg-black" aria-label={label}>
        <source src={media.url} type={media.mime_type === "video/quicktime" ? "video/mp4" : media.mime_type} />
      </video>
    );
  }
  return (
    <a href={media.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-lg bg-slate-50 p-3 text-sm font-medium text-brand-700 ring-1 ring-slate-200 hover:underline">
      📄 {media.original_filename ?? MEDIA_KIND_LABELS[media.kind]}
    </a>
  );
}

function citationList(value: Json): { url: string | null; title: string }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((c) =>
    c && typeof c === "object" && !Array.isArray(c) && typeof c.title === "string"
      ? [{ url: typeof c.url === "string" ? c.url : null, title: c.title }]
      : [],
  );
}

function Column({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0 space-y-3">
      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">{title}</h3>
      {children}
    </section>
  );
}

export function CaseCard({ item }: { item: PublicCase }) {
  const captures = item.media.filter((m) => m.role === "false_claim_capture");
  const counterMedia = item.media.filter((m) => m.role === "counterproof_evidence");
  const [primary, ...moreCaptures] = captures;
  const quotedId = item.quoted_post_id ?? item.quotedPost?.x_post_id ?? item.target_post_id;
  const quotedHandle = item.quotedPost?.author_handle ?? item.target_author_handle;
  const quotedUrl = item.quotedPost?.source_url ?? (quotedId ? xPostUrl(quotedId, quotedHandle) : item.target_post_url);
  const citations = item.assessment ? citationList(item.assessment.citations) : [];

  return (
    <article className="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200" aria-labelledby={`case-${item.id}`}>
      <header className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/60 px-5 py-3">
        <span id={`case-${item.id}`} className="font-mono text-sm font-bold">{item.case_ref}</span>
        <CaseStatusBadge status={item.status} />
        <CategoryBadge category={item.category} />
        <UrgencyBadge urgency={item.urgency} />
        {(item.country_code || item.region) && (
          <GeoTag>{[item.location_label, countryName(item.country_code) ?? (item.region ? AFRICAN_REGION_LABELS[item.region] : null)].filter(Boolean).join(" · ")}</GeoTag>
        )}
        {item.language_code && item.language_code !== "other" && <GeoTag lang={item.language_code}>{CONTENT_LANGUAGE_LABELS[item.language_code]}</GeoTag>}
        <time className="ml-auto text-xs text-slate-500" dateTime={item.created_at}>Reported {formatDate(item.created_at)}</time>
      </header>

      <div className="grid gap-6 p-5 lg:grid-cols-3">
        <Column title="Alleged claim">
          <p className="text-sm font-medium text-ink">{item.claim_summary}</p>
          {primary ? <MediaPreview media={primary} large /> : <p className="text-xs text-slate-500">Visual proof is shown once the case is verified.</p>}
          {moreCaptures.length > 0 && (
            <div className="grid grid-cols-4 gap-2">
              {moreCaptures.map((m) => <MediaPreview key={m.id} media={m} />)}
            </div>
          )}
        </Column>

        <Column title="Counterproof & verdict">
          {item.assessment ? (
            <div className="space-y-2">
              <VerdictBadge verdict={item.assessment.verdict} />
              {item.assessment.evidence_summary && <p className="text-sm text-slate-700">{item.assessment.evidence_summary}</p>}
            </div>
          ) : (
            <p className="text-xs font-medium text-slate-500">Fact-check in progress</p>
          )}
          {item.counterproof_text && (
            <blockquote className="border-l-2 border-brand-600 pl-3 text-sm whitespace-pre-line text-slate-700">{item.counterproof_text}</blockquote>
          )}
          {(citations.length > 0 || item.sources.length > 0) && (
            <ul className="space-y-1 text-sm">
              {[...citations, ...item.sources.map((s) => ({ url: s.url, title: s.title ?? s.url }))].slice(0, 6).map((s, i) => (
                <li key={`${s.title}-${i}`} className="truncate">
                  {s.url ? (
                    <a className="text-brand-700 hover:underline" href={s.url} target="_blank" rel="noopener noreferrer">↗ {s.title}</a>
                  ) : (
                    <span className="text-slate-600">{s.title}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {counterMedia.length > 0 && (
            <div className="grid grid-cols-4 gap-2">
              {counterMedia.map((m) => <MediaPreview key={m.id} media={m} />)}
            </div>
          )}
        </Column>

        <Column title="On X">
          <div className="rounded-lg bg-slate-50 p-3 ring-1 ring-slate-200">
            <p className="text-xs font-semibold text-slate-500">Quoted original post</p>
            {quotedId || quotedUrl ? (
              <>
                {item.quotedPost?.post_text && <p className="mt-1 line-clamp-4 text-sm text-slate-700">“{item.quotedPost.post_text}”</p>}
                <p className="mt-1 text-sm">
                  {quotedHandle && <span className="font-medium">@{quotedHandle} · </span>}
                  {quotedUrl ? (
                    <a className="text-brand-700 hover:underline" href={quotedUrl} target="_blank" rel="noopener noreferrer">
                      {quotedId ? `Post ${quotedId}` : "Open post"} ↗
                    </a>
                  ) : (
                    <span className="font-mono">{quotedId}</span>
                  )}
                </p>
              </>
            ) : (
              <p className="mt-1 text-sm text-slate-500">Being located from the submitted capture.</p>
            )}
          </div>
          <div className={`rounded-lg p-3 ring-1 ${item.published_quote_post_id ? "bg-verified/10 ring-verified/25" : "bg-white ring-slate-200"}`}>
            <p className="text-xs font-semibold text-slate-500">Published quote-post rebuttal</p>
            {item.published_quote_post_id ? (
              <>
                <a
                  className="mt-1 inline-block text-sm font-semibold text-verified-ink hover:underline"
                  href={item.published_quote_post_url ?? xPostUrl(item.published_quote_post_id)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View rebuttal on X ↗
                </a>
                <p className="font-mono text-xs text-slate-500">ID {item.published_quote_post_id}</p>
                <p className="text-xs text-slate-500">{formatDateTime(item.published_at)}</p>
              </>
            ) : (
              <p className="mt-1 text-sm text-slate-500">Not published yet. Every rebuttal needs human approval first.</p>
            )}
          </div>
        </Column>
      </div>

      <footer className="flex flex-wrap gap-4 border-t border-slate-100 px-5 py-3 text-sm">
        <Link className="font-semibold text-brand-700 hover:underline" href={`/feedback?case=${item.case_ref}&type=additional_evidence`}>
          + Submit additional evidence
        </Link>
        <Link className="text-slate-600 hover:underline" href={`/feedback?case=${item.case_ref}&type=correction_request`}>
          Request a follow-up review
        </Link>
        <Link className="text-slate-600 hover:underline" href={`/escalate`}>
          Escalate
        </Link>
      </footer>
    </article>
  );
}
