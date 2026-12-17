-- pgTAP: search says 'rider_possible' (migration 0188, DBSCHEMA C-188). The set-based search.delivery_states must agree with search.delivery_state(parties.delivery_offer(...))
-- for every case below, in every phase (chain off, chain on, fee model gone, kill switch on). Rolled back. Ids prefixed 88.
begin;
set local search_path to extensions, public;
select no_plan();

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
select 'env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a880000-0000-7000-8000-0000000000a2', 'test dev marker'
 where not exists (select 1 from platform.config_value where key = 'env.name');

-- sellers: 1 rider only + pickup point, 2 rider only, no point, 3 rider + PICKUP, 4 SELF (no zones) + rider, 5 rider with a fresh UNSERVICEABLE quote,
--          6 rider with a fresh serviceable quote, 7 rider with an EXPIRED unserviceable quote, 8 PICKUP only, 9 rider only but SELF switch irrelevant (suspended seller)
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
select ('5e880000-0000-7000-8000-00000000000' || n)::uuid, ('0a880000-0000-7000-8000-00000000000' || n)::uuid, 'Rider Shop ' || n, 'rd-shop-' || n, 'B', '29',
       'approved', now(), '0a880000-0000-7000-8000-0000000000ff'
  from generate_series(1, 8) n;
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('5e880000-0000-7000-8000-000000000001', '{HYPERLOCAL}'), ('5e880000-0000-7000-8000-000000000002', '{HYPERLOCAL}'),
  ('5e880000-0000-7000-8000-000000000003', '{HYPERLOCAL,PICKUP}'), ('5e880000-0000-7000-8000-000000000004', '{SELF,HYPERLOCAL}'),
  ('5e880000-0000-7000-8000-000000000005', '{HYPERLOCAL}'), ('5e880000-0000-7000-8000-000000000006', '{HYPERLOCAL}'),
  ('5e880000-0000-7000-8000-000000000007', '{HYPERLOCAL}'), ('5e880000-0000-7000-8000-000000000008', '{PICKUP}');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('6e880000-0000-7000-8000-00000000000' || n)::uuid, ('5e880000-0000-7000-8000-00000000000' || n)::uuid, 'W' || n, '{"line1":"1 Road"}'::jsonb, '30200' || n
  from generate_series(1, 8) n where n <> 2;

create function pg_temp.states() returns table (n int, st text, via_offer text) language sql as $$
  select right(x.seller_id::text, 1)::int, x.state, search.delivery_state(parties.delivery_offer(x.seller_id, '560001'))
    from search.delivery_states((select array_agg(('5e880000-0000-7000-8000-00000000000' || k)::uuid) from generate_series(1, 8) k), '560001') x
   order by 1 $$;
create function pg_temp.st(p int) returns text language sql as $$ select st from pg_temp.states() where n = p $$;
create function pg_temp.parity() returns int language sql as $$ select count(*)::int from pg_temp.states() where st is distinct from via_offer $$;

-- phase A: nothing configured: no rider answer anywhere (today's state)
select is(pg_temp.st(1), 'not_available', 'A. chain off: a rider-only shop is not available');
select is(pg_temp.st(3), 'pickup_only', 'A. chain off: rider + PICKUP is pickup only');
select is(pg_temp.st(4), 'area_unlisted', 'A. chain off: SELF still answers');
select is(pg_temp.parity(), 0, 'A. set-based form equals the offer mapping for every shop');

-- phase B: chain on (provider, approved enabled row, approved fee model)
insert into logistics.provider_account (id, provider, status, priority, api_version, credentials_ref)
values ('a1880000-0000-7000-8000-000000000001', 'mock', 'sandbox', 1, 'mock-1', 'MOCK_HYPERLOCAL_SECRET');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('hyperlocal.enabled', 'global', 'true'::jsonb, 'bool', tstzrange(now() - interval '1 day', null, '[)'), '0a880000-0000-7000-8000-0000000000a2', '0a880000-0000-7000-8000-0000000000a1', 'test'),
  ('hyperlocal.fee_model', 'global', '"fare_plus_buffer"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a880000-0000-7000-8000-0000000000a2', '0a880000-0000-7000-8000-0000000000a1', 'test');
insert into logistics.provider_quote (provider_account_id, pickup_pincode, drop_pincode, serviceable, fare_paise, eta_minutes, expires_at, created_at) values
  ('a1880000-0000-7000-8000-000000000001', '302005', '560001', false, null, null, now() + interval '5 minutes', now()),
  ('a1880000-0000-7000-8000-000000000001', '302006', '560001', true, 5000, 25, now() + interval '5 minutes', now()),
  ('a1880000-0000-7000-8000-000000000001', '302007', '560001', false, null, null, now() - interval '1 minute', now() - interval '11 minutes');

select is(pg_temp.st(1), 'rider_possible', 'B. rider only with a pickup point and no quote: possible');
select is(pg_temp.st(2), 'not_available', 'B. rider only with no pickup point: not available');
select is(pg_temp.st(3), 'rider_possible', 'B. rider + PICKUP: possible (a rider beats pickup only)');
select is(pg_temp.st(4), 'area_unlisted', 'B. SELF wins over a rider');
select is(pg_temp.st(5), 'not_available', 'B. a fresh unserviceable quote: not available');
select is(pg_temp.st(6), 'rider_possible', 'B. a fresh serviceable quote: possible');
select is(pg_temp.st(7), 'rider_possible', 'B. an expired unserviceable quote is ignored: possible');
select is(pg_temp.st(8), 'pickup_only', 'B. PICKUP only is unchanged');
select is(pg_temp.parity(), 0, 'B. set-based form equals the offer mapping for every shop');
select is((api.delivery_availability('560001', array['5e880000-0000-7000-8000-000000000001'::uuid]) -> 'items' -> 0 ->> 'state'), 'rider_possible', 'B. api.delivery_availability returns it');

-- the deliverable_only filter is not widened: rider_possible is not in the kept states
select is((select count(*)::int from pg_temp.states() where st in ('delivers', 'area_unlisted')), 1, 'B. only SELF shops count as deliverable for the filter');

-- phase C: fee model missing -> off again
update platform.config_value set valid = tstzrange(now() - interval '2 days', now() - interval '1 day', '[)') where key = 'hyperlocal.fee_model';
select is(pg_temp.st(1), 'not_available', 'C. no approved fee model: not possible');
select is(pg_temp.parity(), 0, 'C. parity holds');
update platform.config_value set valid = tstzrange(now() - interval '1 day', null, '[)') where key = 'hyperlocal.fee_model';

-- phase D: kill switch
update platform.feature_flag set enabled = true where key = 'hyperlocal.disabled';
select is(pg_temp.st(1), 'not_available', 'D. kill switch on: not possible');
select is(pg_temp.st(3), 'pickup_only', 'D. kill switch on: falls back to pickup only');
select is(pg_temp.parity(), 0, 'D. parity holds');
update platform.feature_flag set enabled = false where key = 'hyperlocal.disabled';

-- phase E: provider gone
update logistics.provider_account set status = 'disabled' where id = 'a1880000-0000-7000-8000-000000000001';
select is(pg_temp.st(1), 'not_available', 'E. no usable provider: not possible');
select is(pg_temp.parity(), 0, 'E. parity holds');

-- mapping unit cases
select is(search.delivery_state('{"offered":[],"hyperlocal":{"state":"quote_pending"}}'), 'rider_possible', 'map: quote pending');
select is(search.delivery_state('{"offered":["HYPERLOCAL"],"hyperlocal":{"state":"offered"}}'), 'rider_possible', 'map: offered');
select is(search.delivery_state('{"offered":[],"hyperlocal":{"state":"unserviceable"}}'), 'not_available', 'map: unserviceable');
select is(search.delivery_state('{"offered":[],"hyperlocal":{"state":"no_pickup_point"}}'), 'not_available', 'map: no pickup point');
select is(search.delivery_state('{"offered":["PICKUP"],"hyperlocal":{"state":"quote_pending"}}'), 'rider_possible', 'map: rider beats pickup');
select is(search.delivery_state('{"offered":["SELF"],"zones_not_set":false,"hyperlocal":{"state":"quote_pending"}}'), 'delivers', 'map: SELF beats rider');

select * from finish();
rollback;
