-- pgTAP: catalog schema, constraints, RLS and ownership (migration 0007).
-- docs/DBSCHEMA.md section 7 and section 4.5 (effective-dated hsn_rate); RLS rules in docs/RULES.md section 6.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure ----------
select has_schema('catalog', 'schema catalog exists');
select has_table('catalog', t, 'catalog.' || t || ' exists')
  from unnest(array['category','attribute','brand','product','sku','customisation_field','listing','media','hsn_rate','listing_card']) as t;

select ok(c.relrowsecurity, c.oid::regclass::text || ' has row level security enabled')
  from pg_class c
 where c.oid in ('catalog.category'::regclass, 'catalog.attribute'::regclass, 'catalog.brand'::regclass,
                 'catalog.product'::regclass, 'catalog.sku'::regclass, 'catalog.customisation_field'::regclass,
                 'catalog.listing'::regclass, 'catalog.media'::regclass, 'catalog.hsn_rate'::regclass,
                 'catalog.listing_card'::regclass);

select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'catalog' and c.relkind in ('r','p') and not c.relrowsecurity),
          0, 'no catalog table is missing row level security');

-- ---------- ownership ----------
select is((select nspowner::regrole::text from pg_namespace where nspname = 'catalog'), 'r_catalog', 'schema catalog is owned by r_catalog');
select is((select tableowner::text from pg_tables where schemaname = 'catalog' and tablename = t), 'r_catalog',
          'catalog.' || t || ' is owned by r_catalog')
  from unnest(array['category','attribute','brand','product','sku','customisation_field','listing','media','hsn_rate','listing_card']) as t;

-- ---------- policies: exactly what the spec defines ----------
select policies_are('catalog', 'category',     array['public_read']::name[], 'category: public read only');
select policies_are('catalog', 'attribute',    array['public_read']::name[], 'attribute: public read only');
select policies_are('catalog', 'brand',        array['public_read']::name[], 'brand: public read only');
select policies_are('catalog', 'listing_card', array['public_read']::name[], 'listing_card: public read only');
select policies_are('catalog', 'product',      array['seller_reads_own']::name[], 'product: seller reads own only');
select policies_are('catalog', 'listing',      array['seller_reads_own']::name[], 'listing: seller reads own only');
select policies_are('catalog', 'sku',                 array[]::name[], 'sku: deny all (no policy)');
select policies_are('catalog', 'customisation_field', array[]::name[], 'customisation_field: deny all (no policy)');
select policies_are('catalog', 'media',               array[]::name[], 'media: deny all (no policy)');
select policies_are('catalog', 'hsn_rate',            array[]::name[], 'hsn_rate: deny all (no policy)');
select is((select count(*)::int from pg_policies where schemaname = 'catalog' and cmd <> 'SELECT'),
          0, 'no catalog policy allows INSERT/UPDATE/DELETE: writes go through RPCs');

-- ---------- structural invariants ----------
select is((select count(*)::int from pg_constraint where conrelid = 'catalog.hsn_rate'::regclass and contype = 'x'),
          1, 'hsn_rate has the exclusion constraint on (hsn_code, valid)');
select is((select count(*)::int from pg_constraint c join pg_class t on t.oid = c.conrelid join pg_namespace n on n.oid = t.relnamespace
            where n.nspname = 'catalog' and c.contype = 'f' and c.confrelid not in (select oid from pg_class where relnamespace = 'catalog'::regnamespace)),
          0, 'no catalog foreign key points outside the catalog schema');
select is((select c.confdeltype::text from pg_constraint c where c.conrelid = 'catalog.sku'::regclass and c.contype = 'f'),
          'r', 'catalog FKs are ON DELETE RESTRICT');

-- ---------- fixtures (as the migrating role, which bypasses RLS) ----------
insert into catalog.category (id, slug, name, path, active) values
  ('c0000000-0000-7000-8000-000000000001', 'handmade',  'Handmade',  'handmade', true),
  ('c0000000-0000-7000-8000-000000000002', 'retired',   'Retired',   'retired',  false);
insert into catalog.attribute (id, category_id, code, label, type)
  values ('a7000000-0000-7000-8000-000000000001', 'c0000000-0000-7000-8000-000000000001', 'colour', 'Colour', 'text');
insert into catalog.brand (id, name) values ('b0000000-0000-7000-8000-000000000001', 'Korza Crafts');

-- seller SA (user UA) and seller SB (user UB)
insert into catalog.product (id, seller_id, category_id, title, hsn_code) values
  ('d0000000-0000-7000-8000-00000000000a', '5a000000-0000-7000-8000-00000000000a', 'c0000000-0000-7000-8000-000000000001', 'A draft lamp', '9405'),
  ('d0000000-0000-7000-8000-00000000000b', '5b000000-0000-7000-8000-00000000000b', 'c0000000-0000-7000-8000-000000000001', 'B draft vase', '6913');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('e0000000-0000-7000-8000-00000000000a', 'd0000000-0000-7000-8000-00000000000a', 'LAMP-1', 'ready', 49900);
insert into catalog.customisation_field (id, product_id, code, label, type)
  values ('f0000000-0000-7000-8000-00000000000a', 'd0000000-0000-7000-8000-00000000000a', 'engraving', 'Engraving', 'text');
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('10000000-0000-7000-8000-00000000000a', 'd0000000-0000-7000-8000-00000000000a', '5a000000-0000-7000-8000-00000000000a', 'a-draft-lamp', 'draft'),
  ('10000000-0000-7000-8000-00000000000b', 'd0000000-0000-7000-8000-00000000000b', '5b000000-0000-7000-8000-00000000000b', 'b-draft-vase', 'draft');
insert into catalog.media (id, owner_type, owner_id, kind, storage_path)
  values ('20000000-0000-7000-8000-00000000000a', 'product', 'd0000000-0000-7000-8000-00000000000a', 'image', 'products/a/1.jpg');
insert into catalog.listing_card (listing_id, seller_id, slug, title, category_id, price_paise, mrp_paise, stock_type, in_stock, delivery_modes, updated_at)
  values ('10000000-0000-7000-8000-00000000000c', '5a000000-0000-7000-8000-00000000000a', 'a-live-lamp', 'A live lamp',
          'c0000000-0000-7000-8000-000000000001', 39900, 49900, 'ready', true, array['platform'], now());
insert into catalog.hsn_rate (hsn_code, rate_bps, valid, created_by, approved_by)
  values ('9405', 1800, tstzrange('2025-04-01', '2026-04-01'), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002');

-- user UA owns seller SA, user UB owns seller SB
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'a0000000-0000-7000-8000-0000000000a1'::uuid, id, '5a000000-0000-7000-8000-00000000000a'::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'seller_owner';
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'b0000000-0000-7000-8000-0000000000b1'::uuid, id, '5b000000-0000-7000-8000-00000000000b'::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'seller_owner';

-- ---------- constraints: category / attribute / brand ----------
select throws_ok($$insert into catalog.category (id, slug, name, wave) values (gen_random_uuid(), 'w4', 'W4', 4)$$,
  '23514', null, 'category wave must be 1..3');
select throws_ok($$insert into catalog.category (id, slug, name) values (gen_random_uuid(), 'handmade', 'Dup')$$,
  '23505', null, 'category slug is unique');
select throws_ok($$insert into catalog.category (id, parent_id, slug, name) values (gen_random_uuid(), gen_random_uuid(), 'orphan', 'Orphan')$$,
  '23503', null, 'category parent must exist');
select lives_ok($$insert into catalog.category (id, parent_id, slug, name, path)
  values (gen_random_uuid(), 'c0000000-0000-7000-8000-000000000001', 'lamps', 'Lamps', 'handmade/lamps')$$,
  'a child category can be created');
select throws_ok($$insert into catalog.attribute (id, category_id, code, label, type)
  values (gen_random_uuid(), 'c0000000-0000-7000-8000-000000000001', 'size', 'Size', 'blob')$$,
  '23514', null, 'attribute type is restricted');
select throws_ok($$insert into catalog.attribute (id, category_id, code, label, type)
  values (gen_random_uuid(), 'c0000000-0000-7000-8000-000000000001', 'colour', 'Colour 2', 'text')$$,
  '23505', null, 'attribute code is unique per category');
select throws_ok($$insert into catalog.brand (id, name) values (gen_random_uuid(), 'Korza Crafts')$$,
  '23505', null, 'brand name is unique');

-- ---------- constraints: product ----------
select throws_ok($$insert into catalog.product (id, seller_id, category_id, title, hsn_code)
  values (gen_random_uuid(), '5a000000-0000-7000-8000-00000000000a', 'c0000000-0000-7000-8000-000000000001', 'ab', '9405')$$,
  '23514', null, 'product title must be at least 3 characters');
select throws_ok($$insert into catalog.product (id, seller_id, category_id, title, hsn_code)
  values (gen_random_uuid(), '5a000000-0000-7000-8000-00000000000a', 'c0000000-0000-7000-8000-000000000001', 'Good title', '123')$$,
  '23514', null, 'hsn_code must be 4 to 8 digits (too short)');
select throws_ok($$insert into catalog.product (id, seller_id, category_id, title, hsn_code)
  values (gen_random_uuid(), '5a000000-0000-7000-8000-00000000000a', 'c0000000-0000-7000-8000-000000000001', 'Good title', '94O5')$$,
  '23514', null, 'hsn_code must be digits only');
select throws_ok($$insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
  values (gen_random_uuid(), '5a000000-0000-7000-8000-00000000000a', 'c0000000-0000-7000-8000-000000000001', 'Good title', '9405', 'live')$$,
  '23514', null, 'product status is restricted (live is a listing status, not a product status)');
select throws_ok($$insert into catalog.product (id, seller_id, category_id, title, hsn_code)
  values (gen_random_uuid(), '5a000000-0000-7000-8000-00000000000a', gen_random_uuid(), 'Good title', '9405')$$,
  '23503', null, 'product category must exist');
select lives_ok($$insert into catalog.product (id, seller_id, category_id, brand_id, title, hsn_code)
  values (gen_random_uuid(), '5a000000-0000-7000-8000-00000000000a', 'c0000000-0000-7000-8000-000000000001',
          'b0000000-0000-7000-8000-000000000001', 'Branded lamp', '94051000')$$,
  'a valid product with brand and an 8-digit HSN code is accepted');

-- ---------- constraints: sku ----------
select throws_ok($$insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', 'MTO-1', 'made_to_order', 1000)$$,
  '23514', null, 'made_to_order requires lead_time_days');
select throws_ok($$insert into catalog.sku (id, product_id, seller_sku, stock_type, lead_time_days, mrp_paise)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', 'RDY-2', 'ready', 5, 1000)$$,
  '23514', null, 'lead_time_days is only allowed for made_to_order');
select throws_ok($$insert into catalog.sku (id, product_id, seller_sku, stock_type, lead_time_days, mrp_paise)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', 'MTO-22', 'made_to_order', 22, 1000)$$,
  '23514', null, 'lead time is capped at 21 days');
select lives_ok($$insert into catalog.sku (id, product_id, seller_sku, stock_type, lead_time_days, mrp_paise)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', 'MTO-21', 'made_to_order', 21, 1000)$$,
  'made_to_order with a 21-day lead time is accepted');
select throws_ok($$insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', 'FREE', 'ready', 0)$$,
  '23514', null, 'mrp_paise must be positive');
select throws_ok($$insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise, handling_flags)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', 'FLAG', 'ready', 1000, array['fragile','magic'])$$,
  '23514', null, 'handling flags are restricted to the known set');
select lives_ok($$insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise, handling_flags, weight_g, dims_mm)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', 'FLAG-OK', 'one_of_a_kind', 1000, array['fragile','oversize'], 500, array[100,200,300])$$,
  'known handling flags, weight and 3-part dimensions are accepted');
select throws_ok($$insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise, dims_mm)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', 'DIMS', 'ready', 1000, array[100,200])$$,
  '23514', null, 'dims_mm must have exactly length, width and height');
select throws_ok($$insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', 'LAMP-1', 'ready', 1000)$$,
  '23505', null, 'seller_sku is unique per product');
select throws_ok($$insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
  values (gen_random_uuid(), gen_random_uuid(), 'NOPROD', 'ready', 1000)$$,
  '23503', null, 'sku product must exist');

-- ---------- constraints: customisation_field ----------
select throws_ok($$insert into catalog.customisation_field (id, product_id, code, label, type, price_delta_paise)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', 'gift', 'Gift note', 'text', -1)$$,
  '23514', null, 'a customisation price delta cannot be negative');
select throws_ok($$insert into catalog.customisation_field (id, product_id, code, label, type)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', 'gift', 'Gift note', 'hologram')$$,
  '23514', null, 'customisation field type is restricted');
select throws_ok($$insert into catalog.customisation_field (id, product_id, code, label, type)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', 'engraving', 'Again', 'text')$$,
  '23505', null, 'customisation code is unique per product');

-- ---------- constraints: listing ----------
select throws_ok($$insert into catalog.listing (id, product_id, seller_id, slug, status)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', '5a000000-0000-7000-8000-00000000000a', 'bad-status', 'published')$$,
  '23514', null, 'listing status is restricted (published is a product status)');
select throws_ok($$insert into catalog.listing (id, product_id, seller_id, slug, paused_reason)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', '5a000000-0000-7000-8000-00000000000a', 'bad-reason', 'bored')$$,
  '23514', null, 'paused_reason is restricted');
select throws_ok($$insert into catalog.listing (id, product_id, seller_id, slug)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', '5a000000-0000-7000-8000-00000000000a', 'a-draft-lamp')$$,
  '23505', null, 'listing slug is unique');
update catalog.listing set status = 'live', published_at = now() where id = '10000000-0000-7000-8000-00000000000a';
select throws_ok($$insert into catalog.listing (id, product_id, seller_id, slug, status)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', '5a000000-0000-7000-8000-00000000000a', 'second-live', 'in_review')$$,
  '23505', null, 'only one non-terminal listing per product');
update catalog.listing set status = 'delisted' where id = '10000000-0000-7000-8000-00000000000a';
select lives_ok($$insert into catalog.listing (id, product_id, seller_id, slug, status)
  values (gen_random_uuid(), 'd0000000-0000-7000-8000-00000000000a', '5a000000-0000-7000-8000-00000000000a', 'relist', 'live')$$,
  'a new listing is allowed once the previous one is terminal (delisted)');
select throws_ok($$insert into catalog.listing (id, product_id, seller_id, slug)
  values (gen_random_uuid(), gen_random_uuid(), '5a000000-0000-7000-8000-00000000000a', 'no-product')$$,
  '23503', null, 'listing product must exist');

-- ---------- constraints: media / listing_card ----------
select throws_ok($$insert into catalog.media (id, owner_type, owner_id, kind, storage_path)
  values (gen_random_uuid(), 'order', gen_random_uuid(), 'image', 'x.jpg')$$,
  '23514', null, 'media owner_type is restricted');
select throws_ok($$insert into catalog.media (id, owner_type, owner_id, kind, storage_path)
  values (gen_random_uuid(), 'product', gen_random_uuid(), 'audio', 'x.mp3')$$,
  '23514', null, 'media kind is restricted');
select throws_ok($$insert into catalog.listing_card (listing_id, seller_id, slug, title, category_id, price_paise, mrp_paise, stock_type, in_stock, delivery_modes, updated_at)
  values (gen_random_uuid(), '5a000000-0000-7000-8000-00000000000a', 's', 't', 'c0000000-0000-7000-8000-000000000001', 5000, 4000, 'ready', true, array['platform'], now())$$,
  '23514', null, 'listing_card mrp cannot be below the selling price');

-- ---------- hsn_rate: effective-dated, no overlap, maker != checker ----------
select throws_ok($$insert into catalog.hsn_rate (hsn_code, rate_bps, valid, created_by)
  values ('9405', 1200, tstzrange('2025-12-01', '2026-06-01'), '00000000-0000-7000-8000-000000000001')$$,
  '23P01', null, 'an overlapping validity range for the same HSN code is rejected');
select throws_ok($$insert into catalog.hsn_rate (hsn_code, rate_bps, valid, created_by)
  values ('9405', 1200, tstzrange('2020-01-01', null), '00000000-0000-7000-8000-000000000001')$$,
  '23P01', null, 'an open-ended range overlapping an existing one is rejected');
select lives_ok($$insert into catalog.hsn_rate (hsn_code, rate_bps, valid, created_by)
  values ('9405', 1200, tstzrange('2026-04-01', null), '00000000-0000-7000-8000-000000000001')$$,
  'the next range starting exactly where the previous one ends is accepted (half-open adjacency)');
select throws_ok($$insert into catalog.hsn_rate (hsn_code, rate_bps, valid, created_by)
  values ('9405', 500, tstzrange('2030-01-01', null), '00000000-0000-7000-8000-000000000001')$$,
  '23P01', null, 'a second open-ended range for the same HSN code is rejected');
select lives_ok($$insert into catalog.hsn_rate (hsn_code, rate_bps, valid, created_by)
  values ('6913', 1200, tstzrange('2025-12-01', '2026-06-01'), '00000000-0000-7000-8000-000000000001')$$,
  'the same dates for a different HSN code do not conflict');
select is((select rate_bps from catalog.hsn_rate where hsn_code = '9405' and valid @> '2026-01-15'::timestamptz), 1800,
          'lookup valid @> t returns the rate in force before the change');
select is((select rate_bps from catalog.hsn_rate where hsn_code = '9405' and valid @> '2026-04-01'::timestamptz), 1200,
          'lookup valid @> t returns the new rate from the boundary instant');
select throws_ok($$insert into catalog.hsn_rate (hsn_code, rate_bps, valid, created_by, approved_by)
  values ('1111', 500, tstzrange('2026-01-01', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000001')$$,
  '23514', null, 'maker and checker must differ on hsn_rate');
select throws_ok($$insert into catalog.hsn_rate (hsn_code, rate_bps, valid, created_by)
  values ('2222', 2801, tstzrange('2026-01-01', null), '00000000-0000-7000-8000-000000000001')$$,
  '23514', null, 'rate_bps above 2800 is rejected');
select throws_ok($$insert into catalog.hsn_rate (hsn_code, rate_bps, cess_bps, valid, created_by)
  values ('3333', 500, -1, tstzrange('2026-01-01', null), '00000000-0000-7000-8000-000000000001')$$,
  '23514', null, 'a negative cess is rejected');
select throws_ok($$insert into catalog.hsn_rate (hsn_code, rate_bps, valid, created_by)
  values ('44', 500, tstzrange('2026-01-01', null), '00000000-0000-7000-8000-000000000001')$$,
  '23514', null, 'hsn_rate code must be 4 to 8 digits');
select throws_ok($$insert into catalog.hsn_rate (hsn_code, rate_bps, valid, created_by)
  values ('5555', 500, tstzrange(null, '2026-01-01'), '00000000-0000-7000-8000-000000000001')$$,
  '23514', null, 'a validity range must have a start');
select throws_ok($$insert into catalog.hsn_rate (hsn_code, rate_bps, valid) values ('6666', 500, tstzrange('2026-01-01', null))$$,
  '23502', null, 'created_by is required');

-- ---------- RLS behaviour ----------
-- Clients get no table grants from the migration (only `api` is exposed). Grant read access inside this
-- rolled-back transaction purely so the POLICIES (the second line of defence) can be exercised.
grant usage on schema catalog to anon, authenticated;
grant select on all tables in schema catalog to anon, authenticated;

-- as seller user A
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is((select count(*)::int from catalog.product where id = 'd0000000-0000-7000-8000-00000000000a'), 1, 'seller A reads their own draft product');
select is((select count(*)::int from catalog.product where id = 'd0000000-0000-7000-8000-00000000000b'), 0, 'seller A cannot read seller B''s draft product');
select is((select count(*)::int from catalog.product where seller_id <> '5a000000-0000-7000-8000-00000000000a'), 0, 'seller A sees no product of any other seller');
select is((select count(*)::int from catalog.listing where id = '10000000-0000-7000-8000-00000000000a'), 1, 'seller A reads their own listing');
select is((select count(*)::int from catalog.listing where id = '10000000-0000-7000-8000-00000000000b'), 0, 'seller A cannot read seller B''s listing');
select is((select count(*)::int from catalog.sku), 0, 'sku has no policy: a seller reads no rows directly');
select is((select count(*)::int from catalog.customisation_field), 0, 'customisation_field has no policy: no direct reads');
select is((select count(*)::int from catalog.media), 0, 'media has no policy: no direct reads');
select is((select count(*)::int from catalog.hsn_rate), 0, 'hsn_rate has no policy: no direct reads');
select is((select count(*)::int from catalog.category where slug in ('handmade','lamps','retired')), 2, 'authenticated users read active categories only (handmade, lamps; inactive hidden)');
select is((select count(*)::int from catalog.category where slug = 'retired'), 0, 'an inactive category is hidden');
select is((select count(*)::int from catalog.listing_card where slug = 'a-live-lamp'), 1, 'authenticated users read the listing_card read model');
select throws_ok($$insert into catalog.product (id, seller_id, category_id, title, hsn_code)
  values (gen_random_uuid(), '5a000000-0000-7000-8000-00000000000a', 'c0000000-0000-7000-8000-000000000001', 'Self made', '9405')$$,
  '42501', null, 'a seller cannot insert a product directly (writes go through RPCs)');
select throws_ok($$update catalog.product set title = 'Hacked title' where id = 'd0000000-0000-7000-8000-00000000000a'$$,
  '42501', null, 'a seller cannot update a product directly');
select throws_ok($$delete from catalog.listing where id = '10000000-0000-7000-8000-00000000000a'$$,
  '42501', null, 'a seller cannot delete a listing directly');

-- as seller user B
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-7000-8000-0000000000b1","role":"authenticated"}', true);
select is((select count(*)::int from catalog.product where id = 'd0000000-0000-7000-8000-00000000000a'), 0, 'seller B cannot read seller A''s draft product');
select is((select count(*)::int from catalog.product where id = 'd0000000-0000-7000-8000-00000000000b'), 1, 'seller B reads their own product');
reset role;

-- a signed-in customer with no seller scope
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"99999999-0000-7000-8000-000000000009","role":"authenticated"}', true);
select is((select count(*)::int from catalog.product), 0, 'a user without seller scope reads no products');
select is((select count(*)::int from catalog.listing), 0, 'a user without seller scope reads no listings');
reset role;

-- anonymous visitors
set local role anon;
select is((select count(*)::int from catalog.listing_card where slug = 'a-live-lamp'), 1, 'anon reads the listing_card read model');
select is((select count(*)::int from catalog.category where slug in ('handmade','lamps','retired')), 2, 'anon reads active categories (inactive hidden)');
select is((select count(*)::int from catalog.attribute), 1, 'anon reads attributes');
select is((select count(*)::int from catalog.brand), 1, 'anon reads brands');
select is((select count(*)::int from catalog.product), 0, 'anon reads no products directly');
select is((select count(*)::int from catalog.listing), 0, 'anon reads no listings directly');
select is((select count(*)::int from catalog.sku), 0, 'anon reads no skus');
select is((select count(*)::int from catalog.hsn_rate), 0, 'anon reads no hsn_rate rows');
select throws_ok($$insert into catalog.brand (id, name) values (gen_random_uuid(), 'Anon brand')$$,
  '42501', null, 'anon cannot insert');
reset role;

select * from finish();
rollback;
