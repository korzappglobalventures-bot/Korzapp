-- ============================================================================================================
-- DEV ONLY - never run in production. Needs dev_demo.sql first (the approver user) and the dev category tree
-- (supabase/seed/dev_catalog_categories.sql: bakery-cakes under food-and-snacks, womens-clothing and mens-clothing under fashion).
-- One more demo shop, "Bake and Wear Demo" (n = 22), with three products so the diet and gender filters (0283, 0285) have more than one choice:
--   Egg Sponge Cake 500 g        category bakery-cakes (diet comes from its parent food-and-snacks)    diet "Contains egg"
--   Cotton Kurti, Women's        category womens-clothing                                             gender "Women", material "Cotton"
--   Cotton Shirt, Men's          category mens-clothing                                               gender "Men", material "Cotton"
-- A separate shop on purpose (like Zone Test Studio): adding products to demo shops 1 and 2 would change what the other e2e specs count.
-- SELF and PICKUP, no delivery zone (so it delivers anywhere), ready stock 25 each, no photo (the card shows its plain placeholder).
-- Idempotent (fixed ids, on conflict do nothing). One DO block, same dev guard as dev_demo.sql.
-- Ids: seller/warehouse dede000k-0000-7000-8000-000000000022 (k = 1, 4); products/skus/listings ...0000000000{22,23,24} (k = 6, 7, 8).
-- ============================================================================================================
do $seed$
declare
  r record;
  v_seller constant uuid := 'dede0001-0000-7000-8000-000000000022';
  v_wh     constant uuid := 'dede0004-0000-7000-8000-000000000022';
  v_owner  constant uuid := 'dede0002-0000-7000-8000-000000000022';
  v_cat    uuid;
begin
perform set_config('lock_timeout', '5s', true);
if not exists (
  select 1 from platform.config_value c
   where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
) then
  raise exception 'dev_demo_bake_wear.sql refused: this database has no env.name=dev marker (DEV ONLY seed)'
    using errcode = 'P0001';
end if;
if not exists (select 1 from parties.seller where id = 'dede0001-0000-7000-8000-000000000001') then
  raise exception 'run dev_demo.sql first' using errcode = 'P0001';
end if;
if (select count(*) from catalog.category where slug in ('bakery-cakes', 'womens-clothing', 'mens-clothing') and active) <> 3 then
  raise exception 'run dev_catalog_categories.sql first (bakery-cakes, womens-clothing, mens-clothing)' using errcode = 'P0001';
end if;

insert into parties.seller
  (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values
  (v_seller, v_owner, 'Bake and Wear Demo', 'DEMO Bake and Wear Demo', 'demo-bake-and-wear', 'A', '08DEMOA0022A1Z5', '08', 'approved', 'enabled',
   '2026-12-01 00:00:00+00', 'dede0003-0000-7000-8000-000000000001')
on conflict do nothing;
insert into parties.seller_warehouse (id, seller_id, label, address, pincode, is_pickup, active) values
  (v_wh, v_seller, 'Kota kitchen and shop', '{"line1":"DEMO 5 Gumanpura","city":"Kota","state":"Rajasthan"}'::jsonb, '324007', true, true)
on conflict do nothing;
insert into parties.seller_delivery_settings (seller_id, modes, self_cod_enabled, self_fee_paise, version) values
  (v_seller, '{SELF,PICKUP}', true, 0, 1)
on conflict do nothing;

for r in
  select * from (values
    (22, 'Egg Sponge Cake 500 g', 'Soft egg sponge cake, baked fresh to order. Demo product for the diet filter.', 'bakery-cakes', '1905',
        '{"diet":"Contains egg"}'::jsonb, 500, 45000, 39900),
    (23, 'Cotton Kurti, Women''s', 'Straight cotton kurti in plain colours. Demo product for the gender filter.', 'womens-clothing', '6104',
        '{"gender":"Women","material":"Cotton"}'::jsonb, 350, 129900, 99900),
    (24, 'Cotton Shirt, Men''s', 'Half-sleeve cotton shirt. Demo product for the gender filter.', 'mens-clothing', '6205',
        '{"gender":"Men","material":"Cotton"}'::jsonb, 300, 149900, 119900)
  ) t(n, title, descr, cat_slug, hsn, attrs, weight_g, mrp, sell)
loop
  select id into v_cat from catalog.category where slug = r.cat_slug;
  insert into catalog.product (id, seller_id, category_id, title, description, hsn_code, attributes, is_maker_made, status) values
    (('dede0006-0000-7000-8000-0000000000' || r.n)::uuid, v_seller, v_cat, r.title, r.descr, r.hsn, r.attrs, false, 'published')
  on conflict do nothing;
  insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, weight_g, dims_mm, handling_flags, mrp_paise, active) values
    (('dede0007-0000-7000-8000-0000000000' || r.n)::uuid, ('dede0006-0000-7000-8000-0000000000' || r.n)::uuid, 'DEMO-BW-' || r.n, '{}'::jsonb,
     'ready', r.weight_g, null, '{}'::text[], r.mrp, true)
  on conflict do nothing;
  insert into catalog.listing (id, product_id, seller_id, slug, status, published_at) values
    (('dede0008-0000-7000-8000-0000000000' || r.n)::uuid, ('dede0006-0000-7000-8000-0000000000' || r.n)::uuid, v_seller,
     'demo-bw-' || r.n || '-' || regexp_replace(lower(r.title), '[^a-z0-9]+', '-', 'g'), 'live', '2026-12-01 00:00:00+00')
  on conflict do nothing;
  insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
    (('dede0007-0000-7000-8000-0000000000' || r.n)::uuid, r.sell, r.mrp, tstzrange('2026-01-01 00:00:00+00', null, '[)'), v_owner)
  on conflict do nothing;
  insert into inventory.stock (sku_id, location_id, seller_id, on_hand, reserved, low_stock_threshold) values
    (('dede0007-0000-7000-8000-0000000000' || r.n)::uuid, v_wh, v_seller, 25, 0, 5)
  on conflict do nothing;
  insert into inventory.stock_movement (sku_id, location_id, delta, reason, ref_type, ref_id, actor_id)
  select ('dede0007-0000-7000-8000-0000000000' || r.n)::uuid, v_wh, 25, 'receive', 'demo_seed', ('dede0007-0000-7000-8000-0000000000' || r.n)::uuid, v_owner
   where not exists (select 1 from inventory.stock_movement m
                      where m.ref_type = 'demo_seed' and m.ref_id = ('dede0007-0000-7000-8000-0000000000' || r.n)::uuid and m.reason = 'receive');
  insert into catalog.listing_card
    (listing_id, seller_id, slug, title, category_id, price_paise, mrp_paise, stock_type, in_stock, lead_time_days,
     promise_days, delivery_modes, rating_avg, rating_count, image_path, updated_at) values
    (('dede0008-0000-7000-8000-0000000000' || r.n)::uuid, v_seller,
     'demo-bw-' || r.n || '-' || regexp_replace(lower(r.title), '[^a-z0-9]+', '-', 'g'), r.title, v_cat, r.sell, r.mrp, 'ready', true, null, null,
     '{SELF,PICKUP}'::text[], null, 0, null, '2026-12-01 00:00:00+00')
  on conflict do nothing;
end loop;
end
$seed$;
