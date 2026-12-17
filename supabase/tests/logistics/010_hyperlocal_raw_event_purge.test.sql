-- pgTAP: the raw partner event purge (migration 0190, DBSCHEMA C-190). Nothing happens without an approved retention row; dry run by default; blanks, never deletes. Rolled back. Ids prefixed 90.
begin;
set local search_path to extensions, public;
select no_plan();

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
select 'env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a900000-0000-7000-8000-0000000000a2', 'test dev marker'
 where not exists (select 1 from platform.config_value where key = 'env.name');
insert into logistics.provider_account (id, provider, status, priority, api_version, credentials_ref)
values ('a1900000-0000-7000-8000-000000000001', 'mock', 'sandbox', 1, 'mock-1', 'MOCK_HYPERLOCAL_SECRET');

-- 3 old events (40 days), 1 recent, 2 old quotes with raw, 1 recent quote with raw; dedupe rows alongside
insert into logistics.provider_event_raw (provider, event_key, booking_external_id, payload, received_at)
select 'mock', 'old-' || n, 'ext-900', '{"rider":{"name":"Ravi"}}'::jsonb, now() - interval '40 days' from generate_series(1, 3) n;
insert into logistics.provider_event_raw (provider, event_key, booking_external_id, payload, received_at)
values ('mock', 'new-1', 'ext-900', '{"rider":{"name":"Ravi"}}'::jsonb, now() - interval '1 day');
insert into logistics.provider_event_dedupe (provider, event_key) values ('mock', 'old-1'), ('mock', 'new-1');
insert into logistics.provider_quote (provider_account_id, pickup_pincode, drop_pincode, serviceable, fare_paise, eta_minutes, expires_at, created_at, raw) values
  ('a1900000-0000-7000-8000-000000000001', '302001', '302101', true, 5000, 20, now() - interval '39 days', now() - interval '40 days', '{"x":1}'::jsonb),
  ('a1900000-0000-7000-8000-000000000001', '302001', '302102', true, 5000, 20, now() - interval '39 days', now() - interval '40 days', '{"x":1}'::jsonb),
  ('a1900000-0000-7000-8000-000000000001', '302001', '302103', true, 5000, 20, now() + interval '5 minutes', now(), '{"x":1}'::jsonb);

-- permissions
select is(has_function_privilege(r, 'logistics.purge_raw_events(int)', 'EXECUTE'), e, r || ' EXECUTE = ' || e)
  from (values ('anon', false), ('authenticated', false), ('service_role', false), ('r_worker', true)) v(r, e);
select is(has_table_privilege('authenticated', 'logistics.purge_run', 'SELECT'), false, 'purge_run is not readable by clients');

-- A. no row: nothing happens
select is(logistics.purge_raw_events() ->> 'result', 'no_retention_row', 'A. no retention row: nothing');
select is((select count(*)::int from logistics.provider_event_raw where purged_at is not null), 0, 'A. nothing blanked');

-- B. a bad row (unapproved, below the floor, wrong type) counts as no row / bad
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('hyperlocal.raw_event_retention_days', 'global', '30'::jsonb, 'int', tstzrange(now() - interval '1 day', null, '[)'), '0a900000-0000-7000-8000-0000000000a2', 'not approved');
select is(logistics.purge_raw_events() ->> 'result', 'no_retention_row', 'B. an unapproved row is ignored');
update platform.config_value set approved_by = '0a900000-0000-7000-8000-0000000000a1', value = '3'::jsonb where key = 'hyperlocal.raw_event_retention_days';
select is(logistics.purge_raw_events() ->> 'result', 'bad_retention', 'B. below the floor of 7 days: refused');
update platform.config_value set value = '"30"'::jsonb where key = 'hyperlocal.raw_event_retention_days';
select is(logistics.purge_raw_events() ->> 'result', 'no_retention_row', 'B. a text value is not a number: ignored');
update platform.config_value set value = '99999'::jsonb where key = 'hyperlocal.raw_event_retention_days';
select is(logistics.purge_raw_events() ->> 'result', 'bad_retention', 'B. above 3650: refused');
update platform.config_value set value = '30'::jsonb where key = 'hyperlocal.raw_event_retention_days';

-- C. dry run (no mode row): counts only
select is(logistics.purge_raw_events() #>> '{mode}', 'dry_run', 'C. default is a dry run');
select is((logistics.purge_raw_events() ->> 'events')::int, 3, 'C. it counts the 3 old events');
select is((logistics.purge_raw_events() ->> 'quotes')::int, 2, 'C. and the 2 old quotes');
select is((select count(*)::int from logistics.provider_event_raw where purged_at is not null), 0, 'C. nothing changed');
select is((select count(*)::int from logistics.purge_run where mode = 'dry_run'), 3, 'C. each dry run that found work left a row');

-- D. blank mode, batch of 2: bounded, then the rest
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('hyperlocal.raw_event_purge_mode', 'global', '"blank"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a900000-0000-7000-8000-0000000000a2', '0a900000-0000-7000-8000-0000000000a1', 'test');
create temp table r1 as select logistics.purge_raw_events(2) as r;
select is((select (r ->> 'events')::int from r1), 2, 'D. a batch of 2 blanks at most 2 events');
select is((select r ->> 'more' from r1), 'true', 'D. and says there is more');
select is((select (logistics.purge_raw_events(2) ->> 'events')::int), 1, 'D. the next batch takes the last one');
select is((select count(*)::int from logistics.provider_event_raw where purged_at is not null), 3, 'D. three events are blanked');
select is((select count(*)::int from logistics.provider_event_raw where payload = '{"erased":true}'::jsonb), 3, 'D. their payload is the erased marker');
select is((select count(*)::int from logistics.provider_event_raw where payload ->> 'rider' is not null), 1, 'D. the recent event keeps its payload');
select is((select count(*)::int from logistics.provider_event_raw where event_key like 'old-%'), 3, 'D. the rows stay (blanked, not deleted)');
select is((select count(*)::int from logistics.provider_event_dedupe), 2, 'D. the dedupe keys stay');
select is((select count(*)::int from logistics.provider_quote where raw is null), 2, 'D. the old quotes lost their raw answer');
select is((select count(*)::int from logistics.provider_quote where raw is not null), 1, 'D. the recent quote keeps it');
select is((select count(*)::int from logistics.provider_quote), 3, 'D. no quote row is deleted');
select is(logistics.purge_raw_events() ->> 'events', '0', 'D. a further run finds nothing (idempotent)');
select is((select count(*)::int from logistics.purge_run where mode = 'blank'), 2, 'D. two blank runs left a row each; the empty run left none');

-- E. the dedupe protects replays still: the blanked key is still known
select is((select count(*)::int from logistics.provider_event_dedupe where event_key = 'old-1'), 1, 'E. an old event key is still remembered');

select * from finish();
rollback;
