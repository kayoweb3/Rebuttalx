"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";

import { Alert, Button, Field, Input, Select, Textarea, cx } from "@/components/ui";
import { FALLBACK_MODES, FALLBACK_MODE_LABELS } from "@/lib/constants/statuses";
import type { Decision, ReviewDecisionResult } from "@/lib/review/schemas";
import type { FallbackMode } from "@/types/database";

import { decideDraft } from "../actions";

export type MediaOption = { id: string; label: string; role: string };

type Props = {
  caseId: string;
  draft: {
    id: string;
    version: number;
    main_text: string;
    thread_replies: string[];
    attached_media_ids: string[];
    quoted_post_id: string | null;
    fallback_mode: FallbackMode;
    archive_media_id: string | null;
  };
  candidates: { x_post_id: string; score?: number; reason?: string }[];
  mediaOptions: MediaOption[];
  postMaxChars: number;
};

function Counter({ text, max }: { text: string; max: number }) {
  const over = text.length > max;
  return <span className={cx("text-xs tabular-nums", over ? "font-semibold text-danger-ink" : "text-slate-500")}>{text.length}/{max}</span>;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

export function DecisionForm({ caseId, draft, candidates, mediaOptions, postMaxChars }: Props) {
  const router = useRouter();
  const [mainText, setMainText] = useState(draft.main_text);
  const [thread, setThread] = useState<string[]>(draft.thread_replies);
  const [attached, setAttached] = useState<string[]>(draft.attached_media_ids);
  const [quotedId, setQuotedId] = useState(draft.quoted_post_id ?? "");
  const [overrideUrl, setOverrideUrl] = useState("");
  const [fallback, setFallback] = useState<FallbackMode>(draft.fallback_mode);
  const [archiveId, setArchiveId] = useState(draft.archive_media_id ?? "");
  const [notes, setNotes] = useState("");
  const [result, setResult] = useState<ReviewDecisionResult | null>(null);
  const [pending, startTransition] = useTransition();

  const changed = useMemo(
    () =>
      mainText.trim() !== draft.main_text ||
      !same(thread.map((t) => t.trim()), draft.thread_replies) ||
      !same([...attached].sort(), [...draft.attached_media_ids].sort()) ||
      Boolean(overrideUrl.trim()) ||
      (quotedId.trim() || null) !== draft.quoted_post_id,
    [mainText, thread, attached, overrideUrl, quotedId, draft],
  );

  const fieldErrors = result && !result.ok ? result.fieldErrors ?? {} : {};
  const captureOptions = mediaOptions.filter((m) => m.role === "false_claim_capture");
  const counterOptions = mediaOptions.filter((m) => m.role === "counterproof_evidence");

  function submit(decision: Decision) {
    if (decision === "rejected" && !window.confirm("Reject this case? No rebuttal will be published.")) return;
    setResult(null);
    startTransition(async () => {
      const res = await decideDraft({
        case_id: caseId,
        draft_id: draft.id,
        decision,
        main_text: mainText,
        thread_replies: thread.map((t) => t.trim()).filter(Boolean),
        attached_media_ids: attached,
        quoted_post_id: quotedId,
        target_override_url: overrideUrl,
        fallback_mode: fallback,
        archive_media_id: archiveId || null,
        reviewer_notes: notes,
      });
      setResult(res);
      if (res.ok) router.refresh();
    });
  }

  if (result?.ok) {
    return (
      <Alert tone={result.dispatch === "failed" ? "warning" : "success"} title="Decision recorded">
        <p>{result.message}</p>
        <Button className="mt-3" size="sm" variant="secondary" onClick={() => router.push("/review")}>Back to queue</Button>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      {result && !result.ok && <Alert tone="error">{result.error}</Alert>}

      <section className="space-y-3">
        <h3 className="text-sm font-bold uppercase tracking-wide text-slate-500">Target X post</h3>
        <Field label="Quoted post ID" htmlFor="quoted_post_id" error={fieldErrors.quoted_post_id} hint="Confirm the post the rebuttal will quote. Changing it creates a new draft version.">
          <Input id="quoted_post_id" inputMode="numeric" value={quotedId} onChange={(e) => setQuotedId(e.target.value)} placeholder="1867000000000000000" />
        </Field>
        {candidates.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <span className="text-xs text-slate-500">Pipeline candidates:</span>
            {candidates.map((c) => (
              <button
                key={c.x_post_id}
                type="button"
                onClick={() => setQuotedId(c.x_post_id)}
                title={c.reason}
                className={cx("rounded-full px-2.5 py-0.5 font-mono text-xs ring-1", quotedId === c.x_post_id ? "bg-brand-600 text-white ring-brand-600" : "bg-white ring-slate-300 hover:bg-slate-50")}
              >
                {c.x_post_id}{typeof c.score === "number" ? ` · ${Math.round(c.score * 100)}%` : ""}
              </button>
            ))}
          </div>
        )}
        <Field label="…or override with a post URL" htmlFor="target_override_url" error={fieldErrors.target_override_url}>
          <Input id="target_override_url" type="url" value={overrideUrl} onChange={(e) => setOverrideUrl(e.target.value)} placeholder="https://x.com/user/status/…" />
        </Field>
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-bold uppercase tracking-wide text-slate-500">Quote-post rebuttal (v{draft.version})</h3>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="main_text" className="text-sm font-medium">Main quote post</label>
            <Counter text={mainText} max={postMaxChars} />
          </div>
          <Textarea id="main_text" rows={5} value={mainText} onChange={(e) => setMainText(e.target.value)} aria-invalid={Boolean(fieldErrors.main_text)} />
          {fieldErrors.main_text && <p className="text-xs font-medium text-danger-ink">{fieldErrors.main_text[0]}</p>}
        </div>
        {thread.map((t, i) => (
          <div key={i} className="space-y-1.5 border-l-2 border-slate-200 pl-3">
            <div className="flex items-center justify-between">
              <label htmlFor={`thread-${i}`} className="text-sm font-medium">Thread reply {i + 1}</label>
              <div className="flex items-center gap-3">
                <Counter text={t} max={postMaxChars} />
                <button type="button" className="text-xs font-semibold text-slate-600 hover:underline" onClick={() => setThread((x) => x.filter((_, j) => j !== i))}>Remove</button>
              </div>
            </div>
            <Textarea id={`thread-${i}`} rows={3} value={t} onChange={(e) => setThread((x) => x.map((v, j) => (j === i ? e.target.value : v)))} />
          </div>
        ))}
        {fieldErrors.thread_replies && <p className="text-xs font-medium text-danger-ink">{fieldErrors.thread_replies[0]}</p>}
        {thread.length < 5 && (
          <Button type="button" variant="secondary" size="sm" onClick={() => setThread((x) => [...x, ""])}>+ Add thread reply</Button>
        )}
      </section>

      {counterOptions.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-bold uppercase tracking-wide text-slate-500">Attach counterproof media (max 4)</h3>
          {counterOptions.map((m) => (
            <label key={m.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4"
                checked={attached.includes(m.id)}
                disabled={!attached.includes(m.id) && attached.length >= 4}
                onChange={(e) => setAttached((a) => (e.target.checked ? [...a, m.id] : a.filter((x) => x !== m.id)))}
              />
              {m.label}
            </label>
          ))}
        </section>
      )}

      <section className="space-y-3">
        <h3 className="text-sm font-bold uppercase tracking-wide text-slate-500">If quoting is restricted or the post is deleted</h3>
        <Select value={fallback} onChange={(e) => setFallback(e.target.value as FallbackMode)} aria-label="Fallback mode">
          {FALLBACK_MODES.map((f) => <option key={f} value={f}>{FALLBACK_MODE_LABELS[f]}</option>)}
        </Select>
        {fallback === "standalone_with_archive" && (
          <Field label="Archived capture to reference" htmlFor="archive_media_id" required error={fieldErrors.archive_media_id}>
            <Select id="archive_media_id" value={archiveId} onChange={(e) => setArchiveId(e.target.value)}>
              <option value="">Choose a capture…</option>
              {captureOptions.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </Select>
          </Field>
        )}
      </section>

      <Field label="Reviewer notes" htmlFor="reviewer_notes" error={fieldErrors.reviewer_notes} hint="Required for Reject and Needs More Evidence. Shared with the pipeline for submitter notifications.">
        <Textarea id="reviewer_notes" rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>

      <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-4">
        <Button disabled={pending || changed} onClick={() => submit("approved")} title={changed ? "You made edits: use Edit & Approve" : undefined}>
          Approve
        </Button>
        <Button variant="signal" disabled={pending || !changed} onClick={() => submit("edited_and_approved")} title={!changed ? "Make an edit first" : undefined}>
          Edit &amp; Approve
        </Button>
        <Button variant="secondary" disabled={pending} onClick={() => submit("needs_more_evidence")}>Needs More Evidence</Button>
        <Button variant="ghost" className="text-danger-ink" disabled={pending} onClick={() => submit("rejected")}>Reject</Button>
        {pending && <span className="self-center text-sm text-slate-600" aria-live="polite">Saving decision…</span>}
      </div>
      <p className="text-xs text-slate-500">
        {changed ? "Edits detected: approving will save a new human-authored version." : "No edits: Approve publishes this version as drafted."}
      </p>
    </div>
  );
}
