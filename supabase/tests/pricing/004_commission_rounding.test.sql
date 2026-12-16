-- pgTAP: half-up commission rounding (migration 0143, DBSCHEMA C-143, fee engine slice 3).
-- A: the rule itself. B: the mode lookup and its fail-safe. C: two real orders through api.place_order, one placed under floor and one under an approved
-- half_up row, delivered through the finance trigger: the sale posting, the earnings read and the return reversal all follow the mode stored on the item.
-- Ids use the prefix 'f1430000'. 01 customer c1, 03 seller owner so1. Item = sku x3 at 10050 (line 30150, 1% = 301.5: floor 301, half-up 302). Fixtures roll back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- ============================================================================
-- A. The rule
-- ============================================================================
select is(pricing.commission_paise(30150, 100, 'floor'), 301::bigint, 'A. floor of 301.5 is 301');
select is(pricing.commission_paise(30150, 100, 'half_up'), 302::bigint, 'A. half-up of 301.5 is 302');
select is(pricing.commission_paise(30149, 100, 'half_up'), 301::bigint, 'A. half-up of 301.49 is 301');
select is(pricing.commission_paise(49, 100, 'half_up'), 0::bigint, 'A. half-up of 0.49 is 0');
select is(pricing.commission_paise(50, 100, 'half_up'), 1::bigint, 'A. half-up of 0.5 is 1');
select is(pricing.commission_paise(0, 100, 'half_up'), 0::bigint, 'A. nothing in, nothing out');
select is(pricing.commission_paise(30150, 0, 'half_up'), 0::bigint, 'A. a 0% rate stays 0');
select is(pricing.commission_paise(100000000000000, 5000, 'half_up'), 50000000000000::bigint, 'A. the largest base at the largest rate does not overflow');
select is(pricing.commission_paise(30150, 100), pricing.commission_paise(30150, 100, 'floor'), 'A. with no row the two-argument form (quotes, previews) is floor too');
select throws_ok($$select pricing.commission_paise(1, 100, 'ceil')$$, 'P0001', 'invalid_input', 'A. an unknown mode is refused');
select throws_ok($$select pricing.commission_paise(1, 100, null)$$, 'P0001', 'invalid_input', 'A. a null mode is refused');
select throws_ok($$select pricing.commission_paise(-1, 100, 'half_up')$$, 'P0001', 'invalid_input', 'A. a negative base is refused');
select throws_ok($$select pricing.commission_paise(1, 5001, 'half_up')$$, 'P0001', 'invalid_input', 'A. a rate above 50% is refused');
select is((select count(*)::int from generate_series(0, 20000) b where pricing.commission_paise(b, 175, 'half_up') <> floor((b * 175 + 5000)::numeric / 10000)), 0, 'A. half-up equals floor(x + 0.5) on 20001 bases at 1.75%');
select is((select count(*)::int from generate_series(0, 20000) b where pricing.commission_paise(b, 175, 'half_up') - pricing.commission_paise(b, 175, 'floor') not in (0, 1)), 0, 'A. half-up is never more than one paisa above floor');
select is(has_function_privilege('authenticated', 'pricing.commission_paise(bigint,int,text)', 'EXECUTE'), false, 'A. clients cannot call the rule directly');
select is(has_function_privilege('authenticated', 'pricing.commission_rounding_mode(timestamptz)', 'EXECUTE'), false, 'A. nor the mode lookup');
select is((select count(*)::int from platform.config_value where key = 'commission.rounding'), 0, 'A. no rounding row is seeded');
select is(pricing.commission_rounding_mode(now()), 'floor', 'A. with no row the mode is floor');

-- ============================================================================
-- B. The mode lookup
-- ============================================================================
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('commission.rounding', 'global', '"half_up"'::jsonb, 'text', tstzrange(now() - interval '10 day', now() - interval '9 day'), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP past window');
select is(pricing.commission_rounding_mode(now()), 'floor', 'B. a row whose window is over is not in force');
select is(pricing.commission_rounding_mode(now() - interval '9 day 12 hours'), 'half_up', 'B. but it was in force inside its window');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('commission.rounding', 'global', '"half_up"'::jsonb, 'text', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', null, 'pgTAP unapproved');
select is(pricing.commission_rounding_mode(now()), 'floor', 'B. an unapproved row changes nothing');
delete from platform.config_value where key = 'commission.rounding' and approved_by is null;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('commission.rounding', 'global', '"banker"'::jsonb, 'text', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP bad word');
select is(pricing.commission_rounding_mode(now()), 'floor', 'B. an approved row with an unknown word falls back to floor');
delete from platform.config_value where key = 'commission.rounding' and value = '"banker"'::jsonb;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('commission.rounding', 'global', '7'::jsonb, 'int', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP wrong type');
select is(pricing.commission_rounding_mode(now()), 'floor', 'B. an approved row of the wrong type falls back to floor');
delete from platform.config_value where key = 'commission.rounding' and value = '7'::jsonb;

-- ============================================================================
-- C. Two orders, one under each mode
-- ============================================================================
insert into auth.users (id, email, phone)
select ('f1430000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-rnd-' || n || '@korza.internal', '+9199914300' || lpad(n::text, 2, '0')
  from generate_series(1, 3) n;
insert into identity.user_profile (user_id, display_name)
select ('f1430000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'Rnd User ' || n from generate_series(1, 3) n;
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('f1430000-0000-7000-8000-000000000011', 'f1430000-0000-7000-8000-000000000003', 'Rnd Seller', 'Rnd Seller One', 'pgt-rnd-s1', 'A', '08AAAAA0143A1Z5', '08', 'approved', 'enabled', now(), '00000000-0000-7000-8000-0000000000ff');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'f1430000-0000-7000-8000-000000000003'::uuid, r.id, 'f1430000-0000-7000-8000-000000000011'::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role r where r.code = 'seller_owner';
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values ('f1430000-0000-7000-8000-000000000051', 'f1430000-0000-7000-8000-000000000011', 'W1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('f1430000-0000-7000-8000-000000000011', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('f1430000-0000-7000-8000-000000000021', 'pgt-rnd-cat', 'Rnd Category', 'pgt-rnd-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values ('f1430000-0000-7000-8000-0000000000d1', 'f1430000-0000-7000-8000-000000000011', 'f1430000-0000-7000-8000-000000000021', 'Rnd lamp', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('f1430000-0000-7000-8000-0000000000a1', 'f1430000-0000-7000-8000-0000000000d1', 'RA', 'ready', 10050);
insert into catalog.listing (id, product_id, seller_id, slug, status) values ('f1430000-0000-7000-8000-0000000000e1', 'f1430000-0000-7000-8000-0000000000d1', 'f1430000-0000-7000-8000-000000000011', 'pgt-rnd-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
values ('f1430000-0000-7000-8000-0000000000a1', 10050, 10050, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-0000000000ff');
select inventory.receive_stock('f1430000-0000-7000-8000-0000000000a1', 'f1430000-0000-7000-8000-000000000051', 'f1430000-0000-7000-8000-000000000011', 50, '00000000-0000-7000-8000-0000000000ff');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
values ('f1430000-0000-7000-8000-0000000000ad', 'f1430000-0000-7000-8000-000000000001', 'C1 Home', '+919914300001', '1 Main Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values ('f1430000-0000-7000-8000-0000000000ca', 'f1430000-0000-7000-8000-000000000001', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values ('f1430000-0000-7000-8000-0000000000c1', 'f1430000-0000-7000-8000-0000000000ca', 'f1430000-0000-7000-8000-0000000000a1', 'f1430000-0000-7000-8000-000000000011', 3, '{}', 10050);
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP dev marker'),
       ('returns.window_days.default', 'global', '7'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP'),
       ('returns.photos_required', 'global', '"never"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP'),
       ('returns.enabled', 'global', 'true'::jsonb, 'bool', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP'),
       ('returns.refund_trigger', 'global', '"pickup"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP'),
       ('returns.reason_codes', 'global', '[{"code":"changed_mind","kind":"change_of_mind","en":"I changed my mind"}]'::jsonb, 'json',
        tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP')
on conflict do nothing;

-- order 1: no rounding row, so floor
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1430000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-rnd-01', 'prepaid', 'f1430000-0000-7000-8000-0000000000ad');
insert into res select 'i1', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p1'), 'k-rnd-pi-1');
insert into res select 'c1', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p1'), 'captured');
reset role;
-- the approved row appears AFTER order 1 was placed
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('commission.rounding', 'global', '"half_up"'::jsonb, 'text', tstzrange(now() - interval '1 second', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP half-up');
insert into cart.cart (id, user_id, pincode) values ('f1430000-0000-7000-8000-0000000000cb', 'f1430000-0000-7000-8000-000000000001', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values ('f1430000-0000-7000-8000-0000000000c2', 'f1430000-0000-7000-8000-0000000000cb', 'f1430000-0000-7000-8000-0000000000a1', 'f1430000-0000-7000-8000-000000000011', 3, '{}', 10050);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1430000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-rnd-02', 'prepaid', 'f1430000-0000-7000-8000-0000000000ad');
insert into res select 'i2', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p2'), 'k-rnd-pi-2');
insert into res select 'c2', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p2'), 'captured');
reset role;
create temp table fx as
select o1, o2, (select s.id from oms.shipment s where s.order_id = o1) as s1, (select s.id from oms.shipment s where s.order_id = o2) as s2,
       (select i.id from oms.order_item i where i.order_id = o1) as i1, (select i.id from oms.order_item i where i.order_id = o2 and i.line_no = 1) as i2
  from (select (select (r ->> 'order_id')::uuid from res where tag = 'p1') as o1, (select (r ->> 'order_id')::uuid from res where tag = 'p2') as o2) q;
grant select on fx to authenticated;
select is(pricing.commission_paise(30150, 100), 302::bigint, 'C. once the row is approved the two-argument form (quotes, previews) rounds half-up too');
select is((select commission_rounding from oms.order_item where order_id = (select o1 from fx)), 'floor', 'C. the first order was placed under floor');
select is((select commission_rounding from oms.order_item where order_id = (select o2 from fx)), 'half_up', 'C. the second order was placed under half_up');
select is((select line_total_paise::int from oms.order_item where order_id = (select o2 from fx)), 30150, 'C. both lines are 3 x 10050');
select throws_ok($$update oms.order_item set commission_rounding = 'floor' where order_id = (select o2 from fx)$$, null, null, 'C. a placed item can never change its mode');
-- a caller cannot choose the mode: the trigger overrides what the insert says
create temp table forced as
with ins as (insert into oms.order_item (id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, sku_attributes, customisation_values, seller_legal_name, seller_tax_id,
      tax_segment, hsn, gst_rate_bps, place_of_supply_state, mrp_paise, unit_price_paise, discount_alloc_paise, taxable_value_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise,
      line_total_paise, commission_rate_bps, commission_rate_id, fee_config_version, stock_type, lead_time_days, return_policy, delivery_mode, commission_rounding)
  select gen_random_uuid(), i.order_id, 9, i.seller_id, i.product_id, i.sku_id, i.qty, i.title_snapshot, i.sku_attributes, i.customisation_values, i.seller_legal_name, i.seller_tax_id,
      i.tax_segment, i.hsn, i.gst_rate_bps, i.place_of_supply_state, i.mrp_paise, i.unit_price_paise, i.discount_alloc_paise, i.taxable_value_paise, i.cgst_paise, i.sgst_paise, i.igst_paise,
      i.round_off_paise, i.line_total_paise, i.commission_rate_bps, i.commission_rate_id, i.fee_config_version, i.stock_type, i.lead_time_days, i.return_policy, i.delivery_mode, 'floor'
    from oms.order_item i where i.order_id = (select o2 from fx) returning commission_rounding)
select * from ins;
select is((select commission_rounding from forced), 'half_up', 'C. an insert that asks for floor still gets the mode in force (half_up)');
delete from forced;
-- deliver both: the shipment row, then the event the finance trigger reads
update oms.shipment set status = 'delivered', delivered_at = now() - interval '1 day' where order_id in (select o1 from fx union select o2 from fx);
insert into oms.shipment_event (shipment_id, from_status, to_status, source)
select s.id, 'out_for_delivery', 'delivered', 'rpc' from oms.shipment s where s.order_id in (select o1 from fx union select o2 from fx);
select is((select sum(l.amount_paise)::int from ledger.journal_line l join ledger.journal_key k on k.entry_id = l.entry_id and k.entry_created_at = l.entry_created_at
            where l.direction = 'C' and l.account_id in (select id from ledger.account where code = 'commission_revenue')
              and k.idempotency_key = 'delivered:' || (select s.id::text from oms.shipment s where s.order_id = (select o1 from fx))), 301, 'C. the floor order posts commission 301');
select is((select sum(l.amount_paise)::int from ledger.journal_line l join ledger.journal_key k on k.entry_id = l.entry_id and k.entry_created_at = l.entry_created_at
            where l.direction = 'C' and l.account_id in (select id from ledger.account where code = 'commission_revenue')
              and k.idempotency_key = 'delivered:' || (select s.id::text from oms.shipment s where s.order_id = (select o2 from fx))), 302, 'C. the half-up order posts commission 302');
-- the quote says which mode it used
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1430000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is(api.commission_quote('f1430000-0000-7000-8000-0000000000d1', null, 30150, 1) ->> 'rounding', 'half_up', 'C. the seller take-home quote names the mode in force');
select is((api.commission_quote('f1430000-0000-7000-8000-0000000000d1', null, 30150, 1) ->> 'commission_paise')::int, 302, 'C. and uses it: 302 on 30150 at 1%');
-- returns: each order reverses what its own delivery posted
select set_config('request.jwt.claims', '{"sub":"f1430000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'r1', api.request_return((select s1 from fx), jsonb_build_array(jsonb_build_object('order_item_id', (select i1 from fx), 'qty', 3, 'reason_code', 'changed_mind')), 'pickup', null, null, 'key-rnd-00001');
insert into res select 'r2', api.request_return((select s2 from fx), jsonb_build_array(jsonb_build_object('order_item_id', (select i2 from fx), 'qty', 3, 'reason_code', 'changed_mind')), 'pickup', null, null, 'key-rnd-00002');
select set_config('request.jwt.claims', '{"sub":"f1430000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'a1', api.seller_accept_return((select (r ->> 'return_id')::uuid from res where tag = 'r1'));
insert into res select 'a2', api.seller_accept_return((select (r ->> 'return_id')::uuid from res where tag = 'r2'));
reset role;
create temp table codes as select c.return_id, c.code from returns.pickup_code c where c.return_id in (select (r ->> 'return_id')::uuid from res where tag in ('r1', 'r2'));
grant select on codes to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1430000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'k1', api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'r1'), (select code from codes where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'r1')), '{"lat":26.9124,"lng":75.7873,"accuracy_m":12}'::jsonb, 'Customer', null);
insert into res select 'k2', api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'r2'), (select code from codes where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'r2')), '{"lat":26.9124,"lng":75.7873,"accuracy_m":12}'::jsonb, 'Customer', null);
reset role;
select is((select r ->> 'status' from res where tag = 'k1'), 'refunded', 'C. the floor order return is refunded at pickup');
select is((select r ->> 'status' from res where tag = 'k2'), 'refunded', 'C. the half-up order return is refunded at pickup');
select is((select sum(commission_reversed_paise)::int from returns.return_line where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'r1')), 301, 'C. the floor order reverses 301');
select is((select sum(commission_reversed_paise)::int from returns.return_line where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'r2')), 302, 'C. the half-up order reverses 302 (what its delivery posted)');

select * from finish();
rollback;
