-- ============================================================================================================
-- DEV ONLY - never run in production. Needs dev_demo.sql first (seller 1, its warehouse, category 1).
-- One extra demo product with customisation fields (migration 0081), for the customisation e2e spec:
--   "Personalised Name Plate" (slug demo-personalised-name-plate), Rangoli Home Studio, Rs 799, 40 in stock.
--   engraving  text, required, up to 12 characters, +Rs 50
--   finish     choose one, optional: Matte (no extra), Gold polish (+Rs 100)
-- Kept out of dev_demo.sql on purpose: a required field on a shared demo product would break the other e2e specs.
-- Idempotent (fixed ids, on conflict do nothing). One DO block, same dev guard as dev_demo.sql.
-- Ids: product dede0006-...-000000000009, sku dede0007-...-000000000014, listing dede0008-...-000000000009.
-- ============================================================================================================
do $seed$
begin
perform set_config('lock_timeout', '5s', true);
if not exists (
  select 1 from platform.config_value c
   where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
) then
  raise exception 'dev_demo_customised.sql refused: this database has no env.name=dev marker (DEV ONLY seed)'
    using errcode = 'P0001';
end if;
if not exists (select 1 from parties.seller where id = 'dede0001-0000-7000-8000-000000000001') then
  raise exception 'run dev_demo.sql first' using errcode = 'P0001';
end if;

insert into catalog.product (id, seller_id, category_id, title, description, hsn_code, is_maker_made, status) values
  ('dede0006-0000-7000-8000-000000000009', 'dede0001-0000-7000-8000-000000000001', 'dede0005-0000-7000-8000-000000000001',
   'Personalised Name Plate', 'Brass name plate with your name engraved. Made for you, so it is paid online and not returnable for a change of mind. Demo product.',
   '8310', true, 'published')
on conflict do nothing;
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, weight_g, dims_mm, handling_flags, mrp_paise, active) values
  ('dede0007-0000-7000-8000-000000000014', 'dede0006-0000-7000-8000-000000000009', 'DEMO-NAMEPLATE', '{}'::jsonb, 'ready', 300,
   null, '{}'::text[], 99900, true)
on conflict do nothing;
insert into catalog.customisation_field (id, product_id, code, label, type, required, options, max_len, price_delta_paise) values
  ('dede000a-0000-7000-8000-000000000001', 'dede0006-0000-7000-8000-000000000009', 'engraving', 'Name to engrave', 'text', true, null, 12, 5000),
  ('dede000a-0000-7000-8000-000000000002', 'dede0006-0000-7000-8000-000000000009', 'finish', 'Finish', 'choice', false,
   '[{"value":"Matte","label":"Matte","price_delta_paise":0},{"value":"Gold polish","label":"Gold polish","price_delta_paise":10000}]'::jsonb, null, 0)
on conflict do nothing;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at) values
  ('dede0008-0000-7000-8000-000000000009', 'dede0006-0000-7000-8000-000000000009', 'dede0001-0000-7000-8000-000000000001',
   'demo-personalised-name-plate', 'live', '2026-12-01 00:00:00+00')
on conflict do nothing;
insert into catalog.media (id, owner_type, owner_id, kind, storage_path, alt_text, position, width, height, status) values
  ('dede0009-0000-7000-8000-000000000009', 'product', 'dede0006-0000-7000-8000-000000000009', 'image', '/demo/personalised-name-plate.jpg',
   'Personalised Name Plate', 0, 800, 800, 'ready')
on conflict do nothing;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('dede0007-0000-7000-8000-000000000014', 79900, 99900, tstzrange('2026-01-01 00:00:00+00', null, '[)'), 'dede0002-0000-7000-8000-000000000001')
on conflict do nothing;
insert into inventory.stock (sku_id, location_id, seller_id, on_hand, reserved, low_stock_threshold) values
  ('dede0007-0000-7000-8000-000000000014', 'dede0004-0000-7000-8000-000000000001', 'dede0001-0000-7000-8000-000000000001', 40, 0, 5)
on conflict do nothing;
insert into inventory.stock_movement (sku_id, location_id, delta, reason, ref_type, ref_id, actor_id)
select 'dede0007-0000-7000-8000-000000000014', 'dede0004-0000-7000-8000-000000000001', 40, 'receive', 'demo_seed',
       'dede0007-0000-7000-8000-000000000014', 'dede0002-0000-7000-8000-000000000001'
 where not exists (select 1 from inventory.stock_movement m
                    where m.ref_type = 'demo_seed' and m.ref_id = 'dede0007-0000-7000-8000-000000000014' and m.reason = 'receive');
insert into catalog.listing_card
  (listing_id, seller_id, slug, title, category_id, price_paise, mrp_paise, stock_type, in_stock, lead_time_days,
   promise_days, delivery_modes, rating_avg, rating_count, image_path, updated_at) values
  ('dede0008-0000-7000-8000-000000000009', 'dede0001-0000-7000-8000-000000000001', 'demo-personalised-name-plate',
   'Personalised Name Plate', 'dede0005-0000-7000-8000-000000000001', 79900, 99900, 'ready', true, null, null, '{SELF}'::text[], null, 0,
   '/demo/personalised-name-plate.jpg', '2026-12-01 00:00:00+00')
on conflict do nothing;
end
$seed$;
