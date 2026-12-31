-- =============================================================================
-- TRUTHGUARD247 :: 005_rate_limits.sql
-- Session 5b: burst rate limiting for submissions (fixed windows, per subject).
-- Strictly incremental on top of 001–004. Idempotent: safe to re-run.
--
-- Subjects are a user id or an HMAC of the client IP (raw IPs are never stored).
-- Only the server (service_role) touches this table, through rate_limit_hit().
-- =============================================================================

create table if not exists public.rate_limit_counters (
  bucket       text not null check (char_length(bucket) <= 64),
  subject      text not null check (char_length(subject) <= 128),
  window_start timestamptz not null,
  hits         integer not null default 0 check (hits >= 0),
  primary key (bucket, subject, window_start)
);

create index if not exists rate_limit_counters_window_idx on public.rate_limit_counters (window_start);

alter table public.rate_limit_counters enable row level security;
-- No policies: anon/authenticated cannot read or write. service_role bypasses RLS.

-- Counts one hit and says whether it is within the limit. Denied attempts count
-- too, so hammering does not reset anything. Old windows are pruned occasionally.
create or replace function public.rate_limit_hit(
  p_bucket text,
  p_subject text,
  p_window_seconds integer,
  p_limit integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window timestamptz;
  v_hits integer;
begin
  if p_window_seconds < 1 or p_window_seconds > 86400 or p_limit < 1 then
    raise exception 'invalid rate limit parameters' using errcode = '22023';
  end if;
  v_window := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);

  insert into public.rate_limit_counters as c (bucket, subject, window_start, hits)
  values (p_bucket, p_subject, v_window, 1)
  on conflict (bucket, subject, window_start) do update set hits = c.hits + 1
  returning c.hits into v_hits;

  if random() < 0.01 then
    delete from public.rate_limit_counters where window_start < now() - interval '2 days';
  end if;

  return jsonb_build_object(
    'allowed', v_hits <= p_limit,
    'hits', v_hits,
    'retry_after', greatest(1, ceil(extract(epoch from (v_window + make_interval(secs => p_window_seconds) - now())))::integer)
  );
end;
$$;

revoke all on function public.rate_limit_hit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, text, integer, integer) to service_role;
