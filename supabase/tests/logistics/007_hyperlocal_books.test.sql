-- pgTAP: HYPERLOCAL end to end through place_order, and its books (migrations 0173 and 0174, DBSCHEMA C-175, C-176).
-- One seller (HYPERLOCAL only), pickup 302001, customers drop at 302002, rider fare 6000, item 10000, no commission surprise (1% default = 100).
-- Prepaid order: total 16000. Delivered: the seller is owed 9900 (not the fee), the platform earns the fee 6000, the partner charge 5500 is booked once.
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a740000-0000-7000-8000-0000000000a2', 'test dev marker');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('hyperlocal.enabled', 'global', 'true'::jsonb, 'bool', tstzrange(now() - interval '1 day', null, '[)'), '0a740000-0000-7000-8000-0000000000a2', '0a740000-0000-7000-8000-0000000000a1', 'test'),
  ('hyperlocal.fee_model', 'global', '"fare_plus_buffer"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a740000-0000-7000-8000-0000000000a2', '0a740000-0000-7000-8000-0000000000a1', 'test');
insert into logistics.provider_account (id, provider, status, priority, api_version, credentials_ref)
values ('a1740000-0000-7000-8000-000000000001', 'mock', 'sandbox', 1, 'mock-1', 'MOCK_HYPERLOCAL_SECRET');
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('57740000-0000-7000-8000-000000000001', '0a740000-0000-7000-8000-0000000000a1', 'Rider Shop', 'Rider Shop Pvt Ltd', 'pgt-rider', 'A', '08AAAAA7401A1Z5', '08', 'approved', 'enabled', now(),
        '0a740000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
values ('66740000-0000-7000-8000-000000000001', '57740000-0000-7000-8000-000000000001', 'Shop', '{"line1":"1 Road"}'::jsonb, '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('57740000-0000-7000-8000-000000000001', '{HYPERLOCAL}');
insert into catalog.category (id, slug, name, path) values ('71740000-0000-7000-8000-000000000001', 'pgt-rider-cat', 'PGT Rider', 'pgt-rider-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values ('d1740000-0000-7000-8000-000000000001', '57740000-0000-7000-8000-000000000001', '71740000-0000-7000-8000-000000000001', 'Rider item', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('a1740000-0000-7000-8000-0000000000a1', 'd1740000-0000-7000-8000-000000000001', 'R1', 'ready', 10000);
insert into catalog.listing (id, product_id, seller_id, slug, status)
values ('e1740000-0000-7000-8000-000000000001', 'd1740000-0000-7000-8000-000000000001', '57740000-0000-7000-8000-000000000001', 'pgt-rider-l', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
values ('a1740000-0000-7000-8000-0000000000a1', 10000, 10000, tstzrange(now() - interval '1 day', null, '[)'), '0a740000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a1740000-0000-7000-8000-0000000000a1', '66740000-0000-7000-8000-000000000001', '57740000-0000-7000-8000-000000000001', 100, '0a740000-0000-7000-8000-0000000000a2');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad740000-0000-7000-8000-00000000000' || n)::uuid, ('c1740000-0000-7000-8000-00000000000' || n)::uuid, 'U' || n, '+91999990000' || n, n || ' Main Road', 'Jaipur', '08', '302002' from generate_series(1, 2) n;
insert into cart.cart (id, user_id, pincode) select ('ca740000-0000-7000-8000-00000000000' || n)::uuid, ('c1740000-0000-7000-8000-00000000000' || n)::uuid, '302002' from generate_series(1, 2) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select gen_random_uuid(), ('ca740000-0000-7000-8000-00000000000' || n)::uuid, 'a1740000-0000-7000-8000-0000000000a1', '57740000-0000-7000-8000-000000000001', 1, '{}', 10000 from generate_series(1, 2) n;
select logistics.quote_store('a1740000-0000-7000-8000-000000000001', '302001', '302002', 'two_wheeler', 'w0', true, 6000, 35);

create or replace function pg_temp.legs(p_key text, p_code text, p_dir text) returns bigint language sql stable as $$
  select coalesce(sum(l.amount_paise), 0)::bigint from ledger.journal_line l
    join ledger.journal_key k on k.entry_id = l.entry_id and k.entry_created_at = l.entry_created_at
    join ledger.account a on a.id = l.account_id
   where k.idempotency_key = p_key and a.code = p_code and l.direction = p_dir $$;

select ok(exists (select 1 from ledger.account where code = 'provider_payable' and owner_type = 'platform' and normal_side = 'credit'), 'A. provider_payable exists (credit)');
select ok(exists (select 1 from ledger.account where code = 'delivery_cost_expense' and owner_type = 'platform' and normal_side = 'debit'), 'A. delivery_cost_expense exists (debit)');

-- ---------- checkout offers HYPERLOCAL and place_order freezes the fee ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1740000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'pv', api.checkout_preview('ad740000-0000-7000-8000-000000000001');
select throws_ok($$select api.place_order('k-hl-1', 'prepaid', 'ad740000-0000-7000-8000-000000000001', 10000)$$, 'P0001', 'price_changed', 'the old total (no fee) is refused: the fee is part of the total');
insert into res select 'o1', api.place_order('k-hl-1', 'prepaid', 'ad740000-0000-7000-8000-000000000001', 16000);
insert into res select 'i1', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'o1'), 'k-hl-pi-1');
insert into res select 'c1', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'o1'), 'captured');
select set_config('request.jwt.claims', '{"sub":"c1740000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-hl-2', 'cod', 'ad740000-0000-7000-8000-000000000002', 16000)$$, 'P0001', 'cod_not_available', 'COD is refused for a rider delivery');
reset role;

select is((select r #>> '{delivery,sellers,0,recommended}' from res where tag = 'pv'), 'HYPERLOCAL', 'the preview recommends HYPERLOCAL');
select is((select r #>> '{delivery,sellers,0,fee_paise,HYPERLOCAL}' from res where tag = 'pv'), '6000', 'and shows its fee');
select is((select s.delivery_mode || '|' || s.delivery_fee_paise from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o1')), 'HYPERLOCAL|6000', 'the shipment carries the mode and the frozen fee');
select is((select grand_total_paise from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'o1')), 16000::bigint, 'the order total includes the fee');
select is((select r ->> 'order_status' from res where tag = 'c1'), 'confirmed', 'the paid order is confirmed');

-- ---------- books at delivery ----------
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, source)
select s.id, 'confirmed', 'delivered', '0a740000-0000-7000-8000-0000000000e1', 'seller', 'rpc' from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o1');
create temp table fx as select s.id as sid from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o1');
select is(pg_temp.legs('delivered:' || (select sid::text from fx), 'customer_order_liability', 'D'), 16000::bigint, 'B. the customer liability is released for items + fee');
select is(pg_temp.legs('delivered:' || (select sid::text from fx), 'seller_payable', 'C'), 9900::bigint, 'B. the seller is owed the items less commission, NOT the fee');
select is(pg_temp.legs('delivered:' || (select sid::text from fx), 'commission_revenue', 'C'), 100::bigint, 'B. commission 1 percent');
select is(pg_temp.legs('delivered:' || (select sid::text from fx), 'delivery_fee_revenue', 'C'), 6000::bigint, 'B. the fee is the platform''s revenue');

-- ---------- the partner's charge, once ----------
insert into logistics.provider_booking (id, shipment_id, provider_account_id, status, status_rank, fare_paise, idempotency_key, attempt, external_id)
select 'b0740000-0000-7000-8000-000000000001', sid, 'a1740000-0000-7000-8000-000000000001', 'out_for_delivery', 50, 6000, 'book:' || sid::text || ':1', 1, 'ext-740' from fx;
update logistics.provider_booking set status = 'delivered', status_rank = 90, final_fare_paise = 5500 where id = 'b0740000-0000-7000-8000-000000000001';
select is(pg_temp.legs('hl_cost:b0740000-0000-7000-8000-000000000001', 'delivery_cost_expense', 'D'), 5500::bigint, 'C. the partner charge is an expense (final fare)');
select is(pg_temp.legs('hl_cost:b0740000-0000-7000-8000-000000000001', 'provider_payable', 'C'), 5500::bigint, 'C. and a liability to the partner');
update logistics.provider_booking set tracking_url = 'https://example.test/t' where id = 'b0740000-0000-7000-8000-000000000001';
select is((select count(*)::int from ledger.journal_key where idempotency_key = 'hl_cost:b0740000-0000-7000-8000-000000000001'), 1, 'C. posted once, however often the row changes');
select is(pg_temp.legs('delivered:' || (select sid::text from fx), 'delivery_fee_revenue', 'C') - pg_temp.legs('hl_cost:b0740000-0000-7000-8000-000000000001', 'provider_payable', 'C'), 500::bigint,
          'C. the buffer (fee less partner charge) is 500');

select * from finish();
rollback;
