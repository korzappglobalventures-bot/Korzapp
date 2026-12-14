-- 0093 storage orphan sweep: the database side of the worker job that deletes Storage files no row points to (docs/DBSCHEMA.md C-95,
-- docs/05-system-design.md worker module "platform", apps/worker/src/platform/jobs/storage-orphan-sweep.ts).
--
-- WHAT IT DOES
--   The worker asks these functions which files of an ALLOWED bucket are unreferenced and older than the grace period, then deletes them through
--   the Storage API (the database cannot delete Storage blobs). Every decision that protects data lives here, not in the worker:
--     * ALLOWLIST, not denylist: exactly five buckets, each with its own reference rule inside platform.storage_sweep_objects(). Any other bucket
--       (kyc-documents, payout-proof, cms-banners, a typo) raises 'bucket_not_allowed'. A new bucket is added by editing platform.storage_sweep_buckets()
--       AND the rule list below AND the tests, on purpose; nothing is picked up automatically.
--     * kyc-documents and payout-proof are deliberately NOT on the list: their retention rules are [VERIFY - CA/counsel] / [TBD] (DBSCHEMA 588,
--       SELLER-ONBOARDING.md 166, finance retention). Add them only when those rules are written down.
--     * DRY RUN is the default. Real deletion needs ALL of: config row storage.orphan_sweep.mode = 'delete' (approved, so a second person), the
--       worker's STORAGE_SWEEP_ALLOW_DELETE=true, and at least one completed dry run of that bucket in platform.storage_sweep_run.
--     * A run record per bucket per run; a dry run keeps EVERY candidate path in the record (the owner reads the list before approving deletion).
--     * One advisory lock for the whole pass: a second worker skips.
--
-- REFERENCE RULES (a file is referenced if ...)
--   product-media   catalog.media.storage_path = 'product-media/' || name   (0060), or catalog.listing_card.image_path is that path (read model copy)
--   pack-proof      catalog.media.storage_path = 'pack-proof/' || name      (0062)
--   delivery-proof  catalog.media.storage_path = 'delivery-proof/' || name  (0088)
--   store-logos     parties.seller_profile.logo_path = name                 (0043, no bucket prefix)
--   data-exports    a compliance.data_export_request with status requested / building / ready has user_id and id that spell the path (0064)
--
-- TECHNICAL SAFETY VALUES (chosen by the developer, not business rules; each is an approved platform.config_value row away from changing; no row = default)
--   storage.orphan_grace_days               7     1..365   a file younger than this is never touched (longer than any upload-then-confirm flow); 1 is the floor
--   storage.orphan_sweep.max_delete_per_run 500   1..5000  per bucket per run
--   storage.orphan_sweep.max_orphan_pct     20    1..100   the worker aborts a bucket when candidates exceed this share of its files ...
--   storage.orphan_sweep.min_files_floor    20    0..100000  ... AND exceed this number of files (so a tiny bucket does not trip it)
--   storage.orphan_sweep.interval_hours     24    1..720   cadence per bucket
--   storage.orphan_sweep.mode               dry_run  text 'dry_run' | 'delete'
-- No config rows are seeded: a seeded row would skip the maker-checker approval that config_value enforces.
--
-- Deviation (logged as C-95): these functions read tables of several modules (catalog, parties, compliance). One place, read-only, SECURITY DEFINER
-- owned by postgres, EXECUTE for r_worker and postgres only. The alternative (a function per module) would split one allowlist across five files.
set lock_timeout = '5s';

-- =====================================================================================================================
-- Run record
-- =====================================================================================================================
create table platform.storage_sweep_run (
  id            bigint generated always as identity primary key,
  bucket        text not null,
  mode          text not null check (mode in ('dry_run', 'delete')),
  requested_mode text not null check (requested_mode in ('dry_run', 'delete')),   -- what the config row asked for
  downgrade_reason text check (downgrade_reason in ('env_switch_off', 'no_prior_dry_run')),
  status        text not null default 'running' check (status in ('running', 'completed', 'aborted', 'failed')),
  abort_reason  text check (char_length(abort_reason) <= 120),
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  grace_days    int not null check (grace_days >= 1),
  listed        int not null default 0,       -- files in the bucket
  referenced    int not null default 0,       -- of those, files a row points to
  candidates    int not null default 0,       -- unreferenced and older than the grace period
  deleted       int not null default 0,
  errors        int not null default 0,
  paths         jsonb not null default '[]'::jsonb  -- dry run: EVERY candidate path found; delete: the paths it tried to delete
);
create index storage_sweep_run_bucket on platform.storage_sweep_run (bucket, started_at desc);
alter table platform.storage_sweep_run enable row level security;   -- deny-all: only the functions below touch it
revoke all on platform.storage_sweep_run from public, anon, authenticated, service_role;

-- =====================================================================================================================
-- Config readers (same shape as compliance.config_int: approved row, global scope, currently valid; out of range = default)
-- =====================================================================================================================
create function platform.sweep_cfg_int(p_key text, p_default int, p_min int, p_max int) returns int
language plpgsql stable security definer set search_path = '' as $$
declare v int;
begin
  select (c.value #>> '{}')::int into v
    from platform.config_value c
   where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> pg_catalog.now()
     and pg_catalog.jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,6}$'
   order by pg_catalog.lower(c.valid) desc, c.id desc limit 1;
  if v is null or v < p_min or v > p_max then return p_default; end if;
  return v;
end $$;

create function platform.sweep_cfg_text(p_key text, p_default text, p_allowed text[]) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v text;
begin
  select c.value #>> '{}' into v
    from platform.config_value c
   where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> pg_catalog.now()
     and pg_catalog.jsonb_typeof(c.value) = 'string'
   order by pg_catalog.lower(c.valid) desc, c.id desc limit 1;
  if v is null or not (v = any (p_allowed)) then return p_default; end if;
  return v;
end $$;

-- =====================================================================================================================
-- The allowlist and the reference rules
-- =====================================================================================================================
create function platform.storage_sweep_buckets() returns text[]
language sql immutable set search_path = '' as $$
  select array['product-media', 'store-logos', 'pack-proof', 'delivery-proof', 'data-exports']::text[]
$$;

-- Every object of the bucket with: referenced (a row points to it) and old_enough (older than the grace period). p_names narrows to given names.
-- Folder placeholders made by the dashboard are skipped. A bucket outside the allowlist raises; so does a grace period under one day.
create function platform.storage_sweep_objects(p_bucket text, p_grace_days int, p_names text[] default null)
returns table (name text, referenced boolean, old_enough boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_bucket is null or not (p_bucket = any (platform.storage_sweep_buckets())) then
    raise exception 'bucket_not_allowed' using errcode = 'P0001';
  end if;
  if p_grace_days is null or p_grace_days < 1 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'grace period must be at least 1 day';
  end if;

  if p_bucket = 'product-media' then
    return query
      select o.name, (exists (select 1 from catalog.media m where m.storage_path = 'product-media/' || o.name)
                      or exists (select 1 from catalog.listing_card c where c.image_path in ('product-media/' || o.name, o.name))),
             pg_catalog.greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  elsif p_bucket = 'pack-proof' then
    return query
      select o.name, exists (select 1 from catalog.media m where m.storage_path = 'pack-proof/' || o.name),
             pg_catalog.greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  elsif p_bucket = 'delivery-proof' then
    return query
      select o.name, exists (select 1 from catalog.media m where m.storage_path = 'delivery-proof/' || o.name),
             pg_catalog.greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  elsif p_bucket = 'store-logos' then
    return query
      select o.name, exists (select 1 from parties.seller_profile p where p.logo_path = o.name),
             pg_catalog.greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  elsif p_bucket = 'data-exports' then
    return query
      select o.name, exists (select 1 from compliance.data_export_request e
                              where e.status in ('requested', 'building', 'ready')
                                and o.name = 'users/' || e.user_id::text || '/exports/' || e.id::text || '.json'),
             pg_catalog.greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  else
    -- on the allowlist but without a rule: refuse rather than guess (guards a half-finished edit of the list)
    raise exception 'bucket_not_allowed' using errcode = 'P0001', detail = 'no reference rule';
  end if;
end $$;

-- Counts for the safety checks: files in the bucket, files a row points to, deletable candidates.
create function platform.storage_sweep_stats(p_bucket text, p_grace_days int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'listed',     pg_catalog.count(*)::int,
    'referenced', pg_catalog.count(*) filter (where x.referenced)::int,
    'candidates', pg_catalog.count(*) filter (where not x.referenced and x.old_enough)::int)
  from platform.storage_sweep_objects(p_bucket, p_grace_days) x
$$;

-- Candidate names, in name order, after p_after (keyset paging).
create function platform.storage_sweep_candidates(p_bucket text, p_grace_days int, p_limit int, p_after text default null)
returns table (name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 5000 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'limit must be between 1 and 5000';
  end if;
  return query
    select x.name from platform.storage_sweep_objects(p_bucket, p_grace_days) x
     where not x.referenced and x.old_enough and (p_after is null or x.name > p_after)
     order by x.name limit p_limit;
end $$;

-- Of the given names, those that are STILL unreferenced and old enough (run right before a delete batch).
create function platform.storage_sweep_recheck(p_bucket text, p_grace_days int, p_names text[]) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.array_agg(x.name order by x.name), '{}'::text[])
    from platform.storage_sweep_objects(p_bucket, p_grace_days, p_names) x
   where not x.referenced and x.old_enough
$$;

-- =====================================================================================================================
-- Run control
-- =====================================================================================================================
create function platform.storage_sweep_lock() returns boolean
language sql security definer set search_path = '' as $$
  select pg_catalog.pg_try_advisory_lock(pg_catalog.hashtext('platform.storage_sweep'))
$$;

create function platform.storage_sweep_unlock() returns boolean
language sql security definer set search_path = '' as $$
  select pg_catalog.pg_advisory_unlock(pg_catalog.hashtext('platform.storage_sweep'))
$$;

-- True when this bucket has no finished run (completed or aborted) inside the interval. A failed run does not block the next try.
create function platform.storage_sweep_due(p_bucket text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_bucket = any (platform.storage_sweep_buckets())
     and not exists (select 1 from platform.storage_sweep_run r
                      where r.bucket = p_bucket and r.status in ('completed', 'aborted')
                        and r.finished_at > pg_catalog.now() - pg_catalog.make_interval(hours => platform.sweep_cfg_int('storage.orphan_sweep.interval_hours', 24, 1, 720)))
$$;

-- Opens a run record and decides the mode. Real deletion needs: config mode = delete AND p_allow_delete (the worker's env switch) AND a completed dry run of
-- this bucket. Otherwise the run is a dry run and says why. Marks runs left 'running' for over two hours as failed (a crashed worker).
create function platform.storage_sweep_begin(p_bucket text, p_allow_delete boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_req    text;
  v_mode   text := 'dry_run';
  v_reason text;
  v_grace  int;
  v_id     bigint;
begin
  if p_bucket is null or not (p_bucket = any (platform.storage_sweep_buckets())) then
    raise exception 'bucket_not_allowed' using errcode = 'P0001';
  end if;
  update platform.storage_sweep_run set status = 'failed', abort_reason = 'abandoned', finished_at = pg_catalog.now()
   where status = 'running' and started_at < pg_catalog.now() - interval '2 hours';

  v_req := platform.sweep_cfg_text('storage.orphan_sweep.mode', 'dry_run', array['dry_run', 'delete']);
  if v_req = 'delete' then
    if not coalesce(p_allow_delete, false) then
      v_reason := 'env_switch_off';
    elsif not exists (select 1 from platform.storage_sweep_run r where r.bucket = p_bucket and r.mode = 'dry_run' and r.status = 'completed') then
      v_reason := 'no_prior_dry_run';
    else
      v_mode := 'delete';
    end if;
  end if;
  v_grace := platform.sweep_cfg_int('storage.orphan_grace_days', 7, 1, 365);

  insert into platform.storage_sweep_run (bucket, mode, requested_mode, downgrade_reason, grace_days)
  values (p_bucket, v_mode, v_req, v_reason, v_grace) returning id into v_id;

  return pg_catalog.jsonb_build_object(
    'run_id', v_id, 'mode', v_mode, 'requested_mode', v_req, 'downgrade_reason', v_reason, 'grace_days', v_grace,
    'max_delete_per_run', platform.sweep_cfg_int('storage.orphan_sweep.max_delete_per_run', 500, 1, 5000),
    'max_orphan_pct', platform.sweep_cfg_int('storage.orphan_sweep.max_orphan_pct', 20, 1, 100),
    'min_files_floor', platform.sweep_cfg_int('storage.orphan_sweep.min_files_floor', 20, 0, 100000));
end $$;

-- Closes the run. A run that deleted something also writes one audit row (counts only).
create function platform.storage_sweep_finish(
  p_run_id bigint, p_status text, p_abort_reason text, p_listed int, p_referenced int, p_candidates int, p_deleted int, p_errors int, p_paths jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
declare r platform.storage_sweep_run%rowtype;
begin
  if p_status not in ('completed', 'aborted', 'failed') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  update platform.storage_sweep_run
     set status = p_status, abort_reason = left(p_abort_reason, 120), finished_at = pg_catalog.now(),
         listed = coalesce(p_listed, 0), referenced = coalesce(p_referenced, 0), candidates = coalesce(p_candidates, 0),
         deleted = coalesce(p_deleted, 0), errors = coalesce(p_errors, 0),
         paths = case when pg_catalog.jsonb_typeof(p_paths) = 'array' then p_paths else '[]'::jsonb end
   where id = p_run_id and status = 'running'
   returning * into r;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if r.mode = 'delete' and r.deleted > 0 then
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (null, 'system', 'storage.orphan_sweep.delete', 'storage.bucket', r.bucket, null, null,
            pg_catalog.jsonb_build_object('run_id', r.id, 'deleted', r.deleted, 'errors', r.errors, 'grace_days', r.grace_days));
  end if;
end $$;

-- =====================================================================================================================
-- Privileges: worker and postgres only
-- =====================================================================================================================
alter function platform.sweep_cfg_int(text, int, int, int)                    owner to postgres;
alter function platform.sweep_cfg_text(text, text, text[])                    owner to postgres;
alter function platform.storage_sweep_buckets()                               owner to postgres;
alter function platform.storage_sweep_objects(text, int, text[])              owner to postgres;
alter function platform.storage_sweep_stats(text, int)                        owner to postgres;
alter function platform.storage_sweep_candidates(text, int, int, text)        owner to postgres;
alter function platform.storage_sweep_recheck(text, int, text[])              owner to postgres;
alter function platform.storage_sweep_lock()                                  owner to postgres;
alter function platform.storage_sweep_unlock()                                owner to postgres;
alter function platform.storage_sweep_due(text)                               owner to postgres;
alter function platform.storage_sweep_begin(text, boolean)                    owner to postgres;
alter function platform.storage_sweep_finish(bigint, text, text, int, int, int, int, int, jsonb) owner to postgres;

revoke all on function platform.sweep_cfg_int(text, int, int, int)                    from public, anon, authenticated, service_role;
revoke all on function platform.sweep_cfg_text(text, text, text[])                    from public, anon, authenticated, service_role;
revoke all on function platform.storage_sweep_buckets()                               from public, anon, authenticated, service_role;
revoke all on function platform.storage_sweep_objects(text, int, text[])              from public, anon, authenticated, service_role;
revoke all on function platform.storage_sweep_stats(text, int)                        from public, anon, authenticated, service_role;
revoke all on function platform.storage_sweep_candidates(text, int, int, text)        from public, anon, authenticated, service_role;
revoke all on function platform.storage_sweep_recheck(text, int, text[])              from public, anon, authenticated, service_role;
revoke all on function platform.storage_sweep_lock()                                  from public, anon, authenticated, service_role;
revoke all on function platform.storage_sweep_unlock()                                from public, anon, authenticated, service_role;
revoke all on function platform.storage_sweep_due(text)                               from public, anon, authenticated, service_role;
revoke all on function platform.storage_sweep_begin(text, boolean)                    from public, anon, authenticated, service_role;
revoke all on function platform.storage_sweep_finish(bigint, text, text, int, int, int, int, int, jsonb) from public, anon, authenticated, service_role;

grant execute on function platform.storage_sweep_stats(text, int)                        to r_worker, postgres;
grant execute on function platform.storage_sweep_candidates(text, int, int, text)        to r_worker, postgres;
grant execute on function platform.storage_sweep_recheck(text, int, text[])              to r_worker, postgres;
grant execute on function platform.storage_sweep_lock()                                  to r_worker, postgres;
grant execute on function platform.storage_sweep_unlock()                                to r_worker, postgres;
grant execute on function platform.storage_sweep_due(text)                               to r_worker, postgres;
grant execute on function platform.storage_sweep_begin(text, boolean)                    to r_worker, postgres;
grant execute on function platform.storage_sweep_finish(bigint, text, text, int, int, int, int, int, jsonb) to r_worker, postgres;
-- sweep_cfg_*, storage_sweep_buckets and storage_sweep_objects are internal: they run as the owner inside the functions above.
