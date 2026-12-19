-- pgTAP: COURIER foundation and checkout (migration 0211, DBSCHEMA C-211): account, tables, the offer rule with cart weight, bands, fee, COD refusal, edges.
-- One seller (COURIER + SELF), pickup 302001; the customer drops at 302002. Everything rolls back. Fake low-entropy values; ids prefixed 74.
begin;
set local search_path to extensions, public;
select no_plan();
create temp table kv (k text primary key, v jsonb);
grant all on kv to authenticated;

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
select 'env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a740000-0000-7000-8000-0000000000a2', 'test dev marker'
 where not exists (select 1 from platform.config_value c where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now());
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
select ('57740000-0000-7000-8000-00000000000' || n)::uuid, '0a740000-0000-7000-8000-0000000000a1', 'Cou 4 ' || n, 'Cou 4 ' || n || ' Pvt Ltd', 'cou-4-' || n, 'A',
       '08AAAAA740' || n || 'A1Z5', '08', 'approved', 'enabled', now(), '0a740000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
values ('66740000-0000-7000-8000-000000000001', '57740000-0000-7000-8000-000000000001', 'Shop', '{"line1":"1 Road"}'::jsonb, '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('57740000-0000-7000-8000-000000000001', '{COURIER}'),
  ('57740000-0000-7000-8000-000000000002', '{COURIER}');                          -- seller 2 has no pickup point
insert into catalog.category (id, slug, name, path) values ('71740000-0000-7000-8000-000000000001', 'pgt-cou-cat', 'PGT COU', 'pgt-cou-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values ('d1740000-0000-7000-8000-000000000001', '57740000-0000-7000-8000-000000000001', '71740000-0000-7000-8000-000000000001', 'Cou item', '6913', 'published'),
       ('d1740000-0000-7000-8000-000000000002', '57740000-0000-7000-8000-000000000002', '71740000-0000-7000-8000-000000000001', 'Cou item 2', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise, weight_g) values
  ('a1740000-0000-7000-8000-0000000000a1', 'd1740000-0000-7000-8000-000000000001', 'C1', 'ready', 10000, 400),
  ('a1740000-0000-7000-8000-0000000000a2', 'd1740000-0000-7000-8000-000000000001', 'C2', 'ready', 10000, null),
  ('a1740000-0000-7000-8000-0000000000a3', 'd1740000-0000-7000-8000-000000000001', 'C3', 'ready', 10000, 9000),
  ('a1740000-0000-7000-8000-0000000000a4', 'd1740000-0000-7000-8000-000000000002', 'C4', 'ready', 10000, 400);
insert into cart.cart (id, user_id, pincode) values ('ca740000-0000-7000-8000-000000000001', 'c7740000-0000-7000-8000-000000000002', '302002');

-- ---------- structure and permissions ----------
select has_table('logistics', 'courier_account', 'courier_account exists');
select has_table('logistics', 'awb', 'awb exists');
select has_table('logistics', 'courier_event', 'courier_event exists');
select has_table('logistics', 'ndr_case', 'ndr_case exists');
select is(has_function_privilege(r, 'parties.courier_fee(uuid,text)', 'EXECUTE'), false, r || ' cannot run courier_fee') from unnest(array['anon', 'authenticated', 'service_role']) r;
select is(has_function_privilege(r, 'logistics.courier_quote(text,text,int)', 'EXECUTE'), false, r || ' cannot run courier_quote') from unnest(array['anon', 'authenticated', 'service_role']) r;
select is((select enabled from platform.feature_flag where key = 'courier.disabled'), false, 'the kill switch is seeded off');
select is((select count(*)::int from oms.transition where machine = 'shipment' and delivery_mode = 'COURIER'), 14, 'fourteen COURIER edges (0014 one plus thirteen)');
select is((select count(*)::int from information_schema.role_table_grants where table_schema = 'logistics' and table_name in ('awb', 'courier_account', 'courier_event', 'ndr_case')
            and grantee in ('anon', 'authenticated', 'service_role')), 0, 'no browser or service role has a grant on the new tables');

-- ---------- a mock account only on a dev database (this one carries the marker) ----------
insert into logistics.courier_account (id, provider, status, api_version, credentials_ref)
values ('ac740000-0000-7000-8000-000000000001', 'mock', 'sandbox', 'mock-1', 'MOCK_COURIER_SECRET');
select throws_ok($$insert into logistics.courier_account (provider, status, api_version, credentials_ref) values ('mock', 'sandbox', 'm', 'lower_case')$$,
  '23514', null, 'a credentials_ref must be a secret NAME');

-- ---------- the offer: every layer of the chain is needed ----------
create function pg_temp.as_customer() returns void language sql as $$ select set_config('request.jwt.claims', '{"sub":"c7740000-0000-7000-8000-000000000002","role":"authenticated"}', true) $$;
select is(parties.delivery_offer('57740000-0000-7000-8000-000000000001', '302002') ->> 'reason', 'courier_only', 'off by default: the old answer, courier_only');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('courier.enabled', 'global', 'true'::jsonb, 'bool', tstzrange(now() - interval '1 day', null, '[)'), '0a740000-0000-7000-8000-0000000000a2', '0a740000-0000-7000-8000-0000000000a1', 'test');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values ('c1740000-0000-7000-8000-000000000001', 'ca740000-0000-7000-8000-000000000001', 'a1740000-0000-7000-8000-0000000000a1', '57740000-0000-7000-8000-000000000001', 2, '{}', 10000);
select pg_temp.as_customer();
select is(parties.delivery_offer('57740000-0000-7000-8000-000000000001', '302002') #>> '{courier,state}', 'no_bands', 'enabled but no approved bands: not offered, says no_bands');
select is(parties.delivery_offer('57740000-0000-7000-8000-000000000001', '302002') ->> 'recommended', null, 'and nothing is recommended');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('courier.weight_bands', 'global', '[{"code":"b1","max_g":500,"fee_paise":4000},{"code":"b2","max_g":1000,"fee_paise":6000},{"code":"b3","max_g":2000,"fee_paise":9000}]'::jsonb,
        'json', tstzrange(now() - interval '1 day', null, '[)'), '0a740000-0000-7000-8000-0000000000a2', '0a740000-0000-7000-8000-0000000000a1', 'test');
select is(logistics.courier_bands() -> 0 ->> 'code', 'b1', 'the approved bands are read');
select is(parties.courier_cart_weight_g('57740000-0000-7000-8000-000000000001'), 800, 'cart weight = 2 x 400 g');
select is(parties.delivery_offer('57740000-0000-7000-8000-000000000001', '302002') ->> 'recommended', 'COURIER', 'a known weight, bands and a serviceable route: offered and recommended');
select is(parties.delivery_offer('57740000-0000-7000-8000-000000000001', '302002') -> 'offered', '["COURIER"]'::jsonb, 'offered list');
select is(parties.delivery_offer('57740000-0000-7000-8000-000000000001', '302002') #>> '{courier,cod}', 'false', 'the offer says COD is not available');
select is(parties.delivery_offer('57740000-0000-7000-8000-000000000001', '302002') #>> '{courier,band}', 'b2', '800 g falls in band b2 (up to 1000 g)');
select is(parties.delivery_fee('57740000-0000-7000-8000-000000000001', '302002', 'COURIER', 20000), 6000::bigint, 'fee = the band flat fee');
select is(parties.delivery_offer('57740000-0000-7000-8000-000000000001', '302001') ->> 'reason', 'courier_unserviceable', 'a drop pincode ending in 1 is unserviceable on the mock');
select is(parties.delivery_fee('57740000-0000-7000-8000-000000000001', '302001', 'COURIER', 20000), 0::bigint, 'and is never charged');
select is(parties.delivery_offer('57740000-0000-7000-8000-000000000002', '302002') #>> '{courier,state}', 'no_pickup_point', 'a shop with no pickup point is not offered');

-- a line with no weight, and a parcel above the largest band
reset role;
select pg_temp.as_customer();
update cart.cart_item set qty = 1, sku_id = 'a1740000-0000-7000-8000-0000000000a3' where id = 'c1740000-0000-7000-8000-000000000001';
select is(parties.delivery_offer('57740000-0000-7000-8000-000000000001', '302002') #>> '{courier,state}', 'too_heavy', '9 kg is above the largest band: too_heavy');
update cart.cart_item set sku_id = 'a1740000-0000-7000-8000-0000000000a2' where id = 'c1740000-0000-7000-8000-000000000001';
select is(parties.courier_cart_weight_g('57740000-0000-7000-8000-000000000001'), null, 'a SKU with no weight makes the cart weight unknown');
select is(parties.delivery_offer('57740000-0000-7000-8000-000000000001', '302002') #>> '{courier,state}', 'weight_missing', 'unknown weight: not offered, says weight_missing');
update cart.cart_item set sku_id = 'a1740000-0000-7000-8000-0000000000a1' where id = 'c1740000-0000-7000-8000-000000000001';
select is(parties.delivery_offer('57740000-0000-7000-8000-000000000001', '302002') ->> 'recommended', 'COURIER', 'back to a known weight: offered again');

-- no signed-in customer (search, product page): never offered
select set_config('request.jwt.claims', '', true);
select is(parties.delivery_offer('57740000-0000-7000-8000-000000000001', '302002') ->> 'recommended', null, 'with no cart in scope COURIER is never offered');

-- a malformed row is not read
select pg_temp.as_customer();
update platform.config_value set value = '[{"code":"x","max_g":500,"fee_paise":1},{"code":"y","max_g":400,"fee_paise":2}]'::jsonb where key = 'courier.weight_bands';
select is(logistics.courier_bands(), null, 'bands that are not ascending are refused (nothing is offered)');
update platform.config_value set value = '[{"code":"b1","max_g":500,"fee_paise":4000},{"code":"b2","max_g":1000,"fee_paise":6000}]'::jsonb where key = 'courier.weight_bands';
select is(logistics.courier_bands() -> 1 ->> 'code', 'b2', 'a well formed row is read again');

-- ---------- kill switch ----------
update platform.feature_flag set enabled = true where key = 'courier.disabled';
select is(parties.delivery_offer('57740000-0000-7000-8000-000000000001', '302002') ->> 'recommended', null, 'the kill switch removes the offer');
select is(parties.delivery_fee('57740000-0000-7000-8000-000000000001', '302002', 'COURIER', 20000), 0::bigint, 'and the fee');
update platform.feature_flag set enabled = false where key = 'courier.disabled';

-- ---------- COD is refused for COURIER, prepaid is fine ----------
insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
values ('07740000-0000-7000-8000-000000000001', 'COU-T4', 'c7740000-0000-7000-8000-000000000001', 'pending_payment', 'prepaid', '08',
        '{"name":"Asha","phone_e164":"+919999900001","line1":"1 Main Road","city":"Jaipur","pincode":"302002"}'::jsonb, 10000, 10000, '{}'::jsonb, 'place:cou-t4', now() + interval '1 hour');
select lives_ok($$insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method)
  values ('b5740000-0000-7000-8000-000000000001', '07740000-0000-7000-8000-000000000001', '57740000-0000-7000-8000-000000000001', 'COURIER', 'pending_payment', 'prepaid')$$,
  'a prepaid COURIER shipment is accepted');
select throws_ok($$insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, cod_amount_paise)
  values ('b5740000-0000-7000-8000-000000000002', '07740000-0000-7000-8000-000000000001', '57740000-0000-7000-8000-000000000001', 'COURIER', 'pending_payment', 'cod', 10000)$$,
  'P0001', 'cod_not_available', 'a COD COURIER shipment is refused');

-- ---------- the other modes are untouched ----------
select is(parties.delivery_offer('57740000-0000-7000-8000-000000000001', '302002') #>> '{hyperlocal}', null, 'no hyperlocal block for a courier-only shop');
select is(parties.delivery_fee('57740000-0000-7000-8000-000000000001', '302002', 'PICKUP', 20000), 0::bigint, 'PICKUP is still free');

select * from finish();
rollback;
