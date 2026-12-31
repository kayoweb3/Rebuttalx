"use client";

import { useState } from "react";

import { AFRICAN_COUNTRIES, AFRICAN_REGIONS, AFRICAN_REGION_LABELS, CONTENT_LANGUAGES } from "@/lib/constants/geo";
import type { AfricanRegion } from "@/types/database";

import { Field, Input, Select } from "./ui";

const REAL_REGIONS = AFRICAN_REGIONS.filter((r) => r.slug !== "pan-african");

/**
 * Region / country / language pickers (all optional). Choosing a country sets
 * the region to match (the server enforces the same rule). Field names:
 * region, country_code, language_code, location_label.
 */
export function GeoFields({
  errors = {},
  languageLabel = "Language of the post",
  showLocationLabel = true,
  defaults,
}: {
  errors?: Record<string, string | undefined>;
  languageLabel?: string;
  showLocationLabel?: boolean;
  defaults?: { region?: string | null; country_code?: string | null; language_code?: string | null; location_label?: string | null };
}) {
  const [country, setCountry] = useState(defaults?.country_code ?? "");
  const [region, setRegion] = useState(defaults?.region ?? "");
  const countryRegion = AFRICAN_COUNTRIES.find((c) => c.code === country)?.region;

  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Field label="Country" htmlFor="country_code" error={errors.country_code} hint="Optional. Where the narrative circulates.">
        <Select
          id="country_code"
          name="country_code"
          value={country}
          onChange={(e) => {
            setCountry(e.target.value);
            const r = AFRICAN_COUNTRIES.find((c) => c.code === e.target.value)?.region;
            if (r) setRegion(r);
          }}
        >
          <option value="">Not sure / several countries</option>
          {REAL_REGIONS.map((r) => (
            <optgroup key={r.slug} label={r.label}>
              {AFRICAN_COUNTRIES.filter((c) => c.region === r.slug).map((c) => (
                <option key={c.code} value={c.code}>{c.name}</option>
              ))}
            </optgroup>
          ))}
        </Select>
      </Field>
      <Field label="Region" htmlFor="region" error={errors.region} hint={countryRegion ? `Set from the country: ${AFRICAN_REGION_LABELS[countryRegion as AfricanRegion]}.` : "Optional."}>
        <Select id="region" name="region" value={countryRegion ?? region} onChange={(e) => setRegion(e.target.value)} disabled={Boolean(countryRegion)}>
          <option value="">Unspecified</option>
          {AFRICAN_REGIONS.map((r) => <option key={r.slug} value={r.slug}>{r.label}</option>)}
        </Select>
        {/* Disabled selects aren't submitted: carry the derived value explicitly. */}
        {countryRegion && <input type="hidden" name="region" value={countryRegion} />}
      </Field>
      <Field label={languageLabel} htmlFor="language_code" error={errors.language_code} hint="Optional. Rebuttals are drafted in this language.">
        <Select id="language_code" name="language_code" defaultValue={defaults?.language_code ?? ""}>
          <option value="">Not sure (we&apos;ll detect it)</option>
          {CONTENT_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
        </Select>
      </Field>
      {showLocationLabel && (
        <div className="sm:col-span-3">
          <Field label="City or area" htmlFor="location_label" error={errors.location_label} hint="Optional, e.g. “Kano” or “Greater Accra”. A place, never a person's address. Shown publicly with published cases.">
            <Input id="location_label" name="location_label" maxLength={120} defaultValue={defaults?.location_label ?? ""} />
          </Field>
        </div>
      )}
    </div>
  );
}
