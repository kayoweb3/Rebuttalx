-- =============================================================================
-- TRUTHGUARD247 :: 009_submitter_review.sql
-- Session 7: advisory submitter review step. The person who triggered a case
-- can check the extracted claim, target post and draft, then confirm or ask
-- for changes. FINAL approval and publishing stay with reviewer/admin only:
-- nothing here can change hitl_status, publication_status or cases.status.
-- Strictly incremental on top of 001–008. Idempotent: safe to re-run.
-- =============================================================================

do $$ begin
  create type public.submitter_review_status as enum ('not_requested', 'pending_submitter', 'confirmed', 'changes_requested');
exception when duplicate_object then null; end $$;

alter table public.cases add column if not exists submitter_review_status public.submitter_review_status not null default 'not_requested';
alter table public.cases add column if not exists submitter_notes text;
alter table public.cases add column if not exists submitter_reviewed_at timestamptz;
-- Which draft version the submitter looked at (a later version makes it stale).
alter table public.cases add column if not exists submitter_reviewed_draft_id uuid references public.rebuttal_drafts (id) on delete set null;
alter table public.cases drop constraint if exists cases_submitter_notes_len;
alter table public.cases add constraint cases_submitter_notes_len check (submitter_notes is null or char_length(submitter_notes) <= 2000);
create index if not exists cases_submitter_review_idx on public.cases (submitter_review_status) where submitter_review_status <> 'not_requested';

-- Submitters must not pre-fill review fields on insert (re-create the 003
-- policy with two extra conditions).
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
    and submitter_review_status = 'not_requested'
    and submitter_notes is null
  );

-- Owners can read every media row attached to their own case (not only the
-- files they uploaded), e.g. evidence a reviewer added.
drop policy if exists media_select_own_case on public.media_assets;
create policy media_select_own_case on public.media_assets
  for select to authenticated
  using (case_id is not null and public.owns_case(case_id));

-- -----------------------------------------------------------------------------
-- Draft preview for the case owner. rebuttal_drafts keeps its staff-only RLS
-- (it holds reviewer ids, n8n ids, publish errors); this returns only the
-- public-facing text of the LATEST draft of the caller's own case.
-- -----------------------------------------------------------------------------
create or replace function public.submitter_draft_preview(p_case_id uuid)
returns table (
  draft_id uuid,
  version integer,
  main_text text,
  thread_replies jsonb,
  language_code public.content_language,
  translation_note text,
  quoted_post_id text,
  hitl_status public.hitl_status,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.id, d.version, d.main_text, d.thread_replies, d.language_code, d.translation_note, d.quoted_post_id, d.hitl_status, d.created_at
  from public.rebuttal_drafts d
  join public.cases c on c.id = d.case_id
  where d.case_id = p_case_id
    and c.submitted_by = (select auth.uid())
  order by d.version desc
  limit 1;
$$;

revoke all on function public.submitter_draft_preview(uuid) from public, anon;
grant execute on function public.submitter_draft_preview(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- The ONLY write path for submitters. Enforced here, not just in the API:
--   - caller owns the case (cases.submitted_by = auth.uid())
--   - case is awaiting human approval and its latest draft is pending_review
--   - review was requested (pending/confirmed/changes_requested; re-answerable
--     until staff decide)
--   - decision is confirmed | changes_requested; note ≤ 2000 chars
-- Writes only the four submitter_* columns.
-- Errors: P0002 not found / not yours · 55000 wrong state · 22023 invalid input.
-- -----------------------------------------------------------------------------
create or replace function public.submit_case_review(
  p_case_id uuid,
  p_decision public.submitter_review_status,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_case public.cases;
  v_draft public.rebuttal_drafts;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = 'P0002';
  end if;
  if p_decision not in ('confirmed', 'changes_requested') then
    raise exception 'decision must be confirmed or changes_requested' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 2000 then
    raise exception 'note is longer than 2000 characters' using errcode = '22023';
  end if;
  if p_decision = 'changes_requested' and (v_note is null or char_length(v_note) < 5) then
    raise exception 'say what should change (at least 5 characters)' using errcode = '22023';
  end if;

  select * into v_case from public.cases c where c.id = p_case_id and c.submitted_by = v_uid for update;
  if not found then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  if v_case.status <> 'awaiting_human_approval' then
    raise exception 'this case is no longer open for your review' using errcode = '55000';
  end if;
  if v_case.submitter_review_status = 'not_requested' then
    raise exception 'no review has been requested for this case' using errcode = '55000';
  end if;

  select * into v_draft from public.rebuttal_drafts d where d.case_id = p_case_id order by d.version desc limit 1;
  if not found or v_draft.hitl_status <> 'pending_review' then
    raise exception 'there is no draft waiting for review' using errcode = '55000';
  end if;

  update public.cases
     set submitter_review_status = p_decision,
         submitter_notes = v_note,
         submitter_reviewed_at = now(),
         submitter_reviewed_draft_id = v_draft.id
   where id = p_case_id;

  return jsonb_build_object(
    'case_id', v_case.id, 'case_ref', v_case.case_ref,
    'previous', v_case.submitter_review_status, 'status', p_decision,
    'draft_id', v_draft.id, 'draft_version', v_draft.version
  );
end;
$$;

revoke all on function public.submit_case_review(uuid, public.submitter_review_status, text) from public, anon;
grant execute on function public.submit_case_review(uuid, public.submitter_review_status, text) to authenticated;

-- Email to the submitter when their review is requested (migration 007 outbox).
alter type public.notification_kind add value if not exists 'case_review_requested';
