-- 0003_queues_cron
-- Source: docs/DBSCHEMA.md section 4.3 (pgmq lanes) and section 21.3 (retention sweeper).
-- Depends on 0002.
set lock_timeout = '5s';

-- ===== 4.3 pgmq lanes =====
select pgmq.create(q) from unnest(array[
  'payments','orders','delivery','notify','index','ai','settlement','recon'
]) q;
select pgmq.create(q || '_dlq') from unnest(array[
  'payments','orders','delivery','notify','index','ai','settlement','recon'
]) q;

-- pgmq tables live in schema `pgmq`, not exposed; only the worker role touches them.
grant usage on schema pgmq to r_worker;
grant select, insert, update, delete on all tables in schema pgmq to r_worker;
grant usage, select on all sequences in schema pgmq to r_worker;
grant execute on all functions in schema pgmq to r_worker;

-- ===== Sweepers and partition maintenance (pg_cron; "triggers only" per docs/DBSCHEMA.md 2.1) =====

-- idempotency_key: delete rows older than 7 days (batched to avoid long locks).
create or replace function platform.sweep_idempotency_keys() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from platform.idempotency_key
   where created_at < now() - interval '7 days'
     and ctid in (select ctid from platform.idempotency_key
                   where created_at < now() - interval '7 days' limit 5000);
end $$;
alter function platform.sweep_idempotency_keys() owner to r_platform;

-- outbox_event / inbox: integer-range partitioning means pg_partman's own time-based retention
-- does not apply directly (docs/DBSCHEMA.md section 21.3 conflict C2). This finds the boundary id
-- and logs it; it does NOT drop partitions yet — the exact pg_partman call for id-range retention
-- needs verifying against the installed pg_partman version before this is destructive. [TBD]
create or replace function platform.sweep_outbox_partitions() returns void
language plpgsql security definer set search_path = '' as $$
declare v_boundary_id bigint;
begin
  select min(id) into v_boundary_id from platform.outbox_event where occurred_at >= now() - interval '30 days';
  if v_boundary_id is not null then
    raise notice 'outbox retention boundary id=% ; partition drop not yet wired, see docs/DBSCHEMA.md 21.3', v_boundary_id;
  end if;
end $$;
alter function platform.sweep_outbox_partitions() owner to r_platform;

select cron.schedule('sweep-idempotency-keys', '*/15 * * * *', $$select platform.sweep_idempotency_keys()$$);
select cron.schedule('outbox-retention-check', '0 4 * * *', $$select platform.sweep_outbox_partitions()$$);
select cron.schedule('partman-run-maintenance', '*/10 * * * *', $$call partman.run_maintenance_proc()$$);
select cron.schedule('cron-job-run-details-purge', '0 3 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '14 days'$$);
