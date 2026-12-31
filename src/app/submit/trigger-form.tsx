"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";

import { EvidencePicker, placeholderMedia, useEvidenceUpload, type PickedFile } from "@/components/evidence-picker";
import { GeoFields } from "@/components/geo-fields";
import { CAPTCHA_ENABLED, captchaToken, Turnstile } from "@/components/turnstile";
import { Alert, Button, ButtonLink, Field, Input, Select, Textarea } from "@/components/ui";
import { NARRATIVE_CATEGORIES } from "@/lib/constants/categories";
import { HARM_LEVEL_LABELS, HARM_LEVELS, MAX_FILES } from "@/lib/constants/forms";
import {
  triggerRequestSchema,
  type TriggerRequest,
  type TriggerResponse,
} from "@/lib/validation/schemas";

type FieldErrors = Record<string, string[] | undefined>;
type SourceRow = { url: string; title: string; note: string };

const DISPATCH_NOTE: Record<"sent" | "skipped" | "failed", string> = {
  sent: "Automated analysis has started. Your evidence is being inspected now.",
  skipped: "Your case is queued. Automated analysis will start as soon as the pipeline picks it up.",
  failed: "Your case is saved, but the analysis pipeline didn't respond. Our team has been notified through the audit log and will process it.",
};

type FormProps = {
  userId: string;
  notifyOptIn: boolean;
  /** Video files left in this month's plan allowance; `null` = unlimited. Server re-checks. */
  videosRemaining: number | null;
};

export function TriggerFormContainer(props: FormProps) {
  const [instance, setInstance] = useState(0);
  return <TriggerForm key={instance} {...props} onReset={() => setInstance((n) => n + 1)} />;
}

function TriggerForm({ userId, notifyOptIn, videosRemaining, onReset }: FormProps & { onReset: () => void }) {
  const allowVideo = videosRemaining === null || videosRemaining > 0;
  const [caseId] = useState(() => crypto.randomUUID());
  const [proofFiles, setProofFiles] = useState<File[]>([]);
  const [supportFiles, setSupportFiles] = useState<File[]>([]);
  const [sources, setSources] = useState<SourceRow[]>([{ url: "", title: "", note: "" }]);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [captchaRound, setCaptchaRound] = useState(0);
  const [result, setResult] = useState<Extract<TriggerResponse, { ok: true }> | null>(null);
  const { uploadAll, progress } = useEvidenceUpload(userId);
  const router = useRouter();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const fd = new FormData(event.currentTarget);
    const text = (name: string) => String(fd.get(name) ?? "");

    const picked: PickedFile[] = [
      ...proofFiles.map((file) => ({ file, role: "false_claim_capture" as const })),
      ...supportFiles.map((file) => ({ file, role: "counterproof_evidence" as const })),
    ];

    const videoCount = picked.filter((p) => p.file.type.startsWith("video/")).length;
    if (videosRemaining !== null && videoCount > videosRemaining) {
      setFormError(`Your plan has ${videosRemaining} video upload${videosRemaining === 1 ? "" : "s"} left this month. Remove ${videoCount - videosRemaining} video file(s) or upgrade at /pricing.`);
      return;
    }

    const draft = {
      case_id: caseId,
      category: text("category"),
      urgency: text("urgency"),
      claim_summary: text("claim_summary"),
      counterproof_text: text("counterproof_text"),
      context_notes: text("context_notes"),
      sources: sources
        .filter((s) => s.url.trim())
        .map((s) => ({ url: s.url.trim(), title: s.title, note: s.note })),
      target_post_url: text("target_post_url"),
      target_post_id: text("target_post_id"),
      target_author_handle: text("target_author_handle"),
      notify_opt_in: fd.get("notify_opt_in") === "on",
      region: text("region"),
      country_code: text("country_code"),
      language_code: text("language_code"),
      location_label: text("location_label"),
    };

    // 1. Validate everything (with placeholder media) before spending bandwidth on uploads.
    const pre = triggerRequestSchema.safeParse({ ...draft, media: placeholderMedia(picked) });
    if (!pre.success) {
      setErrors(z.flattenError(pre.error).fieldErrors);
      setFormError("Please fix the highlighted fields.");
      return;
    }
    setErrors({});
    // Check the CAPTCHA before uploading, so a failed check never leaves orphan files.
    const token = captchaToken(fd);
    if (CAPTCHA_ENABLED && !token) {
      setFormError("Please complete the verification check above the submit button.");
      return;
    }

    setBusy(true);

    try {
      // 2. Upload directly to Supabase Storage (never through our server).
      const media = await uploadAll(picked, caseId);

      // 3. Create the case + media records and dispatch to n8n.
      const payload: TriggerRequest & { captcha_token?: string } = { ...pre.data, media, captcha_token: token };
      const res = await fetch("/api/rebuttals/trigger", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => null)) as TriggerResponse | null;

      if (!body) throw new Error("Unexpected server response. Please try again.");
      if (!body.ok) {
        if (res.status === 401) {
          router.push("/login?next=/submit");
          return;
        }
        setErrors(body.fieldErrors ?? {});
        setFormError(body.error);
        return;
      }
      setResult(body);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
      setCaptchaRound((n) => n + 1);
    }
  }

  if (result) {
    return (
      <div className="space-y-6">
        <Alert tone="success" title="Rebuttal triggered">
          <p>
            Your case reference is <strong className="font-mono">{result.case_ref}</strong>. Keep it for follow-ups.
          </p>
          <p className="mt-2">{DISPATCH_NOTE[result.dispatch]}</p>
        </Alert>
        <ol className="space-y-2 text-sm text-slate-700">
          <li>1. We analyse your media (OCR / video frames) and locate the original X post.</li>
          <li>2. We fact-check your counterproof against primary sources and our Verified Fact Bank.</li>
          <li>3. A human reviewer approves, edits or rejects the drafted rebuttal.</li>
          <li>4. Approved rebuttals are published as a quote post on X, and you&apos;ll see the link in your account.</li>
        </ol>
        <div className="flex flex-wrap gap-3">
          <ButtonLink href="/account">Track in my account</ButtonLink>
          <Button variant="secondary" type="button" onClick={onReset}>
            Submit another narrative
          </Button>
        </div>
      </div>
    );
  }

  const err = (key: keyof TriggerRequest | string) => errors[key]?.[0];

  return (
    <form onSubmit={handleSubmit} className="space-y-10" noValidate>
      {formError && <Alert tone="error">{formError}</Alert>}

      <Section step="1" title="Visual proof of the false X post or comment">
        <EvidencePicker
          role="false_claim_capture"
          label="Screenshot, picture or video"
          description="Capture the post clearly: handle, text and timestamp help us find the original. Videos up to 3 minutes."
          max={MAX_FILES.visualProof}
          files={proofFiles}
          onChange={setProofFiles}
          error={err("media")}
          required
          disabled={busy}
          allowVideo={allowVideo}
        />
      </Section>

      <Section step="2" title="Your counterproof">
        <Field label="Counterproof fact" htmlFor="counterproof_text" required error={err("counterproof_text")} hint="State the verifiable fact that disproves the claim. Be specific: who, what, when, source.">
          <Textarea id="counterproof_text" name="counterproof_text" rows={5} maxLength={4000} required />
        </Field>

        <div className="space-y-3">
          <p className="text-sm font-medium text-slate-800">
            Source links <span className="font-normal text-slate-500">(at least one link or a context note)</span>
          </p>
          {sources.map((row, i) => (
            <div key={i} className="grid gap-2 rounded-lg bg-slate-50 p-3 ring-1 ring-slate-200 sm:grid-cols-[2fr_1fr_auto]">
              <Input
                aria-label={`Source ${i + 1} URL`}
                placeholder="https://official-source.example/report"
                type="url"
                value={row.url}
                onChange={(e) => setSources((s) => s.map((r, j) => (j === i ? { ...r, url: e.target.value } : r)))}
              />
              <Input
                aria-label={`Source ${i + 1} title`}
                placeholder="Title (optional)"
                value={row.title}
                maxLength={300}
                onChange={(e) => setSources((s) => s.map((r, j) => (j === i ? { ...r, title: e.target.value } : r)))}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSources((s) => (s.length === 1 ? [{ url: "", title: "", note: "" }] : s.filter((_, j) => j !== i)))}
              >
                Remove
              </Button>
            </div>
          ))}
          {sources.length < 10 && (
            <Button type="button" variant="secondary" size="sm" onClick={() => setSources((s) => [...s, { url: "", title: "", note: "" }])}>
              + Add another source
            </Button>
          )}
          {err("sources") && <p className="text-xs font-medium text-danger-ink" role="alert">{err("sources")}</p>}
        </div>

        <Field label="Context notes" htmlFor="context_notes" error={err("context_notes")} hint="Anything that helps reviewers: page numbers, where the official statement was made, translation notes.">
          <Textarea id="context_notes" name="context_notes" rows={3} maxLength={900} />
        </Field>

        <EvidencePicker
          role="counterproof_evidence"
          label="Supporting counterproof files"
          description="Official documents, original photos or videos that support your counterproof."
          max={MAX_FILES.supporting}
          files={supportFiles}
          onChange={setSupportFiles}
          disabled={busy}
          allowVideo={allowVideo}
        />
      </Section>

      <Section step="3" title="Target X post">
        <p className="-mt-2 text-sm text-slate-600">
          Optional. If you leave these blank we extract the handle, text and timestamp from your capture to locate the post.
        </p>
        <Field label="X post link" htmlFor="target_post_url" error={err("target_post_url")}>
          <Input id="target_post_url" name="target_post_url" type="url" placeholder="https://x.com/username/status/1234567890" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="X post ID" htmlFor="target_post_id" error={err("target_post_id")}>
            <Input id="target_post_id" name="target_post_id" inputMode="numeric" placeholder="1867000000000000000" />
          </Field>
          <Field label="Author handle" htmlFor="target_author_handle" error={err("target_author_handle")}>
            <Input id="target_author_handle" name="target_author_handle" placeholder="@username" maxLength={16} />
          </Field>
        </div>
      </Section>

      <Section step="4" title="Classification & urgency">
        <Field label="What is the false narrative?" htmlFor="claim_summary" required error={err("claim_summary")} hint="One or two sentences summarising the claim being spread.">
          <Textarea id="claim_summary" name="claim_summary" rows={3} maxLength={2000} required />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Category" htmlFor="category" required error={err("category")}>
            <Select id="category" name="category" defaultValue="" required>
              <option value="" disabled>Choose a category…</option>
              {NARRATIVE_CATEGORIES.map((c) => (
                <option key={c.slug} value={c.slug}>{c.label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Urgency / harm level" htmlFor="urgency" required error={err("urgency")}>
            <Select id="urgency" name="urgency" defaultValue="medium" required>
              {HARM_LEVELS.map((level) => (
                <option key={level} value={level}>{HARM_LEVEL_LABELS[level]}</option>
              ))}
            </Select>
          </Field>
        </div>
        <GeoFields errors={{ region: err("region"), country_code: err("country_code"), language_code: err("language_code"), location_label: err("location_label") }} />
        <p className="text-xs text-slate-500">
          Imminent risk of violence or unrest? Also file a <Link className="font-semibold text-brand-700 hover:underline" href="/escalate">priority escalation</Link>.
        </p>
      </Section>

      <Section step="5" title="Updates">
        <label className="flex items-start gap-3 text-sm text-slate-700">
          <input type="checkbox" name="notify_opt_in" defaultChecked={notifyOptIn} className="mt-0.5 size-4 rounded border-slate-300" />
          <span>
            Email me status and publication updates for this case. Your case is linked to your account; your contact details are never published.
          </span>
        </label>
      </Section>

      <Turnstile action="rebuttal_trigger" resetKey={captchaRound} />
      <div className="flex flex-col gap-3 border-t border-slate-200 pt-6 sm:flex-row sm:items-center">
        <Button type="submit" variant="signal" size="lg" disabled={busy}>
          {busy ? "Submitting…" : "Trigger rebuttal"}
        </Button>
        {progress && <p className="text-sm text-slate-600" aria-live="polite">{progress}</p>}
        {busy && !progress && <p className="text-sm text-slate-600" aria-live="polite">Creating your case…</p>}
      </div>
    </form>
  );
}

function Section({ step, title, children }: { step: string; title: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-5">
      <legend className="mb-4 flex items-center gap-3 text-lg font-semibold">
        <span className="grid size-7 place-items-center rounded-full bg-brand-900 text-sm text-white">{step}</span>
        {title}
      </legend>
      {children}
    </fieldset>
  );
}
