-- =============================================================================
-- TRUTHGUARD247 :: 002_inquiries.sql
-- Contact / partnership / case-investigation enquiries (spec Components 1E + 10).
-- Contains PII -> owner + staff only, same model as public_feedback.
-- Strictly incremental on top of 001 (requires its helpers: set_updated_at,
-- is_staff, owns_case, case_is_public, feedback_status). Idempotent: safe to re-run.
-- =============================================================================

do $$ begin
  create type public.inquiry_category as enum (
    'media_partnership',
    'research',
    'legal',
    'fact_checking_contributor',
    'case_question',
    'general'
  );
exception when duplicate_object then null;
end $$;

create table if not exists public.inquiries (
  id              uuid primary key default gen_random_uuid(),
  submitted_by    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  category        public.inquiry_category not null,
  case_id         uuid references public.cases (id) on delete set null,
  contact_name    text not null check (char_length(contact_name) between 1 and 120),
  contact_email   text not null check (char_length(contact_email) <= 254),
  organization    text check (char_length(organization) <= 200),
  subject         text not null check (char_length(subject) between 3 and 200),
  message         text not null check (char_length(message) between 10 and 4000),
  status          public.feedback_status not null default 'new',
  assigned_to     uuid references public.profiles (id) on delete set null,
  staff_response  text,
  resolved_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists inquiries_status_idx on public.inquiries (status);
create index if not exists inquiries_submitted_by_idx on public.inquiries (submitted_by);

drop trigger if exists inquiries_set_updated_at on public.inquiries;
create trigger inquiries_set_updated_at
  before update on public.inquiries
  for each row execute function public.set_updated_at();

alter table public.inquiries enable row level security;

drop policy if exists inquiries_insert_own on public.inquiries;
create policy inquiries_insert_own on public.inquiries
  for insert to authenticated
  with check (
    submitted_by = (select auth.uid())
    and status = 'new'
    and assigned_to is null
    and staff_response is null
    and (case_id is null or public.owns_case(case_id) or public.case_is_public(case_id))
  );

drop policy if exists inquiries_select_own on public.inquiries;
create policy inquiries_select_own on public.inquiries
  for select to authenticated
  using (submitted_by = (select auth.uid()));

drop policy if exists inquiries_staff_all on public.inquiries;
create policy inquiries_staff_all on public.inquiries
  for all to authenticated
  using (public.is_staff())
  with check (public.is_staff());
