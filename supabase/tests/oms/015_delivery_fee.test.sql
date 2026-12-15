-- pgTAP: the SELF delivery fee at checkout (migration 0118, DBSCHEMA C-122): parties.delivery_fee, the per-shop fee in api.checkout_preview, the fee in
-- api.place_order (grand total, shipment fee, COD amount), the fee on the invoice, in the payment intent, in a cancel refund and on the seller's books.
-- Sellers (all SELF, COD on, segment A): SA flat fee 4000, free above 30000, no zone rows; SB zone [110001] fee 7000 + flat 4000 + PICKUP; SC no fee at all.
-- Items cost 10000 each. Everything runs as real callers; results are kept in temp tables. Fixtures roll back.
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
create temp table kv (k text primary key, v text);
grant all on res, kv to authenticated;

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', 'pgTAP dev marker')
on conflict do nothing;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
select ('5e116000-0000-7000-8000-00000000000' || n)::uuid, '0a116000-0000-7000-8000-000000000001', 'Fee Seller ' || n, 'Fee Seller ' || n || ' Pvt Ltd', 'pgt-fs-' || n,
       'A', '08AAAAA011' || n || 'A1Z5', '08', 'approved', 'enabled', now(), '0a116000-0000-7000-8000-0000000000ff'
  from generate_series(1, 3) n;
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('f1160000-0000-7000-8000-00000000000' || n)::uuid, ('5e116000-0000-7000-8000-00000000000' || n)::uuid, 'W' || n, '{"line1":"1 Road"}'::jsonb, '302001' from generate_series(1, 3) n;
insert into parties.seller_delivery_settings (seller_id, modes, self_fee_paise, self_free_above_paise) values
  ('5e116000-0000-7000-8000-000000000001', '{SELF}', 4000, 30000),
  ('5e116000-0000-7000-8000-000000000002', '{SELF,PICKUP}', 4000, null),
  ('5e116000-0000-7000-8000-000000000003', '{SELF}', null, null);
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active, fee_paise) values
  ('2e116000-0000-7000-8000-000000000002', '5e116000-0000-7000-8000-000000000002', 'Zone B', '{110001}', true, 7000);
insert into catalog.category (id, slug, name, path) values ('71160000-0000-7000-8000-000000000001', 'pgt-fee-cat', 'PGT Fee Category', 'pgt-fee-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('d1160000-0000-7000-8000-00000000000' || n)::uuid, ('5e116000-0000-7000-8000-00000000000' || n)::uuid, '71160000-0000-7000-8000-000000000001', 'Fee item ' || n, '6913', 'published' from generate_series(1, 3) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('a1160000-0000-7000-8000-00000000000' || n)::uuid, ('d1160000-0000-7000-8000-00000000000' || n)::uuid, 'F' || n, 'ready', 10000 from generate_series(1, 3) n;
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('e1160000-0000-7000-8000-00000000000' || n)::uuid, ('d1160000-0000-7000-8000-00000000000' || n)::uuid, ('5e116000-0000-7000-8000-00000000000' || n)::uuid, 'pgt-fl-' || n, 'live' from generate_series(1, 3) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('a1160000-0000-7000-8000-00000000000' || n)::uuid, 10000, 10000, tstzrange(now() - interval '1 day', null, '[)'), '0a116000-0000-7000-8000-0000000000a2' from generate_series(1, 3) n;
select inventory.receive_stock(('a1160000-0000-7000-8000-00000000000' || n)::uuid, ('f1160000-0000-7000-8000-00000000000' || n)::uuid,
       ('5e116000-0000-7000-8000-00000000000' || n)::uuid, 100, '0a116000-0000-7000-8000-0000000000a2') from generate_series(1, 3) n;

-- customers 1..8, all at 302001 except 5 (110001)
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad116000-0000-7000-8000-00000000000' || n)::uuid, ('c1160000-0000-7000-8000-00000000000' || n)::uuid, 'U' || n, '+91999990000' || n, n || ' Main Road', 'Jaipur', '08',
       case when n = 5 then '110001' else '302001' end from generate_series(1, 8) n;
insert into cart.cart (id, user_id, pincode)
select ('ca116000-0000-7000-8000-00000000000' || n)::uuid, ('c1160000-0000-7000-8000-00000000000' || n)::uuid, case when n = 5 then '110001' else '302001' end from generate_series(1, 8) n;
-- (cart, seller, qty): 1: SA x1 ; 2: SA x3 ; 3: SA x1 prepaid ; 4: SC x1 ; 5: SB x1 (110001) ; 6: SA x1 + SC x1 ; 7: SC x1 prepaid ; 8: SA x1 prepaid (rejected by the seller)
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select gen_random_uuid(), ('ca116000-0000-7000-8000-00000000000' || c)::uuid, ('a1160000-0000-7000-8000-00000000000' || s)::uuid, ('5e116000-0000-7000-8000-00000000000' || s)::uuid, q, '{}', 10000
  from (values (1, 1, 1), (2, 1, 3), (3, 1, 1), (4, 3, 1), (5, 2, 1), (6, 1, 1), (6, 3, 1), (7, 3, 1), (8, 1, 1)) v(c, s, q);

-- ============================================================================
-- B. Structure
-- ============================================================================
select has_function('parties', 'delivery_fee', array['uuid', 'text', 'text', 'bigint']::name[], 'B. parties.delivery_fee exists');
select has_column('oms', 'shipment', 'delivery_fee_paise', 'B. oms.shipment.delivery_fee_paise exists');
select col_default_is('oms', 'shipment', 'delivery_fee_paise', '0', 'B. ... and defaults to 0');
select is(has_function_privilege(r, 'parties.delivery_fee(uuid,text,text,bigint)', 'EXECUTE'), false, 'B. ' || r || ' cannot execute delivery_fee')
  from unnest(array['anon', 'authenticated', 'service_role']) r;
select is(has_function_privilege('authenticated', 'api.place_order(text,text,uuid,bigint,jsonb)', 'EXECUTE'), true, 'B. place_order is still callable by customers');

-- ============================================================================
-- C. The fee rule
-- ============================================================================
select is(parties.delivery_fee('5e116000-0000-7000-8000-000000000001', '302001', 'SELF', 10000), 4000::bigint, 'C. flat seller fee');
select is(parties.delivery_fee('5e116000-0000-7000-8000-000000000001', '302001', 'SELF', 29999), 4000::bigint, 'C. one paisa below free-above: still charged');
select is(parties.delivery_fee('5e116000-0000-7000-8000-000000000001', '302001', 'SELF', 30000), 0::bigint, 'C. exactly free-above: free');
select is(parties.delivery_fee('5e116000-0000-7000-8000-000000000001', '302001', 'PICKUP', 10000), 0::bigint, 'C. PICKUP is always free');
select is(parties.delivery_fee('5e116000-0000-7000-8000-000000000001', '302001', 'HYPERLOCAL', 10000), 0::bigint, 'C. a mode that is not SELF is 0');
select is(parties.delivery_fee('5e116000-0000-7000-8000-000000000002', '110001', 'SELF', 10000), 7000::bigint, 'C. the zone fee beats the flat fee');
select is(parties.delivery_fee('5e116000-0000-7000-8000-000000000003', '302001', 'SELF', 10000), 0::bigint, 'C. a seller with no fee: 0');
select is(parties.delivery_fee('5e116000-0000-7000-8000-0000000000ff', '302001', 'SELF', 10000), 0::bigint, 'C. an unknown seller: 0');
update parties.self_delivery_zone set fee_paise = null where id = '2e116000-0000-7000-8000-000000000002';
select is(parties.delivery_fee('5e116000-0000-7000-8000-000000000002', '110001', 'SELF', 10000), 4000::bigint, 'C. a zone with no fee falls back to the flat fee');
update parties.self_delivery_zone set fee_paise = 7000 where id = '2e116000-0000-7000-8000-000000000002';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('delivery.self_fee_cap_paise', 'global', '5000'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP cap');
select is(parties.delivery_fee('5e116000-0000-7000-8000-000000000002', '110001', 'SELF', 10000), 5000::bigint, 'C. an approved cap lowers a bigger fee');
select is(parties.delivery_fee('5e116000-0000-7000-8000-000000000001', '302001', 'SELF', 10000), 4000::bigint, 'C. ... and leaves a smaller one alone');
delete from platform.config_value where key = 'delivery.self_fee_cap_paise';
select is(parties.delivery_fee('5e116000-0000-7000-8000-000000000002', '110001', 'SELF', 10000), 7000::bigint, 'C. no cap row: no cap');

-- ============================================================================
-- D. Preview
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1160000-0000-7000-8000-000000000006","role":"authenticated"}', true);
insert into res select 'prev6', api.checkout_preview('ad116000-0000-7000-8000-000000000006');
select set_config('request.jwt.claims', '{"sub":"c1160000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'prev5', api.checkout_preview('ad116000-0000-7000-8000-000000000005');
reset role;
select is((select e -> 'fee_paise' ->> 'SELF' from res, jsonb_array_elements(r -> 'delivery' -> 'sellers') e where tag = 'prev6' and e ->> 'seller_id' = '5e116000-0000-7000-8000-000000000001'),
          '4000', 'D. SA shows its SELF fee');
select is((select e -> 'fee_paise' ->> 'SELF' from res, jsonb_array_elements(r -> 'delivery' -> 'sellers') e where tag = 'prev6' and e ->> 'seller_id' = '5e116000-0000-7000-8000-000000000003'),
          '0', 'D. SC shows 0');
select is((select (e ->> 'subtotal_paise')::bigint from res, jsonb_array_elements(r -> 'delivery' -> 'sellers') e where tag = 'prev6' and e ->> 'seller_id' = '5e116000-0000-7000-8000-000000000001'),
          10000::bigint, 'D. the shop subtotal is shown');
select is((select e -> 'fee_paise' ->> 'SELF' from res, jsonb_array_elements(r -> 'delivery' -> 'sellers') e where tag = 'prev5'), '7000', 'D. SB inside its zone shows the zone fee');
select is((select e -> 'fee_paise' ->> 'PICKUP' from res, jsonb_array_elements(r -> 'delivery' -> 'sellers') e where tag = 'prev5'), '0', 'D. ... and PICKUP is 0');

-- ============================================================================
-- E. COD orders
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1160000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-fee-1a', 'cod', 'ad116000-0000-7000-8000-000000000001', 10000)$$, 'P0001', 'price_changed', 'E. an expected total without the fee is refused (price_changed)');
insert into res select 'o1', api.place_order('k-fee-1', 'cod', 'ad116000-0000-7000-8000-000000000001', 14000);
select set_config('request.jwt.claims', '{"sub":"c1160000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'o2', api.place_order('k-fee-2', 'cod', 'ad116000-0000-7000-8000-000000000002', 30000);
select set_config('request.jwt.claims', '{"sub":"c1160000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'o4', api.place_order('k-fee-4', 'cod', 'ad116000-0000-7000-8000-000000000004', 10000);
select set_config('request.jwt.claims', '{"sub":"c1160000-0000-7000-8000-000000000006","role":"authenticated"}', true);
insert into res select 'o6', api.place_order('k-fee-6', 'cod', 'ad116000-0000-7000-8000-000000000006', 24000);
select set_config('request.jwt.claims', '{"sub":"c1160000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'o5', api.place_order('k-fee-5', 'cod', 'ad116000-0000-7000-8000-000000000005', 17000);
-- the customer confirms the COD orders, which issues the invoices
select set_config('request.jwt.claims', '{"sub":"c1160000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'o1')) is not null as c1;
select set_config('request.jwt.claims', '{"sub":"c1160000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'o4')) is not null as c4;
reset role;
select is((select r ->> 'delivery_fee_paise' from res where tag = 'o1'), '4000', 'E. the response carries the order fee');
select is((select grand_total_paise from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'o1')), 14000::bigint, 'E. grand total = items + fee');
select is((select delivery_fee_paise from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'o1')), 4000::bigint, 'E. the order stores the fee');
select is((select s.delivery_fee_paise || '|' || s.cod_amount_paise from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o1')), '4000|14000',
          'E. the shipment stores the fee and the cash at the door includes it');
select is((select grand_total_paise from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'o2')), 30000::bigint, 'E. items at the free-above line: no fee');
select is((select s.delivery_fee_paise from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o2')), 0::bigint, 'E. ... shipment fee 0');
-- unchanged totals: a shop with no fee behaves exactly as before
select is((select o.grand_total_paise || '|' || o.delivery_fee_paise || '|' || s.delivery_fee_paise || '|' || s.cod_amount_paise from oms."order" o join oms.shipment s on s.order_id = o.id
            where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'o4')), '10000|0|0|10000', 'E. UNCHANGED: a no-fee shop gives items-only totals');
select is((select count(*)::int from tax.invoice_line l join tax.invoice i on i.id = l.invoice_id where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o4') and l.description = 'Delivery charge'),
          0, 'E. UNCHANGED: no fee line on the invoice of a no-fee shop');
-- two shops: the fee follows the shop
select is((select string_agg(s.seller_id::text || ':' || s.delivery_fee_paise, ',' order by s.seller_id) from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o6')),
          '5e116000-0000-7000-8000-000000000001:4000,5e116000-0000-7000-8000-000000000003:0', 'E. each shipment carries its own shop fee');
select is((select delivery_fee_paise from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'o6')), 4000::bigint, 'E. the order fee is the sum');
select is((select o.grand_total_paise from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'o5')), 17000::bigint, 'E. the zone fee is charged at the zone pincode');
-- invoice
select is((select i.taxable_paise || '|' || i.total_paise from tax.invoice i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o1')), '14000|14000', 'E. the invoice total includes the fee');
select is((select l.taxable_paise || '|' || l.gst_rate_bps || '|' || l.qty from tax.invoice_line l join tax.invoice i on i.id = l.invoice_id
            where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o1') and l.description = 'Delivery charge'), '4000|0|1', 'E. the fee is its own invoice line, no tax');
select is((select sum(l.taxable_paise)::bigint from tax.invoice_line l join tax.invoice i on i.id = l.invoice_id where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o1')),
          (select i.taxable_paise from tax.invoice i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o1')), 'E. the lines add up to the invoice');
-- reads
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1160000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'get1', api.get_my_order((select (r ->> 'order_id')::uuid from res where tag = 'o1'));
reset role;
select is((select r -> 'shipments' -> 0 ->> 'delivery_fee_paise' from res where tag = 'get1'), '4000', 'E. the customer sees the fee on the order');

-- ============================================================================
-- F. Prepaid: intent, capture, cancel
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1160000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'o3', api.place_order('k-fee-3', 'prepaid', 'ad116000-0000-7000-8000-000000000003', 14000);
insert into res select 'i3', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'o3'), 'k-fee-pi-3');
insert into res select 'c3', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'o3'), 'captured');
select set_config('request.jwt.claims', '{"sub":"c1160000-0000-7000-8000-000000000007","role":"authenticated"}', true);
insert into res select 'o7', api.place_order('k-fee-7', 'prepaid', 'ad116000-0000-7000-8000-000000000007', 10000);
insert into res select 'i7', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'o7'), 'k-fee-pi-7');
insert into res select 'c7', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'o7'), 'captured');
reset role;
select is((select a.amount_paise || '|' || a.status from payments.payment_attempt a where a.id = (select (r ->> 'payment_id')::uuid from res where tag = 'c3')), '14000|captured', 'F. the payment intent and capture include the fee');
select is((select r ->> 'order_status' from res where tag = 'c3'), 'confirmed', 'F. the paid order is confirmed');
select is((select i.total_paise from tax.invoice i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o3')), 14000::bigint, 'F. the prepaid invoice includes the fee');
select is((select s.cod_amount_paise from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o3')), 0::bigint, 'F. a prepaid shipment has no cash at the door');
-- the books at delivery: seller payable = items + fee - commission; compare with the no-fee shop (same price, same commission rule)
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, source)
select s.id, 'confirmed', 'delivered', '0a116000-0000-7000-8000-0000000000e1', 'seller', 'rpc' from oms.shipment s
 where s.order_id in ((select (r ->> 'order_id')::uuid from res where tag = 'o3'), (select (r ->> 'order_id')::uuid from res where tag = 'o7'));
select is(ledger.seller_balance('5e116000-0000-7000-8000-000000000001', 'seller_payable')::bigint, ledger.seller_balance('5e116000-0000-7000-8000-000000000003', 'seller_payable')::bigint + 4000,
          'F. prepaid delivery: the seller is owed the fee on top of what a no-fee shop is owed');
-- cancel before dispatch: the whole intent comes back
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1160000-0000-7000-8000-000000000008","role":"authenticated"}', true);
insert into res select 'o8', api.place_order('k-fee-8', 'prepaid', 'ad116000-0000-7000-8000-000000000008', 14000);
insert into res select 'i8', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'o8'), 'k-fee-pi-8');
insert into res select 'c8', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'o8'), 'captured');
insert into res select 'x8', api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'o8'), 'changed my mind');
reset role;
select is((select coalesce(sum(f.amount_paise), 0)::bigint from payments.refund f join payments.payment_intent pi on pi.id = f.intent_id where pi.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o8')), 14000::bigint, 'F. cancelling before dispatch refunds the fee with the items');
select * from finish();
rollback;
