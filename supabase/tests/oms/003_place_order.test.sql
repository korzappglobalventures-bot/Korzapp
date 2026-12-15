-- pgTAP: api.place_order (migration 0031), COD only, GST placeholder.
-- Spec: docs/05-system-design.md section 28 step 2, section 25; docs/DBSCHEMA.md 4.1, 8, 10, 11, C-25.
-- Everything runs as real callers: `set local role authenticated` plus request.jwt.claims, so the SECURITY DEFINER
-- orchestrator (owned by the migrating role, member of every r_* role) is proven end to end, not just by catalogue checks.
-- Successful calls are stored in a temp table (tag -> response) so the assertions can run as the migrating role.
-- Fixtures are inserted inside the test transaction and rolled back. Ids are hex uuids, unique per section.
-- Placeholder rules asserted: grand_total = items_total, every GST component 0, delivery/COD fee 0.
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Fixtures (as the migrating role)
-- ============================================================================
create temp table res  (tag text primary key, r jsonb);
create temp table snap (k text primary key, v bigint);
grant all on res, snap to authenticated;

-- sellers: S1, S2, S3 segment A; SB segment B. All home state '08'. S3 has COD disabled.
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('51000000-0000-7000-8000-000000000001', '0a000000-0000-7000-8000-0000000000a1', 'Seller One', 'Seller One Pvt Ltd', 'pgt-s1', 'A', '08AAAAA0001A1Z5', '08', 'approved', 'enabled',  now(), '0a000000-0000-7000-8000-0000000000a2'),
  ('51000000-0000-7000-8000-000000000002', '0a000000-0000-7000-8000-0000000000a1', 'Seller Two', 'Seller Two Pvt Ltd', 'pgt-s2', 'A', '08AAAAA0002A1Z5', '08', 'approved', 'enabled',  now(), '0a000000-0000-7000-8000-0000000000a2'),
  ('51000000-0000-7000-8000-000000000003', '0a000000-0000-7000-8000-0000000000a1', 'Seller Three', 'Seller Three Pvt Ltd', 'pgt-s3', 'A', '08AAAAA0004A1Z5', '08', 'approved', 'disabled', now(), '0a000000-0000-7000-8000-0000000000a2'),
  ('51000000-0000-7000-8000-00000000000b', '0a000000-0000-7000-8000-0000000000a1', 'Seller B', 'Seller B Composition', 'pgt-sb', 'B', '08AAAAA0003A1Z5', '08', 'approved', 'enabled',  now(), '0a000000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('61000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', 'W1', '{}', '302001'),
  ('61000000-0000-7000-8000-000000000002', '51000000-0000-7000-8000-000000000002', 'W2', '{}', '302001'),
  ('61000000-0000-7000-8000-000000000003', '51000000-0000-7000-8000-000000000003', 'W3', '{}', '302001'),
  ('61000000-0000-7000-8000-00000000000b', '51000000-0000-7000-8000-00000000000b', 'WB', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('51000000-0000-7000-8000-000000000001', '{SELF}'),
  ('51000000-0000-7000-8000-000000000002', '{SELF}'),
  ('51000000-0000-7000-8000-000000000003', '{SELF}'),
  ('51000000-0000-7000-8000-00000000000b', '{HYPERLOCAL,PICKUP}');   -- 0109: HYPERLOCAL is never offered, SB gets PICKUP

insert into catalog.category (id, slug, name, path) values ('71000000-0000-7000-8000-000000000001', 'pgt-cat', 'PGT Category', 'pgt-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d0000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', '71000000-0000-7000-8000-000000000001', 'Blue vase',    '6913', 'published'),
  ('d0000000-0000-7000-8000-000000000002', '51000000-0000-7000-8000-000000000001', '71000000-0000-7000-8000-000000000001', 'Brass lamp',   '9405', 'published'),
  ('d0000000-0000-7000-8000-000000000003', '51000000-0000-7000-8000-000000000001', '71000000-0000-7000-8000-000000000001', 'Scarce mug',   '6912', 'published'),
  ('d0000000-0000-7000-8000-000000000004', '51000000-0000-7000-8000-000000000002', '71000000-0000-7000-8000-000000000001', 'Clay pot',     '6913', 'published'),
  ('d0000000-0000-7000-8000-000000000005', '51000000-0000-7000-8000-00000000000b', '71000000-0000-7000-8000-000000000001', 'Cotton scarf', '6214', 'published'),
  ('d0000000-0000-7000-8000-000000000006', '51000000-0000-7000-8000-000000000003', '71000000-0000-7000-8000-000000000001', 'Wood spoon',   '4419', 'published'),
  ('d0000000-0000-7000-8000-000000000007', '51000000-0000-7000-8000-000000000001', '71000000-0000-7000-8000-000000000001', 'Paused item',  '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('a1000000-0000-7000-8000-000000000001', 'd0000000-0000-7000-8000-000000000001', 'A',  'ready', 60000),
  ('c1000000-0000-7000-8000-000000000001', 'd0000000-0000-7000-8000-000000000002', 'C',  'ready', 30000),
  ('d1000000-0000-7000-8000-000000000001', 'd0000000-0000-7000-8000-000000000003', 'D',  'ready', 10000),
  ('b2000000-0000-7000-8000-000000000001', 'd0000000-0000-7000-8000-000000000004', 'B',  'ready', 20000),
  ('bb000000-0000-7000-8000-000000000001', 'd0000000-0000-7000-8000-000000000005', 'BB', 'ready', 15000),
  ('e3000000-0000-7000-8000-000000000001', 'd0000000-0000-7000-8000-000000000006', 'X3', 'ready', 10000),
  ('f1000000-0000-7000-8000-000000000001', 'd0000000-0000-7000-8000-000000000007', 'PZ', 'ready', 10000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e0000000-0000-7000-8000-000000000001', 'd0000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', 'pgt-l1', 'live'),
  ('e0000000-0000-7000-8000-000000000002', 'd0000000-0000-7000-8000-000000000002', '51000000-0000-7000-8000-000000000001', 'pgt-l2', 'live'),
  ('e0000000-0000-7000-8000-000000000003', 'd0000000-0000-7000-8000-000000000003', '51000000-0000-7000-8000-000000000001', 'pgt-l3', 'live'),
  ('e0000000-0000-7000-8000-000000000004', 'd0000000-0000-7000-8000-000000000004', '51000000-0000-7000-8000-000000000002', 'pgt-l4', 'live'),
  ('e0000000-0000-7000-8000-000000000005', 'd0000000-0000-7000-8000-000000000005', '51000000-0000-7000-8000-00000000000b', 'pgt-l5', 'live'),
  ('e0000000-0000-7000-8000-000000000006', 'd0000000-0000-7000-8000-000000000006', '51000000-0000-7000-8000-000000000003', 'pgt-l6', 'live'),
  ('e0000000-0000-7000-8000-000000000007', 'd0000000-0000-7000-8000-000000000007', '51000000-0000-7000-8000-000000000001', 'pgt-l7', 'paused');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('a1000000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a000000-0000-7000-8000-0000000000a2'),
  ('c1000000-0000-7000-8000-000000000001', 30000, 30000, tstzrange(now() - interval '1 day', null, '[)'), '0a000000-0000-7000-8000-0000000000a2'),
  ('d1000000-0000-7000-8000-000000000001', 10000, 10000, tstzrange(now() - interval '1 day', null, '[)'), '0a000000-0000-7000-8000-0000000000a2'),
  ('b2000000-0000-7000-8000-000000000001', 20000, 20000, tstzrange(now() - interval '1 day', null, '[)'), '0a000000-0000-7000-8000-0000000000a2'),
  ('bb000000-0000-7000-8000-000000000001', 15000, 15000, tstzrange(now() - interval '1 day', null, '[)'), '0a000000-0000-7000-8000-0000000000a2'),
  ('e3000000-0000-7000-8000-000000000001', 10000, 10000, tstzrange(now() - interval '1 day', null, '[)'), '0a000000-0000-7000-8000-0000000000a2'),
  ('f1000000-0000-7000-8000-000000000001', 10000, 10000, tstzrange(now() - interval '1 day', null, '[)'), '0a000000-0000-7000-8000-0000000000a2');
-- stock: D has only 3 on hand (the out-of-stock case)
select inventory.receive_stock('a1000000-0000-7000-8000-000000000001', '61000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', 100, '0a000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('c1000000-0000-7000-8000-000000000001', '61000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', 100, '0a000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('d1000000-0000-7000-8000-000000000001', '61000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', 3,   '0a000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('b2000000-0000-7000-8000-000000000001', '61000000-0000-7000-8000-000000000002', '51000000-0000-7000-8000-000000000002', 100, '0a000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('bb000000-0000-7000-8000-000000000001', '61000000-0000-7000-8000-00000000000b', '51000000-0000-7000-8000-00000000000b', 100, '0a000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('e3000000-0000-7000-8000-000000000001', '61000000-0000-7000-8000-000000000003', '51000000-0000-7000-8000-000000000003', 100, '0a000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('f1000000-0000-7000-8000-000000000001', '61000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', 10,  '0a000000-0000-7000-8000-0000000000a2');

-- customers (ids c1..0N), addresses (ad..), carts (ca..), cart lines (cb..)
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('ad000000-0000-7000-8000-000000000001', 'c1000000-0000-7000-8000-000000000001', 'U1 Home',  '+919999900001', '1 Main Road', 'Jaipur', '08', '302001'),
  ('ad000000-0000-7000-8000-000000000002', 'c1000000-0000-7000-8000-000000000001', 'U1 Other', '+919999900001', '2 Far Road',  'Delhi',  '07', '110001'),
  ('ad000000-0000-7000-8000-000000000003', 'c1000000-0000-7000-8000-000000000002', 'U2 Home',  '+919999900002', '3 Main Road', 'Jaipur', '08', '302001'),
  ('ad000000-0000-7000-8000-000000000004', 'c1000000-0000-7000-8000-000000000004', 'U4 Delhi', '+919999900004', '4 Far Road',  'Delhi',  '07', '110001'),
  ('ad000000-0000-7000-8000-000000000005', 'c1000000-0000-7000-8000-000000000005', 'U5 Home',  '+919999900005', '5 Main Road', 'Jaipur', '08', '302001'),
  ('ad000000-0000-7000-8000-000000000006', 'c1000000-0000-7000-8000-000000000003', 'U3 Home',  '+919999900003', '6 Main Road', 'Jaipur', '08', '302001'),
  ('ad000000-0000-7000-8000-000000000007', 'c1000000-0000-7000-8000-000000000006', 'U6 Home',  '+919999900006', '7 Main Road', 'Jaipur', '08', '302001'),
  ('ad000000-0000-7000-8000-000000000008', 'c1000000-0000-7000-8000-000000000007', 'U7 Home',  '+919999900007', '8 Main Road', 'Jaipur', '08', '302001'),
  ('ad000000-0000-7000-8000-000000000009', 'c1000000-0000-7000-8000-000000000008', 'U8 Home',  '+919999900008', '9 Main Road', 'Jaipur', '08', '302001'),
  ('ad000000-0000-7000-8000-00000000000a', 'c1000000-0000-7000-8000-000000000009', 'U9 Home',  '+919999900009', '10 Main Road', 'Jaipur', '08', '302001'),
  ('ad000000-0000-7000-8000-00000000000b', 'c1000000-0000-7000-8000-00000000000a', 'U10 Home', '+919999900010', '11 Main Road', 'Jaipur', '08', '302001'),
  ('ad000000-0000-7000-8000-00000000000c', 'c1000000-0000-7000-8000-00000000000b', 'U11 Home', '+919999900011', '12 Main Road', 'Jaipur', '08', '302001'),
  ('ad000000-0000-7000-8000-00000000000d', 'c1000000-0000-7000-8000-000000000000', 'U0 Home',  '+919999900000', '13 Main Road', 'Jaipur', '08', '302001');
insert into parties.customer_profile (user_id, default_address_id)
  values ('c1000000-0000-7000-8000-000000000002', 'ad000000-0000-7000-8000-000000000003');
insert into cart.cart (id, user_id, pincode) values
  ('ca000000-0000-7000-8000-000000000001', 'c1000000-0000-7000-8000-000000000001', '302001'),
  ('ca000000-0000-7000-8000-000000000002', 'c1000000-0000-7000-8000-000000000002', '302001'),
  ('ca000000-0000-7000-8000-000000000003', 'c1000000-0000-7000-8000-000000000003', '302001'),
  ('ca000000-0000-7000-8000-000000000004', 'c1000000-0000-7000-8000-000000000004', '110001'),
  ('ca000000-0000-7000-8000-000000000005', 'c1000000-0000-7000-8000-000000000005', '302001'),
  ('ca000000-0000-7000-8000-000000000006', 'c1000000-0000-7000-8000-000000000006', '302001'),
  ('ca000000-0000-7000-8000-000000000007', 'c1000000-0000-7000-8000-000000000007', '302001'),
  ('ca000000-0000-7000-8000-000000000008', 'c1000000-0000-7000-8000-000000000008', '302001'),
  ('ca000000-0000-7000-8000-000000000009', 'c1000000-0000-7000-8000-000000000009', '302001'),
  ('ca000000-0000-7000-8000-00000000000a', 'c1000000-0000-7000-8000-00000000000a', '302001'),
  ('ca000000-0000-7000-8000-00000000000b', 'c1000000-0000-7000-8000-00000000000b', '302001');
-- added_price_paise is deliberately WRONG on U1's lines (40000 vs live 50000): billing must use the live price
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise) values
  ('cb000000-0000-7000-8000-000000000001', 'ca000000-0000-7000-8000-000000000001', 'a1000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', 2, '{}', 40000),
  ('cb000000-0000-7000-8000-000000000002', 'ca000000-0000-7000-8000-000000000001', 'c1000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', 1, '{}', 30000),
  ('cb000000-0000-7000-8000-000000000003', 'ca000000-0000-7000-8000-000000000002', 'a1000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb000000-0000-7000-8000-000000000004', 'ca000000-0000-7000-8000-000000000002', 'b2000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000002', 1, '{}', 20000),
  ('cb000000-0000-7000-8000-000000000005', 'ca000000-0000-7000-8000-000000000003', 'a1000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb000000-0000-7000-8000-000000000006', 'ca000000-0000-7000-8000-000000000003', 'd1000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', 5, '{}', 10000),
  ('cb000000-0000-7000-8000-000000000007', 'ca000000-0000-7000-8000-000000000004', 'bb000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-00000000000b', 1, '{}', 15000),
  ('cb000000-0000-7000-8000-000000000008', 'ca000000-0000-7000-8000-000000000005', 'bb000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-00000000000b', 1, '{}', 15000),
  ('cb000000-0000-7000-8000-000000000009', 'ca000000-0000-7000-8000-000000000006', 'f1000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', 1, '{}', 10000),
  ('cb000000-0000-7000-8000-00000000000a', 'ca000000-0000-7000-8000-000000000007', 'e3000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000003', 1, '{}', 10000),
  ('cb000000-0000-7000-8000-00000000000b', 'ca000000-0000-7000-8000-000000000008', 'a1000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', 1, '{"text":"Raj"}', 50000),
  ('cb000000-0000-7000-8000-00000000000c', 'ca000000-0000-7000-8000-000000000009', 'a1000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb000000-0000-7000-8000-00000000000d', 'ca000000-0000-7000-8000-00000000000a', 'a1000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb000000-0000-7000-8000-00000000000e', 'ca000000-0000-7000-8000-00000000000b', 'a1000000-0000-7000-8000-000000000001', '51000000-0000-7000-8000-000000000001', 1, '{}', 50000);

-- ============================================================================
-- B. Structure and privileges
-- ============================================================================
select has_function('api', 'place_order', array['text', 'text', 'uuid', 'bigint', 'jsonb']::name[], 'api.place_order(text, text, uuid, bigint, jsonb) exists');
select ok((select prosecdef from pg_proc where oid = 'api.place_order(text,text,uuid,bigint,jsonb)'::regprocedure), 'place_order is SECURITY DEFINER');
select ok(exists (select 1 from pg_proc p, unnest(p.proconfig) cfg
                   where p.oid = 'api.place_order(text,text,uuid,bigint,jsonb)'::regprocedure and cfg = 'search_path=""'), 'place_order pins search_path to empty');
select is(has_function_privilege('authenticated', 'api.place_order(text,text,uuid,bigint,jsonb)', 'EXECUTE'), true, 'authenticated can execute place_order');
select is(has_function_privilege(r, 'api.place_order(text,text,uuid,bigint,jsonb)', 'EXECUTE'), false, r || ' cannot execute place_order')
  from unnest(array['anon', 'service_role']) as r;
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                       where p.oid = 'api.place_order(text,text,uuid,bigint,jsonb)'::regprocedure and a.grantee = 0), 'place_order is not executable by PUBLIC');
select is((select count(*)::int from pg_proc where proname = 'place_order' and pronamespace = 'api'::regnamespace), 1, 'exactly one place_order overload');

-- ============================================================================
-- C. Authentication and input
-- ============================================================================
set local role anon;
select throws_ok($$select api.place_order('k-anon', 'cod', 'ad000000-0000-7000-8000-000000000001')$$, '42501', null, 'C. anon cannot call place_order');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.place_order('k-nosub', 'cod', 'ad000000-0000-7000-8000-000000000001')$$, 'P0001', 'not_authenticated',
                 'C. an authenticated session without a subject is rejected');
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.place_order(null)$$, 'P0001', 'invalid_input', 'C. a null idempotency key is rejected');
select throws_ok($$select api.place_order('')$$, 'P0001', 'invalid_input', 'C. an empty idempotency key is rejected');
select throws_ok($$select api.place_order('k-upi', 'upi', 'ad000000-0000-7000-8000-000000000001')$$, 'P0001', 'invalid_input',
                 'C. an unknown payment method is rejected');
-- 0041: prepaid is a supported method now. A prepaid call passes method validation and fails later on the (unknown) address, which
-- proves it is no longer refused up front; the full prepaid flow is covered by payments/003_prepaid_checkout.test.sql.
select throws_ok($$select api.place_order('k-prepaid', 'prepaid', 'ad000000-0000-7000-8000-0000000000ff')$$, 'P0001', 'address_not_found',
                 'C. prepaid is accepted as a method (fails on the unknown address, not on the method)');
reset role;
select is((select count(*)::int from oms."order" where customer_id = 'c1000000-0000-7000-8000-000000000001'), 0, 'C. the rejected calls created no order');
select is((select count(*)::int from platform.idempotency_key where scope = 'place_order:c1000000-0000-7000-8000-000000000001'), 0,
          'C. the rejected calls left no idempotency claim');

-- ============================================================================
-- D. Happy path (U1: two lines of one seller, wrong added_price on purpose)
-- ============================================================================
insert into snap select 'A_reserved', reserved from inventory.stock where sku_id = 'a1000000-0000-7000-8000-000000000001';
insert into snap select 'C_reserved', reserved from inventory.stock where sku_id = 'c1000000-0000-7000-8000-000000000001';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'happy', api.place_order('k-happy', 'cod', 'ad000000-0000-7000-8000-000000000001');
reset role;

select is((select r ->> 'status' from res where tag = 'happy'), 'pending_payment', 'D. the COD order is created pending_payment (confirmation edge is [TBD])');
select is((select r ->> 'payment_method' from res where tag = 'happy'), 'cod', 'D. payment method cod');
select is((select (r ->> 'grand_total_paise')::bigint from res where tag = 'happy'), 130000::bigint,
          'D. grand total uses LIVE prices: 2 x 50000 + 30000 (added_price_paise 40000 ignored)');
select is((select r ->> 'tax_mode' from res where tag = 'happy'), 'placeholder_no_gst', 'D. the response says the GST placeholder is active');
select is((select count(*)::int from oms."order" where customer_id = 'c1000000-0000-7000-8000-000000000001'), 1, 'D. exactly one order');

select is((select concat_ws('|', o.items_total_paise, o.discount_paise, o.delivery_fee_paise, o.cod_fee_paise, o.round_off_paise, o.grand_total_paise)
             from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')),
          '130000|0|0|0|0|130000',
          'D. totals: items 130000, discount/delivery/COD fee/round-off all 0, grand 130000 (placeholder)');
select is((select o.grand_total_paise = o.items_total_paise - o.discount_paise + o.delivery_fee_paise + o.cod_fee_paise + o.round_off_paise
             from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')),
          true, 'D. the grand total identity holds');
select is((select (select sum(i.line_total_paise) from oms.order_item i where i.order_id = o.id)::bigint = o.items_total_paise
             from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')),
          true, 'D. items_total equals the sum of the item line totals');
select is((select o.status || '/' || o.payment_method || '/' || o.place_of_supply_state from oms."order" o
            where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')),
          'pending_payment/cod/08', 'D. order status, method and place of supply (address state)');
select matches((select o.order_no from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')),
               '^KZ-[0-9A-F]{10}$', 'D. order_no is a KZ- code of 10 hex characters');
select is((select o.order_no from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')),
          (select r ->> 'order_no' from res where tag = 'happy'), 'D. the response carries the stored order_no');
select is((select o.placed_idem_key from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')),
          'place:ca000000-0000-7000-8000-000000000001:1', 'D. placed_idem_key is place:{cart_id}:{cart_version}');
select is((select o.expires_at - o.placed_at from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')),
          interval '15 minutes', 'D. expires_at = placed_at + 15 minutes');
select is((select o.ship_to ->> 'line1' || '|' || (o.ship_to ->> 'state_code') || '|' || (o.ship_to ->> 'pincode') from oms."order" o
            where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')),
          '1 Main Road|08|302001', 'D. the address is snapshotted into ship_to');
select is((select o.fee_config_snapshot -> 'commission_rate_ids' from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')),
          (select jsonb_build_array(c.id) from pricing.commission_rate c where c.scope = 'platform' and c.approved_by is not null and c.valid @> now()),
          'D. fee_config_snapshot lists the commission rate row used');

-- item snapshots
select is((select count(*)::int from oms.order_item where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')), 2, 'D. two order_item rows');
select is((select array_agg(i.line_no order by i.line_no)::int[] from oms.order_item i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')),
          array[1, 2], 'D. line numbers 1..n');
select is((select i.unit_price_paise from oms.order_item i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')
              and i.sku_id = 'a1000000-0000-7000-8000-000000000001'), 50000::bigint, 'D. unit price is the live price, not added_price_paise');
select is((select concat_ws('|', i.qty, i.mrp_paise, i.line_total_paise, i.taxable_value_paise) from oms.order_item i
            where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'happy') and i.sku_id = 'a1000000-0000-7000-8000-000000000001'),
          '2|60000|100000|100000', 'D. qty, live MRP, line total and (placeholder) taxable value');
select is((select count(*)::int from oms.order_item i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')
              and i.commission_rate_bps = 100
              and i.commission_rate_id = (select c.id from pricing.commission_rate c where c.scope = 'platform' and c.approved_by is not null and c.valid @> now())),
          2, 'D. both items carry the 1% (100 bps) platform commission and its rate row id');
select is((select count(*)::int from oms.order_item i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')
              and i.cgst_paise = 0 and i.sgst_paise = 0 and i.igst_paise = 0 and i.gst_rate_bps = 0 and i.hsn_rate_id is null and i.round_off_paise = 0),
          2, 'D. GST PLACEHOLDER: every tax component is 0 and no hsn_rate row is referenced');
select is((select i.seller_legal_name || '|' || i.seller_tax_id || '|' || i.tax_segment || '|' || i.hsn || '|' || i.place_of_supply_state || '|' || i.delivery_mode
             from oms.order_item i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'happy') and i.line_no = 1),
          'Seller One Pvt Ltd|08AAAAA0001A1Z5|A|6913|08|SELF', 'D. seller, GSTIN, segment, HSN, place of supply and delivery mode are snapshotted');
select is((select i.title_snapshot ->> 'en' from oms.order_item i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'happy') and i.line_no = 1),
          'Blue vase', 'D. the title is snapshotted');

-- shipment
select is((select count(*)::int from oms.shipment where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')), 1, 'D. one shipment (one seller)');
select is((select concat_ws('|', s.status, s.payment_method, s.cod_amount_paise, s.delivery_mode, s.seller_id)
             from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')),
          'pending_payment|cod|130000|SELF|51000000-0000-7000-8000-000000000001',
          'D. shipment: pending_payment, cod, COD amount = seller total, SELF, seller S1');
select is((select count(*)::int from oms.shipment_item si join oms.shipment s on s.id = si.shipment_id
            where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')), 2, 'D. two shipment_item rows');
select is((select count(*)::int from oms.shipment_event e join oms.shipment s on s.id = e.shipment_id
            where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'happy') and e.to_status = 'pending_payment' and e.from_status is null
              and e.source = 'rpc' and e.actor_id = 'c1000000-0000-7000-8000-000000000001'), 1, 'D. an initial shipment_event is written');
select is((select jsonb_array_length(r -> 'shipments') from res where tag = 'happy'), 1, 'D. the response lists the shipment');

-- reservations: held (COD confirmation is a later step), tied to the order, 15 minute expiry
select is((select array_agg(v.status || ':' || v.qty order by v.sku_id) from inventory.reservation v
            where v.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')),
          array['held:2', 'held:1'], 'D. stock reserved and left HELD (COD confirmation commits later)');
select is((select count(*)::int from inventory.reservation v where v.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')
              and v.expires_at > now() + interval '14 minutes' and v.expires_at <= now() + interval '15 minutes'), 2, 'D. reservations expire in 15 minutes');
select is((select reserved - (select v from snap where k = 'A_reserved') from inventory.stock where sku_id = 'a1000000-0000-7000-8000-000000000001')::int, 2,
          'D. stock A reserved rose by 2');
select is((select reserved - (select v from snap where k = 'C_reserved') from inventory.stock where sku_id = 'c1000000-0000-7000-8000-000000000001')::int, 1,
          'D. stock C reserved rose by 1');

-- outbox, cart, idempotency row
select is((select count(*)::int from platform.outbox_event where aggregate_type = 'order' and event_type = 'order.placed'
              and aggregate_id = (select r ->> 'order_id' from res where tag = 'happy')), 1, 'D. one order.placed outbox event');
select is((select (payload ->> 'grand_total_paise') || '|' || (payload ->> 'customer_id') || '|' || (payload ->> 'order_no')
             from platform.outbox_event where aggregate_type = 'order' and aggregate_id = (select r ->> 'order_id' from res where tag = 'happy')),
          '130000|c1000000-0000-7000-8000-000000000001|' || (select r ->> 'order_no' from res where tag = 'happy'), 'D. the outbox payload carries the totals');
select is((select status from cart.cart where id = 'ca000000-0000-7000-8000-000000000001'), 'converted', 'D. the cart is converted');
select is((select count(*)::int from cart.cart where user_id = 'c1000000-0000-7000-8000-000000000001' and status = 'active'), 0, 'D. the customer has no active cart left');
select is((select status || ':' || response_code from platform.idempotency_key
            where scope = 'place_order:c1000000-0000-7000-8000-000000000001' and key = 'k-happy'), 'completed:200', 'D. the idempotency row is completed with the response');

-- ============================================================================
-- E. Idempotency: replay, conflict, empty cart
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'replay', api.place_order('k-happy', 'cod', 'ad000000-0000-7000-8000-000000000001');
select throws_ok($$select api.place_order('k-happy', 'cod', 'ad000000-0000-7000-8000-000000000002')$$, 'P0001', 'idempotency_conflict',
                 'E. the same key with a different address is an idempotency_conflict');
select throws_ok($$select api.place_order('k-happy', 'cod', 'ad000000-0000-7000-8000-000000000001', 130000)$$, 'P0001', 'idempotency_conflict',
                 'E. the same key with a different payload (expected total) is an idempotency_conflict');
select throws_ok($$select api.place_order('k-after', 'cod', 'ad000000-0000-7000-8000-000000000001')$$, 'P0001', 'cart_empty',
                 'E. a new key after the cart was converted finds an empty cart');
reset role;
select is((select r ->> 'order_id' from res where tag = 'replay'), (select r ->> 'order_id' from res where tag = 'happy'), 'E. replay returns the same order id');
select is((select r ->> 'order_no' from res where tag = 'replay'), (select r ->> 'order_no' from res where tag = 'happy'), 'E. replay returns the same order_no');
select is((select (r ->> 'replayed')::boolean from res where tag = 'replay'), true, 'E. the replay is flagged replayed');
select is((select count(*)::int from oms."order" where customer_id = 'c1000000-0000-7000-8000-000000000001'), 1, 'E. replay and conflicts created no second order');
select is((select count(*)::int from inventory.reservation where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'happy')), 2,
          'E. replay created no second reservation');
select is((select count(*)::int from platform.outbox_event where event_type = 'order.placed' and payload ->> 'customer_id' = 'c1000000-0000-7000-8000-000000000001'), 1,
          'E. replay emitted no second outbox event');
select is((select count(*)::int from platform.idempotency_key where scope = 'place_order:c1000000-0000-7000-8000-000000000001'), 1,
          'E. only the successful key is stored (failed business calls leave no claim)');

-- a user with no cart at all
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-000000000000","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-nocart', 'cod', 'ad000000-0000-7000-8000-00000000000d')$$, 'P0001', 'cart_empty', 'E. a user without a cart gets cart_empty');
reset role;
-- an active cart with no lines
insert into cart.cart (id, user_id) values ('ca000000-0000-7000-8000-0000000000f0', 'c1000000-0000-7000-8000-0000000000f0');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-0000000000f0","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-nolines', 'cod', null)$$, 'P0001', 'cart_empty', 'E. an active cart with no lines gets cart_empty (before the address check)');
reset role;

-- ============================================================================
-- F. Two sellers: one order, two shipments; default address from customer_profile
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'two', api.place_order('k-two');
reset role;
select is((select count(*)::int from oms."order" where customer_id = 'c1000000-0000-7000-8000-000000000002'), 1, 'F. one order for a two-seller cart');
select is((select count(*)::int from oms.shipment where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'two')), 2, 'F. two shipments, one per seller');
select is((select array_agg(s.seller_id::text || ':' || s.cod_amount_paise order by s.seller_id) from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'two')),
          array['51000000-0000-7000-8000-000000000001:50000', '51000000-0000-7000-8000-000000000002:20000'],
          'F. each shipment carries its own seller total as the COD amount');
select is((select (r ->> 'grand_total_paise')::bigint from res where tag = 'two'), 70000::bigint, 'F. grand total 50000 + 20000');
select is((select count(*)::int from oms.shipment_item si join oms.shipment s on s.id = si.shipment_id
            where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'two')), 2, 'F. each item is attached to a shipment');
select is((select count(*)::int from oms.shipment_item si join oms.shipment s on s.id = si.shipment_id join oms.order_item i on i.id = si.order_item_id
            where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'two') and s.seller_id <> i.seller_id), 0,
          'F. no item is attached to another seller''s shipment');
select is((select jsonb_array_length(r -> 'shipments') from res where tag = 'two'), 2, 'F. the response lists both shipments');
select is((select o.ship_to ->> 'address_id' from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'two')),
          'ad000000-0000-7000-8000-000000000003', 'F. the default address of customer_profile was used');
select is((select count(*)::int from inventory.reservation where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'two') and status = 'held'), 2,
          'F. two reservations held');

-- ============================================================================
-- G. Out of stock: atomic rollback (A is reserved first in sku order, then D fails)
-- ============================================================================
insert into snap select 'A_before_oos', reserved from inventory.stock where sku_id = 'a1000000-0000-7000-8000-000000000001';
insert into snap select 'D_before_oos', reserved from inventory.stock where sku_id = 'd1000000-0000-7000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-oos', 'cod', 'ad000000-0000-7000-8000-000000000006')$$, 'P0001', 'out_of_stock',
                 'G. 5 units of a 3-unit sku raises out_of_stock');
reset role;
select is((select count(*)::int from oms."order" where customer_id = 'c1000000-0000-7000-8000-000000000003'), 0, 'G. no order was left behind');
select is((select count(*)::int from oms.order_item where seller_id = '51000000-0000-7000-8000-000000000001'
              and order_id in (select id from oms."order" where customer_id = 'c1000000-0000-7000-8000-000000000003')), 0, 'G. no order_item was left behind');
select is((select count(*)::int from oms.shipment where order_id in (select id from oms."order" where customer_id = 'c1000000-0000-7000-8000-000000000003')), 0, 'G. no shipment was left behind');
select is((select count(*)::int from inventory.reservation where idempotency_key like 'place:ca000000-0000-7000-8000-000000000003:%'), 0, 'G. no reservation was left behind');
select is((select reserved from inventory.stock where sku_id = 'a1000000-0000-7000-8000-000000000001'), (select v from snap where k = 'A_before_oos')::int,
          'G. the stock reserved first (sku A) was rolled back too');
select is((select reserved from inventory.stock where sku_id = 'd1000000-0000-7000-8000-000000000001'), (select v from snap where k = 'D_before_oos')::int, 'G. stock D unchanged');
select is((select status from cart.cart where id = 'ca000000-0000-7000-8000-000000000003'), 'active', 'G. the cart is still active');
select is((select count(*)::int from platform.outbox_event where event_type = 'order.placed' and payload ->> 'customer_id' = 'c1000000-0000-7000-8000-000000000003'), 0,
          'G. no outbox event was left behind');
select is((select count(*)::int from platform.idempotency_key where scope = 'place_order:c1000000-0000-7000-8000-000000000003'), 0, 'G. the idempotency claim was rolled back (a retry starts clean)');

-- ============================================================================
-- H. Segment B/C intra-state lock
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-b-inter', 'cod', 'ad000000-0000-7000-8000-000000000004')$$, 'P0001', 'interstate_not_allowed',
                 'H. a segment B seller cannot sell to another state');
reset role;
select is((select count(*)::int from oms."order" where customer_id = 'c1000000-0000-7000-8000-000000000004'), 0, 'H. the interstate attempt created no order');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'b_intra', api.place_order('k-b-intra', 'cod', 'ad000000-0000-7000-8000-000000000005');
reset role;
select is((select i.tax_segment || '|' || i.igst_paise || '|' || i.place_of_supply_state from oms.order_item i
            where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'b_intra')), 'B|0|08', 'H. a segment B intra-state order is accepted (no IGST)');
select is((select s.delivery_mode from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'b_intra')), 'PICKUP',
          'H. delivery mode follows the seller settings (0109: HYPERLOCAL is never offered, so PICKUP when SELF is off)');

-- ============================================================================
-- I. Live revalidation errors and the COD gate
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-unavail', 'cod', 'ad000000-0000-7000-8000-000000000007')$$, 'P0001', 'unavailable',
                 'I. a line whose listing is not live raises unavailable');
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-000000000007","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-cod-off', 'cod', 'ad000000-0000-7000-8000-000000000008')$$, 'P0001', 'cod_not_available',
                 'I. a SELF seller whose COD is not enabled raises cod_not_available');
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-000000000008","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-custom', 'cod', 'ad000000-0000-7000-8000-000000000009')$$, 'P0001', 'cod_not_available',
                 'I. a customised line is prepaid only (PRD 5.3)');
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-000000000009","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-foreign-addr', 'cod', 'ad000000-0000-7000-8000-000000000001')$$, 'P0001', 'address_not_found',
                 'I. another customer''s address is not usable');
select throws_ok($$select api.place_order('k-no-addr', 'cod')$$, 'P0001', 'address_required', 'I. no address and no default raises address_required');
select throws_ok($$select api.place_order('k-price', 'cod', 'ad000000-0000-7000-8000-00000000000a', 49999)$$, 'P0001', 'price_changed',
                 'I. a displayed total that differs from the live total raises price_changed');
insert into res select 'expected_ok', api.place_order('k-price-ok', 'cod', 'ad000000-0000-7000-8000-00000000000a', 50000);
reset role;
select is((select (r ->> 'grand_total_paise')::bigint from res where tag = 'expected_ok'), 50000::bigint, 'I. a matching expected total is accepted');
select is((select count(*)::int from oms."order" where customer_id in
            ('c1000000-0000-7000-8000-000000000006', 'c1000000-0000-7000-8000-000000000007', 'c1000000-0000-7000-8000-000000000008')), 0,
          'I. none of the rejected calls created an order');

-- kill switch cod.disabled
insert into platform.feature_flag (key, description, kind, enabled, updated_by)
values ('cod.disabled', 'pgtap', 'kill_switch', true, '0a000000-0000-7000-8000-0000000000a2')
on conflict (key) do update set enabled = true;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-00000000000a","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-kill', 'cod', 'ad000000-0000-7000-8000-00000000000b')$$, 'P0001', 'cod_not_available',
                 'I. the cod.disabled kill switch blocks COD orders');
reset role;
update platform.feature_flag set enabled = false where key = 'cod.disabled';

-- ============================================================================
-- I2. Staff switches at checkout (migration 0120, C-124): server-side refusals; a placed order is never touched
-- ============================================================================
insert into snap values ('orders_before', (select count(*) from oms."order"));
insert into res select 'orders_fp_before', to_jsonb((select md5(string_agg(o.id::text || o.status || o.grand_total_paise::text, ',' order by o.id)) from oms."order" o));
update platform.feature_flag set enabled = true where key = 'checkout.disabled';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-00000000000a","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-sw-checkout', 'cod', 'ad000000-0000-7000-8000-00000000000b')$$, 'P0001', 'checkout_disabled',
                 'I2. checkout.disabled blocks place_order (maintenance mode)');
insert into res select 'prev_closed', api.checkout_preview('ad000000-0000-7000-8000-00000000000b');
reset role;
select is((select r -> 'switches' ->> 'checkout_open' from res where tag = 'prev_closed'), 'false', 'I2. checkout_preview says checkout is closed');
update platform.feature_flag set enabled = false where key = 'checkout.disabled';

insert into platform.seller_switch (switch, seller_id, reason, created_by) values
  ('cod', '51000000-0000-7000-8000-000000000001', 'pgtap', '0a000000-0000-7000-8000-0000000000a2');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-00000000000a","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-sw-cod', 'cod', 'ad000000-0000-7000-8000-00000000000b')$$, 'P0001', 'cod_not_available',
                 'I2. the per-seller cod switch blocks a COD order for that shop');
insert into res select 'prev_cod', api.checkout_preview('ad000000-0000-7000-8000-00000000000b');
insert into res select 'prev_cod_noaddr', api.checkout_preview();
reset role;
select is((select jsonb_array_length(r -> 'switches' -> 'cod_blocked_sellers') from res where tag = 'prev_cod'), 1, 'I2. the preview names the shop where COD is off');
select is((select r -> 'switches' ->> 'cod_available' from res where tag = 'prev_cod'), 'true', 'I2. global COD is still available');
select is((select r -> 'switches' -> 'cod_blocked_sellers' -> 0 ->> 'seller_name' from res where tag = 'prev_cod'), 'Seller One', 'I2. with the shop name');
select ok((select r ? 'switches' from res where tag = 'prev_cod_noaddr'), 'I2. the switches key is also present without an address');
select ok((select r ? 'delivery' from res where tag = 'prev_cod'), 'I2. the existing delivery key is untouched');
delete from platform.seller_switch;

update catalog.category set active = false where id = '71000000-0000-7000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-00000000000a","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-sw-cat', 'cod', 'ad000000-0000-7000-8000-00000000000b')$$, 'P0001', 'unavailable',
                 'I2. a category that is switched off cannot be ordered, even from an old cart');
reset role;
update catalog.category set active = true where id = '71000000-0000-7000-8000-000000000001';

update platform.feature_flag set enabled = true where key = 'cod.disabled';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-00000000000a","role":"authenticated"}', true);
insert into res select 'prev_cod_off', api.checkout_preview();
reset role;
select is((select r -> 'switches' ->> 'cod_available' from res where tag = 'prev_cod_off'), 'false', 'I2. global COD off shows in the preview');
update platform.feature_flag set enabled = false where key = 'cod.disabled';
select is((select count(*) from oms."order"), (select v from snap where k = 'orders_before'), 'I2. no switch created or removed an order');
select is(to_jsonb((select md5(string_agg(o.id::text || o.status || o.grand_total_paise::text, ',' order by o.id)) from oms."order" o)),
          (select r from res where tag = 'orders_fp_before'), 'I2. no existing order changed status or total');

-- ============================================================================
-- J. Commission lookup: no platform row => stable error, never a default (last: deletes the seeded row)
-- ============================================================================
select is((select count(*)::int from pricing.commission_rate where scope = 'platform' and approved_by is not null and valid @> now()), 1,
          'J. the seeded platform commission row exists before the test removes it');
delete from pricing.commission_rate where scope = 'platform';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-00000000000b","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-no-rate', 'cod', 'ad000000-0000-7000-8000-00000000000c')$$, 'P0001', 'commission_rate_missing',
                 'J. with no commission row at any scope, place_order fails with commission_rate_missing');
reset role;
select is((select count(*)::int from oms."order" where customer_id = 'c1000000-0000-7000-8000-00000000000b'), 0, 'J. no order was created');
select is((select count(*)::int from inventory.reservation where idempotency_key like 'place:ca000000-0000-7000-8000-00000000000b:%'), 0, 'J. no stock was reserved');

select * from finish();
rollback;
