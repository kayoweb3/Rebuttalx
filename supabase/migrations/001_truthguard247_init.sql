-- =============================================================================
-- TRUTHGUARD247 :: 001_truthguard247_init.sql
-- Initial schema: enums, profiles + signup trigger, 9 core domain tables,
-- storage buckets, helper functions, HITL publish gate, and RLS policies.
--
-- Conventions
--   * Category enum values are the canonical hyphenated slugs.
--   * Workflow/HITL/publication enum values are snake_case slugs; display labels
--     live in src/lib/constants and CLAUDE.md.
--   * No binary media in Postgres: files live in Storage, rows hold path/meta/hash.
--   * No PII on publicly readable tables (cases, x_posts, media_assets,
--     fact_check_assessments, fact_bank_items). PII lives in profiles,
--     escalations, public_feedback (owner + staff only).
--   * All submissions require an authenticated user (no anonymous intake).
--   * n8n never writes to Postgres directly; it calls signed Next.js callback
--     routes which write with the secret (service-role) key, bypassing RLS.
--   * IDEMPOTENT: safe to re-run. Enums/constraints use DO blocks that ignore
--     duplicate_object; tables/indexes/sequences use IF NOT EXISTS; functions use
--     CREATE OR REPLACE; triggers and policies are dropped-if-exists then
--     recreated (so re-running also refreshes their definitions). Note that
--     CREATE TABLE IF NOT EXISTS does NOT add columns to an existing table:
--     column changes belong in a new numbered migration.
-- =============================================================================

-- gen_random_uuid() is built into Postgres 13+; no extension required.

-- -----------------------------------------------------------------------------
-- 1. Enum types
-- -----------------------------------------------------------------------------

-- Canonical (requested) enums
do $$ begin
  create type public.narrative_category as enum (
    'public-safety-unrest',
    'politics-governance',
    'economy-cost-of-living',
    'health-public-services',
    'manipulated-media',
    'viral-rumors-community'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.user_role as enum ('user', 'reviewer', 'admin');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.case_status as enum (
    'new_triggered',                          -- New / Triggered
    'media_claim_analyzed',                   -- Media & Claim Analyzed
    'target_resolved_pending_verification',   -- Target Post Resolved / Pending Verification
    'fact_checking_in_progress',              -- Fact-Checking in Progress
    'awaiting_human_approval',                -- Awaiting Human Approval
    'approved_for_quote_post',                -- Approved for Quote-Post Publishing
    'quote_post_published',                   -- Quote-Post Rebuttal Published
    'rejected_no_rebuttal'                    -- Rejected / No Rebuttal Needed
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.hitl_status as enum (
    'pending_review',        -- Pending Review
    'approved',              -- Approved
    'edited_and_approved',   -- Edited & Approved
    'rejected',              -- Rejected
    'needs_more_evidence'    -- Needs More Evidence
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.publication_status as enum (
    'queued',                    -- Queued
    'uploading_media',           -- Uploading Media
    'posted_quote_post',         -- Posted (Quote Post)
    'partially_posted_thread',   -- Partially Posted (Thread)
    'failed_quote_restricted'    -- Failed / Quote Restricted
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.fact_verdict as enum (
    'false',
    'misleading',
    'out_of_context',
    'unverified',
    'true_nuanced'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.media_role as enum (
    'false_claim_capture',     -- proof of the false X post/comment
    'counterproof_evidence',   -- supporting counterproof asset
    'fact_bank_asset'          -- asset attached to a verified fact-bank record
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.media_kind as enum (
    'screenshot',
    'image',
    'video',
    'document',
    'x_thread_snapshot'
  );
exception when duplicate_object then null;
end $$;

-- Supporting enums
do $$ begin
  create type public.trigger_source as enum ('website_trigger', 'x_monitor');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.harm_level as enum ('low', 'medium', 'high', 'critical');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.fact_status as enum ('verified', 'needs_review', 'archived', 'superseded');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.escalation_status as enum ('open', 'triaging', 'in_progress', 'resolved', 'dismissed');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.feedback_category as enum (
    'false_narrative_tip',
    'correction_request',
    'additional_evidence',
    'source_dispute',
    'harassment_report',
    'platform_feedback',
    'general_feedback',
    'other'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.feedback_status as enum ('new', 'in_review', 'responded', 'resolved', 'dismissed');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.log_status as enum ('success', 'skipped', 'failed');
exception when duplicate_object then null;
end $$;

-- -----------------------------------------------------------------------------
-- 2. Generic helpers
-- -----------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. profiles (1:1 with auth.users)
-- -----------------------------------------------------------------------------

create table if not exists public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  display_name  text check (char_length(display_name) <= 80),
  x_handle      text check (x_handle ~ '^[A-Za-z0-9_]{1,15}$'),
  role          public.user_role not null default 'user',
  notify_opt_in boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Role helpers. SECURITY DEFINER so RLS policies can call them without
-- recursing into profiles' own policies.
create or replace function public.current_user_role()
returns public.user_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.role from public.profiles p where p.id = (select auth.uid());
$$;

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.role in ('reviewer', 'admin') from public.profiles p where p.id = (select auth.uid())),
    false
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.role = 'admin' from public.profiles p where p.id = (select auth.uid())),
    false
  );
$$;

-- Auto-create a 'user' profile on signup. Role is NEVER read from user metadata.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    nullif(left(coalesce(new.raw_user_meta_data ->> 'display_name', new.raw_user_meta_data ->> 'full_name', ''), 80), '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Only admins may change a role through the API. NOT security definer, so
-- current_user is the caller's role: API users are 'anon'/'authenticated';
-- the secret key ('service_role') and SQL editor ('postgres') are trusted.
create or replace function public.protect_profile_role()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.role is distinct from old.role
     and current_user in ('anon', 'authenticated')
     and not public.is_admin() then
    raise exception 'Only admins can change profile roles' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_protect_role on public.profiles;
create trigger profiles_protect_role
  before update on public.profiles
  for each row execute function public.protect_profile_role();

-- -----------------------------------------------------------------------------
-- 4. x_posts (target posts, replies, discovered posts)
-- -----------------------------------------------------------------------------

create table if not exists public.x_posts (
  id                   uuid primary key default gen_random_uuid(),
  x_post_id            text not null unique check (x_post_id ~ '^[0-9]{1,25}$'),
  conversation_id      text,
  parent_x_post_id     text,                 -- in_reply_to post id
  quoted_x_post_id     text,                 -- if this post itself quotes another
  author_id            text,
  author_handle        text,
  author_name          text,
  post_text            text,
  lang                 text,
  created_at_x         timestamptz,          -- X creation time
  metrics              jsonb not null default '{}'::jsonb, -- {like_count, repost_count, reply_count, quote_count, impression_count}
  metrics_captured_at  timestamptz,
  media_urls           jsonb not null default '[]'::jsonb, -- remote X media URLs (archived copies live in media_assets)
  source_url           text,
  captured_via         text not null default 'website_trigger'
                         check (captured_via in ('website_trigger', 'x_monitor', 'manual')),
  cluster_key          text,                 -- narrative clustering key from monitor
  is_quote_restricted  boolean not null default false,
  is_deleted           boolean not null default false,
  rebuttal_published   boolean not null default false,
  rebuttal_x_post_id   text,
  captured_at          timestamptz not null default now(),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index if not exists x_posts_conversation_idx on public.x_posts (conversation_id);
create index if not exists x_posts_author_handle_idx on public.x_posts (lower(author_handle));
create index if not exists x_posts_cluster_idx on public.x_posts (cluster_key);

drop trigger if exists x_posts_set_updated_at on public.x_posts;
create trigger x_posts_set_updated_at
  before update on public.x_posts
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. cases (rebuttal triggers)
-- -----------------------------------------------------------------------------

create sequence if not exists public.case_ref_seq;

create table if not exists public.cases (
  id                        uuid primary key default gen_random_uuid(),
  case_ref                  text not null unique
                              default ('TG-' || to_char(now() at time zone 'utc', 'YYMMDD') || '-'
                                       || lpad(nextval('public.case_ref_seq')::text, 5, '0')),
  submitted_by              uuid references public.profiles (id) on delete set null,
  trigger_source            public.trigger_source not null default 'website_trigger',
  category                  public.narrative_category not null,
  status                    public.case_status not null default 'new_triggered',
  urgency                   public.harm_level not null default 'medium',
  urgency_score             smallint check (urgency_score between 0 and 100),
  claim_summary             text not null check (char_length(claim_summary) between 10 and 2000),
  counterproof_text         text check (char_length(counterproof_text) <= 5000),
  counterproof_sources      jsonb not null default '[]'::jsonb, -- [{url, title, note}]
  -- user-supplied target reference (optional)
  target_post_url           text,
  target_post_id            text check (target_post_id ~ '^[0-9]{1,25}$'),
  target_author_handle      text,
  -- resolved target
  resolved_x_post_id        uuid references public.x_posts (id) on delete set null,
  resolution_method         text check (resolution_method in
                              ('user_url', 'user_id', 'ocr_match', 'video_match', 'manual', 'x_monitor')),
  resolution_candidates     jsonb not null default '[]'::jsonb,
  -- public publication summary (denormalized so the public never reads drafts)
  quoted_post_id            text,
  published_quote_post_id   text,
  published_quote_post_url  text,
  published_at              timestamptz,
  public_visible            boolean not null default false, -- staff toggle for tracker visibility pre-publication
  related_case_id           uuid references public.cases (id) on delete set null, -- follow-up chain
  last_n8n_execution_id     text,
  closed_at                 timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  constraint cases_counterproof_required
    check (trigger_source = 'x_monitor' or counterproof_text is not null)
);

create index if not exists cases_status_idx on public.cases (status);
create index if not exists cases_category_idx on public.cases (category);
create index if not exists cases_submitted_by_idx on public.cases (submitted_by);
create index if not exists cases_created_at_idx on public.cases (created_at desc);
create index if not exists cases_resolved_x_post_idx on public.cases (resolved_x_post_id);

drop trigger if exists cases_set_updated_at on public.cases;
create trigger cases_set_updated_at
  before update on public.cases
  for each row execute function public.set_updated_at();

-- Case visibility helpers (SECURITY DEFINER: used inside child-table policies)
create or replace function public.case_is_public(p_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.cases c
    where c.id = p_case_id
      and (c.status = 'quote_post_published'
           or (c.public_visible and c.status <> 'rejected_no_rebuttal'))
  );
$$;

create or replace function public.owns_case(p_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.cases c
    where c.id = p_case_id and c.submitted_by = (select auth.uid())
  );
$$;

-- -----------------------------------------------------------------------------
-- 6. fact_bank_items (verified knowledge base)
-- -----------------------------------------------------------------------------

create sequence if not exists public.fact_ref_seq;

create table if not exists public.fact_bank_items (
  id                 uuid primary key default gen_random_uuid(),
  fact_ref           text not null unique
                       default ('FB-' || lpad(nextval('public.fact_ref_seq')::text, 5, '0')),
  title              text not null check (char_length(title) <= 200),
  topic              text,
  category           public.narrative_category not null,
  verified_statement text not null,
  primary_sources    jsonb not null default '[]'::jsonb, -- [{url, title, publisher, published_at}]
  effective_date     date,
  verified_at        timestamptz,
  status             public.fact_status not null default 'needs_review',
  superseded_by      uuid references public.fact_bank_items (id) on delete set null,
  source_case_id     uuid references public.cases (id) on delete set null, -- validated community counterproof
  tags               text[] not null default '{}',
  search_vector      tsvector generated always as (
                       to_tsvector('english',
                         coalesce(title, '') || ' ' || coalesce(topic, '') || ' ' || coalesce(verified_statement, ''))
                     ) stored,
  created_by         uuid references public.profiles (id) on delete set null,
  updated_by         uuid references public.profiles (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists fact_bank_status_idx on public.fact_bank_items (status);
create index if not exists fact_bank_category_idx on public.fact_bank_items (category);
create index if not exists fact_bank_tags_idx on public.fact_bank_items using gin (tags);
create index if not exists fact_bank_search_idx on public.fact_bank_items using gin (search_vector);

drop trigger if exists fact_bank_items_set_updated_at on public.fact_bank_items;
create trigger fact_bank_items_set_updated_at
  before update on public.fact_bank_items
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 7. fact_check_assessments
-- -----------------------------------------------------------------------------

create table if not exists public.fact_check_assessments (
  id                      uuid primary key default gen_random_uuid(),
  case_id                 uuid not null references public.cases (id) on delete cascade,
  version                 integer not null default 1 check (version > 0),
  is_current              boolean not null default true,
  extracted_claim         text not null,
  counterproof_evaluation text,
  verdict                 public.fact_verdict not null,
  confidence              numeric(4, 3) check (confidence between 0 and 1),
  evidence_summary        text,
  citations               jsonb not null default '[]'::jsonb, -- [{url, title, quote, fact_bank_item_id}]
  fact_bank_item_ids      uuid[] not null default '{}',
  evidence_gap            boolean not null default false,     -- weak/old primary evidence -> gap alert
  generated_by            text not null default 'ai' check (generated_by in ('ai', 'human')),
  model                   text,
  n8n_execution_id        text,
  created_by              uuid references public.profiles (id) on delete set null,
  created_at              timestamptz not null default now(),
  unique (case_id, version)
);

create unique index if not exists fact_check_one_current_per_case
  on public.fact_check_assessments (case_id) where is_current;

-- -----------------------------------------------------------------------------
-- 8. rebuttal_drafts (versioned drafts + X publication record)
-- -----------------------------------------------------------------------------

create table if not exists public.rebuttal_drafts (
  id                    uuid primary key default gen_random_uuid(),
  case_id               uuid not null references public.cases (id) on delete cascade,
  version               integer not null default 1 check (version > 0),
  parent_draft_id       uuid references public.rebuttal_drafts (id) on delete set null,
  assessment_id         uuid references public.fact_check_assessments (id) on delete set null,
  quoted_post_id        text check (quoted_post_id ~ '^[0-9]{1,25}$'),
  x_post_ref            uuid references public.x_posts (id) on delete set null,
  main_text             text not null check (char_length(main_text) between 1 and 4000),
  thread_replies        jsonb not null default '[]'::jsonb,  -- ["reply 1", "reply 2"]
  attached_media_ids    uuid[] not null default '{}',        -- media_assets.id (counterproof media)
  author_kind           text not null default 'ai' check (author_kind in ('ai', 'human')),
  -- HITL
  hitl_status           public.hitl_status not null default 'pending_review',
  reviewer_id           uuid references public.profiles (id) on delete set null,
  reviewer_notes        text,
  decided_at            timestamptz,
  fallback_mode         text not null default 'none'
                          check (fallback_mode in ('none', 'reply', 'standalone_with_archive')),
  archive_media_id      uuid,                                -- capture referenced by standalone fallback
  -- publication
  publication_status    public.publication_status,
  published_x_post_id   text,
  published_thread_ids  text[] not null default '{}',
  published_url         text,
  published_at          timestamptz,
  publish_error         jsonb,                               -- {code, message, x_status}
  n8n_execution_id      text,
  created_by            uuid references public.profiles (id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (case_id, version)
);

create index if not exists rebuttal_drafts_hitl_idx on public.rebuttal_drafts (hitl_status);
create index if not exists rebuttal_drafts_publication_idx on public.rebuttal_drafts (publication_status);

drop trigger if exists rebuttal_drafts_set_updated_at on public.rebuttal_drafts;
create trigger rebuttal_drafts_set_updated_at
  before update on public.rebuttal_drafts
  for each row execute function public.set_updated_at();

-- HARD HITL GATE: a draft cannot enter any publication state unless approved.
create or replace function public.enforce_hitl_publish_gate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.publication_status is not null
     and new.hitl_status not in ('approved', 'edited_and_approved') then
    raise exception 'HITL gate: draft % must be approved before publication (hitl_status=%)',
      new.id, new.hitl_status using errcode = '42501';
  end if;
  if new.fallback_mode <> 'none' and new.reviewer_id is null then
    if tg_op = 'INSERT' then
      raise exception 'HITL gate: fallback_mode requires a reviewer' using errcode = '42501';
    elsif new.fallback_mode is distinct from old.fallback_mode then
      raise exception 'HITL gate: fallback_mode requires a reviewer' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists rebuttal_drafts_hitl_gate on public.rebuttal_drafts;
create trigger rebuttal_drafts_hitl_gate
  before insert or update on public.rebuttal_drafts
  for each row execute function public.enforce_hitl_publish_gate();

-- -----------------------------------------------------------------------------
-- 9. escalations (priority requests) -- contains PII: owner + staff only
-- -----------------------------------------------------------------------------

create table if not exists public.escalations (
  id                   uuid primary key default gen_random_uuid(),
  case_id              uuid references public.cases (id) on delete set null,
  submitted_by         uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  narrative_reference  text,
  x_url                text,
  location_region      text,
  city                 text,
  observed_spread      text,
  harm_rationale       text not null check (char_length(harm_rationale) between 10 and 4000),
  contact_name         text,
  contact_email        text,
  contact_phone        text,
  contact_handle       text,
  priority             public.harm_level not null default 'high',
  status               public.escalation_status not null default 'open',
  assigned_to          uuid references public.profiles (id) on delete set null,
  resolution_notes     text,
  resolved_at          timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index if not exists escalations_status_idx on public.escalations (status);
create index if not exists escalations_case_idx on public.escalations (case_id);

drop trigger if exists escalations_set_updated_at on public.escalations;
create trigger escalations_set_updated_at
  before update on public.escalations
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 10. public_feedback -- owner + staff only
-- -----------------------------------------------------------------------------

create table if not exists public.public_feedback (
  id                 uuid primary key default gen_random_uuid(),
  case_id            uuid references public.cases (id) on delete set null,
  rebuttal_draft_id  uuid references public.rebuttal_drafts (id) on delete set null,
  submitted_by       uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  category           public.feedback_category not null,
  rating             smallint check (rating between 1 and 5),
  message            text not null check (char_length(message) between 1 and 4000),
  contact_email      text,
  assigned_to        uuid references public.profiles (id) on delete set null,
  status             public.feedback_status not null default 'new',
  staff_response     text,
  resolved_at        timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists public_feedback_status_idx on public.public_feedback (status);
create index if not exists public_feedback_case_idx on public.public_feedback (case_id);

drop trigger if exists public_feedback_set_updated_at on public.public_feedback;
create trigger public_feedback_set_updated_at
  before update on public.public_feedback
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 11. media_assets (metadata only; binaries live in Storage)
-- -----------------------------------------------------------------------------

create table if not exists public.media_assets (
  id                   uuid primary key default gen_random_uuid(),
  case_id              uuid references public.cases (id) on delete cascade,
  x_post_ref           uuid references public.x_posts (id) on delete set null,
  fact_bank_item_id    uuid references public.fact_bank_items (id) on delete cascade,
  escalation_id        uuid references public.escalations (id) on delete cascade,
  feedback_id          uuid references public.public_feedback (id) on delete cascade,
  uploaded_by          uuid references public.profiles (id) on delete set null,
  role                 public.media_role not null,
  kind                 public.media_kind not null,
  bucket               text not null check (bucket in ('evidence-media', 'fact-bank-assets')),
  storage_path         text not null,
  original_filename    text,
  mime_type            text not null,
  size_bytes           bigint not null check (size_bytes > 0 and size_bytes <= 52428800), -- 50 MB
  width                integer,
  height               integer,
  duration_seconds     numeric(8, 2),
  sha256               text check (sha256 ~ '^[a-f0-9]{64}$'),
  phash                text,
  alt_text             text check (char_length(alt_text) <= 1000),
  -- extraction / inspection (filled by n8n via callbacks)
  extraction_status    text not null default 'pending'
                         check (extraction_status in ('pending', 'processing', 'completed', 'failed', 'skipped')),
  ocr_text             text,
  transcript           text,
  frame_notes          jsonb not null default '[]'::jsonb,  -- [{t_seconds, note}]
  extracted_x_clues    jsonb not null default '{}'::jsonb,  -- {handle, snippet, posted_at, post_id_candidates[]}
  manipulation_flags   jsonb not null default '{}'::jsonb,
  verification_status  text not null default 'unverified'
                         check (verification_status in ('unverified', 'verified', 'suspected_manipulated', 'rejected')),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (bucket, storage_path),
  constraint media_assets_has_parent check (
    num_nonnulls(case_id, x_post_ref, fact_bank_item_id, escalation_id, feedback_id) >= 1
  ),
  constraint media_assets_bucket_role check (
    (role = 'fact_bank_asset' and bucket = 'fact-bank-assets')
    or (role <> 'fact_bank_asset' and bucket = 'evidence-media')
  )
);

create index if not exists media_assets_case_idx on public.media_assets (case_id);
create index if not exists media_assets_fact_idx on public.media_assets (fact_bank_item_id);
create index if not exists media_assets_sha256_idx on public.media_assets (sha256);
create index if not exists media_assets_extraction_idx on public.media_assets (extraction_status);

drop trigger if exists media_assets_set_updated_at on public.media_assets;
create trigger media_assets_set_updated_at
  before update on public.media_assets
  for each row execute function public.set_updated_at();

-- archive_media_id FK now that media_assets exists
do $$ begin
  alter table public.rebuttal_drafts
    add constraint rebuttal_drafts_archive_media_fk
    foreign key (archive_media_id) references public.media_assets (id) on delete set null;
exception when duplicate_object then null;
end $$;

-- Is a media row publicly viewable?
create or replace function public.media_is_public(p_media_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.media_assets m
    left join public.fact_bank_items f on f.id = m.fact_bank_item_id
    where m.id = p_media_id
      and m.verification_status <> 'rejected'
      and (
        (m.role in ('false_claim_capture', 'counterproof_evidence')
           and m.case_id is not null and public.case_is_public(m.case_id))
        or (m.role = 'fact_bank_asset' and f.status = 'verified')
      )
  );
$$;

-- Storage helper: is the object behind (bucket, path) publicly viewable?
create or replace function public.storage_object_is_public(p_bucket text, p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.media_assets m
    where m.bucket = p_bucket and m.storage_path = p_name and public.media_is_public(m.id)
  );
$$;

-- -----------------------------------------------------------------------------
-- 12. audit_workflow_logs (append-only)
-- -----------------------------------------------------------------------------

create table if not exists public.audit_workflow_logs (
  id                bigint generated always as identity primary key,
  event_id          uuid unique,                       -- webhook idempotency key
  case_id           uuid references public.cases (id) on delete set null,
  entity_type       text,                              -- 'case' | 'rebuttal_draft' | 'media_asset' | ...
  entity_id         uuid,
  actor_id          uuid references public.profiles (id) on delete set null,
  actor_kind        text not null default 'system'
                      check (actor_kind in ('user', 'reviewer', 'admin', 'n8n', 'system')),
  n8n_execution_id  text,
  n8n_workflow      text,
  workflow_step     text,
  action            text not null,                     -- e.g. 'x.post.lookup', 'x.quote_post.publish', 'hitl.decision'
  status            public.log_status not null,
  x_api_endpoint    text,
  x_api_calls       integer not null default 0 check (x_api_calls >= 0),
  x_api_cost_usd    numeric(10, 4),                    -- estimated pay-per-use cost
  details           jsonb not null default '{}'::jsonb,
  error_message     text,
  created_at        timestamptz not null default now()
);

create index if not exists audit_logs_case_idx on public.audit_workflow_logs (case_id);
create index if not exists audit_logs_created_idx on public.audit_workflow_logs (created_at desc);
create index if not exists audit_logs_action_idx on public.audit_workflow_logs (action);

-- -----------------------------------------------------------------------------
-- 13. Row-Level Security
-- -----------------------------------------------------------------------------

alter table public.profiles               enable row level security;
alter table public.x_posts                enable row level security;
alter table public.cases                  enable row level security;
alter table public.fact_bank_items        enable row level security;
alter table public.fact_check_assessments enable row level security;
alter table public.rebuttal_drafts        enable row level security;
alter table public.escalations            enable row level security;
alter table public.public_feedback        enable row level security;
alter table public.media_assets           enable row level security;
alter table public.audit_workflow_logs    enable row level security;

-- profiles --------------------------------------------------------------------
drop policy if exists profiles_select_own_or_staff on public.profiles;
create policy profiles_select_own_or_staff on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or public.is_staff());

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));          -- role changes blocked by trigger

drop policy if exists profiles_update_admin on public.profiles;
create policy profiles_update_admin on public.profiles
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- x_posts ---------------------------------------------------------------------
drop policy if exists x_posts_select_public on public.x_posts;
create policy x_posts_select_public on public.x_posts
  for select to anon, authenticated
  using (rebuttal_published);

drop policy if exists x_posts_staff_all on public.x_posts;
create policy x_posts_staff_all on public.x_posts
  for all to authenticated
  using (public.is_staff())
  with check (public.is_staff());

-- cases -----------------------------------------------------------------------
drop policy if exists cases_select_public on public.cases;
create policy cases_select_public on public.cases
  for select to anon, authenticated
  using (status = 'quote_post_published'
         or (public_visible and status <> 'rejected_no_rebuttal'));

drop policy if exists cases_select_own on public.cases;
create policy cases_select_own on public.cases
  for select to authenticated
  using (submitted_by = (select auth.uid()));

drop policy if exists cases_insert_own on public.cases;
create policy cases_insert_own on public.cases
  for insert to authenticated
  with check (
    submitted_by = (select auth.uid())
    and trigger_source = 'website_trigger'
    and status = 'new_triggered'
    and public_visible = false
    and resolved_x_post_id is null
    and published_quote_post_id is null
  );

drop policy if exists cases_staff_all on public.cases;
create policy cases_staff_all on public.cases
  for all to authenticated
  using (public.is_staff())
  with check (public.is_staff());

-- fact_bank_items -------------------------------------------------------------
drop policy if exists fact_bank_select_verified on public.fact_bank_items;
create policy fact_bank_select_verified on public.fact_bank_items
  for select to anon, authenticated
  using (status = 'verified');

drop policy if exists fact_bank_staff_select on public.fact_bank_items;
create policy fact_bank_staff_select on public.fact_bank_items
  for select to authenticated using (public.is_staff());

drop policy if exists fact_bank_staff_insert on public.fact_bank_items;
create policy fact_bank_staff_insert on public.fact_bank_items
  for insert to authenticated with check (public.is_staff());

drop policy if exists fact_bank_staff_update on public.fact_bank_items;
create policy fact_bank_staff_update on public.fact_bank_items
  for update to authenticated using (public.is_staff()) with check (public.is_staff());

drop policy if exists fact_bank_admin_delete on public.fact_bank_items;
create policy fact_bank_admin_delete on public.fact_bank_items
  for delete to authenticated using (public.is_admin());

-- fact_check_assessments ------------------------------------------------------
drop policy if exists assessments_select_public on public.fact_check_assessments;
create policy assessments_select_public on public.fact_check_assessments
  for select to anon, authenticated
  using (is_current and public.case_is_public(case_id));

drop policy if exists assessments_select_own on public.fact_check_assessments;
create policy assessments_select_own on public.fact_check_assessments
  for select to authenticated
  using (is_current and public.owns_case(case_id));

drop policy if exists assessments_staff_all on public.fact_check_assessments;
create policy assessments_staff_all on public.fact_check_assessments
  for all to authenticated
  using (public.is_staff())
  with check (public.is_staff());

-- rebuttal_drafts (staff only; public reads published IDs from cases) ---------
drop policy if exists drafts_staff_all on public.rebuttal_drafts;
create policy drafts_staff_all on public.rebuttal_drafts
  for all to authenticated
  using (public.is_staff())
  with check (public.is_staff());

-- escalations -----------------------------------------------------------------
drop policy if exists escalations_insert_own on public.escalations;
create policy escalations_insert_own on public.escalations
  for insert to authenticated
  with check (
    submitted_by = (select auth.uid())
    and status = 'open'
    and assigned_to is null
    and (case_id is null or public.owns_case(case_id) or public.case_is_public(case_id))
  );

drop policy if exists escalations_select_own on public.escalations;
create policy escalations_select_own on public.escalations
  for select to authenticated
  using (submitted_by = (select auth.uid()));

drop policy if exists escalations_staff_all on public.escalations;
create policy escalations_staff_all on public.escalations
  for all to authenticated
  using (public.is_staff())
  with check (public.is_staff());

-- public_feedback -------------------------------------------------------------
drop policy if exists feedback_insert_own on public.public_feedback;
create policy feedback_insert_own on public.public_feedback
  for insert to authenticated
  with check (
    submitted_by = (select auth.uid())
    and status = 'new'
    and assigned_to is null
    and staff_response is null
    and (case_id is null or public.owns_case(case_id) or public.case_is_public(case_id))
  );

drop policy if exists feedback_select_own on public.public_feedback;
create policy feedback_select_own on public.public_feedback
  for select to authenticated
  using (submitted_by = (select auth.uid()));

drop policy if exists feedback_staff_all on public.public_feedback;
create policy feedback_staff_all on public.public_feedback
  for all to authenticated
  using (public.is_staff())
  with check (public.is_staff());

-- media_assets ----------------------------------------------------------------
drop policy if exists media_select_public on public.media_assets;
create policy media_select_public on public.media_assets
  for select to anon, authenticated
  using (public.media_is_public(id));

drop policy if exists media_select_own on public.media_assets;
create policy media_select_own on public.media_assets
  for select to authenticated
  using (uploaded_by = (select auth.uid()));

-- Owners attach evidence to their own case / escalation / feedback, in their own folder.
drop policy if exists media_insert_own on public.media_assets;
create policy media_insert_own on public.media_assets
  for insert to authenticated
  with check (
    uploaded_by = (select auth.uid())
    and bucket = 'evidence-media'
    and role in ('false_claim_capture', 'counterproof_evidence')
    and split_part(storage_path, '/', 1) = (select auth.uid())::text
    and extraction_status = 'pending'
    and verification_status = 'unverified'
    and (
      (case_id is not null and public.owns_case(case_id))
      or (escalation_id is not null and exists (
            select 1 from public.escalations e
            where e.id = escalation_id and e.submitted_by = (select auth.uid())))
      or (feedback_id is not null and exists (
            select 1 from public.public_feedback pf
            where pf.id = feedback_id and pf.submitted_by = (select auth.uid())))
    )
  );

drop policy if exists media_staff_all on public.media_assets;
create policy media_staff_all on public.media_assets
  for all to authenticated
  using (public.is_staff())
  with check (public.is_staff());

-- audit_workflow_logs (staff read; staff may log own actions; service role writes n8n logs)
drop policy if exists audit_staff_select on public.audit_workflow_logs;
create policy audit_staff_select on public.audit_workflow_logs
  for select to authenticated using (public.is_staff());

drop policy if exists audit_staff_insert on public.audit_workflow_logs;
create policy audit_staff_insert on public.audit_workflow_logs
  for insert to authenticated
  with check (public.is_staff() and actor_id = (select auth.uid()));

revoke update, delete, truncate on public.audit_workflow_logs from anon, authenticated;

-- Helper functions: callable by API roles (they only ever reveal the caller's own role/visibility).
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.protect_profile_role() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 14. Storage buckets + policies
--   evidence-media    private; path: {uploader_uid}/{case|escalation|feedback id}/{uuid}.{ext}
--                     n8n/service archives: x-archive/{x_post_id}/{uuid}.{ext}
--   fact-bank-assets  private; path: facts/{fact_bank_item_id}/{uuid}.{ext}
--   Public viewing goes through policies below (or server-issued signed URLs),
--   never public buckets, so unverified evidence is never world-readable.
-- -----------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('evidence-media', 'evidence-media', false, 52428800,
   array['image/png', 'image/jpeg', 'image/webp', 'image/gif',
         'video/mp4', 'video/quicktime', 'video/webm',
         'application/pdf', 'text/plain']),
  ('fact-bank-assets', 'fact-bank-assets', false, 52428800,
   array['image/png', 'image/jpeg', 'image/webp',
         'video/mp4', 'video/webm',
         'application/pdf', 'text/plain'])
-- DO UPDATE (not DO NOTHING) is deliberate: still idempotent, and re-running
-- re-asserts that both buckets are PRIVATE with the intended limits.
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- evidence-media
drop policy if exists evidence_owner_insert on storage.objects;
create policy evidence_owner_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'evidence-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists evidence_owner_select on storage.objects;
create policy evidence_owner_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'evidence-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists evidence_public_select on storage.objects;
create policy evidence_public_select on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'evidence-media' and public.storage_object_is_public(bucket_id, name));

drop policy if exists evidence_staff_all on storage.objects;
create policy evidence_staff_all on storage.objects
  for all to authenticated
  using (bucket_id = 'evidence-media' and public.is_staff())
  with check (bucket_id = 'evidence-media' and public.is_staff());

-- fact-bank-assets
drop policy if exists fact_assets_public_select on storage.objects;
create policy fact_assets_public_select on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'fact-bank-assets' and public.storage_object_is_public(bucket_id, name));

drop policy if exists fact_assets_staff_all on storage.objects;
create policy fact_assets_staff_all on storage.objects
  for all to authenticated
  using (bucket_id = 'fact-bank-assets' and public.is_staff())
  with check (bucket_id = 'fact-bank-assets' and public.is_staff());

-- =============================================================================
-- Bootstrap note: promote the first admin with the SQL editor (service role):
--   update public.profiles set role = 'admin' where id = '<auth-user-uuid>';
-- =============================================================================
