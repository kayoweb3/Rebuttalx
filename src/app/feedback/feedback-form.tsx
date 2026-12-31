"use client";

import { useState, useTransition, type FormEvent } from "react";
import { z } from "zod";

import { EvidencePicker, placeholderMedia, useEvidenceUpload, type PickedFile } from "@/components/evidence-picker";
import { CAPTCHA_ENABLED, captchaToken, Turnstile } from "@/components/turnstile";
import { Alert, Button, ButtonLink, Field, Input, Select, Textarea } from "@/components/ui";
import { FEEDBACK_CATEGORIES, FEEDBACK_CATEGORY_LABELS, MAX_FILES } from "@/lib/constants/forms";
import { feedbackInputSchema, type ActionResult } from "@/lib/validation/schemas";
import type { FeedbackCategory } from "@/types/database";

import { createFeedback } from "./actions";

type FieldErrors = Record<string, string[] | undefined>;

export function FeedbackForm({
  userId,
  defaultCaseRef,
  defaultCategory,
}: {
  userId: string;
  defaultCaseRef: string;
  defaultCategory: FeedbackCategory;
}) {
  const [feedbackId, setFeedbackId] = useState(() => crypto.randomUUID());
  const [files, setFiles] = useState<File[]>([]);
  const [rating, setRating] = useState<number | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [result, setResult] = useState<ActionResult | null>(null);
  const [uploading, setUploading] = useState(false);
  const [captchaRound, setCaptchaRound] = useState(0);
  const [pending, startTransition] = useTransition();
  const { uploadAll, progress } = useEvidenceUpload(userId);
  const busy = uploading || pending;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const text = (name: string) => String(fd.get(name) ?? "");
    const picked: PickedFile[] = files.map((file) => ({ file, role: "counterproof_evidence" }));

    const draft = {
      feedback_id: feedbackId,
      case_ref: text("case_ref"),
      category: text("category") as FeedbackCategory,
      rating,
      message: text("message"),
      contact_email: text("contact_email"),
    };

    const pre = feedbackInputSchema.safeParse({ ...draft, media: placeholderMedia(picked) });
    if (!pre.success) {
      setErrors(z.flattenError(pre.error).fieldErrors);
      setResult({ ok: false, error: "Please fix the highlighted fields." });
      return;
    }
    setErrors({});
    setResult(null);

    let media;
    const token = captchaToken(fd);
    if (CAPTCHA_ENABLED && !token) {
      setResult({ ok: false, error: "Please complete the verification check above the submit button." });
      return;
    }

    setUploading(true);
    try {
      media = await uploadAll(picked, feedbackId);
    } catch (err) {
      setResult({ ok: false, error: err instanceof Error ? err.message : "Upload failed." });
      return;
    } finally {
      setUploading(false);
    }

    startTransition(async () => {
      const res = await createFeedback({ ...draft, media }, token);
      setCaptchaRound((n) => n + 1);
      setResult(res);
      if (!res.ok) setErrors(res.fieldErrors ?? {});
    });
  }

  if (result?.ok) {
    return (
      <div className="space-y-4">
        <Alert tone="success" title="Feedback received">{result.message}</Alert>
        <div className="flex gap-3">
          <ButtonLink href="/tracker">Back to the tracker</ButtonLink>
          <Button
            variant="secondary"
            onClick={() => {
              setResult(null);
              setFiles([]);
              setRating(null);
              setFeedbackId(crypto.randomUUID());
            }}
          >
            Send more
          </Button>
        </div>
      </div>
    );
  }

  const err = (k: string) => errors[k]?.[0];

  return (
    <form onSubmit={handleSubmit} className="space-y-6" noValidate>
      {result && !result.ok && <Alert tone="error">{result.error}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Type" htmlFor="category" required error={err("category")}>
          <Select id="category" name="category" defaultValue={defaultCategory}>
            {FEEDBACK_CATEGORIES.map((c) => (
              <option key={c} value={c}>{FEEDBACK_CATEGORY_LABELS[c]}</option>
            ))}
          </Select>
        </Field>
        <Field label="Case reference" htmlFor="case_ref" error={err("case_ref")} hint="Links your feedback to a case or rebuttal.">
          <Input id="case_ref" name="case_ref" defaultValue={defaultCaseRef} placeholder="TG-261213-00042" />
        </Field>
      </div>

      <Field label="Message" htmlFor="message" required error={err("message")} hint="For corrections, quote the part that is wrong and link the source that shows why.">
        <Textarea id="message" name="message" rows={5} maxLength={4000} required />
      </Field>

      <div className="space-y-1.5">
        <p className="text-sm font-medium text-slate-800">
          How useful was this rebuttal? <span className="font-normal text-slate-500">(optional)</span>
        </p>
        <div className="flex gap-1" role="radiogroup" aria-label="Rating">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={rating === n}
              onClick={() => setRating(rating === n ? null : n)}
              className={`size-9 rounded-lg text-sm font-semibold ring-1 ${rating !== null && n <= rating ? "bg-signal text-ink ring-signal" : "bg-white text-slate-600 ring-slate-300 hover:bg-slate-50"}`}
            >
              {n}
            </button>
          ))}
        </div>
      </div>

      <EvidencePicker
        role="counterproof_evidence"
        label="Additional evidence"
        description="Photos, videos or documents that support a correction or add counterproof."
        max={MAX_FILES.attachments}
        files={files}
        onChange={setFiles}
        error={err("media")}
        disabled={busy}
      />

      <Field label="Reply-to email" htmlFor="contact_email" error={err("contact_email")} hint="Defaults to your account email. Never published.">
        <Input id="contact_email" name="contact_email" type="email" />
      </Field>

      <Turnstile action="feedback" resetKey={captchaRound} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy}>{busy ? "Sending…" : "Send feedback"}</Button>
        {progress && <p className="text-sm text-slate-600" aria-live="polite">{progress}</p>}
      </div>
    </form>
  );
}
