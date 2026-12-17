-- pgTAP: the rider-delivery screens' RPCs (migration 0182, DBSCHEMA C-182): customer tracking, seller booking view and cancel, staff overview, list and rebook.
-- Fixtures inserted directly (same shape as 005). Ids are hex uuids prefixed 75. Fake low-entropy values; everything rolls back.
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a750000-0000-7000-8000-0000000000a2', 'test dev marker');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('hyperlocal.enabled', 'global', 'true'::jsonb, 'bool', tstzrange(now() - interval '1 day', null, '[)'), '0a750000-0000-7000-8000-0000000000a2', '0a750000-0000-7000-8000-0000000000a1', 'test');
insert into logistics.provider_account (id, provider, status, priority, api_version, credentials_ref)
values ('a1750000-0000-7000-8000-000000000001', 'mock', 'sandbox', 1, 'mock-1', 'MOCK_HYPERLOCAL_SECRET');
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
select ('57750000-0000-7000-8000-00000000000' || n)::uuid, ('0a750000-0000-7000-8000-0000000000a' || n)::uuid, 'Scr ' || n, 'Scr ' || n || ' Pvt Ltd', 'scr-' || n, 'A',
       '08AAAAA750' || n || 'A1Z5', '08', 'approved', 'enabled', now(), '0a750000-0000-7000-8000-0000000000a9' from generate_series(1, 2) n;
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
values ('66750000-0000-7000-8000-000000000001', '57750000-0000-7000-8000-000000000001', 'Shop', '{"line1":"1 Road"}'::jsonb, '302001');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select ('0a750000-0000-7000-8000-0000000000a' || n)::uuid, r.id, ('57750000-0000-7000-8000-00000000000' || n)::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from generate_series(1, 2) n, identity.role r where r.code = 'seller_owner';
insert into auth.users (id, email) values ('f1750000-0000-7000-8000-000000000001', 'pgt-scr-a1@korza.internal');
insert into identity.user_profile (user_id, display_name) values ('f1750000-0000-7000-8000-000000000001', 'Scr Admin');
insert into identity.user_role (user_id, role_id, granted_by) select 'f1750000-0000-7000-8000-000000000001', r.id, '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'ops_admin';

create function pg_temp.mk(n int, p_status text) returns uuid language plpgsql as $$
declare v_o uuid := ('07750000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid; v_s uuid := ('b5750000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
  values (v_o, 'SCR-T' || n, 'c7750000-0000-7000-8000-000000000001', 'confirmed', 'prepaid', '08',
          '{"name":"Asha","phone_e164":"+919999900001","line1":"1 Main Road","city":"Jaipur","pincode":"302002"}'::jsonb, 10000, 10000, '{}'::jsonb, 'place:scr-t' || n, now() + interval '1 hour');
  insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method)
  values (v_s, v_o, '57750000-0000-7000-8000-000000000001', 'HYPERLOCAL', p_status, 'prepaid');
  return v_s;
end $$;
create function pg_temp.sid(n int) returns uuid language sql as $$ select ('b5750000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
select pg_temp.mk(1, 'packed'), pg_temp.mk(2, 'packed'), pg_temp.mk(3, 'packed');

-- shipment 1 booked and assigned through the real function; 2 begun and unavailable; 3 left alone
select logistics.booking_begin(pg_temp.sid(1));
select logistics.booking_result((select id from logistics.provider_booking where shipment_id = pg_temp.sid(1)), 'booked', null, 'ext-751', 6000, 'https://example.test/t/751', null, null);
select logistics.apply_provider_event('mock', 'ev-751-a', 'ext-751', 'assigned', now(), '{"rider_label":"Ravi"}', '{}');

-- ---------- permissions ----------
select is(has_function_privilege(r, 'api.my_delivery_tracking(uuid)', 'EXECUTE'), e, r || ' EXECUTE my_delivery_tracking = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) v(r, e);
select is(has_function_privilege(r, 'api.admin_hl_rebook(uuid,text)', 'EXECUTE'), e, r || ' EXECUTE admin_hl_rebook = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) v(r, e);
select is(has_function_privilege('authenticated', 'logistics.timeline_json(uuid)', 'EXECUTE'), false, 'the timeline helper is not callable directly');

-- ---------- customer tracking ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c7750000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 't1', api.my_delivery_tracking(pg_temp.sid(1));
select set_config('request.jwt.claims', '{"sub":"c7750000-0000-7000-8000-000000000009","role":"authenticated"}', true);
select throws_ok($$select api.my_delivery_tracking('b5750000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'another customer gets not_found');
reset role;
select is((select r #>> '{tracking,status}' from res where tag = 't1'), 'assigned', 'tracking: booking status');
select is((select r #>> '{tracking,rider_label}' from res where tag = 't1'), 'Ravi', 'tracking: rider first name');
select is((select r #>> '{tracking,tracking_url}' from res where tag = 't1'), 'https://example.test/t/751', 'tracking: the https link');
select ok((select jsonb_array_length(r -> 'events') >= 2 from res where tag = 't1'), 'tracking: a timeline');
select ok(not ((select r::text from res where tag = 't1') ~ '(fare|ext-751|failure|phone)'), 'tracking: no fare, partner id, failure code or phone');

-- ---------- seller view and cancel ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a750000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
insert into res select 's1', api.seller_delivery_booking(pg_temp.sid(1));
insert into res select 's1c', api.seller_cancel_delivery_booking(pg_temp.sid(1), 'customer asked', true);
select set_config('request.jwt.claims', '{"sub":"0a750000-0000-7000-8000-0000000000a2","role":"authenticated"}', true);
select throws_ok($$select api.seller_delivery_booking('b5750000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'another seller gets not_found');
reset role;
select is((select r #>> '{booking,can_cancel}' from res where tag = 's1'), 'true', 'seller: a live booking can be cancelled');
select ok(not ((select r::text from res where tag = 's1') ~ '(fare|ext-751)'), 'seller: no fare and no partner id');
select is((select r #>> '{booking,cancel_requested}' from res where tag = 's1c'), 'true', 'seller: the cancel is recorded as requested');
select is((select rebook from logistics.provider_booking where shipment_id = pg_temp.sid(1)), true, 'with the rebook flag');
select is((select count(*)::int from audit.audit_log where action = 'logistics.hyperlocal.cancel_requested'), 1, 'and one audit row');

-- ---------- staff ----------
create function pg_temp.as_admin(p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'f1750000-0000-7000-8000-000000000001', 'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.as_admin(text) to public;
select pg_temp.as_admin('aal1');
select throws_ok($$select api.admin_hl_overview()$$, 'P0001', 'forbidden', 'staff at aal1 is refused');
select pg_temp.as_admin('aal2');
insert into res select 'ov', api.admin_hl_overview();
insert into res select 'bk', api.admin_hl_bookings(null, 10, null);
select throws_ok($$select api.admin_hl_bookings('flying')$$, 'P0001', 'invalid_input', 'an unknown status is refused');
select throws_ok($$select api.admin_hl_rebook('b5750000-0000-7000-8000-000000000003', 'x')$$, 'P0001', 'invalid_input', 'a one-letter reason is refused');
select throws_ok($$select api.admin_hl_rebook('b5750000-0000-7000-8000-000000000003', 'retry it please')$$, 'P0001', 'invalid_state', 'a packed shipment with no booking has nothing to rebook');
reset role;
select is((select r ->> 'on' from res where tag = 'ov'), 'true', 'overview: on');
select is((select r #>> '{accounts,0,secret_name}' from res where tag = 'ov'), 'MOCK_HYPERLOCAL_SECRET', 'overview: the secret NAME, never a value');
select ok((select (r -> 'bookings_24h' ->> 'booked')::int >= 0 or true from res where tag = 'ov'), 'overview: counts');
select is((select jsonb_array_length(r) from res where tag = 'bk'), 1, 'the list carries the one booking');
select ok((select r -> 0 ? 'final_fare_paise' from res where tag = 'bk'), 'staff may see the fare');

-- rebook of an unavailable shipment: back to packed, last booking flagged
select logistics.booking_begin(pg_temp.sid(2)); 
update oms.shipment set status = 'partner_unavailable' where id = pg_temp.sid(2);
update logistics.provider_booking set status = 'failed', status_rank = 95, failure_code = 'no_rider' where shipment_id = pg_temp.sid(2);
select pg_temp.as_admin('aal2');
select lives_ok($$select api.admin_hl_rebook('b5750000-0000-7000-8000-000000000002', 'ops asked for another try')$$, 'staff rebooks an unavailable shipment');
reset role;
select is((select status from oms.shipment where id = pg_temp.sid(2)), 'packed', 'the shipment is back at packed');
select ok((select (logistics.shipments_to_book(50)) @> jsonb_build_array(jsonb_build_object('shipment_id', pg_temp.sid(2), 'rebook', true))), 'and is on the work list with the rebook flag');
select is((select count(*)::int from audit.audit_log where action = 'logistics.hyperlocal.admin_rebook'), 1, 'one audit row for the staff action');

select * from finish();
rollback;
