-- ============================================================================================================
-- DEV ONLY - never run in production.
-- Korza demo data seed (2 sellers, 3 categories, 8 products, 13 SKUs, prices, stock, listings, listing cards).
-- NOT a migration: it lives outside supabase/migrations on purpose so it can never reach production.
-- Idempotent: fixed UUIDs and `on conflict do nothing` everywhere, so re-running changes nothing that exists.
-- One transaction (a single DO block). Run as the migrating role (postgres): it inherits the module owner roles
-- and bypasses RLS, exactly like the 0008 platform-commission seed insert.
-- Demo ids are 'dede<kind>-0000-7000-8000-<12 digit n>' with kind 0001 seller, 0002 owner user, 0003 approver user,
-- 0004 warehouse, 0005 category, 0006 product, 0007 sku, 0008 listing, 0009 media.
-- Owner / approver user ids are plain uuids with NO auth user behind them (cross-schema refs are comment-only).
-- All money is bigint paise (19900 = Rs 199). GST is a placeholder project-wide: no tax rows are seeded.
-- The platform 1% commission row from 0008 is NOT touched.
-- ============================================================================================================
-- Runs as ONE statement (a single DO block), on purpose: the Supabase Dashboard SQL Editor can split a pasted script into
-- separate statements / transactions, which dropped the ON COMMIT DROP temp tables and the pg_temp helper between statements
-- (ERROR 42P01 relation "_demo_prod" does not exist). One DO block is atomic on any client: all or nothing, no begin/commit.
do $seed$
begin
perform set_config('lock_timeout', '5s', true);

-- ===== DEV GUARD: refuse to run anywhere that is not marked as the dev database =====
-- The hosted dev project carries one inert marker row (inserted by hand, once; see supabase/seed/README.md):
--   platform.config_value key 'env.name', scope 'global', value "dev". It is unapproved (approved_by null), and every
--   business read of config_value requires approved_by not null, so nothing but this guard ever sees it.
-- A database without the marker (production, staging) raises here and nothing below runs.
if not exists (
  select 1 from platform.config_value c
   where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
) then
  raise exception 'dev_demo.sql refused: this database has no env.name=dev marker (DEV ONLY seed)'
    using errcode = 'P0001';
end if;

-- helper: deterministic demo uuid (session-local, vanishes with the connection)
create or replace function pg_temp.demo_id(p_kind int, p_n int) returns uuid
language sql immutable as $$
  select ('dede' || lpad(to_hex(p_kind), 4, '0') || '-0000-7000-8000-' || lpad(p_n::text, 12, '0'))::uuid
$$;

-- ===== sellers (approved; approved_by differs from owner; Segment A with fake GSTINs) =====
-- seller 1: COD enabled; seller 2: COD disabled (both COD gate paths of place_order are testable)
insert into parties.seller
  (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status,
   approved_at, approved_by)
values
  (pg_temp.demo_id(1, 1), pg_temp.demo_id(2, 1), 'Rangoli Home Studio', 'DEMO Rangoli Home Studio',
   'demo-rangoli-home-studio', 'A', '08DEMOA0001A1Z5', '08', 'approved', 'enabled',
   '2026-12-01 00:00:00+00', pg_temp.demo_id(3, 1)),
  (pg_temp.demo_id(1, 2), pg_temp.demo_id(2, 2), 'Annapurna Pantry', 'DEMO Annapurna Pantry',
   'demo-annapurna-pantry', 'A', '29DEMOA0002A1Z5', '29', 'approved', 'disabled',
   '2026-12-01 00:00:00+00', pg_temp.demo_id(3, 1))
on conflict do nothing;

-- ===== warehouses (one per seller; geo left null) =====
insert into parties.seller_warehouse (id, seller_id, label, address, pincode, is_pickup, active)
values
  (pg_temp.demo_id(4, 1), pg_temp.demo_id(1, 1), 'Jaipur workshop',
   '{"line1":"DEMO 12 Johari Bazaar","city":"Jaipur","state":"Rajasthan"}'::jsonb, '302003', true, true),
  (pg_temp.demo_id(4, 2), pg_temp.demo_id(1, 2), 'Bengaluru kitchen',
   '{"line1":"DEMO 7 Gandhi Bazaar","city":"Bengaluru","state":"Karnataka"}'::jsonb, '560004', true, true)
on conflict do nothing;

-- ===== delivery settings: SELF mode; fees and COD limit left null ([TBD] business values) =====
insert into parties.seller_delivery_settings (seller_id, modes, self_cod_enabled)
values
  (pg_temp.demo_id(1, 1), '{SELF}', true),
  (pg_temp.demo_id(1, 2), '{SELF}', false)
on conflict do nothing;

-- ===== categories (3 active, root level; path = slug; no licence gate so no compliance data is needed) =====
insert into catalog.category (id, parent_id, slug, name, path, wave, required_licences, restricted, sort_order, active)
values
  (pg_temp.demo_id(5, 1), null, 'home-decor',     'Home decor',      'home-decor',     1, '{}', false, 1, true),
  (pg_temp.demo_id(5, 2), null, 'food-and-snacks', 'Food and snacks', 'food-and-snacks', 1, '{}', false, 2, true),
  (pg_temp.demo_id(5, 3), null, 'handicrafts',    'Handicrafts',     'handicrafts',    1, '{}', false, 3, true)
on conflict do nothing;

-- ===== product definitions (temp, dropped at commit) =====
create temp table _demo_prod (
  n int, seller_n int, cat_n int, slug text, title text, descr text, hsn text, maker boolean
) on commit drop;
insert into _demo_prod values
  (1, 1, 1, 'blue-pottery-vase',       'Hand-painted Blue Pottery Vase',
     'Jaipur blue pottery vase, hand painted by local artisans. Demo product.', '6913', true),
  (2, 1, 1, 'brass-diya-set',          'Brass Diya Set of 4',
     'Four polished brass diyas for festive evenings. Demo product.', '7418', false),
  (3, 1, 3, 'block-print-cushion',     'Block Print Cotton Cushion Cover',
     'Hand block printed cotton cushion cover, 16 inch. Demo product.', '6304', true),
  (4, 1, 3, 'sheesham-wood-elephant',  'Hand-carved Sheesham Wood Elephant',
     'One-of-a-kind elephant carved from sheesham wood. Demo product.', '4420', true),
  (5, 2, 2, 'homemade-mango-pickle',   'Homemade Mango Pickle',
     'Sun-cured mango pickle made in small batches. Demo product.', '2001', false),
  (6, 2, 2, 'besan-ladoo-box',         'Besan Ladoo Box 400 g',
     'Ghee besan ladoo, freshly made. Demo product.', '2106', false),
  (7, 2, 2, 'masala-makhana',          'Roasted Masala Makhana 100 g',
     'Light roasted fox nuts in three flavours. Demo product.', '2008', false),
  (8, 2, 3, 'jute-shopping-bag',       'Natural Jute Shopping Bag',
     'Sturdy hand-stitched jute bag with cotton handles. Demo product.', '4602', false);

-- ===== sku definitions (temp). received = units receipted; on_hand = current (differs => an adjust_out movement) =====
create temp table _demo_sku (
  n int, prod_n int, seller_sku text, variant jsonb, stock_type text, weight_g int, dims_mm int[],
  flags text[], mrp bigint, sell bigint, received int, on_hand int
) on commit drop;
insert into _demo_sku values
  ( 1, 1, 'DEMO-VASE-S',          '{"size":"Small"}',        'ready',         450, '{120,120,200}', '{fragile}',    59900,  49900,  25,  25),
  ( 2, 1, 'DEMO-VASE-L',          '{"size":"Large"}',        'ready',         900, '{180,180,300}', '{fragile}',    99900,  89900,  10,  10),
  ( 3, 2, 'DEMO-DIYA-4',          '{"pack":"Set of 4"}',     'ready',         600, '{150,150,60}',  '{}',           79900,  69900, 120, 120),
  ( 4, 3, 'DEMO-CUSHION-INDIGO',  '{"colour":"Indigo"}',     'ready',         250, '{400,400,60}',  '{}',           49900,  39900,  30,  30),
  ( 5, 3, 'DEMO-CUSHION-RUST',    '{"colour":"Rust"}',       'ready',         250, '{400,400,60}',  '{}',           49900,  39900,  10,   3),
  ( 6, 4, 'DEMO-ELEPHANT-1',      '{}',                      'one_of_a_kind',1200, '{200,100,180}', '{fragile}',   149900, 129900,   1,   1),
  ( 7, 5, 'DEMO-PICKLE-250',      '{"size":"250 g"}',        'ready',         350, '{80,80,110}',   '{fragile}',    19900,  17900,  40,  40),
  ( 8, 5, 'DEMO-PICKLE-500',      '{"size":"500 g"}',        'ready',         600, '{100,100,140}', '{fragile}',    34900,  31900,  12,   4),
  ( 9, 6, 'DEMO-LADOO-400',       '{"size":"400 g"}',        'ready',         500, '{150,150,80}',  '{perishable}', 29900,  27900,  15,   0),
  (10, 7, 'DEMO-MAKHANA-CLASSIC', '{"flavour":"Classic"}',   'ready',         120, '{200,100,250}', '{}',           14900,  12900,  60,  60),
  (11, 7, 'DEMO-MAKHANA-PERIPERI','{"flavour":"Peri Peri"}', 'ready',         120, '{200,100,250}', '{}',           14900,  12900,  45,  45),
  (12, 7, 'DEMO-MAKHANA-CHEESY',  '{"flavour":"Cheesy"}',    'ready',         120, '{200,100,250}', '{}',           14900,  12900,  10,   2),
  (13, 8, 'DEMO-JUTEBAG',         '{"colour":"Natural"}',    'ready',         300, '{400,350,100}', '{}',           24900,  19900,  80,  80);

-- ===== products (published) =====
insert into catalog.product (id, seller_id, category_id, title, description, hsn_code, is_maker_made, status)
select pg_temp.demo_id(6, p.n), pg_temp.demo_id(1, p.seller_n), pg_temp.demo_id(5, p.cat_n),
       p.title, p.descr, p.hsn, p.maker, 'published'
  from _demo_prod p
on conflict do nothing;

-- ===== skus =====
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, weight_g, dims_mm, handling_flags, mrp_paise, active)
select pg_temp.demo_id(7, k.n), pg_temp.demo_id(6, k.prod_n), k.seller_sku, k.variant, k.stock_type, k.weight_g,
       k.dims_mm, k.flags, k.mrp, true
  from _demo_sku k
on conflict do nothing;

-- ===== listings (live) =====
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
select pg_temp.demo_id(8, p.n), pg_temp.demo_id(6, p.n), pg_temp.demo_id(1, p.seller_n), 'demo-' || p.slug, 'live',
       '2026-12-01 00:00:00+00'
  from _demo_prod p
on conflict do nothing;

-- ===== media: one placeholder image per product (no storage object behind the path) =====
insert into catalog.media (id, owner_type, owner_id, kind, storage_path, alt_text, position, width, height, status)
select pg_temp.demo_id(9, p.n), 'product', pg_temp.demo_id(6, p.n), 'image', '/demo/' || p.slug || '.jpg',
       p.title, 0, 800, 800, 'ready'
  from _demo_prod p
on conflict do nothing;

-- ===== prices: current effective row per SKU, lower-bounded and open-ended '[)' =====
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select pg_temp.demo_id(7, k.n), k.sell, k.mrp, tstzrange('2026-01-01 00:00:00+00', null, '[)'),
       pg_temp.demo_id(2, p.seller_n)
  from _demo_sku k join _demo_prod p on p.n = k.prod_n
on conflict do nothing;   -- the gist exclusion on (sku_id, valid) also makes a re-run a no-op

-- ===== stock: direct insert (reserved 0), the matching 'receive' / 'adjust_out' movements keep on_hand == sum(delta) =====
insert into inventory.stock (sku_id, location_id, seller_id, on_hand, reserved, low_stock_threshold)
select pg_temp.demo_id(7, k.n), pg_temp.demo_id(4, p.seller_n), pg_temp.demo_id(1, p.seller_n), k.on_hand, 0, 5
  from _demo_sku k join _demo_prod p on p.n = k.prod_n
on conflict do nothing;

insert into inventory.stock_movement (sku_id, location_id, delta, reason, ref_type, ref_id, actor_id)
select pg_temp.demo_id(7, k.n), pg_temp.demo_id(4, p.seller_n), k.received, 'receive', 'demo_seed',
       pg_temp.demo_id(7, k.n), pg_temp.demo_id(2, p.seller_n)
  from _demo_sku k join _demo_prod p on p.n = k.prod_n
 where not exists (select 1 from inventory.stock_movement m
                    where m.ref_type = 'demo_seed' and m.ref_id = pg_temp.demo_id(7, k.n) and m.reason = 'receive');

insert into inventory.stock_movement (sku_id, location_id, delta, reason, ref_type, ref_id, actor_id)
select pg_temp.demo_id(7, k.n), pg_temp.demo_id(4, p.seller_n), k.on_hand - k.received, 'adjust_out', 'demo_seed',
       pg_temp.demo_id(7, k.n), pg_temp.demo_id(2, p.seller_n)
  from _demo_sku k join _demo_prod p on p.n = k.prod_n
 where k.on_hand <> k.received
   and not exists (select 1 from inventory.stock_movement m
                    where m.ref_type = 'demo_seed' and m.ref_id = pg_temp.demo_id(7, k.n) and m.reason = 'adjust_out');

-- ===== listing_card read model (the outbox projector is not built yet, so the seed fills it directly) =====
-- Card price = cheapest SKU of the product (with that SKU's MRP); in_stock = any SKU with on_hand > 0.
insert into catalog.listing_card
  (listing_id, seller_id, slug, title, category_id, price_paise, mrp_paise, stock_type, in_stock, lead_time_days,
   promise_days, delivery_modes, rating_avg, rating_count, image_path, updated_at)
select pg_temp.demo_id(8, p.n), pg_temp.demo_id(1, p.seller_n), 'demo-' || p.slug, p.title, pg_temp.demo_id(5, p.cat_n),
       cheapest.sell, cheapest.mrp, cheapest.stock_type, agg.in_stock, null::int, null::int, '{SELF}'::text[], null::numeric, 0,
       '/demo/' || p.slug || '.jpg', '2026-12-01 00:00:00+00'
  from _demo_prod p
  join lateral (select k.sell, k.mrp, k.stock_type from _demo_sku k where k.prod_n = p.n
                 order by k.sell, k.n limit 1) cheapest on true
  join lateral (select bool_or(k.on_hand > 0) as in_stock from _demo_sku k where k.prod_n = p.n) agg on true
on conflict do nothing;

-- ===== dev seller logins (DEV ONLY) =====
-- Links the sandbox test phone numbers to the demo sellers as 'seller_owner', so the seller app (5174) lets them in:
--   9999900001 -> Rangoli Home Studio (COD enabled)      9999900002 -> Annapurna Pantry (COD disabled)
-- A number is linked only if its auth user already exists: sign in once at the storefront/seller login (OTP 123456),
-- then re-run this seed. Idempotent.
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by, mfa_enrolled)
select gen_random_uuid(), u.id, 'seller', pg_temp.demo_id(1, t.seller_n),
       '00000000-0000-7000-9000-000000000002'::uuid, 'active', '00000000-0000-7000-8000-000000000001'::uuid, false
  from (values ('919999900001', 1), ('919999900002', 2)) as t(phone, seller_n)
  join auth.users u on u.phone = t.phone
 where not exists (
   select 1 from identity.staff_membership m
    where m.user_id = u.id and m.seller_id = pg_temp.demo_id(1, t.seller_n) and m.status in ('invited', 'active'));

-- ===== dev admin login (DEV ONLY) =====
-- Links sandbox test phone 9999900003 to the platform role 'ops_admin' (permissions seeded in 0005: orders.view,
-- orders.override_status, sellers.kyc.review, sellers.suspend, delivery.exceptions, delivery.mode_override, fraud.review),
-- so the admin app (5175) lets it in and the orders view opens. Same rule as the seller logins: linked only if its auth
-- user already exists (sign in once at the admin login with OTP 123456, then re-run this seed). Idempotent.
-- The account still enrols its own TOTP factor on first sign-in (admin 2FA); the seed never pre-enrols one.
-- Supabase Auth needs an email on the account to build the TOTP QR code (a phone-only user gets HTTP 500 "Error
-- generating QR Code"), so the seed gives it a dev email. Not used for login (phone OTP + TOTP); only the TOTP label.
-- Idempotent: only fills an empty email, and never takes an address another user already has.
update auth.users u
   set email = 'admin-test@korza.dev',
       email_confirmed_at = coalesce(u.email_confirmed_at, now()),
       updated_at = now()
 where u.phone = '919999900003'
   and u.email is null
   and not exists (select 1 from auth.users o where o.email = 'admin-test@korza.dev');

insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by, mfa_enrolled)
select gen_random_uuid(), u.id, 'platform', null,
       '00000000-0000-7000-9000-000000000006'::uuid, 'active', '00000000-0000-7000-8000-000000000001'::uuid, false
  from auth.users u
 where u.phone = '919999900003'
   and not exists (
     select 1 from identity.staff_membership m
      where m.user_id = u.id and m.role_id = '00000000-0000-7000-9000-000000000006'::uuid
        and m.seller_id is null and m.status in ('invited', 'active'));

end
$seed$;
