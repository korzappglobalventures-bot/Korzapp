-- pgTAP: the staff view of rider pickups of returns (migration 0195, DBSCHEMA C-195). Read only; permissions; fares only for delivery.exceptions; no customer data in the list.
-- Fixtures are inserted directly. Ids are hex uuids prefixed 95. Fake low-entropy values. Rolled back.
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
select 'env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a950000-0000-7000-8000-0000000000a2', 'test dev marker'
 where not exists (select 1 from platform.config_value where key = 'env.name');
insert into logistics.provider_account (id, provider, status, priority, api_version, credentials_ref)
values ('a1950000-0000-7000-8000-000000000001', 'mock', 'sandbox', 1, 'mock-1', 'MOCK_HYPERLOCAL_SECRET');
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('57950000-0000-7000-8000-000000000001', '0a950000-0000-7000-8000-0000000000a1', 'Staff Shop', 'Staff Shop Pvt Ltd', 'staff-shop', 'A', '08AAAAA9501A1Z5', '08', 'approved', 'enabled', now(), '0a950000-0000-7000-8000-0000000000a9');

-- three people: ops_admin (delivery.exceptions + returns.*), support_agent (returns.* only), and a plain customer
insert into auth.users (id, email) values ('f1950000-0000-7000-8000-000000000001', 'pgt-rps-ops@korza.internal'), ('f1950000-0000-7000-8000-000000000002', 'pgt-rps-sup@korza.internal');
insert into identity.user_profile (user_id, display_name) values ('f1950000-0000-7000-8000-000000000001', 'Ops'), ('f1950000-0000-7000-8000-000000000002', 'Support');
insert into identity.user_role (user_id, role_id, granted_by)
select u.id, r.id, '00000000-0000-7000-8000-000000000001'::uuid from (values ('f1950000-0000-7000-8000-000000000001'::uuid, 'ops_admin'), ('f1950000-0000-7000-8000-000000000002'::uuid, 'support_agent')) u(id, code)
  join identity.role r on r.code = u.code;
create function pg_temp.as_user(p_sub text, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.as_user(text, text) to public;

-- returns 1 (two attempts: failed, then assigned), 2 (no pickup), 3 (one delivered)
create function pg_temp.mk(n int) returns void language plpgsql as $$
declare v_o uuid := ('07950000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid; v_s uuid := ('b5950000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
        v_r uuid := ('e1950000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
  values (v_o, 'RPS-T' || n, 'c7950000-0000-7000-8000-000000000001', 'confirmed', 'prepaid', '08',
          '{"name":"Asha Zzz","phone_e164":"+919999900001","line1":"1 Main Road","city":"Jaipur","pincode":"302002"}'::jsonb, 10000, 10000, '{}'::jsonb, 'place:rps-t' || n, now() + interval '1 hour');
  insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method) values (v_s, v_o, '57950000-0000-7000-8000-000000000001', 'HYPERLOCAL', 'delivered', 'prepaid');
  insert into returns.return_request (id, order_id, shipment_id, customer_id, seller_id, status, customer_choice, request_key)
  values (v_r, v_o, v_s, 'c7950000-0000-7000-8000-000000000001', '57950000-0000-7000-8000-000000000001', 'pickup_scheduled', 'pickup', 'rps-key-' || n || '-xxxx');
end $$;
select pg_temp.mk(1), pg_temp.mk(2), pg_temp.mk(3);
create function pg_temp.rid(n int) returns uuid language sql as $$ select ('e1950000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
grant execute on function pg_temp.rid(int) to public;
insert into logistics.return_pickup (return_id, shipment_id, provider_account_id, status, attempt, idempotency_key, failure_code, fare_paise, created_at) values
  (pg_temp.rid(1), ('b5950000-0000-7000-8000-000000000001')::uuid, 'a1950000-0000-7000-8000-000000000001', 'failed', 1, 'retpick:' || pg_temp.rid(1)::text || ':1', 'no_rider', 4000, now() - interval '2 hours');
insert into logistics.return_pickup (return_id, shipment_id, provider_account_id, status, attempt, idempotency_key, rider_label, fare_paise, tracking_url, created_at) values
  (pg_temp.rid(1), ('b5950000-0000-7000-8000-000000000001')::uuid, 'a1950000-0000-7000-8000-000000000001', 'assigned', 2, 'retpick:' || pg_temp.rid(1)::text || ':2', 'Ravi', 5000, 'https://example.test/r/1', now() - interval '1 hour');
insert into logistics.return_pickup (return_id, shipment_id, provider_account_id, status, attempt, idempotency_key, rider_label, fare_paise, final_fare_paise, created_at) values
  (pg_temp.rid(3), ('b5950000-0000-7000-8000-000000000003')::uuid, 'a1950000-0000-7000-8000-000000000001', 'delivered', 1, 'retpick:' || pg_temp.rid(3)::text || ':1', 'Sita', 5000, 4800, now() - interval '3 hours');

-- permissions
select is(has_function_privilege(r, f, 'EXECUTE'), e, r || ' ' || f || ' = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) v(r, e),
       (values ('api.admin_return_pickups(text, int, timestamptz)'), ('api.admin_return_pickup_detail(uuid)')) f(f);
select throws_ok($$select api.admin_return_pickups()$$, 'P0001', 'not_authenticated', 'list: signed out is refused');
select throws_ok($$select api.admin_return_pickup_detail(pg_temp.rid(1))$$, 'P0001', 'not_authenticated', 'detail: signed out is refused');

-- A. who may see the list
select pg_temp.as_user('f1950000-0000-7000-8000-000000000001', 'aal1');
select throws_ok($$select api.admin_return_pickups()$$, 'P0001', 'forbidden', 'A. ops at aal1 is refused');
reset role;
select pg_temp.as_user('f1950000-0000-7000-8000-000000000002');
select throws_ok($$select api.admin_return_pickups()$$, 'P0001', 'forbidden', 'A. support (returns.* only) does not hold the rider desk key');
reset role;
select pg_temp.as_user('c7950000-0000-7000-8000-000000000001');
select throws_ok($$select api.admin_return_pickups()$$, 'P0001', 'forbidden', 'A. a customer is refused');
select throws_ok($$select api.admin_return_pickup_detail(pg_temp.rid(1))$$, 'P0001', 'forbidden', 'A. and cannot use the staff detail');
reset role;

-- B. the list
select pg_temp.as_user('f1950000-0000-7000-8000-000000000001');
insert into res select 'all', api.admin_return_pickups();
insert into res select 'failed', api.admin_return_pickups('failed');
insert into res select 'p1', api.admin_return_pickups(null, 1, null);
select throws_ok($$select api.admin_return_pickups('mystery')$$, 'P0001', 'invalid_input', 'B. an unknown status is refused');
reset role;
select is((select jsonb_array_length(r) from res where tag = 'all'), 3, 'B. three attempts across two returns');
select is((select r -> 0 ->> 'status' from res where tag = 'all'), 'assigned', 'B. newest first');
select is((select r -> 0 ->> 'short_code' from res where tag = 'all'), returns.short_code(pg_temp.rid(1)), 'B. the return short code');
select is((select r -> 0 ->> 'order_no' from res where tag = 'all'), 'RPS-T1', 'B. the order number');
select is((select r -> 0 ->> 'rider_label' from res where tag = 'all'), 'Ravi', 'B. the rider first name');
select is((select r -> 0 ->> 'provider' from res where tag = 'all'), 'mock', 'B. the provider');
select is((select (r -> 0 ->> 'fare_paise')::int from res where tag = 'all'), 5000, 'B. the recorded fare');
select is((select jsonb_array_length(r) from res where tag = 'failed'), 1, 'B. the status filter');
select is((select r -> 0 ->> 'failure_code' from res where tag = 'failed'), 'no_rider', 'B. the failure code');
select is((select jsonb_array_length(r) from res where tag = 'p1'), 1, 'B. the page size is honoured');
select ok(not ((select r::text from res where tag = 'all') ~* '(Asha|9999900001|Main Road|302002|tracking|example\.test|c7950000)'), 'B. no customer name, phone, address, pincode, link or customer id');
select is((select count(*)::int from audit.audit_log where action like 'logistics.return_pickup%'), 0, 'B. reading writes nothing');

-- C. the detail, ops (sees money, can act)
select pg_temp.as_user('f1950000-0000-7000-8000-000000000001');
insert into res select 'd1', api.admin_return_pickup_detail(pg_temp.rid(1));
insert into res select 'd2', api.admin_return_pickup_detail(pg_temp.rid(2));
select throws_ok($$select api.admin_return_pickup_detail(gen_random_uuid())$$, 'P0001', 'not_found', 'C. an unknown return is not_found');
select throws_ok($$select api.admin_return_pickup_detail(null)$$, 'P0001', 'invalid_input', 'C. a null id is refused');
reset role;
select is((select jsonb_array_length(r -> 'attempts') from res where tag = 'd1'), 2, 'C. both attempts, in order');
select is((select r #>> '{attempts,0,status}' from res where tag = 'd1'), 'failed', 'C. attempt 1 first');
select is((select r #>> '{attempts,1,rider_label}' from res where tag = 'd1'), 'Ravi', 'C. attempt 2 has the rider');
select is((select (r #>> '{attempts,0,fare_paise}')::int from res where tag = 'd1'), 4000, 'C. ops sees the fare');
select is((select r ->> 'money_visible' from res where tag = 'd1'), 'true', 'C. and is told so');
select is((select r #>> '{summary,pickup,status}' from res where tag = 'd1'), 'assigned', 'C. the summary is the latest attempt');
select is((select r #>> '{summary,pickup,can_cancel}' from res where tag = 'd1'), 'true', 'C. ops can cancel a live pickup');
select is((select jsonb_array_length(r -> 'attempts') from res where tag = 'd2'), 0, 'C. a return with no rider has no attempts');
select is((select r #>> '{summary,pickup}' from res where tag = 'd2'), null, 'C. and no pickup in the summary');
select is((select r #>> '{summary,can_request}' from res where tag = 'd2'), 'false', 'C. nobody can request while the return switch is off');

-- D. support: sees the state, not the fares, and the same buttons as the rider rules allow (manage)
select pg_temp.as_user('f1950000-0000-7000-8000-000000000002');
insert into res select 'ds', api.admin_return_pickup_detail(pg_temp.rid(1));
reset role;
select is((select r ->> 'money_visible' from res where tag = 'ds'), 'false', 'D. support does not see money');
select is((select r #>> '{attempts,0,fare_paise}' from res where tag = 'ds'), null, 'D. fare is null for support');
select is((select r #>> '{attempts,1,final_fare_paise}' from res where tag = 'ds'), null, 'D. final fare is null for support');
select is((select r #>> '{attempts,1,rider_label}' from res where tag = 'ds'), 'Ravi', 'D. but the rider name is there');
select is((select r #>> '{summary,pickup,can_cancel}' from res where tag = 'ds'), 'true', 'D. support holds returns.manage, so the cancel button stays');

select * from finish();
rollback;
