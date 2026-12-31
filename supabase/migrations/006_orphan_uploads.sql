-- =============================================================================
-- TRUTHGUARD247 :: 006_orphan_uploads.sql
-- Session 5e: find Storage objects that no media_assets row references
-- ("orphans": abandoned or rolled-back uploads). Strictly incremental on top
-- of 001–005. Idempotent: safe to re-run.
--
-- This only LISTS candidates. Deletion happens through the Storage API
-- (Supabase blocks direct deletes from storage.objects), see
-- src/lib/storage/orphans.ts. service_role only.
-- =============================================================================

create or replace function public.list_orphan_uploads(
  p_bucket text,
  p_older_than_seconds integer,
  p_limit integer
)
returns table (name text, size_bytes bigint, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name,
         coalesce((o.metadata ->> 'size')::bigint, 0) as size_bytes,
         o.created_at
  from storage.objects o
  where o.bucket_id = p_bucket
    and p_bucket in ('evidence-media', 'fact-bank-assets')
    -- Never younger than 6 h, whatever the caller asks: uploads get their
    -- media_assets row seconds after the upload finishes.
    and o.created_at < now() - make_interval(secs => greatest(p_older_than_seconds, 21600))
    -- Only paths the app's own upload code writes. Anything else (e.g. n8n
    -- x-archive/…, manual uploads) is left alone.
    and (
      (p_bucket = 'evidence-media'
        and o.name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{2,5}$')
      or (p_bucket = 'fact-bank-assets'
        and o.name ~ '^facts/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{2,5}$')
    )
    and not exists (
      select 1 from public.media_assets m
      where m.bucket = p_bucket and m.storage_path = o.name
    )
  order by o.created_at
  limit least(greatest(p_limit, 1), 1000);
$$;

revoke all on function public.list_orphan_uploads(text, integer, integer) from public, anon, authenticated;
grant execute on function public.list_orphan_uploads(text, integer, integer) to service_role;
