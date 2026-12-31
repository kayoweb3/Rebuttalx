-- =============================================================================
-- TRUTHGUARD247 :: 003_case_assignment.sql
-- Session 3 (review/admin dashboards): case triage assignment.
-- Strictly incremental on top of 001 + 002. Idempotent: safe to re-run.
-- =============================================================================

-- 1. Assign a case to a reviewer/admin for triage.
alter table public.cases
  add column if not exists assigned_to uuid references public.profiles (id) on delete set null;

create index if not exists cases_assigned_to_idx on public.cases (assigned_to);

-- 2. Submitters must not pre-assign their own case (re-create the 001 policy
--    with one extra condition: assigned_to is null).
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
    and assigned_to is null
  );
