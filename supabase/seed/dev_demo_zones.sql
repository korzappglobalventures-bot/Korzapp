-- ============================================================================================================
-- DEV ONLY - never run in production. Needs dev_demo.sql first (category 1, seller 3 approver user).
-- One extra demo shop with a delivery zone, for the checkout-zones e2e spec (migration 0109):
--   "Zone Test Studio" (n = 21), segment A, COD on, modes SELF + PICKUP, ONE active zone [302001], cut-off 17:00,
--   two slots (Morning 10:00-12:00, Evening 17:30-19:30), one product "Zone Test Lamp" (slug demo-zone-test-lamp, Rs 499, 40 in stock).
--   A customer in 302001 is offered SELF (with slots) or PICKUP; a customer in 110001 is offered PICKUP only.
-- A separate shop on purpose: giving demo sellers 1 and 2 a zone would change what the other e2e specs can order.
-- Idempotent (fixed ids, on conflict do nothing). One DO block, same dev guard as dev_demo.sql.
-- Ids: seller/warehouse/product/sku/listing/media dede000k-0000-7000-8000-000000000021 (k = 1,4,6,7,8,9), owner user dede0002-...-21.
-- ============================================================================================================
do $seed$
begin
perform set_config('lock_timeout', '5s', true);
if not exists (
  select 1 from platform.config_value c
   where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
) then
  raise exception 'dev_demo_zones.sql refused: this database has no env.name=dev marker (DEV ONLY seed)'
    using errcode = 'P0001';
end if;
if not exists (select 1 from parties.seller where id = 'dede0001-0000-7000-8000-000000000001') then
  raise exception 'run dev_demo.sql first' using errcode = 'P0001';
end if;

insert into parties.seller
  (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values
  ('dede0001-0000-7000-8000-000000000021', 'dede0002-0000-7000-8000-000000000021', 'Zone Test Studio', 'DEMO Zone Test Studio',
   'demo-zone-test-studio', 'A', '08DEMOA0021A1Z5', '08', 'approved', 'enabled', '2026-12-01 00:00:00+00', 'dede0003-0000-7000-8000-000000000001')
on conflict do nothing;
insert into parties.seller_warehouse (id, seller_id, label, address, pincode, is_pickup, active) values
  ('dede0004-0000-7000-8000-000000000021', 'dede0001-0000-7000-8000-000000000021', 'Jaipur studio',
   '{"line1":"DEMO 3 MI Road","city":"Jaipur","state":"Rajasthan"}'::jsonb, '302001', true, true)
on conflict do nothing;
insert into parties.seller_delivery_settings (seller_id, modes, self_cod_enabled, self_fee_paise, cutoff_time, slots, version) values
  ('dede0001-0000-7000-8000-000000000021', '{SELF,PICKUP}', true, 0, '17:00',
   '[{"label":"Morning","from":"10:00","to":"12:00"},{"label":"Evening","from":"17:30","to":"19:30"}]'::jsonb, 1)
on conflict do nothing;
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, fee_paise, active) values
  ('dede0010-0000-7000-8000-000000000021', 'dede0001-0000-7000-8000-000000000021', 'Central Jaipur', '{302001}', 0, true)
on conflict do nothing;

insert into catalog.product (id, seller_id, category_id, title, description, hsn_code, is_maker_made, status) values
  ('dede0006-0000-7000-8000-000000000021', 'dede0001-0000-7000-8000-000000000021', 'dede0005-0000-7000-8000-000000000001',
   'Zone Test Lamp', 'Brass table lamp from a shop that delivers to one zone only. Demo product for the delivery-zone checkout.',
   '9405', true, 'published')
on conflict do nothing;
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, weight_g, dims_mm, handling_flags, mrp_paise, active) values
  ('dede0007-0000-7000-8000-000000000021', 'dede0006-0000-7000-8000-000000000021', 'DEMO-ZONELAMP', '{}'::jsonb, 'ready', 800,
   null, '{}'::text[], 59900, true)
on conflict do nothing;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at) values
  ('dede0008-0000-7000-8000-000000000021', 'dede0006-0000-7000-8000-000000000021', 'dede0001-0000-7000-8000-000000000021',
   'demo-zone-test-lamp', 'live', '2026-12-01 00:00:00+00')
on conflict do nothing;
insert into catalog.media (id, owner_type, owner_id, kind, storage_path, alt_text, position, width, height, status) values
  ('dede0009-0000-7000-8000-000000000021', 'product', 'dede0006-0000-7000-8000-000000000021', 'image', '/demo/zone-test-lamp.jpg',
   'Zone Test Lamp', 0, 800, 800, 'ready')
on conflict do nothing;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('dede0007-0000-7000-8000-000000000021', 49900, 59900, tstzrange('2026-01-01 00:00:00+00', null, '[)'), 'dede0002-0000-7000-8000-000000000021')
on conflict do nothing;
insert into inventory.stock (sku_id, location_id, seller_id, on_hand, reserved, low_stock_threshold) values
  ('dede0007-0000-7000-8000-000000000021', 'dede0004-0000-7000-8000-000000000021', 'dede0001-0000-7000-8000-000000000021', 40, 0, 5)
on conflict do nothing;
insert into inventory.stock_movement (sku_id, location_id, delta, reason, ref_type, ref_id, actor_id)
select 'dede0007-0000-7000-8000-000000000021', 'dede0004-0000-7000-8000-000000000021', 40, 'receive', 'demo_seed',
       'dede0007-0000-7000-8000-000000000021', 'dede0002-0000-7000-8000-000000000021'
 where not exists (select 1 from inventory.stock_movement m
                    where m.ref_type = 'demo_seed' and m.ref_id = 'dede0007-0000-7000-8000-000000000021' and m.reason = 'receive');
insert into catalog.listing_card
  (listing_id, seller_id, slug, title, category_id, price_paise, mrp_paise, stock_type, in_stock, lead_time_days,
   promise_days, delivery_modes, rating_avg, rating_count, image_path, updated_at) values
  ('dede0008-0000-7000-8000-000000000021', 'dede0001-0000-7000-8000-000000000021', 'demo-zone-test-lamp',
   'Zone Test Lamp', 'dede0005-0000-7000-8000-000000000001', 49900, 59900, 'ready', true, null, null, '{SELF,PICKUP}'::text[], null, 0,
   '/demo/zone-test-lamp.jpg', '2026-12-01 00:00:00+00')
on conflict do nothing;
end
$seed$;
