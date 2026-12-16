-- pgTAP: books, refunds and order reads of a discounted order (migration 0162, DBSCHEMA C-162).
-- One seller, one product (3 units of 10000 paise in one line). Order 1: prepaid with a platform-funded flat coupon of 1001 (net 28999, base 30000).
-- Order 2: prepaid with a seller-funded 10% coupon (3000 off, net 27000, base 27000). Order 3: COD with the platform coupon.
-- Delivery is simulated with the shipment event the finance trigger reads. The return of one unit of order 1 goes through the real request and accept
-- calls, then the check is marked passed directly and returns.issue_refund (the core) is called. Fixtures roll back.
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into auth.users (id, email, phone)
select ('f1620000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-cb-' || n || '@korza.internal', '+9199916200' || lpad(n::text, 2, '0') from generate_series(1, 4) n;
-- 01 seller owner, 02..04 customers
insert into identity.user_profile (user_id, display_name)
select ('f1620000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'CB User ' || n from generate_series(1, 4) n;
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('f1620000-0000-7000-8000-000000000011', 'f1620000-0000-7000-8000-000000000001', 'CB Seller', 'CB Seller Pvt Ltd', 'pgt-cb-s1', 'A', '08AAAAA0162A1Z5', '08', 'approved', 'enabled', now(), '00000000-0000-7000-8000-0000000000ff');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'f1620000-0000-7000-8000-000000000001'::uuid, r.id, 'f1620000-0000-7000-8000-000000000011'::uuid, '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'seller_owner';
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values ('f1620000-0000-7000-8000-000000000051', 'f1620000-0000-7000-8000-000000000011', 'W1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('f1620000-0000-7000-8000-000000000011', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('f1620000-0000-7000-8000-000000000021', 'pgt-cb-cat', 'CB Category', 'pgt-cb-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values ('f1620000-0000-7000-8000-0000000000d1', 'f1620000-0000-7000-8000-000000000011', 'f1620000-0000-7000-8000-000000000021', 'CB lamp', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('f1620000-0000-7000-8000-0000000000a1', 'f1620000-0000-7000-8000-0000000000d1', 'CBA', 'ready', 10000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values ('f1620000-0000-7000-8000-0000000000e1', 'f1620000-0000-7000-8000-0000000000d1', 'f1620000-0000-7000-8000-000000000011', 'pgt-cb-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values ('f1620000-0000-7000-8000-0000000000a1', 10000, 10000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-0000000000ff');
select inventory.receive_stock('f1620000-0000-7000-8000-0000000000a1', 'f1620000-0000-7000-8000-000000000051', 'f1620000-0000-7000-8000-000000000011', 50, '00000000-0000-7000-8000-0000000000ff');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('f1620000-0000-7000-8000-0000000000a' || n)::uuid, ('f1620000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'C' || n, '+9199916200' || lpad(n::text, 2, '0'), n || ' Main Road', 'Jaipur', '08', '302001' from generate_series(2, 4) n;
insert into cart.cart (id, user_id, pincode)
select ('f1620000-0000-7000-8000-0000000000c' || n)::uuid, ('f1620000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, '302001' from generate_series(2, 4) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select gen_random_uuid(), ('f1620000-0000-7000-8000-0000000000c' || n)::uuid, 'f1620000-0000-7000-8000-0000000000a1', 'f1620000-0000-7000-8000-000000000011', 3, '{}', 10000 from generate_series(2, 4) n;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP dev marker'),
  ('returns.window_days.default', 'global', '7'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP'),
  ('returns.photos_required', 'global', '"never"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP'),
  ('returns.enabled', 'global', 'true'::jsonb, 'bool', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP'),
  ('returns.reason_codes', 'global', '[{"code":"changed_mind","kind":"change_of_mind","en":"I changed my mind"}]'::jsonb, 'json',
   tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP')
on conflict do nothing;
insert into pricing.coupon (id, code, title, kind, value_bps, value_paise, max_discount_paise, funded_by, seller_share_bps, budget_paise, per_user_limit, valid, status, created_via, seller_id) values
  ('c0162000-0000-7000-8000-000000000001', 'PLATFLAT', 'platform flat', 'flat', null, 1001, null, 'platform', 0, 100000, 5, tstzrange(now() - interval '1 hour', now() + interval '1 day'), 'active', 'staff', null),
  ('c0162000-0000-7000-8000-000000000002', 'SELLERTEN', 'seller ten', 'percent', 1000, null, 5000, 'seller', 10000, 100000, 5, tstzrange(now() - interval '1 hour', now() + interval '1 day'), 'active', 'seller', 'f1620000-0000-7000-8000-000000000011');

select has_column('returns', 'return_line', 'promo_reversed_paise', 'A. return_line.promo_reversed_paise exists');
select ok(exists (select 1 from ledger.account where code = 'promo_expense' and owner_type = 'platform' and normal_side = 'debit'), 'A. the promo_expense platform account exists');

create or replace function pg_temp.legs(p_key text, p_code text, p_dir text) returns bigint language sql stable as $$
  select coalesce(sum(l.amount_paise), 0)::bigint from ledger.journal_line l
    join ledger.journal_key k on k.entry_id = l.entry_id and k.entry_created_at = l.entry_created_at
    join ledger.account a on a.id = l.account_id
   where k.idempotency_key = p_key and a.code = p_code and l.direction = p_dir $$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1620000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'a1', api.apply_coupon('PLATFLAT');
insert into res select 'p1', api.place_order('k-cb-1', 'prepaid', 'f1620000-0000-7000-8000-0000000000a2', 28999);
insert into res select 'i1', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p1'), 'k-cb-pi-1');
insert into res select 'c1', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p1'), 'captured');
insert into res select 'o1', api.get_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p1'));
select set_config('request.jwt.claims', '{"sub":"f1620000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'a2', api.apply_coupon('SELLERTEN');
insert into res select 'p2', api.place_order('k-cb-2', 'prepaid', 'f1620000-0000-7000-8000-0000000000a3', 27000);
insert into res select 'i2', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p2'), 'k-cb-pi-2');
insert into res select 'c2', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p2'), 'captured');
select set_config('request.jwt.claims', '{"sub":"f1620000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'a3', api.apply_coupon('PLATFLAT');
insert into res select 'p3', api.place_order('k-cb-3', 'cod', 'f1620000-0000-7000-8000-0000000000a4', 28999);
reset role;
insert into res select 'sh1', to_jsonb(s.id) from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1620000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'so1', api.get_seller_order((select (r #>> '{}')::uuid from res where tag = 'sh1'));
reset role;

-- ===== B. order reads =====
select is((select r -> 'totals' ->> 'discount_paise' from res where tag = 'o1'), '1001', 'B. the customer''s order shows the discount');
select is((select r -> 'totals' ->> 'coupon_code' from res where tag = 'o1'), 'PLATFLAT', 'B. ... and the code');
select is((select r -> 'items' -> 0 ->> 'discount_paise' from res where tag = 'o1'), '1001', 'B. ... and the discount on the line');
select is((select r -> 'items' -> 0 ->> 'line_total_paise' from res where tag = 'o1'), '28999', 'B. the line total is what was paid');
select is((select r -> 'items' -> 0 ->> 'discount_paise' from res where tag = 'so1'), '1001', 'B. the seller sees the discount on the line');
select is((select r -> 'items' -> 0 ->> 'discount_seller_paise' from res where tag = 'so1'), '0', 'B. ... and that none of it is theirs');
insert into compliance.data_export_request (id, user_id, status) values ('f1620000-0000-7000-8000-0000000000e0', 'f1620000-0000-7000-8000-000000000002', 'building');
select is(compliance.build_export('f1620000-0000-7000-8000-0000000000e0') -> 'orders' -> 0 -> 'totals' ->> 'discount_paise', '1001', 'B. the data export carries the discount');

-- ===== C. delivery posting =====
update oms.shipment set status = 'delivered', delivered_at = now() - interval '1 day' where order_id in (select (r ->> 'order_id')::uuid from res where tag in ('p1', 'p2', 'p3'));
insert into oms.shipment_event (shipment_id, from_status, to_status, source)
select s.id, 'out_for_delivery', 'delivered', 'rpc' from oms.shipment s where s.order_id in (select (r ->> 'order_id')::uuid from res where tag in ('p1', 'p2', 'p3'));
create temp table fx as
select s.order_id, s.id as shipment_id, t.tag from oms.shipment s join (select (r ->> 'order_id')::uuid as oid, tag from res where tag in ('p1', 'p2', 'p3')) t on t.oid = s.order_id;

select is(pg_temp.legs('delivered:' || (select shipment_id::text from fx where tag = 'p1'), 'customer_order_liability', 'D'), 28999::bigint, 'C. platform-funded, prepaid: the customer''s liability is cleared by the net amount');
select is(pg_temp.legs('delivered:' || (select shipment_id::text from fx where tag = 'p1'), 'promo_expense', 'D'), 1001::bigint, 'C. ... the platform''s part is an expense');
select is(pg_temp.legs('delivered:' || (select shipment_id::text from fx where tag = 'p1'), 'seller_payable', 'C'), 29700::bigint, 'C. ... the seller is credited the gross price less commission on it');
select is(pg_temp.legs('delivered:' || (select shipment_id::text from fx where tag = 'p1'), 'commission_revenue', 'C'), 300::bigint, 'C. ... commission is 1% of the gross base');
select is(pg_temp.legs('delivered:' || (select shipment_id::text from fx where tag = 'p2'), 'customer_order_liability', 'D'), 27000::bigint, 'C. seller-funded, prepaid: liability is the net amount');
select is(pg_temp.legs('delivered:' || (select shipment_id::text from fx where tag = 'p2'), 'promo_expense', 'D'), 0::bigint, 'C. ... the platform spends nothing');
select is(pg_temp.legs('delivered:' || (select shipment_id::text from fx where tag = 'p2'), 'seller_payable', 'C'), 26730::bigint, 'C. ... the seller gets the net price less commission on it');
select is(pg_temp.legs('delivered:' || (select shipment_id::text from fx where tag = 'p2'), 'commission_revenue', 'C'), 270::bigint, 'C. ... commission is on the net price');
select is(pg_temp.legs('cod_delivered:' || (select shipment_id::text from fx where tag = 'p3'), 'commission_revenue', 'C'), 300::bigint, 'C. COD: commission is on the gross base');
select is(pg_temp.legs('cod_promo:' || (select shipment_id::text from fx where tag = 'p3'), 'promo_expense', 'D'), 1001::bigint, 'C. COD: the platform owes the seller its part of the discount');
select is(pg_temp.legs('cod_promo:' || (select shipment_id::text from fx where tag = 'p3'), 'seller_payable', 'C'), 1001::bigint, 'C. ... through the seller''s payable');
select is((select commission_paise from ledger.seller_receivable where shipment_id = (select shipment_id from fx where tag = 'p3')), 300::bigint, 'C. COD: the seller owes the commission on the base');
select is((select cod_amount_paise from oms.shipment where id = (select shipment_id from fx where tag = 'p3')), 28999::bigint, 'C. COD: the cash collected is the net total');

-- ===== D. a return of one unit of order 1 =====
-- the first approved reason code (a shared dev database may hold its own list)
insert into res select 'rc', to_jsonb(c.value -> 0 ->> 'code') from platform.config_value c where c.key = 'returns.reason_codes' and c.approved_by is not null and c.valid @> now() order by lower(c.valid) desc, c.id desc limit 1;
insert into res select 'it1', to_jsonb(i.id) from oms.order_item i where i.order_id = (select order_id from fx where tag = 'p1');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1620000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'rq', api.request_return((select (r #>> '{}')::uuid from res where tag = 'sh1'),
  jsonb_build_array(jsonb_build_object('order_item_id', (select (r #>> '{}')::uuid from res where tag = 'it1'), 'qty', 1, 'reason_code', (select r #>> '{}' from res where tag = 'rc'))), 'dropoff', null, null, 'key-cb-rq');
select set_config('request.jwt.claims', '{"sub":"f1620000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'rq_acc', api.seller_accept_return((select (r ->> 'return_id')::uuid from res where tag = 'rq'));
reset role;
update returns.return_request set status = 'qc_passed' where id = (select (r ->> 'return_id')::uuid from res where tag = 'rq');
insert into res select 'rf', returns.issue_refund((select (r ->> 'return_id')::uuid from res where tag = 'rq'));
select is((select r ->> 'amount_paise' from res where tag = 'rf'), '9666', 'D. one unit of three is refunded at its share of the net price');
select is((select r ->> 'commission_reversed_paise' from res where tag = 'rf'), '100', 'D. the commission reversed is a third of the commission on the base');
select is((select promo_reversed_paise from returns.return_line where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rq')), 333::bigint, 'D. the platform part is reversed pro rata');
select is(pg_temp.legs('return_reversal:' || (select r ->> 'return_id' from res where tag = 'rq'), 'seller_payable', 'D'), 9899::bigint, 'D. the seller gives back refund + platform part - commission');
select is(pg_temp.legs('return_reversal:' || (select r ->> 'return_id' from res where tag = 'rq'), 'commission_revenue', 'D'), 100::bigint, 'D. the commission is given back');
select is(pg_temp.legs('return_reversal:' || (select r ->> 'return_id' from res where tag = 'rq'), 'customer_order_liability', 'C'), 9666::bigint, 'D. the customer is refunded the net amount');
select is(pg_temp.legs('return_reversal:' || (select r ->> 'return_id' from res where tag = 'rq'), 'promo_expense', 'C'), 333::bigint, 'D. the platform gets its part of the discount back');
select is((select f.amount_paise from payments.refund f where f.return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rq')), 9666::bigint, 'D. the money refunded matches');
select is((select status from pricing.coupon_redemption where order_id = (select order_id from fx where tag = 'p1')), 'applied', 'D. a return does not release the coupon use (the order was not cancelled)');

select * from finish();
rollback;
