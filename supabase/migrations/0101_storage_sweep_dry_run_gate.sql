-- 0101 storage orphan sweep: a tighter gate for real deletion (docs/DBSCHEMA.md C-104; corrects 0097 / C-100).
--
-- 0097 opened real deletion for a bucket as soon as ANY completed dry run of it existed, however old and even if the bucket was empty. An empty dry run
-- (hosted dev has one for every bucket) says nothing about what a later delete would remove. Owner decision (2026-12-14): a real delete for a bucket needs a
-- COMPLETED, non-aborted dry run of THAT bucket that (a) listed at least one file and (b) finished no more than N days ago. N is the config key
-- storage.orphan_sweep.dry_run_max_age_days: default 7, range 1..90, a technical safety value chosen by the developer (not a business rule), no row seeded.
-- Not "a dry run after the delete config row" (circular). The flow is: dry run -> the owner reads the full candidate list in platform.storage_sweep_run.paths
-- -> a second person approves the config row storage.orphan_sweep.mode = delete -> the next run deletes. The existing run rows are kept (they are evidence);
-- they simply no longer open the gate.
-- Only storage_sweep_begin changes (replaced from its 0097 text). downgrade_reason gains two values so the run record says WHY a delete request was
-- run as a dry run: dry_run_empty (the only fresh dry runs listed no files) and dry_run_stale (the newest usable dry run is older than the limit).
set lock_timeout = '5s';

alter table platform.storage_sweep_run drop constraint storage_sweep_run_downgrade_reason_check;
alter table platform.storage_sweep_run add constraint storage_sweep_run_downgrade_reason_check
  check (downgrade_reason in ('env_switch_off', 'no_prior_dry_run', 'dry_run_empty', 'dry_run_stale'));

create or replace function platform.storage_sweep_begin(p_bucket text, p_allow_delete boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_req    text;
  v_mode   text := 'dry_run';
  v_reason text;
  v_grace  int;
  v_age    int;
  v_id     bigint;
begin
  if p_bucket is null or not (p_bucket = any (platform.storage_sweep_buckets())) then
    raise exception 'bucket_not_allowed' using errcode = 'P0001';
  end if;
  update platform.storage_sweep_run set status = 'failed', abort_reason = 'abandoned', finished_at = pg_catalog.now()
   where status = 'running' and started_at < pg_catalog.now() - interval '2 hours';

  v_req := platform.sweep_cfg_text('storage.orphan_sweep.mode', 'dry_run', array['dry_run', 'delete']);
  v_age := platform.sweep_cfg_int('storage.orphan_sweep.dry_run_max_age_days', 7, 1, 90);
  if v_req = 'delete' then
    if not coalesce(p_allow_delete, false) then
      v_reason := 'env_switch_off';
    elsif exists (select 1 from platform.storage_sweep_run r
                   where r.bucket = p_bucket and r.mode = 'dry_run' and r.status = 'completed' and r.listed >= 1
                     and r.finished_at > pg_catalog.now() - pg_catalog.make_interval(days => v_age)) then
      v_mode := 'delete';
    elsif exists (select 1 from platform.storage_sweep_run r
                   where r.bucket = p_bucket and r.mode = 'dry_run' and r.status = 'completed'
                     and r.finished_at > pg_catalog.now() - pg_catalog.make_interval(days => v_age)) then
      v_reason := 'dry_run_empty';
    elsif exists (select 1 from platform.storage_sweep_run r where r.bucket = p_bucket and r.mode = 'dry_run' and r.status = 'completed') then
      v_reason := 'dry_run_stale';
    else
      v_reason := 'no_prior_dry_run';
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
