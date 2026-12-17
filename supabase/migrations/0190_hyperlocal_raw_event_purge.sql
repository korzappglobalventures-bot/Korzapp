-- 0190_hyperlocal_raw_event_purge (DBSCHEMA C-190). HYPERLOCAL slice T3 (docs/HYPERLOCAL-PLAN.md, PHASES §15 #112).
-- A partner's raw event payload (and the raw answer of a quote) may hold what the partner chose to echo. Retention is [TBD, client] (recommended 90 days), so:
--   * NO value is invented. Nothing is purged unless the approved config row hyperlocal.raw_event_retention_days exists (a whole number, 7 to 3650; the floor of 7
--     keeps replay and debugging possible and is a developer-chosen technical value, not a business rule). A missing or out-of-range row = 'no_retention_row' / 'bad_retention'.
--   * DRY RUN by default, like the storage sweep (0097): the function only counts, until a SECOND approved row hyperlocal.raw_event_purge_mode = "blank" exists.
--   * It BLANKS, it does not delete: provider_event_raw.payload becomes {"erased":true} and purged_at is stamped; the row, its key and the dedupe table stay, so a replayed
--     event is still recognised and the audit shape is unchanged. provider_quote.raw becomes null. The partitions are never dropped.
--   * Small batches (default 1000, at most 5000), FOR UPDATE SKIP LOCKED, one advisory lock (72004): two runs can never overlap, a long transaction never forms.
--   * Every run that did any work leaves one row in logistics.purge_run (insert-only).
-- Erasure (0186) already blanks a person's payloads at once; this is the age-based rule for everybody else.
set lock_timeout = '5s';

alter table logistics.provider_event_raw add column purged_at timestamptz;
create index provider_event_raw_unpurged_idx on logistics.provider_event_raw (received_at) where purged_at is null;
create index provider_quote_raw_idx on logistics.provider_quote (created_at) where raw is not null;

create table logistics.purge_run (
  id             bigint      generated always as identity primary key,
  ran_at         timestamptz not null default now(),
  mode           text        not null check (mode in ('dry_run', 'blank')),
  retention_days int         not null,
  events         int         not null check (events >= 0),
  quotes         int         not null check (quotes >= 0)
);
alter table logistics.purge_run enable row level security;
alter table logistics.purge_run owner to r_logistics;
revoke all on logistics.purge_run from public, anon, authenticated, service_role;

create function logistics.purge_raw_events(p_batch int default 1000) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_batch int := greatest(1, least(coalesce(p_batch, 1000), 5000));
  v_days  int;
  v_raw   text;
  v_dry   boolean;
  v_cut   timestamptz;
  v_ev    int := 0;
  v_q     int := 0;
begin
  if not pg_try_advisory_xact_lock(72004) then return jsonb_build_object('result', 'busy'); end if;
  select (c.value #>> '{}') into v_raw from platform.config_value c
   where c.key = 'hyperlocal.raw_event_retention_days' and c.scope = 'global' and c.approved_by is not null and c.valid @> now() and jsonb_typeof(c.value) = 'number'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_raw is null then
    return jsonb_build_object('result', 'no_retention_row');
  end if;
  if v_raw !~ '^[0-9]{1,5}$' or v_raw::int not between 7 and 3650 then
    return jsonb_build_object('result', 'bad_retention');
  end if;
  v_days := v_raw::int;
  v_dry := not exists (select 1 from platform.config_value c
                        where c.key = 'hyperlocal.raw_event_purge_mode' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
                          and jsonb_typeof(c.value) = 'string' and (c.value #>> '{}') = 'blank');
  v_cut := now() - make_interval(days => v_days);

  if v_dry then
    select count(*)::int into v_ev from (select 1 from logistics.provider_event_raw r where r.received_at < v_cut and r.purged_at is null limit v_batch) x;
    select count(*)::int into v_q from (select 1 from logistics.provider_quote q where q.created_at < v_cut and q.raw is not null limit v_batch) x;
  else
    with c as (
      select r.id, r.received_at from logistics.provider_event_raw r
       where r.received_at < v_cut and r.purged_at is null
       order by r.received_at limit v_batch for update skip locked)
    update logistics.provider_event_raw r set payload = '{"erased":true}'::jsonb, purged_at = now()
      from c where r.id = c.id and r.received_at = c.received_at;
    get diagnostics v_ev = row_count;
    with c as (
      select q.id from logistics.provider_quote q where q.created_at < v_cut and q.raw is not null order by q.created_at limit v_batch for update skip locked)
    update logistics.provider_quote q set raw = null from c where q.id = c.id;
    get diagnostics v_q = row_count;
  end if;

  if v_ev + v_q > 0 then
    insert into logistics.purge_run (mode, retention_days, events, quotes) values (case when v_dry then 'dry_run' else 'blank' end, v_days, v_ev, v_q);
  end if;
  return jsonb_build_object('result', 'ok', 'mode', case when v_dry then 'dry_run' else 'blank' end, 'retention_days', v_days,
                            'events', v_ev, 'quotes', v_q, 'more', (not v_dry) and (v_ev >= v_batch or v_q >= v_batch));
end $$;
alter function logistics.purge_raw_events(int) owner to postgres;
revoke all on function logistics.purge_raw_events(int) from public, anon, authenticated, service_role;
grant execute on function logistics.purge_raw_events(int) to r_worker, postgres;
