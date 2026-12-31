"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";

import { ActionFeedback } from "@/components/action-feedback";
import { SubmitButton } from "@/components/submit-button";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { GeoFields } from "@/components/geo-fields";
import { initialAdminState } from "@/lib/admin/schemas";
import { NARRATIVE_CATEGORIES } from "@/lib/constants/categories";
import { FACT_STATUS_LABELS } from "@/lib/constants/statuses";
import type { FactStatus, NarrativeCategory } from "@/types/database";

import { saveFact } from "./actions";

export type PrimarySource = { url: string; title?: string; publisher?: string; published_at?: string };
export type FactFormValues = {
  id: string | null;
  title: string;
  topic: string;
  category: NarrativeCategory;
  verified_statement: string;
  primary_sources: PrimarySource[];
  effective_date: string;
  status: FactStatus;
  tags: string;
  source_case_ref: string;
  region: string;
  country_code: string;
  language_code: string;
  location_label: string;
};

const EDITABLE: FactStatus[] = ["needs_review", "verified", "archived"];

export function FactForm({ initial }: { initial: FactFormValues }) {
  const router = useRouter();
  const [state, action] = useActionState(saveFact, initialAdminState);
  const [sources, setSources] = useState<PrimarySource[]>(initial.primary_sources.length ? initial.primary_sources : [{ url: "" }]);
  const fe = state.fieldErrors ?? {};

  useEffect(() => {
    if (state.status === "success" && state.savedId && !initial.id) router.replace(`/admin/fact-bank/${state.savedId}`);
  }, [state, initial.id, router]);

  const setSource = (i: number, patch: Partial<PrimarySource>) => setSources((s) => s.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const cleaned = sources
    .map((s) => ({ url: s.url.trim(), title: s.title?.trim() || undefined, publisher: s.publisher?.trim() || undefined, published_at: s.published_at?.trim() || undefined }))
    .filter((s) => s.url);
  const superseded = initial.status === "superseded";

  return (
    <form action={action} className="space-y-5">
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      <input type="hidden" name="primary_sources" value={JSON.stringify(cleaned)} />

      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Title" htmlFor="title" required error={fe.title}>
          <Input id="title" name="title" defaultValue={initial.title} maxLength={200} required />
        </Field>
        <Field label="Topic" htmlFor="topic" error={fe.topic} hint="e.g. Water quality, Fuel subsidy">
          <Input id="topic" name="topic" defaultValue={initial.topic} maxLength={120} />
        </Field>
        <Field label="Category" htmlFor="category" required error={fe.category}>
          <Select id="category" name="category" defaultValue={initial.category}>
            {NARRATIVE_CATEGORIES.map((c) => <option key={c.slug} value={c.slug}>{c.label}</option>)}
          </Select>
        </Field>
        <Field label="Status" htmlFor="status" required error={fe.status} hint={superseded ? "Superseded facts can be re-activated by choosing a status." : "Only verified facts are used by the pipeline."}>
          <Select id="status" name="status" defaultValue={superseded ? "archived" : initial.status}>
            {EDITABLE.map((s) => <option key={s} value={s}>{FACT_STATUS_LABELS[s]}</option>)}
          </Select>
        </Field>
      </div>

      <Field label="Verified statement" htmlFor="verified_statement" required error={fe.verified_statement} hint="The exact, sourced fact the rebuttal may rely on.">
        <Textarea id="verified_statement" name="verified_statement" rows={5} defaultValue={initial.verified_statement} maxLength={5000} required />
      </Field>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">Primary sources</legend>
        {sources.map((s, i) => (
          <div key={i} className="grid gap-2 rounded-lg p-3 ring-1 ring-slate-200 md:grid-cols-[2fr_1.5fr_1fr_0.8fr_auto]">
            <Input type="url" placeholder="https://official.example.gov/report" value={s.url} onChange={(e) => setSource(i, { url: e.target.value })} aria-label={`Source ${i + 1} URL`} />
            <Input placeholder="Title" value={s.title ?? ""} onChange={(e) => setSource(i, { title: e.target.value })} aria-label={`Source ${i + 1} title`} />
            <Input placeholder="Publisher" value={s.publisher ?? ""} onChange={(e) => setSource(i, { publisher: e.target.value })} aria-label={`Source ${i + 1} publisher`} />
            <Input type="date" value={s.published_at ?? ""} onChange={(e) => setSource(i, { published_at: e.target.value })} aria-label={`Source ${i + 1} date`} />
            <Button type="button" variant="ghost" size="sm" onClick={() => setSources((x) => (x.length > 1 ? x.filter((_, j) => j !== i) : [{ url: "" }]))}>Remove</Button>
          </div>
        ))}
        {fe.primary_sources && <p className="text-xs font-medium text-danger-ink">{fe.primary_sources[0]}</p>}
        {sources.length < 20 && <Button type="button" variant="secondary" size="sm" onClick={() => setSources((x) => [...x, { url: "" }])}>+ Add source</Button>}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Where this fact applies</legend>
        <p className="text-xs text-slate-500">Optional. The pipeline prefers facts from the case&apos;s country, then its region, then pan-African and unscoped facts.</p>
        <GeoFields
          languageLabel="Language of the statement"
          defaults={{ region: initial.region, country_code: initial.country_code, language_code: initial.language_code, location_label: initial.location_label }}
          errors={{ region: fe.region?.[0], country_code: fe.country_code?.[0], language_code: fe.language_code?.[0], location_label: fe.location_label?.[0] }}
        />
      </fieldset>

      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Effective date" htmlFor="effective_date" error={fe.effective_date}>
          <Input id="effective_date" name="effective_date" type="date" defaultValue={initial.effective_date} />
        </Field>
        <Field label="Tags" htmlFor="tags" hint="Comma-separated" error={fe.tags}>
          <Input id="tags" name="tags" defaultValue={initial.tags} />
        </Field>
        <Field label="Originating case" htmlFor="source_case_ref" hint="Optional, e.g. TG-261213-00042" error={fe.source_case_ref}>
          <Input id="source_case_ref" name="source_case_ref" defaultValue={initial.source_case_ref} />
        </Field>
      </div>

      <div className="flex items-center gap-4">
        <SubmitButton pendingText="Saving…">{initial.id ? "Save changes" : "Create fact"}</SubmitButton>
        <ActionFeedback state={state} />
      </div>
    </form>
  );
}
