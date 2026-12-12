-- pgTAP: product page read additions (migration 0069) on api.get_product:
--   skus[].prior_price_paise (lowest price in the 30 days before the current price began; only after a real recent drop),
--   skus[].perishable, delivery.{self,pickup} (modes only). DBSCHEMA C-70.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

update catalog.listing  set status = 'paused' where status = 'live';
update catalog.category set active = false where active;

-- seller SA: SELF + PICKUP on, active pickup warehouse. SB: PICKUP on but NO active pickup warehouse. SC: no settings row.
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by) values
  ('5e690000-0000-7000-8000-000000000001', '0a690000-0000-7000-8000-000000000001', 'Pp Alpha', 'c69-alpha', 'B', '29', 'approved', now(), '0a690000-0000-7000-8000-0000000000ff'),
  ('5e690000-0000-7000-8000-000000000002', '0a690000-0000-7000-8000-000000000002', 'Pp Beta',  'c69-beta',  'B', '29', 'approved', now(), '0a690000-0000-7000-8000-0000000000ff'),
  ('5e690000-0000-7000-8000-000000000003', '0a690000-0000-7000-8000-000000000003', 'Pp Gamma', 'c69-gamma', 'B', '29', 'approved', now(), '0a690000-0000-7000-8000-0000000000ff');
insert into parties.seller_delivery_settings (seller_id, modes, self_fee_paise) values
  ('5e690000-0000-7000-8000-000000000001', array['SELF','PICKUP'], 4900),
  ('5e690000-0000-7000-8000-000000000002', array['PICKUP'], null);
insert into parties.seller_warehouse (id, seller_id, label, address, pincode, is_pickup, active) values
  ('f6900000-0000-7000-8000-000000000001', '5e690000-0000-7000-8000-000000000001', 'Shop', '{"line1":"1 Test Rd","city":"Bengaluru"}', '560001', true, true),
  ('f6900000-0000-7000-8000-000000000002', '5e690000-0000-7000-8000-000000000002', 'Closed', '{"line1":"2 Test Rd","city":"Bengaluru"}', '560001', true, false);

insert into catalog.category (id, parent_id, slug, name, sort_order, active) values
  ('ca690000-0000-7000-8000-000000000001', null, 'c69-root', 'C69 Root', 1, true);
insert into catalog.product (id, seller_id, category_id, brand_id, title, description, attributes, hsn_code, status)
select ('d6900000-0000-7000-8000-00000000000' || n)::uuid,
       case when n <= 6 then '5e690000-0000-7000-8000-000000000001'::uuid else '5e690000-0000-7000-8000-000000000002'::uuid end,
       'ca690000-0000-7000-8000-000000000001', null, 'Pp product ' || n, null, '{}', '6109', 'published'
  from generate_series(1, 8) n;
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active, handling_flags)
select ('c6900000-0000-7000-8000-00000000000' || n)::uuid, ('d6900000-0000-7000-8000-00000000000' || n)::uuid,
       'P' || n, '{}', 'made_to_order', 3, 100000, true,
       case when n = 1 then array['perishable'] else '{}' end
  from generate_series(1, 8) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
select ('e6900000-0000-7000-8000-00000000000' || n)::uuid, ('d6900000-0000-7000-8000-00000000000' || n)::uuid,
       case when n <= 6 then '5e690000-0000-7000-8000-000000000001'::uuid else '5e690000-0000-7000-8000-000000000002'::uuid end,
       'c69-l' || n, 'live', now() - (n || ' hours')::interval
  from generate_series(1, 8) n;
-- the 'Pp Gamma' seller (no settings row) gets one extra product
insert into catalog.product (id, seller_id, category_id, brand_id, title, description, attributes, hsn_code, status) values
  ('d6900000-0000-7000-8000-000000000009', '5e690000-0000-7000-8000-000000000003', 'ca690000-0000-7000-8000-000000000001', null, 'Pp product 9', null, '{}', '6109', 'published');
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active) values
  ('c6900000-0000-7000-8000-000000000009', 'd6900000-0000-7000-8000-000000000009', 'P9', '{}', 'made_to_order', 3, 100000, true);
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at) values
  ('e6900000-0000-7000-8000-000000000009', 'd6900000-0000-7000-8000-000000000009', '5e690000-0000-7000-8000-000000000003', 'c69-l9', 'live', now() - interval '9 hours');

-- Price histories (selling price, newest last). U = '00000000-0000-7000-8000-000000000001'
-- sku1: 800 (60d ago..40d ago), 600 (40d..2d ago), 500 (since 2d ago)  -> drop, prior = lowest in 30d before 2d ago = 600
-- sku2: 800 (60d..2d ago), 500 (since 2d)                              -> prior = 800
-- sku3: 500 only, since 5 days                                        -> no history, null
-- sku4: 500 (60d..2d ago), 800 (since 2d)                             -> increase, null
-- sku5: 800 (60d..40d ago), 500 (since 40d)                           -> drop older than 30d, null
-- sku6: 500 (60d..2d ago), 500 (since 2d, MRP only change)            -> not higher, null
-- sku7: 900 (60d..20d), 700 (20d..2d), 500 (since 2d)                 -> only prices within 30d before 2d count: 900 row overlaps from -32d? it ends -20d, so overlaps window (-32d..-2d) -> lowest 700
-- sku8: 800 (60d..3d ago, window start is -33d..-3d), 500 since 3d    -> 800
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('c6900000-0000-7000-8000-000000000001', 800, 1000, tstzrange(now() - interval '60 days', now() - interval '40 days', '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000001', 600, 1000, tstzrange(now() - interval '40 days', now() - interval '2 days', '[)'),  '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000001', 500, 1000, tstzrange(now() - interval '2 days', null, '[)'),                       '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000002', 800, 1000, tstzrange(now() - interval '60 days', now() - interval '2 days', '[)'),  '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000002', 500, 1000, tstzrange(now() - interval '2 days', null, '[)'),                       '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000003', 500, 1000, tstzrange(now() - interval '5 days', null, '[)'),                       '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000004', 500, 1000, tstzrange(now() - interval '60 days', now() - interval '2 days', '[)'),  '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000004', 800, 1000, tstzrange(now() - interval '2 days', null, '[)'),                       '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000005', 800, 1000, tstzrange(now() - interval '60 days', now() - interval '40 days', '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000005', 500, 1000, tstzrange(now() - interval '40 days', null, '[)'),                      '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000006', 500, 900,  tstzrange(now() - interval '60 days', now() - interval '2 days', '[)'),  '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000006', 500, 1000, tstzrange(now() - interval '2 days', null, '[)'),                       '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000007', 900, 1000, tstzrange(now() - interval '60 days', now() - interval '20 days', '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000007', 700, 1000, tstzrange(now() - interval '20 days', now() - interval '2 days', '[)'),  '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000007', 500, 1000, tstzrange(now() - interval '2 days', null, '[)'),                       '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000008', 800, 1000, tstzrange(now() - interval '60 days', now() - interval '3 days', '[)'),  '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000008', 500, 1000, tstzrange(now() - interval '3 days', null, '[)'),                       '00000000-0000-7000-8000-000000000001'),
  ('c6900000-0000-7000-8000-000000000009', 500, 1000, tstzrange(now() - interval '1 day', null, '[)'),                        '00000000-0000-7000-8000-000000000001');

set local role anon;

-- prior price
select is((api.get_product('d6900000-0000-7000-8000-000000000001')->'skus'->0->>'prior_price_paise')::int, 600, 'prior: lowest price in the 30 days before the drop (older 800 row ignored)');
select is((api.get_product('d6900000-0000-7000-8000-000000000002')->'skus'->0->>'prior_price_paise')::int, 800, 'prior: single earlier price');
select is(api.get_product('d6900000-0000-7000-8000-000000000003')->'skus'->0->'prior_price_paise', 'null'::jsonb, 'prior: no history, shows nothing');
select is(api.get_product('d6900000-0000-7000-8000-000000000004')->'skus'->0->'prior_price_paise', 'null'::jsonb, 'prior: a price increase shows nothing');
select is(api.get_product('d6900000-0000-7000-8000-000000000005')->'skus'->0->'prior_price_paise', 'null'::jsonb, 'prior: current price older than 30 days shows nothing');
select is(api.get_product('d6900000-0000-7000-8000-000000000006')->'skus'->0->'prior_price_paise', 'null'::jsonb, 'prior: an MRP-only change (same selling price) shows nothing');
select is((api.get_product('d6900000-0000-7000-8000-000000000007')->'skus'->0->>'prior_price_paise')::int, 700, 'prior: three rows, lowest of those in the window');
select is((api.get_product('d6900000-0000-7000-8000-000000000008')->'skus'->0->>'prior_price_paise')::int, 800, 'prior: window is measured from the start of the current price, not from today');

-- perishable
select is((api.get_product('d6900000-0000-7000-8000-000000000001')->'skus'->0->>'perishable')::boolean, true, 'perishable: flagged SKU');
select is((api.get_product('d6900000-0000-7000-8000-000000000002')->'skus'->0->>'perishable')::boolean, false, 'perishable: unflagged SKU');

-- delivery: modes only
select is(api.get_product('d6900000-0000-7000-8000-000000000001')->'delivery', '{"self": true, "pickup": true}'::jsonb, 'delivery: SELF and PICKUP on, with an active pickup warehouse');
select is(api.get_product('d6900000-0000-7000-8000-000000000007')->'delivery', '{"self": false, "pickup": false}'::jsonb, 'delivery: PICKUP on but no active pickup warehouse -> not offered');
select is(api.get_product('d6900000-0000-7000-8000-000000000009')->'delivery', '{"self": false, "pickup": false}'::jsonb, 'delivery: no settings row -> nothing offered');
select is((select array_agg(k order by k collate "C") from jsonb_object_keys(api.get_product('d6900000-0000-7000-8000-000000000001')->'delivery') k),
          array['pickup','self'], 'delivery: keys are exactly self and pickup (no fee, address, hours or date)');
select is(position('4900' in api.get_product('d6900000-0000-7000-8000-000000000001')::text), 0, 'the SELF fee amount never appears in the response');

-- anon can still call it; tables stay closed to anon
select lives_ok($$select api.get_product_by_slug('c69-l1')$$, 'anon can read by slug');
select throws_ok($$select * from pricing.price$$, '42501', null, 'anon has no access to pricing.price');
select throws_ok($$select * from parties.seller_delivery_settings$$, '42501', null, 'anon has no access to delivery settings');
reset role;

select * from finish();
rollback;
