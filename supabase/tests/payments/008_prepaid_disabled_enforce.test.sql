-- pgTAP: prepaid.disabled also refuses the ORDER (migration 0189, DBSCHEMA C-189): place_order refuses prepaid, accepts cod; checkout_preview reports prepaid_open.
-- Fixture copied from 007 with other ids. Fixtures roll back.
begin;
set local search_path to extensions, public;
select no_plan();

create temp table res (tag text primary key, r jsonb);
grant all on res to anon, authenticated, r_worker, service_role;

-- ============================================================================
-- A. Fixtures
-- ============================================================================
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('5f000000-0000-7000-8000-000000000001', '0c6f0000-0000-7000-8000-0000000000a1', 'Rz One', 'Rz One Pvt Ltd', 'rzp-s1', 'A', '08AAAAA0061A1Z5', '08', 'approved', 'enabled', now(), '0c6f0000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('6f000000-0000-7000-8000-000000000001', '5f000000-0000-7000-8000-000000000001', 'W1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('5f000000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('7f000000-0000-7000-8000-000000000001', 'rzp-cat', 'Rz Category', 'rzp-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('df000000-0000-7000-8000-000000000001', '5f000000-0000-7000-8000-000000000001', '7f000000-0000-7000-8000-000000000001', 'Rz vase', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('af000000-0000-7000-8000-000000000001', 'df000000-0000-7000-8000-000000000001', 'RZP', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('ef000000-0000-7000-8000-000000000001', 'df000000-0000-7000-8000-000000000001', '5f000000-0000-7000-8000-000000000001', 'rzp-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('af000000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0c6f0000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('af000000-0000-7000-8000-000000000001', '6f000000-0000-7000-8000-000000000001', '5f000000-0000-7000-8000-000000000001', 100, '0c6f0000-0000-7000-8000-0000000000a2');

insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('adf' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, ('c6f' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid,
       'U' || n || ' Home', '+91999962000' || n, n || ' Main Road', 'Jaipur', '08', '302001'
  from generate_series(1, 3) n;
insert into cart.cart (id, user_id, pincode)
select ('caf' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, ('c6f' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, '302001'
  from generate_series(1, 3) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cbf00000-0000-7000-8000-00000000000' || n)::uuid, ('caf' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid,
       'af000000-0000-7000-8000-000000000001', '5f000000-0000-7000-8000-000000000001', 1, '{}', 50000
  from generate_series(1, 3) n;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6f00001-0000-7000-8000-000000000001","role":"authenticated"}', true);

-- ============================================================================
-- B. Flag off (seeded): nothing changes
-- ============================================================================
select is((select api.checkout_preview() -> 'switches' ->> 'prepaid_open'), 'true', 'B. preview: the online option is open while the flag is off');
reset role;
select is((select enabled from platform.feature_flag where key = 'prepaid.disabled'), false, 'B. prepaid.disabled is seeded off');

-- ============================================================================
-- C. Flag on: preview says so, a PREPAID order is refused, COD is accepted
-- ============================================================================
update platform.feature_flag set enabled = true where key = 'prepaid.disabled';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6f00001-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((select api.checkout_preview() -> 'switches' ->> 'prepaid_open'), 'false', 'C. preview: the online option is closed');
select is((select api.checkout_preview('adf00001-0000-7000-8000-000000000001') -> 'switches' ->> 'prepaid_open'), 'false', 'C. preview with an address says the same');
select is((select api.checkout_preview() -> 'switches' ->> 'cod_available'), 'true', 'C. preview: cash on delivery is still available');
select throws_ok($$select api.place_order('k-rzp-1', 'prepaid', 'adf00001-0000-7000-8000-000000000001')$$, 'P0001', 'prepaid_disabled', 'C. a prepaid order is refused');
reset role;
select is((select count(*)::int from oms."order" where customer_id = 'c6f00001-0000-7000-8000-000000000001'), 0, 'C. and no order was written');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6f00001-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'cod1', api.place_order('k-rzp-2', 'cod', 'adf00001-0000-7000-8000-000000000001');
select ok((select r ->> 'order_id' from res where tag = 'cod1') is not null, 'C. a cash on delivery order is accepted on the same cart');
reset role;
select is((select payment_method from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'cod1')), 'cod', 'C. it is a cod order');

-- ============================================================================
-- D. Flag off again: prepaid works (the other cart)
-- ============================================================================
update platform.feature_flag set enabled = false where key = 'prepaid.disabled';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6f00002-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'pp2', api.place_order('k-rzp-3', 'prepaid', 'adf00002-0000-7000-8000-000000000001');
select ok((select r ->> 'order_id' from res where tag = 'pp2') is not null, 'D. with the flag off a prepaid order is placed');
reset role;

-- E. the other keys of the old answer are still there (a replaced function must not lose a key)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6f00003-0000-7000-8000-000000000001","role":"authenticated"}', true);
select ok((((api.checkout_preview() -> 'switches') ? 'cod_blocked_sellers') and (api.checkout_preview() ? 'sellers')), 'E. preview keeps its older keys');
reset role;

select * from finish();
rollback;
