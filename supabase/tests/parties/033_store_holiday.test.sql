-- pgTAP: store holiday mode (migration 0233, DBSCHEMA C-236). Rolled back. Ids prefixed 24.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

select has_table('parties', 'seller_holiday', 'table exists');
select is((select count(*)::int from parties.seller_holiday), 0, 'nothing seeded');
select is(has_function_privilege('anon', 'api.seller_set_holiday(date,date,text,text,uuid)', 'EXECUTE'), false, 'anon cannot set');
select is(has_function_privilege('anon', 'api.get_shop_notice(text)', 'EXECUTE'), true, 'anon can read the notice');
select is(has_function_privilege('authenticated', 'parties.holiday_json(uuid,date)', 'EXECUTE'), false, 'helper not callable');

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('52410000-0000-7000-8000-000000000001', '0a241000-0000-7000-8000-0000000000a1', 'Hol 1', 'Hol 1 Pvt Ltd', 'hol-s1', 'A', '08AAAAA2411A1Z5', '08', 'approved', 'enabled', now(), '0a241000-0000-7000-8000-0000000000a9'),
  ('52410000-0000-7000-8000-000000000002', '0a241000-0000-7000-8000-0000000000a2', 'Hol 2', 'Hol 2 Pvt Ltd', 'hol-s2', 'A', '08AAAAA2412A1Z5', '08', 'approved', 'enabled', now(), '0a241000-0000-7000-8000-0000000000a9');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a241000-0000-7000-8000-0000000000a1', '52410000-0000-7000-8000-000000000001'), ('0a241000-0000-7000-8000-0000000000a2', '52410000-0000-7000-8000-000000000002')) u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('52410000-0000-7000-8000-000000000001', array['SELF', 'PICKUP']), ('52410000-0000-7000-8000-000000000002', array['SELF', 'PICKUP']);

-- before any holiday
select is(parties.delivery_offer('52410000-0000-7000-8000-000000000001', '302001') ->> 'recommended', 'SELF', 'no holiday: normal offer');
select ok(not (parties.delivery_offer('52410000-0000-7000-8000-000000000001', '302001') ? 'holiday'), 'no holiday key on a normal answer');
select is(api.get_shop('hol-s1') -> 'holiday', 'null'::jsonb, 'get_shop: holiday is null');
select is(api.get_shop_notice('hol-s1'), '{"holiday": null}'::jsonb, 'notice: null');
select throws_ok($$select api.get_shop_notice('nope')$$, 'P0001', 'not_found', 'unknown slug');

-- writes
set local role anon;
select throws_ok($$select api.seller_set_holiday((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date + 3, 'x', 'h1')$$, '42501', null, 'anon refused');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a241000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select api.seller_set_holiday((now() at time zone 'Asia/Kolkata')::date + 3, (now() at time zone 'Asia/Kolkata')::date, 'x', 'h1')$$, 'P0001', 'invalid_input', 'to before from');
select throws_ok($$select api.seller_set_holiday((now() at time zone 'Asia/Kolkata')::date - 10, (now() at time zone 'Asia/Kolkata')::date - 5, 'x', 'h1')$$, 'P0001', 'invalid_input', 'already over');
select throws_ok($$select api.seller_set_holiday((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date + 400, 'x', 'h1')$$, 'P0001', 'invalid_input', 'longer than the sanity limit');
select throws_ok($$select api.seller_set_holiday((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date + 3, repeat('a', 201), 'h1')$$, 'P0001', 'invalid_input', 'message too long');
select throws_ok($$select api.seller_set_holiday((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date + 3, 'x', null)$$, 'P0001', 'invalid_input', 'key required');
select throws_ok($$select api.seller_set_holiday((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date + 3, 'x', 'h1', '52410000-0000-7000-8000-000000000002')$$, 'P0001', 'not_found', 'another seller refused');
insert into res select 'set', api.seller_set_holiday((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date + 3, E'Back on\x01 Monday', 'h2');
insert into res select 'replay', api.seller_set_holiday((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date + 3, E'Back on\x01 Monday', 'h2');
insert into res select 'get', api.seller_get_holiday();
reset role;
select is((select r ->> 'active' from res where tag = 'set'), 'true', 'active now');
select is((select r ->> 'message' from res where tag = 'set'), 'Back on  Monday', 'control characters removed');
select is((select r - 'replayed' from res where tag = 'replay'), (select r from res where tag = 'set'), 'same key replays');
select is((select count(*)::int from audit.audit_log where action = 'parties.seller_holiday.set' and target_id = '52410000-0000-7000-8000-000000000001'), 1, 'one audit row');

-- effects
select is(parties.delivery_offer('52410000-0000-7000-8000-000000000001', '302001') ->> 'reason', 'holiday', 'delivery_offer: reason holiday');
select is(parties.delivery_offer('52410000-0000-7000-8000-000000000001', '302001') -> 'offered', '[]'::jsonb, 'nothing offered, not even pickup');
select is(parties.delivery_offer('52410000-0000-7000-8000-000000000001', '302001') -> 'holiday' ->> 'message', 'Back on  Monday', 'the answer carries the holiday');
select is(parties.delivery_offer('52410000-0000-7000-8000-000000000002', '302001') ->> 'recommended', 'SELF', 'another shop is untouched');
select is(parties.delivery_offer('52410000-0000-7000-8000-000000000001', '302001', now() + interval '10 days') ->> 'recommended', 'SELF', 'after the to day it is offered again on its own');
select is(parties.delivery_offer('52410000-0000-7000-8000-000000000001', '302001', now() - interval '3 days') ->> 'recommended', 'SELF', 'before the from day it is offered');
select is(api.get_shop('hol-s1') -> 'holiday' ->> 'to_day', ((now() at time zone 'Asia/Kolkata')::date + 3)::text, 'get_shop carries the holiday');
select is((select array_agg(k order by k) from jsonb_object_keys(api.get_shop('hol-s1')) k),
          array['city', 'description', 'display_name', 'holiday', 'logo_path', 'maker_story', 'pickup_hours', 'slug', 'verified_maker'], 'get_shop key set');
select is(api.get_shop_notice('hol-s1') -> 'holiday' ->> 'message', 'Back on  Monday', 'notice carries it');
select is((select count(*)::int from catalog.listing l join parties.seller s on s.id = l.seller_id where s.slug = 'hol-s1' and l.status <> 'live'), 0, 'no listing was touched');

-- end early
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a241000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
insert into res select 'end', api.seller_end_holiday('h3');
reset role;
select is((select r ->> 'ended' from res where tag = 'end'), 'true', 'ended');
select is(parties.delivery_offer('52410000-0000-7000-8000-000000000001', '302001') ->> 'recommended', 'SELF', 'after ending: offered');
select is(api.get_shop('hol-s1') -> 'holiday', 'null'::jsonb, 'shop page notice gone');
select is((select count(*)::int from audit.audit_log where action = 'parties.seller_holiday.end'), 1, 'end audited');

select * from finish();
rollback;
