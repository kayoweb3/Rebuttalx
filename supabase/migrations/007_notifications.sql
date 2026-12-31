-- =============================================================================
-- TRUTHGUARD247 :: 007_notifications.sql
-- Session 5f: transactional emails to submitters (outbox).
-- Strictly incremental on top of 001–006. Idempotent: safe to re-run.
--
-- One row per email we intend to send. The row is written inside the request
-- that caused it (durable); sending happens after the response and is retried
-- by the daily cron. NO email address is stored here: it is read from
-- auth.users at send time, so deleting the account removes it everywhere.
-- =============================================================================

do $$ begin
  create type public.notification_kind as enum ('case_received', 'case_published', 'case_rejected', 'case_needs_evidence');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.notification_status as enum ('pending', 'sent', 'failed', 'skipped');
exception when duplicate_object then null; end $$;

create table if not exists public.notifications (
  id                  uuid primary key default gen_random_uuid(),
  profile_id          uuid not null references public.profiles (id) on delete cascade,
  case_id             uuid references public.cases (id) on delete cascade,
  kind                public.notification_kind not null,
  status              public.notification_status not null default 'pending',
  -- One email per (kind, case[, draft]); a replayed event never sends twice.
  dedupe_key          text not null unique check (char_length(dedupe_key) <= 200),
  -- Small, non-PII template inputs (e.g. reviewer note, published URL).
  payload             jsonb not null default '{}'::jsonb,
  attempts            integer not null default 0 check (attempts >= 0),
  provider_message_id text check (char_length(provider_message_id) <= 200),
  skip_reason         text check (char_length(skip_reason) <= 200),
  last_error          text check (char_length(last_error) <= 1000),
  sent_at             timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists notifications_retry_idx on public.notifications (status, created_at) where status in ('pending', 'failed');
create index if not exists notifications_case_idx on public.notifications (case_id);

drop trigger if exists notifications_set_updated_at on public.notifications;
create trigger notifications_set_updated_at
  before update on public.notifications
  for each row execute function public.set_updated_at();

alter table public.notifications enable row level security;

-- Users see the emails sent about their own cases; staff see all. Writes: service role only.
drop policy if exists notifications_select_own_or_staff on public.notifications;
create policy notifications_select_own_or_staff on public.notifications
  for select to authenticated
  using (profile_id = (select auth.uid()) or public.is_staff());
