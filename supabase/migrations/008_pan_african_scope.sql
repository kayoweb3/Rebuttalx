-- =============================================================================
-- TRUTHGUARD247 :: 008_pan_african_scope.sql
-- Session 6: pan-African scope. Adds region / country / language / timezone
-- metadata to cases, escalations and fact_bank_items, plus draft language.
-- Strictly incremental on top of 001–007. Idempotent: safe to re-run.
--
-- All new columns are NULLABLE: unspecified never blocks a submission.
-- The 6 canonical narrative_category slugs are unchanged.
-- Regions follow the African Union's five regions, plus 'pan-african' for
-- narratives spanning several regions. NULL region = unspecified.
-- =============================================================================

do $$ begin
  create type public.african_region as enum
    ('west-africa', 'east-africa', 'southern-africa', 'north-africa', 'central-africa', 'pan-african');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.content_language as enum
    ('en', 'fr', 'ar', 'pt', 'sw', 'ha', 'yo', 'ig', 'am', 'zu', 'other');
exception when duplicate_object then null; end $$;

-- Same five columns on the three geo-aware tables.
do $$
declare t text;
begin
  foreach t in array array['cases', 'escalations', 'fact_bank_items'] loop
    execute format('alter table public.%I add column if not exists region public.african_region', t);
    execute format('alter table public.%I add column if not exists country_code text', t);
    execute format('alter table public.%I add column if not exists location_label text', t);
    execute format('alter table public.%I add column if not exists language_code public.content_language', t);
    execute format('alter table public.%I add column if not exists timezone text', t);

    execute format('alter table public.%I drop constraint if exists %I', t, t || '_country_code_iso2');
    execute format($c$alter table public.%I add constraint %I check (country_code is null or country_code ~ '^[A-Z]{2}$')$c$, t, t || '_country_code_iso2');
    execute format('alter table public.%I drop constraint if exists %I', t, t || '_location_label_len');
    execute format('alter table public.%I add constraint %I check (location_label is null or char_length(location_label) <= 120)', t, t || '_location_label_len');
    execute format('alter table public.%I drop constraint if exists %I', t, t || '_timezone_iana');
    execute format($c$alter table public.%I add constraint %I check (timezone is null or (char_length(timezone) <= 64 and timezone ~ '^[A-Za-z]+(/[A-Za-z0-9_+-]+){1,2}$'))$c$, t, t || '_timezone_iana');

    execute format('create index if not exists %I on public.%I (region)', t || '_region_idx', t);
    execute format('create index if not exists %I on public.%I (country_code)', t || '_country_idx', t);
    execute format('create index if not exists %I on public.%I (language_code)', t || '_language_idx', t);
  end loop;
end $$;

-- Drafts: the language the rebuttal is written in (same as the false post),
-- and an English gloss for reviewers who don't read that language.
alter table public.rebuttal_drafts add column if not exists language_code public.content_language;
alter table public.rebuttal_drafts add column if not exists translation_note text;
alter table public.rebuttal_drafts drop constraint if exists rebuttal_drafts_translation_note_len;
alter table public.rebuttal_drafts add constraint rebuttal_drafts_translation_note_len
  check (translation_note is null or char_length(translation_note) <= 4000);
