"use client";

import { useState, useTransition, type FormEvent } from "react";
import { z } from "zod";

import { EvidencePicker, placeholderMedia, useEvidenceUpload, type PickedFile } from "@/components/evidence-picker";
import { GeoFields } from "@/components/geo-fields";
import { CAPTCHA_ENABLED, captchaToken, Turnstile } from "@/components/turnstile";
import { Alert, Button, ButtonLink, Field, Input, Select, Textarea } from "@/components/ui";
import { HARM_LEVEL_LABELS, MAX_FILES } from "@/lib/constants/forms";
import { escalationInputSchema, type ActionResult, type EscalationInput } from "@/lib/validation/schemas";

import { createEscalation } from "./actions";

type FieldErrors = Record<string, string[] | undefined>;
const PRIORITIES = ["critical", "high", "medium"] as const;

export function EscalationForm({ userId, defaultName }: { userId: string; defaultName: string }) {
  const [escalationId, setEscalationId] = useState(() => crypto.randomUUID());
  const [files, setFiles] = useState<File[]>([]);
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
    const picked: PickedFile[] = files.map((file) => ({ file, role: "false_claim_capture" }));

    const draft = {
      escalation_id: escalationId,
      case_ref: text("case_ref"),
      narrative_reference: text("narrative_reference"),
      x_url: text("x_url"),
      location_region: text("location_region"),
      city: text("city"),
      // Validated by escalationInputSchema (client pre-check + server).
      region: text("region") as EscalationInput["region"],
      country_code: text("country_code"),
      language_code: text("language_code") as EscalationInput["language_code"],
      observed_spread: text("observed_spread"),
      harm_rationale: text("harm_rationale"),
      priority: text("priority") as (typeof PRIORITIES)[number],
      contact_name: text("contact_name"),
      contact_email: text("contact_email"),
      contact_phone: text("contact_phone"),
      contact_handle: text("contact_handle"),
    };

    const pre = escalationInputSchema.safeParse({ ...draft, media: placeholderMedia(picked) });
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
      media = await uploadAll(picked, escalationId);
    } catch (err) {
      setResult({ ok: false, error: err instanceof Error ? err.message : "Upload failed." });
      return;
    } finally {
      setUploading(false);
    }

    startTransition(async () => {
      const res = await createEscalation({ ...draft, media }, token);
      setCaptchaRound((n) => n + 1);
      setResult(res);
      if (!res.ok) setErrors(res.fieldErrors ?? {});
    });
  }

  if (result?.ok) {
    return (
      <div className="space-y-4">
        <Alert tone="success" title="Escalation received">{result.message}</Alert>
        <div className="flex gap-3">
          <ButtonLink href="/account">View in my account</ButtonLink>
          <Button
            variant="secondary"
            onClick={() => {
              setResult(null);
              setFiles([]);
              setEscalationId(crypto.randomUUID());
            }}
          >
            File another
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
        <Field label="X post link" htmlFor="x_url" error={err("x_url")}>
          <Input id="x_url" name="x_url" type="url" placeholder="https://x.com/user/status/…" />
        </Field>
        <Field label="Existing case reference" htmlFor="case_ref" error={err("case_ref")} hint="If you already triggered a rebuttal.">
          <Input id="case_ref" name="case_ref" placeholder="TG-261213-00042" />
        </Field>
      </div>
      <Field label="Narrative reference" htmlFor="narrative_reference" error={err("narrative_reference")} hint="Hashtag, phrase or short description of the narrative.">
        <Input id="narrative_reference" name="narrative_reference" maxLength={500} />
      </Field>
      <GeoFields showLocationLabel={false} errors={{ region: err("region"), country_code: err("country_code"), language_code: err("language_code") }} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Affected area / district" htmlFor="location_region" error={err("location_region")}>
          <Input id="location_region" name="location_region" maxLength={120} />
        </Field>
        <Field label="City" htmlFor="city" error={err("city")}>
          <Input id="city" name="city" maxLength={120} />
        </Field>
      </div>
      <Field label="Observed viral spread" htmlFor="observed_spread" error={err("observed_spread")} hint="e.g. “~500k views in 3 hours, reposted by large accounts”.">
        <Input id="observed_spread" name="observed_spread" maxLength={500} />
      </Field>
      <Field label="Why is this urgent?" htmlFor="harm_rationale" required error={err("harm_rationale")} hint="Describe the risk: calls to gather, threats against a group, dangerous health advice…">
        <Textarea id="harm_rationale" name="harm_rationale" rows={4} maxLength={4000} required />
      </Field>
      <Field label="Priority" htmlFor="priority" required error={err("priority")}>
        <Select id="priority" name="priority" defaultValue="high">
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>{HARM_LEVEL_LABELS[p]}</option>
          ))}
        </Select>
      </Field>

      <EvidencePicker
        role="false_claim_capture"
        label="Supporting media"
        description="Screenshots, pictures or videos showing the narrative and its spread."
        max={MAX_FILES.attachments}
        files={files}
        onChange={setFiles}
        error={err("media")}
        disabled={busy}
      />

      <fieldset className="space-y-4 rounded-lg bg-slate-50 p-4 ring-1 ring-slate-200">
        <legend className="px-1 text-sm font-semibold">Contact for follow-up</legend>
        <p className="text-xs text-slate-500">Only the review team sees these details. Leave blank to be contacted through your account email.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="contact_name" error={err("contact_name")}>
            <Input id="contact_name" name="contact_name" defaultValue={defaultName} maxLength={120} />
          </Field>
          <Field label="Email" htmlFor="contact_email" error={err("contact_email")}>
            <Input id="contact_email" name="contact_email" type="email" />
          </Field>
          <Field label="Phone" htmlFor="contact_phone" error={err("contact_phone")}>
            <Input id="contact_phone" name="contact_phone" type="tel" maxLength={40} />
          </Field>
          <Field label="X handle" htmlFor="contact_handle" error={err("contact_handle")}>
            <Input id="contact_handle" name="contact_handle" placeholder="@you" maxLength={16} />
          </Field>
        </div>
      </fieldset>

      <Turnstile action="escalation" resetKey={captchaRound} />
      <div className="flex items-center gap-3">
        <Button type="submit" variant="signal" size="lg" disabled={busy}>
          {busy ? "Submitting…" : "Submit priority escalation"}
        </Button>
        {progress && <p className="text-sm text-slate-600" aria-live="polite">{progress}</p>}
      </div>
    </form>
  );
}
