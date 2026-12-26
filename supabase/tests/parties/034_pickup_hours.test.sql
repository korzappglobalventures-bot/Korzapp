-- pgTAP: pickup hours (migration 0234, DBSCHEMA C-237). Rolled back. Ids prefixed 25.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

select has_table('parties', 'seller_pickup_hours', 'table exists');
select is((select count(*)::int from parties.seller_pickup_hours), 0, 'nothing seeded');
select is(has_function_privilege('anon', 'api.seller_set_pickup_hours(jsonb,text,uuid)', 'EXECUTE'), false, 'anon cannot set');
select is(has_function_privilege('authenticated', 'parties.pickup_hours_json(uuid)', 'EXECUTE'), false, 'helper not callable');

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('52510000-0000-7000-8000-000000000001', '0a251000-0000-7000-8000-0000000000a1', 'Pkh 1', 'Pkh 1 Pvt Ltd', 'pkh-s1', 'A', '08AAAAA2511A1Z5', '08', 'approved', 'enabled', now(), '0a251000-0000-7000-8000-0000000000a9'),
  ('52510000-0000-7000-8000-000000000002', '0a251000-0000-7000-8000-0000000000a2', 'Pkh 2', 'Pkh 2 Pvt Ltd', 'pkh-s2', 'A', '08AAAAA2512A1Z5', '08', 'approved', 'enabled', now(), '0a251000-0000-7000-8000-0000000000a9');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a251000-0000-7000-8000-0000000000a1', '52510000-0000-7000-8000-000000000001'), ('0a251000-0000-7000-8000-0000000000a2', '52510000-0000-7000-8000-000000000002')) u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('52510000-0000-7000-8000-000000000001', array['SELF', 'PICKUP']), ('52510000-0000-7000-8000-000000000002', array['SELF']);

select is(api.get_shop('pkh-s1') -> 'pickup_hours', 'null'::jsonb, 'no hours: null');
select ok(not (parties.delivery_offer('52510000-0000-7000-8000-000000000001', '302001') ? 'pickup_hours'), 'no hours: no key in the offer');

set local role anon;
select throws_ok($$select api.seller_set_pickup_hours('{"mon":"9 to 6"}', 'p1')$$, '42501', null, 'anon refused');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a251000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select api.seller_set_pickup_hours('{"funday":"x"}', 'p1')$$, 'P0001', 'invalid_input', 'unknown day refused');
select throws_ok($$select api.seller_set_pickup_hours('{"mon":5}', 'p1')$$, 'P0001', 'invalid_input', 'a number refused');
select throws_ok($$select api.seller_set_pickup_hours('[]', 'p1')$$, 'P0001', 'invalid_input', 'not an object refused');
select throws_ok($$select api.seller_set_pickup_hours(jsonb_build_object('mon', repeat('a', 41)), 'p1')$$, 'P0001', 'invalid_input', 'over 40 characters refused');
select throws_ok($$select api.seller_set_pickup_hours('{"mon":"x"}', null)$$, 'P0001', 'invalid_input', 'key required');
select throws_ok($$select api.seller_set_pickup_hours('{"mon":"x"}', 'p1', '52510000-0000-7000-8000-000000000002')$$, 'P0001', 'not_found', 'another shop refused');
insert into res select 'set', api.seller_set_pickup_hours('{"mon":"9 am to 6 pm","tue":"  <b>Closed</b> ","wed":"","sun":null}', 'p2');
insert into res select 'get', api.seller_get_pickup_hours();
reset role;
select is((select r from res where tag = 'set'), '{"hours": {"mon": "9 am to 6 pm", "tue": "b Closed /b"}}'::jsonb, 'cleaned: angle brackets removed, empty days dropped');
select is((select r from res where tag = 'get'), (select r from res where tag = 'set'), 'read back');
select is(api.get_shop('pkh-s1') -> 'pickup_hours' ->> 'mon', '9 am to 6 pm', 'shop page carries the hours');
select is(parties.delivery_offer('52510000-0000-7000-8000-000000000001', '302001') -> 'pickup_hours' ->> 'tue', 'b Closed /b', 'offer carries the hours');
select is((select count(*)::int from audit.audit_log where action = 'parties.seller_pickup_hours.set' and target_id = '52510000-0000-7000-8000-000000000001'), 1, 'audited');

-- hours of a shop without PICKUP are not shown
insert into parties.seller_pickup_hours (seller_id, hours) values ('52510000-0000-7000-8000-000000000002', '{"mon":"x"}');
select is(api.get_shop('pkh-s2') -> 'pickup_hours', 'null'::jsonb, 'no PICKUP mode: not shown');
select ok(not (parties.delivery_offer('52510000-0000-7000-8000-000000000002', '302001') ? 'pickup_hours'), 'no PICKUP offered: no key');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a251000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
insert into res select 'clear', api.seller_set_pickup_hours('{}', 'p3');
reset role;
select is(api.get_shop('pkh-s1') -> 'pickup_hours', 'null'::jsonb, 'cleared: null again');

select * from finish();
rollback;
