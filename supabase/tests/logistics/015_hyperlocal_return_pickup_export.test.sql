-- pgTAP: rider pickups of returns in the privacy export (migration 0196, DBSCHEMA C-196). Own data only, no fare / failure code / cancel reason / partner id / provider; empty list for nobody; erased = empty.
-- Fixtures are inserted directly. Ids are hex uuids prefixed 96. Fake low-entropy values. Rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
select 'env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a960000-0000-7000-8000-0000000000a2', 'test dev marker'
 where not exists (select 1 from platform.config_value where key = 'env.name');
insert into logistics.provider_account (id, provider, status, priority, api_version, credentials_ref)
values ('a1960000-0000-7000-8000-000000000001', 'mock', 'sandbox', 1, 'mock-1', 'MOCK_HYPERLOCAL_SECRET');
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('57960000-0000-7000-8000-000000000001', '0a960000-0000-7000-8000-0000000000a1', 'Exp Shop', 'Exp Shop Pvt Ltd', 'exp-shop', 'A', '08AAAAA9601A1Z5', '08', 'approved', 'enabled', now(), '0a960000-0000-7000-8000-0000000000a9');
insert into auth.users (id, email) select ('c7960000-0000-7000-8000-00000000000' || n)::uuid, 'pgt-exp-' || n || '@korza.internal' from generate_series(1, 3) n;
insert into identity.user_profile (user_id, display_name, phone_e164, email, status)
select ('c7960000-0000-7000-8000-00000000000' || n)::uuid, 'Exp Test ' || n, '+9199999777' || lpad(n::text, 2, '0'), 'pgt-exp-' || n || '@korza.internal', 'active' from generate_series(1, 3) n;

-- return n belongs to customer 1 (n = 1) or customer 2 (n = 2); customer 3 has none
create function pg_temp.mk(n int) returns uuid language plpgsql as $$
declare v_c uuid := ('c7960000-0000-7000-8000-00000000000' || n)::uuid;
        v_o uuid := ('07960000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid; v_s uuid := ('b5960000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
        v_r uuid := ('e1960000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
  values (v_o, 'EXP-T' || n, v_c, 'confirmed', 'prepaid', '08', '{"name":"Asha","phone_e164":"+919999900001","line1":"1 Main Road","city":"Jaipur","pincode":"302002"}'::jsonb,
          10000, 10000, '{}'::jsonb, 'place:exp-t' || n, now() + interval '1 hour');
  insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method) values (v_s, v_o, '57960000-0000-7000-8000-000000000001', 'HYPERLOCAL', 'delivered', 'prepaid');
  insert into returns.return_request (id, order_id, shipment_id, customer_id, seller_id, status, customer_choice, request_key)
  values (v_r, v_o, v_s, v_c, '57960000-0000-7000-8000-000000000001', 'pickup_scheduled', 'pickup', 'exp-key-' || n || '-xxxx');
  return v_r;
end $$;
select pg_temp.mk(1), pg_temp.mk(2);
create function pg_temp.rid(n int) returns uuid language sql as $$ select ('e1960000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.sid(n int) returns uuid language sql as $$ select ('b5960000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
insert into logistics.return_pickup (return_id, shipment_id, provider_account_id, external_id, status, attempt, idempotency_key, failure_code, fare_paise, final_fare_paise, cancel_reason, created_at) values
  (pg_temp.rid(1), pg_temp.sid(1), 'a1960000-0000-7000-8000-000000000001', 'ext-961', 'failed', 1, 'retpick:' || pg_temp.rid(1)::text || ':1', 'no_rider', 4000, null, 'staff secret reason', now() - interval '2 hours');
insert into logistics.return_pickup (return_id, shipment_id, provider_account_id, external_id, status, attempt, idempotency_key, rider_label, fare_paise, final_fare_paise, tracking_url, created_at) values
  (pg_temp.rid(1), pg_temp.sid(1), 'a1960000-0000-7000-8000-000000000001', 'ext-962', 'assigned', 2, 'retpick:' || pg_temp.rid(1)::text || ':2', 'Ravi', 5000, 4800, 'https://example.test/r/1', now() - interval '1 hour'),
  (pg_temp.rid(2), pg_temp.sid(2), 'a1960000-0000-7000-8000-000000000001', 'ext-963', 'delivered', 1, 'retpick:' || pg_temp.rid(2)::text || ':1', 'Sita', 5000, 4800, 'https://example.test/r/2', now() - interval '3 hours');

-- permissions
select is(has_function_privilege(r, 'logistics.return_pickup_export_json(uuid)', 'EXECUTE'), false, r || ' cannot call return_pickup_export_json')
  from (values ('anon'), ('authenticated'), ('service_role')) v(r);

-- the function
create temp table ex as select 1 as k,
  logistics.return_pickup_export_json('c7960000-0000-7000-8000-000000000001') as j1,
  logistics.return_pickup_export_json('c7960000-0000-7000-8000-000000000002') as j2,
  logistics.return_pickup_export_json('c7960000-0000-7000-8000-000000000003') as j3;
select is((select jsonb_array_length(j1) from ex), 2, 'customer 1: both attempts');
select is((select j1 #>> '{0,status}' from ex), 'failed', 'oldest first');
select is((select j1 #>> '{1,rider_first_name}' from ex), 'Ravi', 'the rider first name');
select is((select j1 #>> '{1,tracking_link}' from ex), 'https://example.test/r/1', 'the tracking link');
select is((select j1 #>> '{0,order_no}' from ex), 'EXP-T1', 'the order number');
select is((select j1 #>> '{0,return}' from ex), returns.short_code(pg_temp.rid(1)), 'the return short code');
select is((select array_agg(k order by k) from jsonb_object_keys((select j1 -> 1 from ex)) k),
          array['attempt', 'order_no', 'requested_at', 'return', 'rider_first_name', 'status', 'tracking_link', 'updated_at'], 'an entry carries exactly these keys');
select ok(not ((select j1::text from ex) ~* '(fare|4000|5000|4800|no_rider|secret|ext-96|mock|credentials|phone)'), 'no fare, failure code, cancel reason, partner id, provider or phone');
select is((select jsonb_array_length(j2) from ex), 1, 'customer 2: only their own pickup');
select ok(not ((select j2::text from ex) ~ 'Ravi|EXP-T1'), 'customer 2 sees nothing of customer 1');
select is((select j3 from ex), '[]'::jsonb, 'a person with no return pickup gets an empty list');

-- the export
insert into compliance.data_export_request (id, user_id, status) values
  ('e1960000-0000-7000-8000-0000000000f1', 'c7960000-0000-7000-8000-000000000001', 'building'),
  ('e1960000-0000-7000-8000-0000000000f3', 'c7960000-0000-7000-8000-000000000003', 'building');
create temp table built (tag text, j jsonb);
insert into built select 'c1', compliance.build_export('e1960000-0000-7000-8000-0000000000f1');
insert into built select 'c3', compliance.build_export('e1960000-0000-7000-8000-0000000000f3');
select is((select jsonb_array_length(j -> 'rider_return_pickups') from built where tag = 'c1'), 2, 'build_export: the key holds both attempts');
select is((select j #>> '{rider_return_pickups,1,rider_first_name}' from built where tag = 'c1'), 'Ravi', 'build_export: the rider first name');
select is((select j -> 'rider_return_pickups' from built where tag = 'c3'), '[]'::jsonb, 'build_export: empty list for a person with none');
select ok((select j ? 'rider_deliveries' and j ? 'returns' and j ? 'credit_notes' and j ? 'notifications' from built where tag = 'c1'), 'build_export: the earlier keys are still there');

-- erasure of the same rows empties the list (0194's strip)
select logistics.strip_personal_data('c7960000-0000-7000-8000-000000000001');
select is((select j #>> '{1,rider_first_name}' from (select logistics.return_pickup_export_json('c7960000-0000-7000-8000-000000000001') j) x), null, 'after erasure the rider first name is gone');
select is((select j #>> '{1,tracking_link}' from (select logistics.return_pickup_export_json('c7960000-0000-7000-8000-000000000001') j) x), null, 'and the tracking link');

select * from finish();
rollback;
