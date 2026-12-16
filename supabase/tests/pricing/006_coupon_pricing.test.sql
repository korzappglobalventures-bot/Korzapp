-- pgTAP: coupon pricing rule and redemption (migration 0161, DBSCHEMA C-161): pricing.allocate_discount, pricing.coupon_quote through the cart preview,
-- api.apply_coupon / remove_coupon / guest_set_coupon / guest_remove_coupon, api.place_order with a coupon, the redemption lifecycle, the kill switch.
-- Seller S1 (SELF, COD on, no fee, no zone rows). P1 10000 paise (category C1), P2 5000 paise (category C2). Customers 1..14 each have one cart.
-- Everything runs as real callers; results are kept in a temp table. Fixtures roll back.
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated, anon;

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', 'pgTAP dev marker')
on conflict do nothing;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('5e161000-0000-7000-8000-000000000001', '0a161000-0000-7000-8000-000000000001', 'Coupon Seller', 'Coupon Seller Pvt Ltd', 'pgt-cp-1',
        'A', '08AAAAA0161A1Z5', '08', 'approved', 'enabled', now(), '0a161000-0000-7000-8000-0000000000ff');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
values ('f1161000-0000-7000-8000-000000000001', '5e161000-0000-7000-8000-000000000001', 'W1', '{"line1":"1 Road"}'::jsonb, '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('5e161000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values
  ('71161000-0000-7000-8000-000000000001', 'pgt-cp-c1', 'PGT Coupon C1', 'pgt-cp-c1'),
  ('71161000-0000-7000-8000-000000000002', 'pgt-cp-c2', 'PGT Coupon C2', 'pgt-cp-c2');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('d1161000-0000-7000-8000-00000000000' || n)::uuid, '5e161000-0000-7000-8000-000000000001', ('71161000-0000-7000-8000-00000000000' || n)::uuid, 'Coupon item ' || n, '6913', 'published'
  from generate_series(1, 2) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('a1161000-0000-7000-8000-00000000000' || n)::uuid, ('d1161000-0000-7000-8000-00000000000' || n)::uuid, 'CP' || n, 'ready', case n when 1 then 10000 else 5000 end from generate_series(1, 2) n;
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('e1161000-0000-7000-8000-00000000000' || n)::uuid, ('d1161000-0000-7000-8000-00000000000' || n)::uuid, '5e161000-0000-7000-8000-000000000001', 'pgt-cpl-' || n, 'live' from generate_series(1, 2) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('a1161000-0000-7000-8000-00000000000' || n)::uuid, case n when 1 then 10000 else 5000 end, case n when 1 then 10000 else 5000 end,
       tstzrange(now() - interval '1 day', null, '[)'), '0a161000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;
select inventory.receive_stock(('a1161000-0000-7000-8000-00000000000' || n)::uuid, 'f1161000-0000-7000-8000-000000000001', '5e161000-0000-7000-8000-000000000001', 100,
       '0a161000-0000-7000-8000-0000000000a2') from generate_series(1, 2) n;

-- customers 1..14 (c = 'c1161000-0000-7000-8000-0000000000' || lpad(n, 2, '0'))
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad161000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, ('c1161000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       'U' || n, '+9199999' || lpad(n::text, 5, '0'), n || ' Main Road', 'Jaipur', '08', '302001' from generate_series(1, 14) n;
insert into cart.cart (id, user_id, pincode)
select ('ca161000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, ('c1161000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, '302001' from generate_series(1, 14) n;
-- (cart, sku n, qty): 1: P1 + P2x2 ; 2: P1 ; 3: P2 ; 4: P1 + P2x2 ; 5..14: P1
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select gen_random_uuid(), ('ca161000-0000-7000-8000-0000000000' || lpad(c::text, 2, '0'))::uuid, ('a1161000-0000-7000-8000-00000000000' || s)::uuid,
       '5e161000-0000-7000-8000-000000000001', q, '{}', case s when 1 then 10000 else 5000 end
  from (values (1, 1, 1), (1, 2, 2), (2, 1, 1), (3, 2, 1), (4, 1, 1), (4, 2, 2), (5, 1, 1), (6, 1, 1), (7, 1, 1), (8, 1, 1), (9, 1, 1), (10, 1, 1),
               (11, 1, 1), (12, 1, 1), (13, 1, 1), (14, 1, 1)) v(c, s, q);

-- coupons (active rows inserted directly; the admin desk is tested in 005). All platform funded unless noted.
insert into pricing.coupon (id, code, title, kind, value_bps, value_paise, max_discount_paise, min_order_paise, funded_by, seller_share_bps, budget_paise, per_user_limit,
                            valid, status, created_via, seller_id, category_ids, first_order_only, auto_apply) values
  ('c0161000-0000-7000-8000-000000000001', 'PCT10',  'ten percent', 'percent', 1000, null, 5000, 0,    'platform', 0, 100000, 1, tstzrange(now() - interval '1 hour', now() + interval '1 day'), 'active', 'staff', null, '{}', false, false),
  ('c0161000-0000-7000-8000-000000000002', 'CATC2',  'C2 flat',     'flat',    null, 3000, null, 6000, 'platform', 0, 20000,  5, tstzrange(now() - interval '1 hour', now() + interval '1 day'), 'active', 'staff', null, array['71161000-0000-7000-8000-000000000002']::uuid[], false, false),
  ('c0161000-0000-7000-8000-000000000003', 'BUDGET1','budget',      'flat',    null, 3000, null, 0,    'platform', 0, 5000,   5, tstzrange(now() - interval '1 hour', now() + interval '1 day'), 'active', 'staff', null, '{}', false, false),
  ('c0161000-0000-7000-8000-000000000004', 'FIRST5', 'first order', 'flat',    null, 500,  null, 0,    'platform', 0, 50000,  5, tstzrange(now() - interval '1 hour', now() + interval '1 day'), 'active', 'staff', null, '{}', true, false),
  ('c0161000-0000-7000-8000-000000000005', 'SELLFUND','seller',     'percent', 1000, null, 5000, 0,    'seller', 10000, 50000, 5, tstzrange(now() - interval '1 hour', now() + interval '1 day'), 'active', 'seller', '5e161000-0000-7000-8000-000000000001', '{}', false, false),
  ('c0161000-0000-7000-8000-000000000006', 'SPLIT50', 'split',      'flat',    null, 1001, null, 0,    'split',  5000,  50000, 5, tstzrange(now() - interval '1 hour', now() + interval '1 day'), 'active', 'seller', '5e161000-0000-7000-8000-000000000001', '{}', false, false),
  ('c0161000-0000-7000-8000-000000000007', 'PAUSED1', 'paused',     'flat',    null, 100,  null, 0,    'platform', 0, 5000,   5, tstzrange(now() - interval '1 hour', now() + interval '1 day'), 'paused', 'staff', null, '{}', false, false);

-- a confirmed earlier order for customer 8 (so a first-order coupon is refused for them)
insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, placed_at, expires_at)
values ('0d161000-0000-7000-8000-000000000008', 'KZ-PGT161008', 'c1161000-0000-7000-8000-000000000008', 'confirmed', 'cod', '08', '{}'::jsonb, 1000, 1000, '{}'::jsonb, 'pgt-prior-8', now() - interval '3 days', now());

-- ============================================================================
-- A. Structure
-- ============================================================================
select has_function('pricing', 'allocate_discount', array['bigint[]', 'bigint']::name[], 'A. pricing.allocate_discount exists');
select has_function('pricing', 'coupon_quote', array['uuid', 'text', 'jsonb', 'timestamp with time zone']::name[], 'A. pricing.coupon_quote exists');
select is(has_function_privilege(r, 'pricing.coupon_quote(uuid,text,jsonb,timestamptz)', 'EXECUTE'), false, 'A. ' || r || ' cannot call the rule directly')
  from unnest(array['anon', 'authenticated', 'service_role']) r;
select is(has_function_privilege('authenticated', 'api.apply_coupon(text)', 'EXECUTE'), true, 'A. a customer can apply a code');
select is(has_function_privilege('anon', 'api.apply_coupon(text)', 'EXECUTE'), false, 'A. a guest cannot apply a code (only save it)');
select is(has_function_privilege('anon', 'api.guest_set_coupon(text,text)', 'EXECUTE'), true, 'A. a guest can save a code');
select ok(exists (select 1 from platform.feature_flag where key = 'coupons.disabled' and not enabled and kind = 'kill_switch'), 'A. coupons.disabled exists and is off');
select has_column('oms', 'order_item', 'commission_base_paise', 'A. commission_base_paise exists');

-- ============================================================================
-- B. Largest-remainder allocation
-- ============================================================================
select is(pricing.allocate_discount('{10000,5000,3}', 100), '{67,33,0}'::bigint[], 'B. the largest fraction takes the spare paisa');
select is(pricing.allocate_discount('{1,1,1}', 2), '{1,1,0}'::bigint[], 'B. equal fractions: the lower line first');
select is(pricing.allocate_discount('{5,0,5}', 3), '{2,0,1}'::bigint[], 'B. a zero-value line never gets a paisa');
select is(pricing.allocate_discount('{100,200}', 1000), '{100,200}'::bigint[], 'B. never more than the line is worth');
select is(pricing.allocate_discount('{0,0}', 50), '{0,0}'::bigint[], 'B. nothing to discount');
select is(pricing.allocate_discount('{}', 50), '{}'::bigint[], 'B. no lines');
select is((select sum(x) from unnest(pricing.allocate_discount('{3333,3333,3334,7}', 999)) x), 999::numeric, 'B. the parts always add up exactly');

-- ============================================================================
-- C. apply_coupon and the preview
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'ap1', api.apply_coupon(' pct10 ');
insert into res select 'pv1', api.checkout_preview('ad161000-0000-7000-8000-000000000001');
select throws_ok($$select api.apply_coupon('no')$$, 'P0001', 'coupon_invalid', 'C. a malformed code is refused');
select throws_ok($$select api.apply_coupon('NOSUCHCODE')$$, 'P0001', 'coupon_invalid', 'C. an unknown code is the generic refusal');
select throws_ok($$select api.apply_coupon('PAUSED1')$$, 'P0001', 'coupon_invalid', 'C. a paused code looks the same as an unknown one');
reset role;
select is((select r ->> 'applied' from res where tag = 'ap1'), 'true', 'C. a code with spaces and lower case applies');
select is((select (r ->> 'discount_paise')::bigint from res where tag = 'ap1'), 2000::bigint, 'C. ten percent of 20000');
select is((select r -> 'totals' ->> 'total_paise' from res where tag = 'pv1'), '18000', 'C. the preview total is net');
select is((select r -> 'totals' ->> 'subtotal_paise' from res where tag = 'pv1'), '20000', 'C. the subtotal stays gross');
select is((select sum((l ->> 'discount_paise')::bigint) from res, jsonb_array_elements(r -> 'lines') l where tag = 'pv1'), 2000::numeric, 'C. the line discounts add up');
select is((select r -> 'sellers' -> 0 ->> 'total_paise' from res where tag = 'pv1'), '18000', 'C. the shop total is net');
select is((select coupon_code from cart.cart where id = 'ca161000-0000-7000-8000-000000000001'), 'PCT10', 'C. the code is saved on the cart, normalised');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.apply_coupon('CATC2')$$, 'P0001', 'coupon_not_for_items', 'C. a category coupon with no item of that category');
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok($$select api.apply_coupon('CATC2')$$, 'P0001', 'coupon_min_order', 'C. below the minimum of the eligible items');
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'ap4', api.apply_coupon('CATC2');
insert into res select 'pv4', api.checkout_preview('ad161000-0000-7000-8000-000000000004');
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000008","role":"authenticated"}', true);
select throws_ok($$select api.apply_coupon('FIRST5')$$, 'P0001', 'coupon_first_order', 'C. a first-order coupon is refused after an earlier order');
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000007","role":"authenticated"}', true);
insert into res select 'ap7', api.apply_coupon('FIRST5');
reset role;
select is((select (r ->> 'discount_paise')::bigint from res where tag = 'ap4'), 3000::bigint, 'C. a flat coupon on the eligible category');
select is((select sum((l ->> 'discount_paise')::bigint) from res, jsonb_array_elements(r -> 'lines') l where tag = 'pv4' and (l ->> 'unit_price_paise')::bigint = 10000), 0::numeric,
          'C. the item outside the category gets nothing');
select is((select sum((l ->> 'discount_paise')::bigint) from res, jsonb_array_elements(r -> 'lines') l where tag = 'pv4' and (l ->> 'unit_price_paise')::bigint = 5000), 3000::numeric,
          'C. the whole discount sits on the category line');
select is((select r ->> 'applied' from res where tag = 'ap7'), 'true', 'C. a first-order coupon applies for a new customer');

-- ============================================================================
-- D. place_order with a coupon, and the redemption lifecycle
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.place_order('pgt-cp-k1', 'cod', 'ad161000-0000-7000-8000-000000000001', 20000)$$, 'P0001', 'price_changed', 'D. the gross total the customer saw before the code is stale');
insert into res select 'po1', api.place_order('pgt-cp-k2', 'cod', 'ad161000-0000-7000-8000-000000000001', 18000);
reset role;
select is((select r ->> 'grand_total_paise' from res where tag = 'po1'), '18000', 'D. the order total is net');
select is((select r ->> 'discount_paise' from res where tag = 'po1'), '2000', 'D. the order carries the discount');
select is((select r ->> 'coupon_code' from res where tag = 'po1'), 'PCT10', 'D. ... and the code');
select is((select sum(discount_alloc_paise) from oms.order_item where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'po1')), 2000::numeric, 'D. the items carry the discount');
select is((select sum(line_total_paise) from oms.order_item where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'po1')), 18000::numeric, 'D. the item line totals are net');
select is((select sum(unit_price_paise * qty) from oms.order_item where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'po1')), 20000::numeric, 'D. the unit prices stay gross');
select is((select sum(discount_platform_paise) from oms.order_item where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'po1')), 2000::numeric, 'D. a staff coupon is platform funded');
select is((select sum(commission_base_paise) from oms.order_item where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'po1')), 20000::numeric, 'D. the commission base is gross for a platform-funded discount');
select is((select sum(cod_amount_paise) from oms.shipment where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'po1')), 18000::numeric, 'D. the cash to collect is net');
select is((select used_paise from pricing.coupon where code = 'PCT10'), 2000::bigint, 'D. the budget is used');
select is((select status from pricing.coupon_redemption where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'po1')), 'held', 'D. the redemption is held');
select is((select count(*)::int from pricing.coupon_redemption where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'po1')), 1, 'D. one redemption');

-- the same customer with a new cart cannot use the one-per-person code again
insert into cart.cart (id, user_id, pincode) values ('ca161000-0000-7000-8000-0000000000a1', 'c1161000-0000-7000-8000-000000000001', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values (gen_random_uuid(), 'ca161000-0000-7000-8000-0000000000a1', 'a1161000-0000-7000-8000-000000000001', '5e161000-0000-7000-8000-000000000001', 1, '{}', 10000);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.apply_coupon('PCT10')$$, 'P0001', 'coupon_used_up', 'D. the per-person limit counts the held redemption');
-- cancel gives the budget and the person's use back
insert into res select 'cx1', api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'po1'), 'pgTAP');
reset role;
select is((select status from pricing.coupon_redemption where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'po1')), 'released', 'D. a cancelled order releases the redemption');
select is((select used_paise from pricing.coupon where code = 'PCT10'), 0::bigint, 'D. ... and gives the budget back');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'ap1b', api.apply_coupon('PCT10');
reset role;
select is((select r ->> 'applied' from res where tag = 'ap1b'), 'true', 'D. the person can use the code again after the release');
-- releasing twice changes nothing
update oms."order" set status = status where id = (select (r ->> 'order_id')::uuid from res where tag = 'po1');
select is((select used_paise from pricing.coupon where code = 'PCT10'), 0::bigint, 'D. an update that does not change the status releases nothing twice');

-- confirm moves held to applied (the status the COD confirmation sets)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'ap5', api.apply_coupon('BUDGET1');
insert into res select 'po5', api.place_order('pgt-cp-k5', 'cod', 'ad161000-0000-7000-8000-000000000005', 7000);
reset role;
update oms."order" set status = 'confirmed' where id = (select (r ->> 'order_id')::uuid from res where tag = 'po5');
select is((select status from pricing.coupon_redemption where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'po5')), 'applied', 'D. a confirmed order makes the redemption applied');

-- ============================================================================
-- E. Budget: all or nothing
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select throws_ok($$select api.apply_coupon('BUDGET1')$$, 'P0001', 'coupon_invalid', 'E. 3000 more would pass the 5000 budget: refused, not partly applied');
reset role;
select is((select used_paise from pricing.coupon where code = 'BUDGET1'), 3000::bigint, 'E. the budget is untouched by the refusal');
-- a stale saved code at place order
update cart.cart set coupon_code = 'BUDGET1' where id = 'ca161000-0000-7000-8000-000000000006';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select throws_ok($$select api.place_order('pgt-cp-k6', 'cod', 'ad161000-0000-7000-8000-000000000006', null)$$, 'P0001', 'coupon_unavailable', 'E. a saved code that no longer applies is named, not silently dropped');
select throws_ok($$select api.place_order('pgt-cp-k6b', 'cod', 'ad161000-0000-7000-8000-000000000006', 7000)$$, 'P0001', 'price_changed', 'E. with an expected total the customer sees price_changed');
insert into res select 'po6', api.place_order('pgt-cp-k6c', 'cod', 'ad161000-0000-7000-8000-000000000006', 10000);
reset role;
select is((select r ->> 'discount_paise' from res where tag = 'po6'), '0', 'E. confirming the full price places the order without the code');

-- ============================================================================
-- F. Funding split
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000012","role":"authenticated"}', true);
insert into res select 'ap12', api.apply_coupon('SELLFUND');
insert into res select 'po12', api.place_order('pgt-cp-k12', 'cod', 'ad161000-0000-7000-8000-000000000012', 9000);
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000013","role":"authenticated"}', true);
insert into res select 'ap13', api.apply_coupon('SPLIT50');
insert into res select 'po13', api.place_order('pgt-cp-k13', 'cod', 'ad161000-0000-7000-8000-000000000013', 8999);
reset role;
select is((select discount_seller_paise from oms.order_item where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'po12')), 1000::bigint, 'F. a seller-funded coupon: all the discount is the seller''s');
select is((select commission_base_paise from oms.order_item where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'po12')), 9000::bigint, 'F. ... and the commission base is the net price');
select is((select (discount_seller_paise, discount_platform_paise)::text from oms.order_item where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'po13')), '(500,501)', 'F. a split coupon: the seller part rounds down, the platform part takes the rest');
select is((select commission_base_paise from oms.order_item where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'po13')), 9500::bigint, 'F. ... the base is the net price plus the platform part');

-- ============================================================================
-- G. Kill switch
-- ============================================================================
update cart.cart set coupon_code = 'PCT10' where id = 'ca161000-0000-7000-8000-000000000009';
update platform.feature_flag set enabled = true where key = 'coupons.disabled';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000009","role":"authenticated"}', true);
select throws_ok($$select api.apply_coupon('PCT10')$$, 'P0001', 'coupons_off', 'G. with the switch on no code applies');
select throws_ok($$select api.place_order('pgt-cp-k9', 'cod', 'ad161000-0000-7000-8000-000000000009', null)$$, 'P0001', 'coupon_unavailable', 'G. a saved code stops the order until the customer decides');
insert into res select 'po9', api.place_order('pgt-cp-k9b', 'cod', 'ad161000-0000-7000-8000-000000000009', 10000);
reset role;
update platform.feature_flag set enabled = false where key = 'coupons.disabled';
select is((select r ->> 'discount_paise' from res where tag = 'po9'), '0', 'G. the order goes through at full price once the customer confirms it');

-- ============================================================================
-- H. Guest cart keeps the code, merge brings it over
-- ============================================================================
select set_config('t.g', 'pgtcouponguesttoken0123456789abcdef0123456789', true);
set local role anon;
insert into res select 'ga', api.guest_add_item(current_setting('t.g'), 'a1161000-0000-7000-8000-000000000001', 1);
insert into res select 'gs', api.guest_set_coupon(current_setting('t.g'), 'pct10');
insert into res select 'gp', api.guest_cart_preview(current_setting('t.g'));
select throws_ok($$select api.guest_set_coupon(current_setting('t.g'), 'x')$$, 'P0001', 'coupon_invalid', 'H. a malformed code is refused for a guest too');
reset role;
select is((select r ->> 'saved' from res where tag = 'gs'), 'true', 'H. a guest code is saved without being checked');
select is((select r -> 'coupon' ->> 'reason' from res where tag = 'gp'), 'sign_in', 'H. the guest preview asks them to sign in');
select is((select r -> 'totals' ->> 'discount_paise' from res where tag = 'gp'), '0', 'H. no discount for a guest');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000011","role":"authenticated"}', true);
insert into res select 'mg', api.merge_guest_cart(current_setting('t.g'));
reset role;
select is((select coupon_code from cart.cart where id = 'ca161000-0000-7000-8000-000000000011'), 'PCT10', 'H. the guest code comes along on merge');

-- ============================================================================
-- I. Automatic coupons: best one, only without a code
-- ============================================================================
insert into pricing.coupon (id, code, title, kind, value_paise, min_order_paise, funded_by, seller_share_bps, budget_paise, per_user_limit, valid, status, created_via, auto_apply) values
  ('c0161000-0000-7000-8000-0000000000a1', 'AUTOLOW', 'auto low',  'flat', 200, 0, 'platform', 0, 5000, 5, tstzrange(now() - interval '1 hour', now() + interval '1 day'), 'active', 'staff', true),
  ('c0161000-0000-7000-8000-0000000000a2', 'AUTOHIGH', 'auto high', 'flat', 700, 0, 'platform', 0, 5000, 5, tstzrange(now() - interval '1 hour', now() + interval '1 day'), 'active', 'staff', true);
update cart.cart set coupon_code = 'FIRST5' where id = 'ca161000-0000-7000-8000-000000000014';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000010","role":"authenticated"}', true);
insert into res select 'pv10', api.checkout_preview('ad161000-0000-7000-8000-000000000010');
select set_config('request.jwt.claims', '{"sub":"c1161000-0000-7000-8000-000000000014","role":"authenticated"}', true);
insert into res select 'pv14', api.checkout_preview('ad161000-0000-7000-8000-000000000014');
reset role;
select is((select r -> 'coupon' ->> 'code' from res where tag = 'pv10'), 'AUTOHIGH', 'I. with no code the best automatic coupon applies');
select is((select r -> 'coupon' ->> 'auto' from res where tag = 'pv10'), 'true', 'I. ... and says it was automatic');
select is((select r -> 'totals' ->> 'discount_paise' from res where tag = 'pv10'), '700', 'I. ... for its own amount');
select is((select r -> 'coupon' ->> 'code' from res where tag = 'pv14'), 'FIRST5', 'I. an explicit code wins over an automatic one');

select * from finish();
rollback;
