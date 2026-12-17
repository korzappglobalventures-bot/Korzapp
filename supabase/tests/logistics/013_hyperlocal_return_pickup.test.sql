-- pgTAP: a rider collects a return (migration 0194, DBSCHEMA C-194). Off by default; additive (the return never moves, no ledger entry); idempotent; cancel; fallback; stale; erasure.
-- Fixtures are inserted directly. Ids are hex uuids prefixed 93. Fake low-entropy values. Rolled back.
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
select 'env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a930000-0000-7000-8000-0000000000a2', 'test dev marker'
 where not exists (select 1 from platform.config_value where key = 'env.name');
insert into logistics.provider_account (id, provider, status, priority, api_version, credentials_ref) values
  ('a1930000-0000-7000-8000-000000000001', 'mock', 'sandbox', 1, 'mock-1', 'MOCK_HYPERLOCAL_SECRET'),
  ('a1930000-0000-7000-8000-000000000002', 'porter', 'disabled', 2, 'v1', 'PORTER_API_KEY_REF');
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
select ('57930000-0000-7000-8000-00000000000' || n)::uuid, ('0a930000-0000-7000-8000-0000000000a' || n)::uuid, 'Ret ' || n, 'Ret ' || n || ' Pvt Ltd', 'ret-' || n, 'A',
       '08AAAAA930' || n || 'A1Z5', '08', 'approved', 'enabled', now(), '0a930000-0000-7000-8000-0000000000a9' from generate_series(1, 2) n;
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
values ('66930000-0000-7000-8000-000000000001', '57930000-0000-7000-8000-000000000001', 'Shop', '{"line1":"1 Road","city":"Jaipur"}'::jsonb, '302001');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select ('0a930000-0000-7000-8000-0000000000a' || n)::uuid, r.id, ('57930000-0000-7000-8000-00000000000' || n)::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from generate_series(1, 2) n, identity.role r where r.code = 'seller_owner';

-- orders 1..4 (shipments 1..4, HYPERLOCAL delivered; 4 is SELF), returns 1..4 at pickup_scheduled (return 3 at return_requested)
create function pg_temp.mk(n int, p_mode text, p_rstatus text) returns uuid language plpgsql as $$
declare v_o uuid := ('07930000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid; v_s uuid := ('b5930000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
        v_r uuid := ('e1930000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
  values (v_o, 'RET-T' || n, 'c7930000-0000-7000-8000-000000000001', 'confirmed', 'prepaid', '08',
          '{"name":"Asha","phone_e164":"+919999900001","line1":"1 Main Road","city":"Jaipur","pincode":"302002"}'::jsonb, 10000, 10000, '{}'::jsonb, 'place:ret-t' || n, now() + interval '1 hour');
  insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method)
  values (v_s, v_o, '57930000-0000-7000-8000-000000000001', p_mode, 'delivered', 'prepaid');
  insert into returns.return_request (id, order_id, shipment_id, customer_id, seller_id, status, customer_choice, request_key)
  values (v_r, v_o, v_s, 'c7930000-0000-7000-8000-000000000001', '57930000-0000-7000-8000-000000000001', p_rstatus, 'pickup', 'ret-key-' || n || '-xxxx');
  return v_r;
end $$;
create function pg_temp.rid(n int) returns uuid language sql as $$ select ('e1930000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
select pg_temp.mk(1, 'HYPERLOCAL', 'pickup_scheduled'), pg_temp.mk(2, 'HYPERLOCAL', 'pickup_scheduled'), pg_temp.mk(3, 'HYPERLOCAL', 'return_requested'),
       pg_temp.mk(4, 'SELF', 'pickup_scheduled'), pg_temp.mk(5, 'HYPERLOCAL', 'pickup_scheduled');
create function pg_temp.as_user(p_sub text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.as_user(text) to public;
grant execute on function pg_temp.rid(int) to public;
create function pg_temp.ev(p_key text, p_ext text, p_status text, p_extra jsonb default '{}') returns text language sql as $$
  select logistics.apply_return_pickup_event('mock', p_key, p_ext, p_status, now(), p_extra) ->> 'result' $$;

-- permissions
select is(has_function_privilege(r, 'logistics.return_pickup_begin(uuid)', 'EXECUTE'), e, r || ' EXECUTE return_pickup_begin = ' || e)
  from (values ('anon', false), ('authenticated', false), ('service_role', false), ('r_worker', true)) v(r, e);
select is(has_function_privilege(r, 'api.request_return_pickup(uuid)', 'EXECUTE'), e, r || ' EXECUTE request_return_pickup = ' || e)
  from (values ('anon', false), ('authenticated', true)) v(r, e);

-- A. off by default
select pg_temp.as_user('0a930000-0000-7000-8000-0000000000a1');
select throws_ok($$select api.request_return_pickup(pg_temp.rid(1))$$, 'P0001', 'return_pickup_off', 'A. refused while the rider chain and the return switch are off');
reset role;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('hyperlocal.enabled', 'global', 'true'::jsonb, 'bool', tstzrange(now() - interval '1 day', null, '[)'), '0a930000-0000-7000-8000-0000000000a2', '0a930000-0000-7000-8000-0000000000a1', 'test');
select is(logistics.return_pickup_on(), false, 'A. the rider chain alone is not enough');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('hyperlocal.return_pickup_enabled', 'global', 'true'::jsonb, 'bool', tstzrange(now() - interval '1 day', null, '[)'), '0a930000-0000-7000-8000-0000000000a2', '0a930000-0000-7000-8000-0000000000a1', 'test');
select is(logistics.return_pickup_on(), true, 'A. on with both approved rows');
select is(logistics.return_pickups_to_book(10), '[]'::jsonb, 'A. nothing waits');

-- B. guards
select pg_temp.as_user('0a930000-0000-7000-8000-0000000000a2');
select throws_ok($$select api.request_return_pickup(pg_temp.rid(1))$$, 'P0001', 'not_found', 'B. another shop gets not_found');
reset role;
select pg_temp.as_user('c7930000-0000-7000-8000-000000000001');
select throws_ok($$select api.request_return_pickup(pg_temp.rid(1))$$, 'P0001', 'not_found', 'B. the customer cannot book a rider');
reset role;
select pg_temp.as_user('0a930000-0000-7000-8000-0000000000a1');
select throws_ok($$select api.request_return_pickup(pg_temp.rid(4))$$, 'P0001', 'mode_not_supported', 'B. only a rider delivery can have a rider pickup');
select throws_ok($$select api.request_return_pickup(pg_temp.rid(3))$$, 'P0001', 'invalid_state', 'B. only an accepted return (pickup_scheduled)');

-- C. request, duplicate, begin
insert into res select 'rq', api.request_return_pickup(pg_temp.rid(1));
insert into res select 'rq2', api.request_return_pickup(pg_temp.rid(1));
reset role;
select is((select r ->> 'ok' from res where tag = 'rq'), 'true', 'C. requested');
select is((select r ->> 'duplicate' from res where tag = 'rq2'), 'true', 'C. a second tap is a duplicate');
select is((select count(*)::int from logistics.return_pickup where return_id = pg_temp.rid(1)), 1, 'C. one row');
select is((select count(*)::int from audit.audit_log where action = 'logistics.return_pickup.requested'), 1, 'C. one audit row');
create temp table bg as select logistics.return_pickup_begin((select (r ->> 'pickup_id')::uuid from res where tag = 'rq')) as j;
select is((select j ->> 'result' from bg), 'begun', 'C. begin');
select is((select j #>> '{pickup,pincode}' from bg), '302002', 'C. the pickup is the customer''s pincode');
select is((select j #>> '{drop,pincode}' from bg), '302001', 'C. the drop is the shop');
select is((select j ->> 'idempotency_key' from bg), 'retpick:' || pg_temp.rid(1)::text || ':1', 'C. the business key');
select ok(not ((select j::text from bg) ~ '(email|order_total|"code"|delivery_code)'), 'C. no email, value or code goes to the partner');
select is(logistics.return_pickup_begin((select (r ->> 'pickup_id')::uuid from res where tag = 'rq')) ->> 'result', 'already', 'C. a second begin does nothing');
select is(logistics.return_pickups_to_book(10), '[]'::jsonb, 'C. and the row leaves the work list');

-- D. booked, events, the return never moves, no money
select is(logistics.return_pickup_result((select (r ->> 'pickup_id')::uuid from res where tag = 'rq'), 'booked', 'rext-1', 5000, 'https://example.test/r/1', 'Ravi') ->> 'result', 'booked', 'D. booked');
select is(logistics.return_pickup_owns('mock', 'rext-1'), true, 'D. the consumer can tell it is a return pickup');
select is(logistics.return_pickup_owns('mock', 'ext-none'), false, 'D. and a stranger is not');
select is(pg_temp.ev('re-1', 'rext-1', 'assigned', '{"rider_label":"Ravi"}'), 'applied', 'D. assigned');
select is(pg_temp.ev('re-1', 'rext-1', 'assigned'), 'duplicate', 'D. a replay is a duplicate');
select is(pg_temp.ev('re-0', 'rext-1', 'booked'), 'stale', 'D. an older step is stale');
select is(pg_temp.ev('re-2', 'rext-1', 'picked_up'), 'applied', 'D. picked up');
select is(pg_temp.ev('re-3', 'rext-1', 'out_for_delivery'), 'same', 'D. out_for_delivery is the same rank as picked_up here');
select is(pg_temp.ev('re-4', 'rext-1', 'delivered', '{"final_fare_paise":4800}'), 'applied', 'D. delivered at the shop');
select is((select status from logistics.return_pickup where return_id = pg_temp.rid(1)), 'delivered', 'D. the pickup row says delivered');
select is((select status from returns.return_request where id = pg_temp.rid(1)), 'pickup_scheduled', 'D. the return has NOT moved: the code or the staff override still decides');
select is((select final_fare_paise from logistics.return_pickup where return_id = pg_temp.rid(1)), 4800::bigint, 'D. the partner charge is recorded');
select is((select count(*)::int from ledger.journal_key where idempotency_key like '%' || (select id::text from logistics.return_pickup where return_id = pg_temp.rid(1)) || '%'), 0, 'D. and nothing is posted to the ledger');
select is((select status from oms.shipment where id = ('b5930000-0000-7000-8000-000000000001')::uuid), 'delivered', 'D. the forward shipment is untouched');
select is((select count(*)::int from logistics.provider_event_raw where booking_external_id = 'rext-1'), 5, 'D. raw events are kept with the others (purge and erasure apply)');

-- E. views
select pg_temp.as_user('c7930000-0000-7000-8000-000000000001');
insert into res select 'vc', api.get_return_pickup(pg_temp.rid(1));
reset role;
select pg_temp.as_user('0a930000-0000-7000-8000-0000000000a1');
insert into res select 'vs', api.get_return_pickup(pg_temp.rid(1));
reset role;
select pg_temp.as_user('0a930000-0000-7000-8000-0000000000a2');
select throws_ok($$select api.get_return_pickup(pg_temp.rid(1))$$, 'P0001', 'not_found', 'E. another shop sees nothing');
reset role;
select is((select r #>> '{pickup,rider_label}' from res where tag = 'vc'), 'Ravi', 'E. the customer sees the rider first name');
select ok(not ((select r::text from res where tag = 'vc') ~ '(fare|rext-1)') and (select r #>> '{pickup,failure_code}' from res where tag = 'vc') is null, 'E. and no fare, partner id or failure code');
select is((select r ->> 'can_request' from res where tag = 'vc'), 'false', 'E. the customer cannot request');
select is((select r #>> '{pickup,tracking_url}' from res where tag = 'vs'), 'https://example.test/r/1', 'E. the seller sees the link');

-- F. cancel: asked for, then the work list, then done
select pg_temp.as_user('0a930000-0000-7000-8000-0000000000a1');
insert into res select 'rq5', api.request_return_pickup(pg_temp.rid(2));
reset role;
create temp table bg2 as select logistics.return_pickup_begin((select (r ->> 'pickup_id')::uuid from res where tag = 'rq5')) as j;
select logistics.return_pickup_result((select (r ->> 'pickup_id')::uuid from res where tag = 'rq5'), 'booked', 'rext-2', 5000);
select pg_temp.as_user('0a930000-0000-7000-8000-0000000000a1');
select throws_ok($$select api.cancel_return_pickup(pg_temp.rid(2), 'x')$$, 'P0001', 'invalid_input', 'F. a reason is needed');
select is(api.cancel_return_pickup(pg_temp.rid(2), 'customer changed mind') ->> 'duplicate', 'false', 'F. cancel recorded');
select is(api.cancel_return_pickup(pg_temp.rid(2), 'customer changed mind') ->> 'duplicate', 'true', 'F. twice is a duplicate');
reset role;
select is((select jsonb_array_length(logistics.return_pickups_to_cancel(10))), 1, 'F. one on the cancel list');
select is(logistics.return_pickup_cancel_done((select (r ->> 'pickup_id')::uuid from res where tag = 'rq5'), false) ->> 'result', 'retry', 'F. a refused partner cancel is retried');
select is(logistics.return_pickup_cancel_done((select (r ->> 'pickup_id')::uuid from res where tag = 'rq5'), true) ->> 'result', 'cancelled', 'F. cancelled');
select is((select status from returns.return_request where id = pg_temp.rid(2)), 'pickup_scheduled', 'F. the return still waits (the seller may use the usual path)');

-- G. fallback to the second provider, then the cap
update logistics.provider_account set status = 'sandbox' where id = 'a1930000-0000-7000-8000-000000000002';
select pg_temp.as_user('0a930000-0000-7000-8000-0000000000a1');
insert into res select 'rq6', api.request_return_pickup(pg_temp.rid(5));
reset role;
create temp table bg3 as select logistics.return_pickup_begin((select (r ->> 'pickup_id')::uuid from res where tag = 'rq6')) as j;
select is((select j ->> 'provider' from bg3), 'mock', 'G. the first provider first');
select is(logistics.return_pickup_result((select (r ->> 'pickup_id')::uuid from res where tag = 'rq6'), 'failed', null, null, null, null, 'no_rider') ->> 'result', 'fallback', 'G. a failure falls back');
select is((select count(*)::int from logistics.return_pickup where return_id = pg_temp.rid(5) and attempt = 2 and status = 'requested'), 1, 'G. and the next attempt is waiting');
create temp table bg4 as select logistics.return_pickup_begin((select id from logistics.return_pickup where return_id = pg_temp.rid(5) and attempt = 2)) as j;
select is((select j ->> 'provider' from bg4), 'porter', 'G. attempt 2 goes to the other provider');
select is(logistics.return_pickup_result((select id from logistics.return_pickup where return_id = pg_temp.rid(5) and attempt = 2), 'failed', null, null, null, null, 'rejected') ->> 'result', 'failed', 'G. no third attempt');
select pg_temp.as_user('0a930000-0000-7000-8000-0000000000a1');
select throws_ok($$select api.request_return_pickup(pg_temp.rid(5))$$, 'P0001', 'attempts_used', 'G. the cap of two attempts');
reset role;

-- H. stale: a row left after begin is failed once, never called twice
update logistics.provider_account set status = 'disabled' where id = 'a1930000-0000-7000-8000-000000000002';
insert into logistics.return_pickup (return_id, shipment_id, status, attempt, idempotency_key, begun_at, provider_account_id)
values (pg_temp.rid(4), 'b5930000-0000-7000-8000-000000000004', 'requested', 1, 'retpick:' || pg_temp.rid(4)::text || ':1', now() - interval '10 minutes', 'a1930000-0000-7000-8000-000000000001');
select is(logistics.return_pickup_expire_stale(180), 1, 'H. one stale row failed');
select is((select failure_code from logistics.return_pickup where return_id = pg_temp.rid(4)), 'timeout', 'H. as a timeout');

-- I. erasure
select is(logistics.strip_personal_data('c7930000-0000-7000-8000-000000000001') >= 2, true, 'I. erasure touches the return pickup');
select is((select rider_label || coalesce(tracking_url, '') from logistics.return_pickup where return_id = pg_temp.rid(1)), null, 'I. the rider name and link are gone');
select is((select count(*)::int from logistics.provider_event_raw where booking_external_id = 'rext-1' and payload = '{"erased":true}'::jsonb), 5, 'I. and the raw payloads');

select * from finish();
rollback;
