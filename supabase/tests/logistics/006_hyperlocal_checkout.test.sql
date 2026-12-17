-- pgTAP: HYPERLOCAL at checkout (migration 0173, DBSCHEMA C-175): the offer rule, the fee rule, the COD refusal, quote requests.
-- One seller (HYPERLOCAL + SELF), pickup 302001; the customer drops at 302002. Everything rolls back. Fake low-entropy values; ids prefixed 73.
begin;
set local search_path to extensions, public;
select no_plan();
create temp table kv (k text primary key, v jsonb);
grant all on kv to authenticated;

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a730000-0000-7000-8000-0000000000a2', 'test dev marker');
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
select ('57730000-0000-7000-8000-00000000000' || n)::uuid, '0a730000-0000-7000-8000-0000000000a1', 'Hyp 3 ' || n, 'Hyp 3 ' || n || ' Pvt Ltd', 'hyp-3-' || n, 'A',
       '08AAAAA730' || n || 'A1Z5', '08', 'approved', 'enabled', now(), '0a730000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
values ('66730000-0000-7000-8000-000000000001', '57730000-0000-7000-8000-000000000001', 'Shop', '{"line1":"1 Road"}'::jsonb, '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('57730000-0000-7000-8000-000000000001', '{HYPERLOCAL}'),
  ('57730000-0000-7000-8000-000000000002', '{HYPERLOCAL}');                       -- seller 2 has no pickup point
insert into logistics.provider_account (id, provider, status, priority, api_version, credentials_ref)
values ('a1730000-0000-7000-8000-000000000001', 'mock', 'sandbox', 1, 'mock-1', 'MOCK_HYPERLOCAL_SECRET');

-- ---------- structure and permissions ----------
select has_table('logistics', 'quote_request', 'quote_request exists');
select is(has_function_privilege(r, 'parties.hyperlocal_fee(uuid,text)', 'EXECUTE'), false, r || ' cannot run hyperlocal_fee')
  from unnest(array['anon', 'authenticated', 'service_role']) r;
select is(has_function_privilege(r, 'logistics.quote_requests_claim(int)', 'EXECUTE'), e, r || ' EXECUTE quote_requests_claim = ' || e)
  from (values ('anon', false), ('authenticated', false), ('service_role', false), ('r_worker', true)) v(r, e);
select is(has_function_privilege('authenticated', 'api.request_delivery_quote(uuid)', 'EXECUTE'), true, 'a customer can ask for a quote');
select is(has_function_privilege('anon', 'api.request_delivery_quote(uuid)', 'EXECUTE'), false, 'a visitor cannot');

-- ---------- the offer: every layer of the chain is needed ----------
select is(parties.delivery_offer('57730000-0000-7000-8000-000000000001', '302002') ->> 'reason', 'hyperlocal_only', 'off by default: the old answer, hyperlocal_only');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('hyperlocal.enabled', 'global', 'true'::jsonb, 'bool', tstzrange(now() - interval '1 day', null, '[)'), '0a730000-0000-7000-8000-0000000000a2', '0a730000-0000-7000-8000-0000000000a1', 'test');
select is(parties.delivery_offer('57730000-0000-7000-8000-000000000001', '302002') ->> 'reason', 'hyperlocal_only', 'enabled but no approved fee model: still not offered');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('hyperlocal.fee_model', 'global', '"fare_plus_buffer"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a730000-0000-7000-8000-0000000000a2', '0a730000-0000-7000-8000-0000000000a1', 'test');
select is(parties.delivery_offer('57730000-0000-7000-8000-000000000001', '302002') ->> 'reason', 'hyperlocal_quote_pending', 'with the model but no quote: quote_pending');
select is(parties.delivery_offer('57730000-0000-7000-8000-000000000001', '302002') #>> '{hyperlocal,state}', 'quote_pending', 'and the hyperlocal block says so');
select is(parties.delivery_offer('57730000-0000-7000-8000-000000000002', '302002') ->> 'reason', 'hyperlocal_no_pickup_point', 'a shop with no pickup point is not offered');
select is(parties.delivery_fee('57730000-0000-7000-8000-000000000001', '302002', 'HYPERLOCAL', 10000), 0::bigint, 'no quote: the fee is 0 (and the mode is not offered)');

select logistics.quote_store('a1730000-0000-7000-8000-000000000001', '302001', '302003', 'two_wheeler', 'w0', false, null, null);
select is(parties.delivery_offer('57730000-0000-7000-8000-000000000001', '302003') ->> 'reason', 'hyperlocal_unserviceable', 'an unserviceable quote: not offered, says why');
select logistics.quote_store('a1730000-0000-7000-8000-000000000001', '302001', '302002', 'two_wheeler', 'w0', true, 6000, 35);
select is(parties.delivery_offer('57730000-0000-7000-8000-000000000001', '302002') ->> 'recommended', 'HYPERLOCAL', 'a fresh serviceable quote: offered and recommended');
select is(parties.delivery_offer('57730000-0000-7000-8000-000000000001', '302002') -> 'offered', '["HYPERLOCAL"]'::jsonb, 'offered list');
select is(parties.delivery_offer('57730000-0000-7000-8000-000000000001', '302002') #>> '{hyperlocal,cod}', 'false', 'the offer says COD is not available');
select is(parties.delivery_fee('57730000-0000-7000-8000-000000000001', '302002', 'HYPERLOCAL', 10000), 6000::bigint, 'fee = the fare when no buffer is configured');

-- ---------- buffer and cap ----------
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('hyperlocal.fee_buffer_paise', 'global', '500'::jsonb, 'int', tstzrange(now() - interval '1 day', null, '[)'), '0a730000-0000-7000-8000-0000000000a2', '0a730000-0000-7000-8000-0000000000a1', 'test'),
  ('hyperlocal.fee_buffer_bps', 'global', '1001'::jsonb, 'int', tstzrange(now() - interval '1 day', null, '[)'), '0a730000-0000-7000-8000-0000000000a2', '0a730000-0000-7000-8000-0000000000a1', 'test');
select is(parties.delivery_fee('57730000-0000-7000-8000-000000000001', '302002', 'HYPERLOCAL', 10000), 7101::bigint, 'fare 6000 + 500 + ceil(6000 x 1001 / 10000 = 600.6) = 7101');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('hyperlocal.fee_cap_paise', 'global', '6500'::jsonb, 'int', tstzrange(now() - interval '1 day', null, '[)'), '0a730000-0000-7000-8000-0000000000a2', '0a730000-0000-7000-8000-0000000000a1', 'test');
select is(parties.delivery_fee('57730000-0000-7000-8000-000000000001', '302002', 'HYPERLOCAL', 10000), 6500::bigint, 'the approved cap applies');

-- ---------- kill switch ----------
update platform.feature_flag set enabled = true where key = 'hyperlocal.disabled';
select is(parties.delivery_offer('57730000-0000-7000-8000-000000000001', '302002') ->> 'recommended', null, 'the kill switch removes the offer');
select is(parties.delivery_fee('57730000-0000-7000-8000-000000000001', '302002', 'HYPERLOCAL', 10000), 0::bigint, 'and the fee');
update platform.feature_flag set enabled = false where key = 'hyperlocal.disabled';

-- ---------- COD is refused for HYPERLOCAL, prepaid is fine ----------
insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
values ('07730000-0000-7000-8000-000000000001', 'HYP-T3', 'c7730000-0000-7000-8000-000000000001', 'pending_payment', 'prepaid', '08',
        '{"name":"Asha","phone_e164":"+919999900001","line1":"1 Main Road","city":"Jaipur","pincode":"302002"}'::jsonb, 10000, 10000, '{}'::jsonb, 'place:hyp-t3', now() + interval '1 hour');
select lives_ok($$insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method)
  values ('b5730000-0000-7000-8000-000000000001', '07730000-0000-7000-8000-000000000001', '57730000-0000-7000-8000-000000000001', 'HYPERLOCAL', 'pending_payment', 'prepaid')$$,
  'a prepaid HYPERLOCAL shipment is accepted');
select throws_ok($$insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, cod_amount_paise)
  values ('b5730000-0000-7000-8000-000000000002', '07730000-0000-7000-8000-000000000001', '57730000-0000-7000-8000-000000000001', 'HYPERLOCAL', 'pending_payment', 'cod', 10000)$$,
  'P0001', 'cod_not_available', 'a COD HYPERLOCAL shipment is refused');

-- ---------- quote requests (api.request_delivery_quote) ----------
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
values ('ad730000-0000-7000-8000-000000000001', 'c7730000-0000-7000-8000-000000000002', 'U', '+919999900002', '2 Main Road', 'Jaipur', '08', '302004');
insert into cart.cart (id, user_id, pincode) values ('ca730000-0000-7000-8000-000000000001', 'c7730000-0000-7000-8000-000000000002', '302004');
insert into catalog.category (id, slug, name, path) values ('71730000-0000-7000-8000-000000000001', 'pgt-hl-cat', 'PGT HL', 'pgt-hl-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values ('d1730000-0000-7000-8000-000000000001', '57730000-0000-7000-8000-000000000001', '71730000-0000-7000-8000-000000000001', 'HL item', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('a1730000-0000-7000-8000-0000000000a1', 'd1730000-0000-7000-8000-000000000001', 'H1', 'ready', 10000);
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values (gen_random_uuid(), 'ca730000-0000-7000-8000-000000000001', 'a1730000-0000-7000-8000-0000000000a1', '57730000-0000-7000-8000-000000000001', 1, '{}', 10000);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c7730000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into kv select 'q1', api.request_delivery_quote('ad730000-0000-7000-8000-000000000001');
insert into kv select 'q2', api.request_delivery_quote('ad730000-0000-7000-8000-000000000001');
select throws_ok($$select api.request_delivery_quote('ad730000-0000-7000-8000-0000000000ff')$$, 'P0001', 'not_found', 'an unknown or foreign address is not_found');
reset role;
select is((select v ->> 'requested' from kv where k = 'q1'), '1', 'the first call writes one request for the shop with no fresh quote');
select is((select v ->> 'requested' from kv where k = 'q2'), '0', 'the same route is not requested twice while one is open');
select is((select count(*)::int from logistics.quote_request where drop_pincode = '302004'), 1, 'one row');

-- ---------- the worker claim ----------
select is(jsonb_array_length(logistics.quote_requests_claim(10)), 1, 'the worker claims the pending request');
select is(jsonb_array_length(logistics.quote_requests_claim(10)), 0, 'a claimed request is not handed out again at once');
select is((select status from logistics.quote_request where drop_pincode = '302004'), 'claimed', 'claimed');
select logistics.quote_request_done((select id from logistics.quote_request where drop_pincode = '302004'), true);
select is((select status from logistics.quote_request where drop_pincode = '302004'), 'done', 'done');
select is(logistics.quote_accounts() -> 0 ->> 'provider', 'mock', 'the account list carries no credential');
select ok(not (logistics.quote_accounts() -> 0 ? 'credentials_ref'), 'not even the secret name');

select * from finish();
rollback;
