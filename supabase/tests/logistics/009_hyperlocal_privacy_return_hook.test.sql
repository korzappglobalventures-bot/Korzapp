-- pgTAP: the rider-delivery privacy and return-pickup hook (migration 0186, DBSCHEMA C-186): return pickup hook, rider export, rider erasure.
-- Fixtures inserted directly (same shape as 005). Ids are hex uuids prefixed 76. Fake low-entropy values; everything rolls back.
begin;
set local search_path to extensions, public;
select no_plan();
set local app.tmp = 'x';
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a760000-0000-7000-8000-0000000000a2', 'test dev marker');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('hyperlocal.enabled', 'global', 'true'::jsonb, 'bool', tstzrange(now() - interval '1 day', null, '[)'), '0a760000-0000-7000-8000-0000000000a2', '0a760000-0000-7000-8000-0000000000a1', 'test');
insert into logistics.provider_account (id, provider, status, priority, api_version, credentials_ref)
values ('a1760000-0000-7000-8000-000000000001', 'mock', 'sandbox', 1, 'mock-1', 'MOCK_HYPERLOCAL_SECRET');
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
select ('57760000-0000-7000-8000-00000000000' || n)::uuid, ('0a760000-0000-7000-8000-0000000000a' || n)::uuid, 'Scr ' || n, 'Scr ' || n || ' Pvt Ltd', 'scr-' || n, 'A',
       '08AAAAA750' || n || 'A1Z5', '08', 'approved', 'enabled', now(), '0a760000-0000-7000-8000-0000000000a9' from generate_series(1, 2) n;
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
values ('66760000-0000-7000-8000-000000000001', '57760000-0000-7000-8000-000000000001', 'Shop', '{"line1":"1 Road"}'::jsonb, '302001');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select ('0a760000-0000-7000-8000-0000000000a' || n)::uuid, r.id, ('57760000-0000-7000-8000-00000000000' || n)::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from generate_series(1, 2) n, identity.role r where r.code = 'seller_owner';
insert into auth.users (id, email) values ('f1760000-0000-7000-8000-000000000001', 'pgt-scr-a1@korza.internal');
insert into identity.user_profile (user_id, display_name) values ('f1760000-0000-7000-8000-000000000001', 'Scr Admin');
insert into identity.user_role (user_id, role_id, granted_by) select 'f1760000-0000-7000-8000-000000000001', r.id, '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'ops_admin';

create function pg_temp.mk(n int, p_status text) returns uuid language plpgsql as $$
declare v_o uuid := ('07760000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid; v_s uuid := ('b5760000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
  values (v_o, 'SCR-T' || n, 'c7760000-0000-7000-8000-000000000001', 'confirmed', 'prepaid', '08',
          '{"name":"Asha","phone_e164":"+919999900001","line1":"1 Main Road","city":"Jaipur","pincode":"302002"}'::jsonb, 10000, 10000, '{}'::jsonb, 'place:scr-t' || n, now() + interval '1 hour');
  insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method)
  values (v_s, v_o, '57760000-0000-7000-8000-000000000001', 'HYPERLOCAL', p_status, 'prepaid');
  return v_s;
end $$;
create function pg_temp.sid(n int) returns uuid language sql as $$ select ('b5760000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
select pg_temp.mk(1, 'packed'), pg_temp.mk(2, 'packed');

-- shipment 1 booked and assigned through the real function; 2 begun and unavailable; 3 left alone
select logistics.booking_begin(pg_temp.sid(1));
select logistics.booking_result((select id from logistics.provider_booking where shipment_id = pg_temp.sid(1)), 'booked', null, 'ext-761', 6000, 'https://example.test/t/751', null, null);

select logistics.apply_provider_event('mock', 'ev-761-a', 'ext-761', 'assigned', now(), '{"rider_label":"Ravi"}', '{"rider":{"name":"Ravi K","phone":"+910000000000"}}');
create temp table before_strip as select logistics.export_json('c7760000-0000-7000-8000-000000000001') as j;

-- permissions
select is(has_function_privilege(r, 'logistics.export_json(uuid)', 'EXECUTE'), false, r || ' cannot call export_json')
  from (values ('anon'), ('authenticated'), ('service_role')) v(r);
select is(has_function_privilege(r, 'logistics.strip_personal_data(uuid)', 'EXECUTE'), false, r || ' cannot call strip_personal_data')
  from (values ('anon'), ('authenticated'), ('service_role')) v(r);
select is(has_table_privilege('authenticated', 'logistics.return_pickup', 'SELECT'), false, 'return_pickup is not readable by clients');

-- export: the rider delivery is there, without a fare or a partner id
select is(jsonb_array_length((select j from before_strip)), 1, 'export: one rider delivery');
select is((select j #>> '{0,rider_first_name}' from before_strip), 'Ravi', 'export: the rider first name');
select ok(not ((select j::text from before_strip) ~ '(fare|ext-761|phone)'), 'export: no fare, partner id or phone');
select is(jsonb_array_length(logistics.export_json('c7760000-0000-7000-8000-000000000009')), 0, 'export: another person gets an empty list');

-- erasure step
select ok(logistics.strip_personal_data('c7760000-0000-7000-8000-000000000001') >= 2, 'strip: touched the booking and the raw payload');
select is((select rider_label from logistics.provider_booking where shipment_id = pg_temp.sid(1)), null, 'strip: rider name gone');
select is((select tracking_url from logistics.provider_booking where shipment_id = pg_temp.sid(1)), null, 'strip: tracking link gone');
select is((select count(*)::int from logistics.provider_event_raw where booking_external_id = 'ext-761' and payload <> '{"erased":true}'::jsonb), 0, 'strip: raw payloads blanked');
select is((select status from logistics.provider_booking where shipment_id = pg_temp.sid(1)), 'assigned', 'strip: the booking itself and its status stay');
select is(logistics.strip_personal_data('c7760000-0000-7000-8000-000000000001'), 0, 'strip: a second run changes nothing');
select is(logistics.strip_personal_data('c7760000-0000-7000-8000-000000000009'), 0, 'strip: another person is untouched');

-- the replaced functions call the new hooks
select ok(pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) ~ 'logistics\.strip_personal_data', 'erase_user calls the rider step');
select ok(pg_get_functiondef('compliance.build_export(uuid)'::regprocedure) ~ 'logistics\.export_json', 'build_export includes rider_deliveries');
select ok(pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) ~ 'notify\.strip_personal_data', 'erase_user keeps the earlier steps');

-- return pickup hook
insert into logistics.return_pickup (return_id, shipment_id, idempotency_key)
values ('d1760000-0000-7000-8000-000000000001', pg_temp.sid(1), 'retpick:d1760000-0000-7000-8000-000000000001:1');
select is((select status from logistics.return_pickup), 'requested', 'hook: a reverse booking row can exist');
select throws_ok($$insert into logistics.return_pickup (return_id, shipment_id, idempotency_key) values ('d1760000-0000-7000-8000-000000000002', 'b5760000-0000-7000-8000-000000000001', 'book:wrong:1')$$,
  '23514', null, 'hook: the key must follow the return and attempt');
select throws_ok($$insert into logistics.return_pickup (return_id, shipment_id, idempotency_key, tracking_url) values ('d1760000-0000-7000-8000-000000000003', 'b5760000-0000-7000-8000-000000000001', 'retpick:d1760000-0000-7000-8000-000000000003:1', 'http://x')$$,
  '23514', null, 'hook: https links only');
select is((select count(*)::int from logistics.provider_booking where shipment_id = pg_temp.sid(1)), 1, 'hook: the forward booking is untouched');

select * from finish();
rollback;
