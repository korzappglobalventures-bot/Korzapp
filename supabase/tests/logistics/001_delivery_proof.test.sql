-- pgTAP: delivery proof (migration 0071, DBSCHEMA C-72): code issue, customer view, seller confirm (OTP + GPS), wrong-code lock, replay, failure and retry, isolation.
-- Orders are placed with the real api.place_order, confirmed with api.confirm_cod_order and packed/dispatched with the 0062 RPCs. Fixtures are rolled back.
-- Ids are hex uuids prefixed 71. S1 SELF, S2 PICKUP, S3 SELF. Staff users e1..e3 belong to S1..S3; customers c1..c3 placed orders 1..3.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure ----------
select has_table('logistics', 'delivery_code', 'logistics.delivery_code exists');
select has_table('logistics', 'delivery_proof', 'logistics.delivery_proof exists');
select is(has_table_privilege(r, t, 'SELECT'), false, r || ' cannot read ' || t)
  from (values ('anon', 'logistics.delivery_code'), ('authenticated', 'logistics.delivery_code'), ('authenticated', 'logistics.delivery_proof')) as v(r, t);
select has_function('api', f.n::name, f.a::name[], 'api.' || f.n || ' exists')
  from (values ('get_my_delivery_codes', array['uuid']), ('seller_confirm_delivery', array['uuid','text','jsonb','text','timestamp with time zone','text']),
               ('seller_report_delivery_failed', array['uuid','text','text']), ('seller_retry_delivery', array['uuid'])) as f(n, a);
select is(has_function_privilege(r, 'api.seller_confirm_delivery(uuid,text,jsonb,text,timestamptz,text)', 'EXECUTE'), e, r || ' EXECUTE confirm = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select ok(exists (select 1 from oms.transition where machine = 'shipment' and from_state = 'out_for_delivery' and to_state = 'delivery_failed' and delivery_mode = 'SELF'), 'edge out_for_delivery -> delivery_failed is seeded');
select ok(exists (select 1 from oms.transition where machine = 'shipment' and from_state = 'delivery_failed' and to_state = 'out_for_delivery' and delivery_mode = 'SELF'), 'edge delivery_failed -> out_for_delivery is seeded');
select ok(exists (select 1 from pg_trigger t where t.tgrelid = 'logistics.delivery_proof'::regclass and t.tgname = 'delivery_proof_append_only'), 'delivery_proof is insert-only');

-- ---------- fixtures ----------
create temp table res (tag text primary key, r jsonb);
create temp table sh  (tag text primary key, id uuid);
create temp table cd  (tag text primary key, code text);
grant all on res, sh, cd to anon, authenticated, r_worker;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
select ('56710000-0000-7000-8000-00000000000' || n)::uuid, '0a710000-0000-7000-8000-0000000000a1', 'Dlv ' || n, 'Dlv ' || n || ' Pvt Ltd', 'dlv-s' || n, 'A',
       '08AAAAA710' || n || 'A1Z5', '08', 'approved', 'enabled', now(), '0a710000-0000-7000-8000-0000000000a2' from generate_series(1, 3) n;
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('66710000-0000-7000-8000-00000000000' || n)::uuid, ('56710000-0000-7000-8000-00000000000' || n)::uuid, 'W' || n, '{"line1":"1 Road"}'::jsonb, '302001' from generate_series(1, 3) n;
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('56710000-0000-7000-8000-000000000001', '{SELF}'), ('56710000-0000-7000-8000-000000000002', '{PICKUP}'), ('56710000-0000-7000-8000-000000000003', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('76710000-0000-7000-8000-000000000001', 'dlv-cat', 'Dlv Category', 'dlv-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('d6710000-0000-7000-8000-00000000000' || n)::uuid, ('56710000-0000-7000-8000-00000000000' || n)::uuid, '76710000-0000-7000-8000-000000000001', 'Dlv product ' || n, '6913', 'published' from generate_series(1, 3) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('a6710000-0000-7000-8000-00000000000' || n)::uuid, ('d6710000-0000-7000-8000-00000000000' || n)::uuid, 'D' || n, 'ready', 50000 from generate_series(1, 3) n;
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('e6710000-0000-7000-8000-00000000000' || n)::uuid, ('d6710000-0000-7000-8000-00000000000' || n)::uuid, ('56710000-0000-7000-8000-00000000000' || n)::uuid, 'dlv-l' || n, 'live' from generate_series(1, 3) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('a6710000-0000-7000-8000-00000000000' || n)::uuid, 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a710000-0000-7000-8000-0000000000a2' from generate_series(1, 3) n;
select inventory.receive_stock(('a6710000-0000-7000-8000-00000000000' || n)::uuid, ('66710000-0000-7000-8000-00000000000' || n)::uuid,
       ('56710000-0000-7000-8000-00000000000' || n)::uuid, 50, '0a710000-0000-7000-8000-0000000000a2') from generate_series(1, 3) n;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad710000-0000-7000-8000-00000000000' || n)::uuid, ('c6710000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91993710000' || n, n || ' Main Road', 'Jaipur', '08', '302001' from generate_series(1, 3) n;
insert into cart.cart (id, user_id, pincode)
select ('ca710000-0000-7000-8000-00000000000' || n)::uuid, ('c6710000-0000-7000-8000-00000000000' || n)::uuid, '302001' from generate_series(1, 3) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb710000-0000-7000-8000-00000000000' || n)::uuid, ('ca710000-0000-7000-8000-00000000000' || n)::uuid, ('a6710000-0000-7000-8000-00000000000' || n)::uuid, ('56710000-0000-7000-8000-00000000000' || n)::uuid, 1, '{}', 40000 from generate_series(1, 3) n;
insert into identity.role (id, code, scope) values ('ae710000-0000-7000-8000-000000000001', 'pgt_dlv_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by)
select ('5f710000-0000-7000-8000-00000000000' || n)::uuid, ('c6710000-0000-7000-8000-0000000000e' || n)::uuid, 'seller', ('56710000-0000-7000-8000-00000000000' || n)::uuid,
       'ae710000-0000-7000-8000-000000000001', 'active', '0a710000-0000-7000-8000-0000000000a2' from generate_series(1, 3) n;

-- orders 1..3 placed and confirmed by their customers
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-dlv-1', 'cod', 'ad710000-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-dlv-2', 'cod', 'ad710000-0000-7000-8000-000000000002');
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-dlv-3', 'cod', 'ad710000-0000-7000-8000-000000000003');
reset role;
insert into sh select 's' || right(tag, 1), s.id from res r join oms.shipment s on s.order_id = (r.r ->> 'order_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p1')) is not null as c1;
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p2')) is not null as c2;
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p3')) is not null as c3;
reset role;
insert into storage.objects (bucket_id, name)
select 'pack-proof', 'sellers/56710000-0000-7000-8000-00000000000' || n || '/shipments/' || (select id from sh where tag = 's' || n) || '/b6710000-0000-7000-8000-0000000000f' || n || '.webp' from generate_series(1, 3) n;

-- each seller accepts, adds the pack proof and packs (not yet dispatched)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment((select id from sh where tag = 's1')) is not null as a1;
select api.seller_add_pack_proof((select id from sh where tag = 's1'), 'sellers/56710000-0000-7000-8000-000000000001/shipments/' || (select id from sh where tag = 's1') || '/b6710000-0000-7000-8000-0000000000f1.webp') is not null as f1;
select api.seller_mark_packed((select id from sh where tag = 's1')) is not null as k1;
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select api.seller_accept_shipment((select id from sh where tag = 's2')) is not null as a2;
select api.seller_add_pack_proof((select id from sh where tag = 's2'), 'sellers/56710000-0000-7000-8000-000000000002/shipments/' || (select id from sh where tag = 's2') || '/b6710000-0000-7000-8000-0000000000f2.webp') is not null as f2;
select api.seller_mark_packed((select id from sh where tag = 's2')) is not null as k2;
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-0000000000e3","role":"authenticated"}', true);
select api.seller_accept_shipment((select id from sh where tag = 's3')) is not null as a3;
select api.seller_add_pack_proof((select id from sh where tag = 's3'), 'sellers/56710000-0000-7000-8000-000000000003/shipments/' || (select id from sh where tag = 's3') || '/b6710000-0000-7000-8000-0000000000f3.webp') is not null as f3;
select api.seller_mark_packed((select id from sh where tag = 's3')) is not null as k3;
reset role;
select is((select count(*)::int from logistics.delivery_code where shipment_id in (select id from sh)), 0, 'no code before dispatch');

-- ---------- A. a code is issued at dispatch ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select throws_ok(format($q$select api.seller_confirm_delivery(%L, '123456')$q$, (select id from sh where tag = 's1')), 'P0001', 'invalid_state', 'cannot confirm a packed shipment');
select is(api.seller_dispatch((select id from sh where tag = 's1')) ->> 'status', 'out_for_delivery', 'S1 dispatched');
select ok((api.seller_shipment_actions((select id from sh where tag = 's1')) -> 'next') @> '["confirm_delivery","report_delivery_failed"]'::jsonb, 'confirm and report-failed are offered');
select is(api.seller_shipment_actions((select id from sh where tag = 's1')) -> 'delivery' ->> 'attempts_left', '5', 'five attempts left');
select is((api.seller_shipment_actions((select id from sh where tag = 's1')) -> 'delivery') ? 'code', false, 'the seller never gets the code in the shipment json');
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select is(api.seller_dispatch((select id from sh where tag = 's2')) ->> 'status', 'ready_for_pickup', 'S2 dispatched');
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-0000000000e3","role":"authenticated"}', true);
select is(api.seller_dispatch((select id from sh where tag = 's3')) ->> 'status', 'out_for_delivery', 'S3 dispatched');
reset role;
select is((select kind from logistics.delivery_code where shipment_id = (select id from sh where tag = 's1')), 'delivery_otp', 'SELF gets a delivery otp');
select is((select kind from logistics.delivery_code where shipment_id = (select id from sh where tag = 's2')), 'pickup_code', 'PICKUP gets a pickup code');
select ok((select bool_and(code ~ '^[0-9]{6}$') from logistics.delivery_code where shipment_id in (select id from sh)), 'every code is six digits');
insert into cd select sh.tag, c.code from logistics.delivery_code c join sh on sh.id = c.shipment_id;

-- ---------- B. only the customer of the order sees the code ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.get_my_delivery_codes((select (r ->> 'order_id')::uuid from res where tag = 'p1')) -> 'codes' -> 0 ->> 'code', (select code from cd where tag = 's1'), 'the customer reads the code of their own order');
select is(api.get_my_delivery_codes((select (r ->> 'order_id')::uuid from res where tag = 'p1')) -> 'codes' -> 0 ->> 'kind', 'delivery_otp', 'with its kind');
select throws_ok(format($q$select api.get_my_delivery_codes(%L)$q$, (select (r ->> 'order_id')::uuid from res where tag = 'p2')), 'P0001', 'not_found', 'another customer''s order: not_found');
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select throws_ok(format($q$select api.get_my_delivery_codes(%L)$q$, (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 'P0001', 'not_found', 'the seller cannot read the code');
select set_config('request.jwt.claims', '', true);
select throws_ok(format($q$select api.get_my_delivery_codes(%L)$q$, (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 'P0001', 'not_authenticated', 'signed out');

-- ---------- C. input checks and isolation ----------
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select throws_ok(format($q$select api.seller_confirm_delivery(%L, 'abc')$q$, (select id from sh where tag = 's1')), 'P0001', 'invalid_input', 'a code must be six digits');
select throws_ok(format($q$select api.seller_confirm_delivery(%L, %L, '{"lat":200,"lng":75}')$q$, (select id from sh where tag = 's1'), (select code from cd where tag = 's1')), 'P0001', 'invalid_input', 'latitude out of range');
select throws_ok(format($q$select api.seller_confirm_delivery(%L, %L, '{"lat":26.9}')$q$, (select id from sh where tag = 's1'), (select code from cd where tag = 's1')), 'P0001', 'invalid_input', 'longitude missing');
select throws_ok(format($q$select api.seller_confirm_delivery(%L, %L, null, null, now() + interval '1 day')$q$, (select id from sh where tag = 's1'), (select code from cd where tag = 's1')), 'P0001', 'invalid_input', 'a device clock in the future');
select throws_ok(format($q$select api.seller_confirm_delivery(%L, %L)$q$, (select id from sh where tag = 's2'), (select code from cd where tag = 's2')), 'P0001', 'not_found', 'another seller''s shipment: not_found');
select throws_ok($$select api.seller_confirm_delivery(null, '123456')$$, 'P0001', 'invalid_input', 'null shipment');

-- ---------- D. wrong codes are counted, then locked ----------
select is(api.seller_confirm_delivery((select id from sh where tag = 's1'), (select case when code = '000000' then '000001' else '000000' end from cd where tag = 's1')) ->> 'error', 'code_invalid', 'a wrong code is code_invalid');
select is(api.seller_shipment_actions((select id from sh where tag = 's1')) -> 'delivery' ->> 'attempts_left', '4', 'and the attempt was counted (no exception rolled it back)');
select is(api.seller_confirm_delivery((select id from sh where tag = 's1'), (select case when code = '000000' then '000001' else '000000' end from cd where tag = 's1')) ->> 'attempts_left', '3', 'three left');
select api.seller_confirm_delivery((select id from sh where tag = 's1'), (select case when code = '000000' then '000001' else '000000' end from cd where tag = 's1')) is not null as w3;
select api.seller_confirm_delivery((select id from sh where tag = 's1'), (select case when code = '000000' then '000001' else '000000' end from cd where tag = 's1')) is not null as w4;
select is(api.seller_confirm_delivery((select id from sh where tag = 's1'), (select case when code = '000000' then '000001' else '000000' end from cd where tag = 's1')) ->> 'error', 'code_locked', 'the fifth wrong code locks');
select is(api.seller_confirm_delivery((select id from sh where tag = 's1'), (select code from cd where tag = 's1')) ->> 'error', 'code_locked', 'while locked even the right code is refused');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'logistics.delivery_code.wrong' and target_id = (select id::text from sh where tag = 's1')), 5, 'every wrong attempt is audited');
select is((select count(*)::int from audit.audit_log where action = 'logistics.delivery_code.wrong' and (after::text like '%"code"%')), 0, 'and no audit row holds the code');
update logistics.delivery_code set locked_until = now() - interval '1 minute' where shipment_id = (select id from sh where tag = 's1');

-- ---------- E. the right code delivers, with GPS, once ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select is(api.seller_confirm_delivery((select id from sh where tag = 's1'), (select code from cd where tag = 's1'),
  '{"lat":26.9124,"lng":75.7873,"accuracy_m":12.6}', 'Ramesh (neighbour)') -> 'shipment' ->> 'status', 'delivered', 'delivered');
select is(api.seller_confirm_delivery((select id from sh where tag = 's1'), (select code from cd where tag = 's1')) ->> 'ok', 'true', 'a retry answers ok again');
select is(api.seller_shipment_actions((select id from sh where tag = 's1')) -> 'delivery' ->> 'handed_to', 'Ramesh (neighbour)', 'the seller sees who received it');
select is(api.seller_shipment_actions((select id from sh where tag = 's1')) -> 'delivery' ->> 'gps_recorded', 'true', 'and that GPS was recorded');
reset role;
select is((select count(*)::int from logistics.delivery_proof where shipment_id = (select id from sh where tag = 's1')), 1, 'exactly one proof row');
select ok((select gps_point is not null and gps_accuracy_m = 13 and otp_verified and method = 'otp' and distance_to_dropoff_m is null
             and confirmed_by = 'c6710000-0000-7000-8000-0000000000e1' from logistics.delivery_proof where shipment_id = (select id from sh where tag = 's1')), 'point, rounded accuracy, who confirmed; distance not computed');
select ok((select delivered_at is not null from oms.shipment where id = (select id from sh where tag = 's1')), 'delivered_at is set');
select is((select count(*)::int from oms.shipment_event where shipment_id = (select id from sh where tag = 's1') and to_status = 'delivered'), 1, 'one delivered event');
select is((select count(*)::int from platform.outbox_event where aggregate_type = 'shipment' and aggregate_id = (select id::text from sh where tag = 's1') and event_type = 'shipment.delivered'), 1, 'one outbox event');
select is((select count(*)::int from platform.outbox_event where aggregate_id = (select id::text from sh where tag = 's1') and payload::text like '%"code"%'), 0, 'no outbox payload holds a code');
select throws_ok($$update logistics.delivery_proof set handed_to = 'x'$$, 'P0001', 'logistics.delivery_proof is insert-only', 'a proof cannot be updated');
select throws_ok($$delete from logistics.delivery_proof$$, 'P0001', 'logistics.delivery_proof is insert-only', 'nor deleted');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(jsonb_array_length(api.get_my_delivery_codes((select (r ->> 'order_id')::uuid from res where tag = 'p1')) -> 'codes'), 0, 'a used code is no longer shown to the customer');

-- ---------- F. PICKUP ----------
reset role;
insert into storage.objects (bucket_id, name) values ('delivery-proof', 'sellers/56710000-0000-7000-8000-000000000002/shipments/' || (select id from sh where tag = 's2') || '/b6710000-0000-7000-8000-0000000000d2.webp'), ('delivery-proof', 'sellers/56710000-0000-7000-8000-000000000001/shipments/' || (select id from sh where tag = 's1') || '/b6710000-0000-7000-8000-0000000000d1.webp');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select throws_ok(format($q$select api.seller_confirm_delivery(%L, %L, null, null, null, %L)$q$, (select id from sh where tag = 's2'), (select code from cd where tag = 's2'), 'sellers/56710000-0000-7000-8000-000000000001/shipments/' || (select id from sh where tag = 's1') || '/b6710000-0000-7000-8000-0000000000d1.webp'), 'P0001', 'invalid_input', 'a photo of another seller or shipment is refused');
select throws_ok(format($q$select api.seller_confirm_delivery(%L, %L, null, null, null, %L)$q$, (select id from sh where tag = 's2'), (select code from cd where tag = 's2'), 'sellers/56710000-0000-7000-8000-000000000002/shipments/' || (select id from sh where tag = 's2') || '/b6710000-0000-7000-8000-0000000000dd.webp'), 'P0001', 'invalid_input', 'a photo that was never uploaded is refused');
select throws_ok(format($q$select api.seller_confirm_delivery(%L, %L, null, null, null, 'not-a-path')$q$, (select id from sh where tag = 's2'), (select code from cd where tag = 's2')), 'P0001', 'invalid_input', 'a malformed photo path is refused');
select is(api.seller_shipment_actions((select id from sh where tag = 's2')) -> 'delivery' ->> 'attempts_left', '5', 'and none of those refusals counted as a wrong code');
select is(api.seller_confirm_delivery((select id from sh where tag = 's2'), (select code from cd where tag = 's2'), null, null, null, 'sellers/56710000-0000-7000-8000-000000000002/shipments/' || (select id from sh where tag = 's2') || '/b6710000-0000-7000-8000-0000000000d2.webp') -> 'shipment' ->> 'status', 'picked_up_by_customer', 'pickup code redeemed, with a photo');
select is(api.seller_shipment_actions((select id from sh where tag = 's2')) -> 'delivery' ->> 'has_photo', 'true', 'the shipment says it has a photo');
reset role;
select is((select method from logistics.delivery_proof where shipment_id = (select id from sh where tag = 's2')), 'otp_photo', 'method is otp_photo');
select is((select count(*)::int from catalog.media where owner_type = 'shipment' and storage_path like 'delivery-proof/%' and owner_id = (select id from sh where tag = 's2')), 1, 'one media row for the photo');
select is((select count(*)::int from logistics.delivery_proof where shipment_id = (select id from sh where tag = 's1') and photo_media_id is null), 1, 'a delivery without a photo still records method otp');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select throws_ok(format($q$select api.seller_report_delivery_failed(%L, 'customer did not come')$q$, (select id from sh where tag = 's2')), 'P0001', 'mode_not_supported', 'failure reporting is a SELF step');

-- ---------- G. a failed attempt and a retry issue a new code ----------
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-0000000000e3","role":"authenticated"}', true);
select throws_ok(format($q$select api.seller_report_delivery_failed(%L, 'x')$q$, (select id from sh where tag = 's3')), 'P0001', 'invalid_input', 'a reason is required');
select is(api.seller_retry_delivery((select id from sh where tag = 's3')) ->> 'status', 'out_for_delivery', 'retrying a shipment that is already out for delivery changes nothing');
select is(api.seller_report_delivery_failed((select id from sh where tag = 's3'), 'Customer not at home') ->> 'status', 'delivery_failed', 'reported failed');
select is(api.seller_report_delivery_failed((select id from sh where tag = 's3'), 'Customer not at home') ->> 'status', 'delivery_failed', 'replay');
select ok((api.seller_shipment_actions((select id from sh where tag = 's3')) -> 'next') @> '["retry_delivery"]'::jsonb, 'retry is offered');
select throws_ok(format($q$select api.seller_confirm_delivery(%L, %L)$q$, (select id from sh where tag = 's3'), (select code from cd where tag = 's3')), 'P0001', 'invalid_state', 'cannot confirm a failed shipment');
select is(api.seller_retry_delivery((select id from sh where tag = 's3')) ->> 'status', 'out_for_delivery', 'retried');
reset role;
select is((select reason from oms.shipment_event where shipment_id = (select id from sh where tag = 's3') and to_status = 'delivery_failed'), 'Customer not at home', 'the reason is on the event');
select is((select attempts from logistics.delivery_code where shipment_id = (select id from sh where tag = 's3')), 0::smallint, 'attempts reset on a new code');
insert into cd select 's3b', code from logistics.delivery_code where shipment_id = (select id from sh where tag = 's3');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6710000-0000-7000-8000-0000000000e3","role":"authenticated"}', true);
select is(api.seller_confirm_delivery((select id from sh where tag = 's3'), (select code from cd where tag = 's3b')) -> 'shipment' ->> 'status', 'delivered', 'the new code delivers');
reset role;

select * from finish();
rollback;
