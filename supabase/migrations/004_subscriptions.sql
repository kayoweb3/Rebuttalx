-- =============================================================================
-- TRUTHGUARD247 :: 004_subscriptions.sql
-- Session 5a: SaaS subscription foundation (plans, usage quotas, billing events).
-- Strictly incremental on top of 001–003. Idempotent: safe to re-run.
--
-- Public civic access is unchanged: anon users still read published/verified
-- content through the existing policies. Billing only meters signed-in intake.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Enums
-- -----------------------------------------------------------------------------
do $$ begin
  create type public.subscription_tier as enum ('free', 'pro', 'organization');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.subscription_status as enum ('active', 'trialing', 'past_due', 'canceled', 'incomplete');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.billing_provider as enum ('lemonsqueezy', 'stripe', 'manual');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.billing_interval as enum ('monthly', 'annual');
exception when duplicate_object then null; end $$;

-- -----------------------------------------------------------------------------
-- 2. subscriptions: one current subscription per profile
-- -----------------------------------------------------------------------------
create table if not exists public.subscriptions (
  id                       uuid primary key default gen_random_uuid(),
  profile_id               uuid not null unique references public.profiles (id) on delete cascade,
  tier                     public.subscription_tier not null default 'free',
  status                   public.subscription_status not null default 'active',
  provider                 public.billing_provider not null default 'manual',
  billing_interval         public.billing_interval,
  -- Lemon Squeezy: customer id, subscription id, variant id (stored as text).
  provider_customer_id     text check (char_length(provider_customer_id) <= 200),
  provider_subscription_id text check (char_length(provider_subscription_id) <= 200),
  plan_code                text check (char_length(plan_code) <= 200),
  -- Provider's own updated_at for the subscription: out-of-order webhooks older
  -- than this are ignored.
  provider_updated_at      timestamptz,
  current_period_start     timestamptz,
  current_period_end       timestamptz,
  cancel_at_period_end     boolean not null default false,
  -- Admin override context (complimentary newsroom/NGO accounts, testing).
  manual_note              text check (char_length(manual_note) <= 500),
  granted_by               uuid references public.profiles (id) on delete set null,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  constraint subscriptions_free_has_no_provider_ids
    check (tier <> 'free' or provider_subscription_id is null)
);

create unique index if not exists subscriptions_provider_sub_uidx
  on public.subscriptions (provider, provider_subscription_id) where provider_subscription_id is not null;
create index if not exists subscriptions_provider_customer_idx
  on public.subscriptions (provider, provider_customer_id) where provider_customer_id is not null;
create index if not exists subscriptions_tier_status_idx on public.subscriptions (tier, status);

drop trigger if exists subscriptions_set_updated_at on public.subscriptions;
create trigger subscriptions_set_updated_at
  before update on public.subscriptions
  for each row execute function public.set_updated_at();

-- Every profile gets a free subscription row (new signups via trigger; existing via backfill).
create or replace function public.handle_new_profile_subscription()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.subscriptions (profile_id) values (new.id)
  on conflict (profile_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_profile_created_subscription on public.profiles;
create trigger on_profile_created_subscription
  after insert on public.profiles
  for each row execute function public.handle_new_profile_subscription();

insert into public.subscriptions (profile_id)
select p.id from public.profiles p
on conflict (profile_id) do nothing;

-- -----------------------------------------------------------------------------
-- 3. usage_counters: per profile per UTC calendar month (e.g. '2026-12')
-- -----------------------------------------------------------------------------
create table if not exists public.usage_counters (
  profile_id    uuid not null references public.profiles (id) on delete cascade,
  period_ym     text not null check (period_ym ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  submissions   integer not null default 0 check (submissions >= 0),
  video_uploads integer not null default 0 check (video_uploads >= 0),
  escalations   integer not null default 0 check (escalations >= 0),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (profile_id, period_ym)
);

drop trigger if exists usage_counters_set_updated_at on public.usage_counters;
create trigger usage_counters_set_updated_at
  before update on public.usage_counters
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. billing_events: webhook idempotency + audit (provider payload, no card data)
-- -----------------------------------------------------------------------------
create table if not exists public.billing_events (
  id           uuid primary key default gen_random_uuid(),
  provider     public.billing_provider not null,
  -- Lemon Squeezy sends no unique event id: the key is sha256 of the raw signed body.
  event_key    text not null,
  event_type   text not null check (char_length(event_type) <= 100),
  profile_id   uuid references public.profiles (id) on delete set null,
  outcome      text not null check (outcome in ('applied', 'ignored')),
  details      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  unique (provider, event_key)
);

create index if not exists billing_events_created_idx on public.billing_events (created_at desc);

-- -----------------------------------------------------------------------------
-- 5. Quota functions. Atomic check-and-increment; callable by service_role only
--    (the limits are parameters, so clients must never call them directly).
-- -----------------------------------------------------------------------------
create or replace function public.consume_quota(
  p_profile_id uuid,
  p_submissions integer,
  p_video_uploads integer,
  p_escalations integer,
  p_max_submissions integer,   -- null = unlimited
  p_max_video_uploads integer,
  p_max_escalations integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_period text := to_char(now() at time zone 'utc', 'YYYY-MM');
  v_row public.usage_counters;
begin
  if least(p_submissions, p_video_uploads, p_escalations) < 0 then
    raise exception 'quota amounts must be >= 0' using errcode = '22023';
  end if;

  insert into public.usage_counters (profile_id, period_ym) values (p_profile_id, v_period)
  on conflict (profile_id, period_ym) do nothing;

  update public.usage_counters u
     set submissions   = u.submissions + p_submissions,
         video_uploads = u.video_uploads + p_video_uploads,
         escalations   = u.escalations + p_escalations
   where u.profile_id = p_profile_id
     and u.period_ym = v_period
     and (p_max_submissions   is null or u.submissions   + p_submissions   <= p_max_submissions)
     and (p_max_video_uploads is null or u.video_uploads + p_video_uploads <= p_max_video_uploads)
     and (p_max_escalations   is null or u.escalations   + p_escalations   <= p_max_escalations)
  returning * into v_row;

  if found then
    return jsonb_build_object('ok', true, 'period_ym', v_period, 'submissions', v_row.submissions,
      'video_uploads', v_row.video_uploads, 'escalations', v_row.escalations);
  end if;

  select * into v_row from public.usage_counters u where u.profile_id = p_profile_id and u.period_ym = v_period;
  return jsonb_build_object('ok', false, 'period_ym', v_period, 'submissions', v_row.submissions,
    'video_uploads', v_row.video_uploads, 'escalations', v_row.escalations);
end;
$$;

-- Gives back usage consumed for a request that failed afterwards.
create or replace function public.release_quota(
  p_profile_id uuid,
  p_period_ym text,
  p_submissions integer,
  p_video_uploads integer,
  p_escalations integer
)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.usage_counters u
     set submissions   = greatest(0, u.submissions - greatest(p_submissions, 0)),
         video_uploads = greatest(0, u.video_uploads - greatest(p_video_uploads, 0)),
         escalations   = greatest(0, u.escalations - greatest(p_escalations, 0))
   where u.profile_id = p_profile_id and u.period_ym = p_period_ym;
$$;

revoke all on function public.consume_quota(uuid, integer, integer, integer, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.release_quota(uuid, text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_quota(uuid, integer, integer, integer, integer, integer, integer) to service_role;
grant execute on function public.release_quota(uuid, text, integer, integer, integer) to service_role;

-- -----------------------------------------------------------------------------
-- 6. Row Level Security
--    Users: read own subscription + usage. Staff: read all. Admins: change
--    subscriptions (manual overrides). Usage + billing events: service_role only.
-- -----------------------------------------------------------------------------
alter table public.subscriptions  enable row level security;
alter table public.usage_counters enable row level security;
alter table public.billing_events enable row level security;

drop policy if exists subscriptions_select_own_or_staff on public.subscriptions;
create policy subscriptions_select_own_or_staff on public.subscriptions
  for select to authenticated
  using (profile_id = (select auth.uid()) or public.is_staff());

drop policy if exists subscriptions_update_admin on public.subscriptions;
create policy subscriptions_update_admin on public.subscriptions
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists subscriptions_insert_admin on public.subscriptions;
create policy subscriptions_insert_admin on public.subscriptions
  for insert to authenticated
  with check (public.is_admin());

drop policy if exists usage_counters_select_own_or_staff on public.usage_counters;
create policy usage_counters_select_own_or_staff on public.usage_counters
  for select to authenticated
  using (profile_id = (select auth.uid()) or public.is_staff());

drop policy if exists billing_events_select_staff on public.billing_events;
create policy billing_events_select_staff on public.billing_events
  for select to authenticated
  using (public.is_staff());
