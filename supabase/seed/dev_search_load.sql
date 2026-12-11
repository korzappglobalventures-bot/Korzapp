-- ============================================================================================================
-- DEV ONLY - never run in production.   Synthetic catalogue generator for search load / relevance testing.
-- NOT a migration (lives outside supabase/migrations so it can never reach production).
--
-- Generates (defaults): 30,000 products, 200 approved sellers, 42 categories (6 roots x 6 children, slugs 'zzload-*'),
-- 1-3 active SKUs per product (~60k SKUs), one live listing per product (published_at spread over the last 365 days),
-- one current pricing.price row per SKU, inventory stock (~10% of products out of stock), one ready image per product,
-- a catalog.listing_card row per listing, origin_country 'IN' for ~96%. Titles combine English + Hinglish word lists.
--   FTS selectivity (approximate): 'men' and 'women' each ~14% of rows, 'cotton' / 'handmade' ~10%+, 'brass' ~7%,
--   specific nouns ('kolhapuri chappal', 'thandai'-style words) well under 1%.
--
-- HOW TO RUN (as postgres, on the hosted DEV database, ALWAYS inside a transaction you roll back, so nothing persists):
--     psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v n_products=30000 -f supabase/seed/dev_search_load.sql
--   with a wrapper that opens the transaction, e.g. a driver file:
--     begin; \i supabase/seed/dev_search_load.sql  ... run the search benchmark here ...  rollback;
--   The file itself has NO begin/commit (the lead wraps it). `-v n_products=N` overrides the default 30000 (psql only).
--   Not using psql (Dashboard SQL editor, a pg client)? Delete the psql preamble lines (those starting with a backslash and the
--   set_config select) and edit the constant `v_n` default in the DO block (30000), `v_sellers` (200).
--   The seed is ONE `do` statement on purpose: the dev guard raising aborts everything, even without ON_ERROR_STOP.
--   If you ever COMMIT it, remove it with supabase/seed/dev_search_load_cleanup.sql.
--
-- Guard: refuses to run unless platform.config_value has the env.name = "dev" marker (same as dev_demo.sql).
-- Idempotent: fixed ids + `on conflict do nothing`; re-running with the same count adds nothing.
--
-- ID scheme: '10ad<kind>-0000-7000-8000-<12 digit n>' (hex "10ad", leetspeak for "load"). kind (4 hex digits):
--   0001 seller, 0002 owner user (no auth user behind it), 0003 approver user, 0004 warehouse, 0005 category,
--   0006 product, 0007 sku, 0008 listing, 0009 media.      Category n: roots 1-6, children 101-136.
--   Other markers: seller slug 'zzload-seller-<n>', category slug 'zzload-*', listing slug 'zzload-*',
--   sku seller_sku 'ZZL-<product n>-<j>', stock_movement.ref_type = 'load_seed'.
--
-- Constraints honoured (checked against migrations 0006/0007/0008/0009/0046): purchasable = sku.active + listing live +
-- seller 'approved' (approved_by <> owner, <> created_by) + price valid @> now() + product 'published' + category active;
-- pricing.price exclusion constraint (one open row per SKU); stock_available_nonneg; stock_movement is append-only and
-- inventory.stock needs sum(delta) == on_hand (receive movement only for in-stock SKUs); no cross-schema FKs.
-- All money is bigint paise. GST is a placeholder project-wide: no tax rows are seeded.
-- ============================================================================================================

-- psql preamble (ignored/removable elsewhere). No statement timeout for the bulk insert.
\if :{?n_products}
\else
\set n_products 30000
\endif
set statement_timeout = 0;
select set_config('korza.load_n_products', :'n_products', false);

do $seed$
declare
  v_n       int := coalesce(nullif(current_setting('korza.load_n_products', true), '')::int, 30000);  -- product count
  v_sellers int := 200;
begin
perform set_config('lock_timeout', '5s', true);

-- ===== DEV GUARD =====
if not exists (
  select 1 from platform.config_value c
   where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
) then
  raise exception 'dev_search_load.sql refused: this database has no env.name=dev marker (DEV ONLY seed)'
    using errcode = 'P0001';
end if;
if v_n < 1 or v_n > 300000 then
  raise exception 'dev_search_load.sql: n_products out of range (1..300000): %', v_n using errcode = 'P0001';
end if;

-- ===== helpers (session-local) =====
create or replace function pg_temp.uid(p_kind int, p_n bigint) returns uuid
language sql immutable as $$
  select ('10ad' || lpad(to_hex(p_kind), 4, '0') || '-0000-7000-8000-' || lpad(p_n::text, 12, '0'))::uuid
$$;
-- deterministic non-negative pseudo-random int from (n, salt): 28 bits of md5
create or replace function pg_temp.h(p_n bigint, p_salt text) returns bigint
language sql immutable as $$
  select (('x' || substr(md5(p_salt || ':' || p_n::text), 1, 7))::bit(28)::int)::bigint
$$;
create or replace function pg_temp.pick(p_arr text[], p_n bigint, p_salt text) returns text
language sql immutable as $$
  select p_arr[1 + (pg_temp.h(p_n, p_salt) % cardinality(p_arr))::int]
$$;
-- title: shape varies; audience (Men/Women/Kids/Unisex) only for apparel-ish roots, 70% of them
create or replace function pg_temp.mk_title(p_n bigint, p_aud boolean, p_nouns text[], p_mats text[], p_styles text[], p_tails text[])
returns text language plpgsql immutable as $$
declare
  v_shape int := (pg_temp.h(p_n, 'shape') % 4)::int;
  v_noun  text := initcap(pg_temp.pick(p_nouns, p_n, 'noun'));
  v_style text := pg_temp.pick(p_styles, p_n, 'style');
  v_mat   text := pg_temp.pick(p_mats, p_n, 'mat');
  v_aud   text := null;
  v_tail  text := null;
  v_r     int;
begin
  if p_aud and pg_temp.h(p_n, 'audp') % 100 < 70 then
    v_r := (pg_temp.h(p_n, 'aud') % 100)::int;
    v_aud := case when v_r < 40 then 'Men' when v_r < 80 then 'Women' when v_r < 90 then 'Kids' else 'Unisex' end;
  end if;
  if pg_temp.h(p_n, 'tailp') % 100 < 40 then
    v_tail := pg_temp.pick(p_tails, p_n, 'tail');
  end if;
  return left(case v_shape
    when 0 then concat_ws(' ', v_style, v_mat, v_aud, v_noun, v_tail)
    when 1 then concat_ws(' ', v_mat, v_aud, v_noun, v_tail)
    when 2 then concat_ws(' ', v_style, v_aud, v_noun, v_tail)
    else        concat_ws(' ', v_style, v_mat, v_noun, case when v_aud is not null then 'for ' || v_aud end, v_tail)
  end, 190);
end $$;

-- ===== word lists: 6 roots =====
create temp table _ld_root (
  n int, slug text, name text, hsn text, aud boolean,
  mats text[], styles text[], tails text[]
) on commit drop;
insert into _ld_root values
 (1, 'zzload-clothing', 'Clothing', '6204', true,
   array['Cotton','Silk','Linen','Khadi','Rayon','Georgette','Chanderi','Muslin','Wool','Velvet'],
   array['Handloom','Handmade','Printed','Embroidered','Designer','Traditional','Festive','Ethnic','Banarasi','Bandhani','Lucknowi','Jaipuri','Kashmiri','Block Print','Chikankari','Ajrakh','Ikat'],
   array['Free Size','Combo Pack','Pack of 2','for Festive Season','Regular Fit','Plus Size']),
 (2, 'zzload-footwear-accessories', 'Footwear and Accessories', '6403', true,
   array['Leather','Cotton','Jute','Brass','Silver','Oxidised','Beaded','Canvas','Rubber','Velvet'],
   array['Handmade','Handcrafted','Kolhapuri','Rajasthani','Punjabi','Traditional','Designer','Ethnic','Embroidered','Jaipuri','Desi','Classic','Mirror Work'],
   array['Size 7','Size 9','Free Size','Pack of 2','Combo','for Daily Use','Set of 3']),
 (3, 'zzload-home-kitchen', 'Home and Kitchen', '7323', false,
   array['Brass','Copper','Steel','Cast Iron','Clay','Glass','Cotton','Bamboo','Wooden','Ceramic'],
   array['Handmade','Traditional','Pure','Heavy','Premium','Desi','Rustic','Classic','Hammered','Vintage','Eco-friendly'],
   array['Set of 2','Set of 4','Set of 6','Large','Small','500 ml','1 Litre','Combo Pack','with Lid','for Kitchen']),
 (4, 'zzload-food-sweets', 'Food and Sweets', '2106', false,
   array['Desi Ghee','Jaggery','Organic','Sugar Free','Roasted','Homemade','Stone Ground','Farm Fresh','Cold Pressed','Sun Dried'],
   array['Homemade','Traditional','Authentic','Rajasthani','Punjabi','Bengali','South Indian','Kashmiri','Gujarati','Maharashtrian','Spicy','Tangy','Festive'],
   array['250 g','500 g','1 kg','100 g','Gift Pack','Pack of 2','Family Pack','Combo']),
 (5, 'zzload-puja-festive', 'Puja and Festive', '7418', false,
   array['Brass','Copper','Silver Plated','Clay','Marble','Wooden','Sandalwood','Panchdhatu','Terracotta','Cotton'],
   array['Handmade','Traditional','Festive','Diwali','Auspicious','Pure','Handcrafted','Premium','Ethnic','Antique Finish'],
   array['Set of 2','Set of 4','Set of 5','Small','Large','Gift Set','Pack of 12','for Puja','for Diwali']),
 (6, 'zzload-handicrafts-decor', 'Handicrafts and Decor', '4420', false,
   array['Sheesham Wood','Terracotta','Brass','Jute','Cane','Bamboo','Iron','Clay','Cotton','Papier Mache','Marble','Dhokra'],
   array['Handmade','Handcrafted','Hand-painted','Madhubani','Warli','Rajasthani','Channapatna','Kutch','Blue Pottery','Artisan','Rustic','Traditional','Tribal','Handwoven','Block Print'],
   array['Set of 2','Large','Small','Medium','for Home Decor','Gift Piece','Pair','Wall Mount']);

-- ===== 36 child categories (n = 100 + running index), each with its own noun list (English + Hinglish) =====
create temp table _ld_cat (n int, root_n int, slug text, name text, nouns text[]) on commit drop;
insert into _ld_cat values
 (101, 1, 'zzload-kurta-kurti',        'Kurtas and Kurtis',      array['kurta','kurti','kurta set','pathani suit','angrakha']),
 (102, 1, 'zzload-sarees',             'Sarees',                 array['saree','sari','saree with blouse','kota doria saree','dupatta']),
 (103, 1, 'zzload-ethnic-wear',        'Ethnic Wear',            array['sherwani','lehenga','salwar suit','dhoti','nehru jacket','palazzo set']),
 (104, 1, 'zzload-shirts-tops',        'Shirts and Tops',        array['shirt','t-shirt','top','tunic','polo t-shirt']),
 (105, 1, 'zzload-winter-wear',        'Winter Wear',            array['shawl','sweater','jacket','muffler','stole']),
 (106, 1, 'zzload-kids-wear',          'Kids Wear',              array['frock','kurta pyjama','lehenga choli','dungaree','jhabla']),
 (107, 2, 'zzload-chappal-sandals',    'Chappals and Sandals',   array['chappal','sandal','slipper','flip flops','kolhapuri chappal']),
 (108, 2, 'zzload-jutti-mojari',       'Juttis and Mojaris',     array['jutti','mojari','nagra','khussa','punjabi jutti']),
 (109, 2, 'zzload-bags',               'Bags',                   array['potli bag','sling bag','tote bag','jhola','backpack']),
 (110, 2, 'zzload-jewellery',          'Jewellery',              array['jhumka','necklace set','bangles','maang tikka','payal anklet','nath']),
 (111, 2, 'zzload-wallets-belts',      'Wallets and Belts',      array['wallet','belt','card holder','watch strap','purse']),
 (112, 2, 'zzload-scarves-caps',       'Scarves and Caps',       array['dupatta','gamcha','scarf','topi','turban']),
 (113, 3, 'zzload-cookware',           'Cookware',               array['kadhai','tawa','handi','pressure cooker','tadka pan','belan']),
 (114, 3, 'zzload-serveware',          'Utensils and Serveware', array['thali set','katori set','glass set','lota','jug','serving bowl']),
 (115, 3, 'zzload-storage',            'Storage',                array['masala dabba','container set','tiffin box','bottle','jar','matka']),
 (116, 3, 'zzload-bedding',            'Bedding and Linen',      array['bedsheet','razai','quilt','cushion cover','pillow cover','curtain']),
 (117, 3, 'zzload-cleaning',           'Cleaning',               array['jhadu broom','mop','doormat','dustbin','scrub brush']),
 (118, 3, 'zzload-lighting',           'Lighting',               array['lamp','lantern','string lights','chandelier','table lamp']),
 (119, 4, 'zzload-mithai',             'Mithai',                 array['ladoo','barfi','gulab jamun mix','peda','soan papdi','rasgulla','jalebi mix']),
 (120, 4, 'zzload-pickles-chutneys',   'Pickles and Chutneys',   array['pickle','achar','chutney','murabba','papad']),
 (121, 4, 'zzload-snacks',             'Snacks',                 array['namkeen','makhana','bhujia','chikki','mathri','khakhra']),
 (122, 4, 'zzload-spices',             'Spices and Masala',      array['masala','haldi','mirch powder','garam masala','jeera','chai masala']),
 (123, 4, 'zzload-tea-ghee-honey',     'Tea, Ghee and Honey',    array['tea','kadha','filter coffee','ghee','honey','jaggery gur']),
 (124, 4, 'zzload-dry-fruits',         'Dry Fruits',             array['almonds','cashews','raisins','dates','walnuts','anjeer']),
 (125, 5, 'zzload-diyas-lamps',        'Diyas and Lamps',        array['diya','diya set','akhand jyot','deepak','oil lamp']),
 (126, 5, 'zzload-puja-items',         'Puja Items',             array['puja thali','kalash','incense holder','agarbatti','dhoop','aarti stand']),
 (127, 5, 'zzload-idols',              'Idols',                  array['ganesh idol','lakshmi idol','krishna idol','hanuman murti','buddha statue']),
 (128, 5, 'zzload-rakhi-gifts',        'Rakhi and Gifts',        array['rakhi','gift hamper','torana','thali gift set','bhaiya bhabhi rakhi']),
 (129, 5, 'zzload-rangoli',            'Rangoli and Door Decor', array['rangoli','rangoli stencil','toran','wall hanging','diya stand']),
 (130, 5, 'zzload-malas',              'Malas and Rudraksha',    array['mala','rudraksha','tulsi mala','chandan','japa mala']),
 (131, 6, 'zzload-pottery',            'Pottery',                array['vase','planter','terracotta pot','blue pottery plate','surahi','matki']),
 (132, 6, 'zzload-wood-craft',         'Wood Craft',             array['elephant','wooden box','tray','toy','key holder','chowki']),
 (133, 6, 'zzload-metal-craft',        'Metal Craft',            array['brass bowl','dhokra figurine','copper bottle','bidriware tray','bell']),
 (134, 6, 'zzload-textile-craft',      'Textile Craft',          array['wall hanging','table runner','jute bag','rug','dhurrie','cushion cover']),
 (135, 6, 'zzload-paintings',          'Paintings',              array['madhubani painting','warli painting','tanjore painting','pattachitra','canvas art']),
 (136, 6, 'zzload-basketry',           'Basketry',               array['basket','bamboo tray','cane stool','sikki box','wall basket','hamper']);

-- categories: roots first, then children (path = slug / parent slug + '/' + slug)
insert into catalog.category (id, parent_id, slug, name, path, wave, required_licences, restricted, sort_order, active)
select pg_temp.uid(5, r.n), null, r.slug, r.name, r.slug, 1, '{}', false, 900 + r.n, true
  from _ld_root r
on conflict do nothing;
insert into catalog.category (id, parent_id, slug, name, path, wave, required_licences, restricted, sort_order, active)
select pg_temp.uid(5, c.n), pg_temp.uid(5, c.root_n), c.slug, c.name, r.slug || '/' || c.slug, 1, '{}', false, 1000 + c.n, true
  from _ld_cat c join _ld_root r on r.n = c.root_n
on conflict do nothing;

-- category weights: apparel-ish roots (1, 2) appear twice so 'men' / 'women' match >10% of rows
create temp table _ld_catw (idx int, cat_n int) on commit drop;
insert into _ld_catw
select row_number() over (order by o, n)::int, n
  from (select n, 1 as o from _ld_cat union all select n, 2 from _ld_cat where root_n <= 2) x;

-- ===== sellers (approved) + one warehouse each =====
insert into parties.seller
  (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status,
   approved_at, approved_by)
select pg_temp.uid(1, s), pg_temp.uid(2, s), 'ZZ Load Seller ' || s, 'ZZ Load Seller ' || s,
       'zzload-seller-' || s, 'A',
       -- fake GSTIN: 07 + ZZLDA + 4 digits + A + 1 + Z + 5 (matches the seller_gstin shape check); unique per s up to 9999
       '07ZZLDA' || lpad(s::text, 4, '0') || 'A1Z5',
       '07', 'approved', 'disabled', now() - interval '400 days', pg_temp.uid(3, 1)
  from generate_series(1, v_sellers) s
on conflict do nothing;

insert into parties.seller_warehouse (id, seller_id, label, address, pincode, is_pickup, active)
select pg_temp.uid(4, s), pg_temp.uid(1, s), 'ZZ Load warehouse ' || s,
       '{"line1":"ZZ LOAD synthetic","city":"Delhi","state":"Delhi"}'::jsonb,
       '1' || lpad((pg_temp.h(s, 'pin') % 100000)::text, 5, '0'), true, true
  from generate_series(1, v_sellers) s
on conflict do nothing;

-- ===== product definitions (temp) =====
create temp table _ld_prod (
  n int, cat_n int, seller_n int, title text, descr text, hsn text, origin text, maker boolean,
  oos boolean, mto boolean, sku_cnt int, published_at timestamptz, base_mrp bigint, slug text
) on commit drop;
insert into _ld_prod
select g.n, c.n, 1 + (pg_temp.h(g.n, 'seller') % v_sellers)::int,
       t.title,
       t.title || '. ' || c.name || '. ' ||
         pg_temp.pick(array['Made in small batches by independent Indian makers.', 'Sourced directly from the artisan.',
                            'Quality checked before dispatch.', 'Ideal for gifting and everyday use.',
                            'Authentic local product, shipped from the seller.', 'Traditional design with a modern finish.',
                            'Carefully packed to arrive safely.', 'Popular pick this season.'], g.n, 'desc'),
       r.hsn,
       case when pg_temp.h(g.n, 'origin') % 100 < 96 then 'IN'
            else pg_temp.pick(array['CN','NP','BD','LK','TH'], g.n, 'origin2') end,
       (r.n >= 3 and pg_temp.h(g.n, 'maker') % 100 < 60),
       pg_temp.h(g.n, 'oos') % 10 = 0,                                  -- ~10% of products out of stock
       pg_temp.h(g.n, 'mto') % 33 = 0,                                  -- ~3% made to order
       case when pg_temp.h(g.n, 'skus') % 10 < 5 then 1 when pg_temp.h(g.n, 'skus') % 10 < 8 then 2 else 3 end,
       now() - make_interval(secs => (pg_temp.h(g.n, 'pub') % (365 * 86400))::int),   -- last 365 days
       (49 + pg_temp.h(g.n, 'mrp') % 3952) * 100,                       -- Rs 49 .. Rs 4000, whole rupees
       left(trim(both '-' from lower(regexp_replace(t.title, '[^A-Za-z0-9]+', '-', 'g'))), 80) || '-' || g.n
  from generate_series(1, v_n) as g(n)
  join _ld_catw cw on cw.idx = 1 + (pg_temp.h(g.n, 'cat') % (select count(*) from _ld_catw))::int
  join _ld_cat c on c.n = cw.cat_n
  join _ld_root r on r.n = c.root_n
  cross join lateral (select pg_temp.mk_title(g.n, r.aud, c.nouns, r.mats, r.styles, r.tails) as title) t;

-- ===== sku definitions (temp) =====
create temp table _ld_sku (
  sku_n bigint, prod_n int, j int, seller_sku text, variant jsonb, stock_type text, lead int,
  weight_g int, mrp bigint, sell bigint, on_hand int
) on commit drop;
insert into _ld_sku
select (p.n - 1)::bigint * 3 + j, p.n, j, 'ZZL-' || p.n || '-' || j,
       case when p.sku_cnt = 1 then '{}'::jsonb
            else jsonb_build_object('size', (array['Small','Medium','Large'])[j]) end,
       case when p.mto then 'made_to_order' else 'ready' end,
       case when p.mto then 7 end,
       100 + (pg_temp.h(p.n * 3 + j, 'wt') % 2000)::int,
       m.mrp,
       greatest(100, (round(m.mrp * (60 + pg_temp.h(p.n * 3 + j, 'disc') % 41) / 10000.0)::bigint) * 100),
       case when p.oos or p.mto then 0 else 1 + (pg_temp.h(p.n * 3 + j, 'stock') % 200)::int end
  from _ld_prod p
  cross join generate_series(1, 3) as j
  cross join lateral (select p.base_mrp * (100 + (j - 1) * 15) / 100 as mrp) m
 where j <= p.sku_cnt;

-- ===== products (published) =====
insert into catalog.product (id, seller_id, category_id, title, description, hsn_code, origin_country, is_maker_made, status,
                             created_at, updated_at)
select pg_temp.uid(6, p.n), pg_temp.uid(1, p.seller_n), pg_temp.uid(5, p.cat_n), p.title, p.descr, p.hsn, p.origin, p.maker,
       'published', p.published_at, p.published_at
  from _ld_prod p
on conflict do nothing;

-- ===== skus =====
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, weight_g, dims_mm, handling_flags,
                         mrp_paise, active)
select pg_temp.uid(7, k.sku_n), pg_temp.uid(6, k.prod_n), k.seller_sku, k.variant, k.stock_type, k.lead, k.weight_g,
       '{150,100,50}'::int[], '{}', k.mrp, true
  from _ld_sku k
on conflict do nothing;

-- ===== listings (live) =====
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at, created_at, updated_at)
select pg_temp.uid(8, p.n), pg_temp.uid(6, p.n), pg_temp.uid(1, p.seller_n), 'zzload-' || p.slug, 'live',
       p.published_at, p.published_at, p.published_at
  from _ld_prod p
on conflict do nothing;

-- ===== media: one ready placeholder image per product =====
insert into catalog.media (id, owner_type, owner_id, kind, storage_path, alt_text, position, width, height, status)
select pg_temp.uid(9, p.n), 'product', pg_temp.uid(6, p.n), 'image', '/zzload/' || p.n || '.jpg', p.title, 0, 800, 800, 'ready'
  from _ld_prod p
on conflict do nothing;

-- ===== prices: current effective row per SKU ('[)' lower = published_at, open-ended) =====
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select pg_temp.uid(7, k.sku_n), k.sell, k.mrp, tstzrange(p.published_at, null, '[)'), pg_temp.uid(2, p.seller_n)
  from _ld_sku k join _ld_prod p on p.n = k.prod_n
on conflict do nothing;   -- the gist exclusion also turns a re-run into a no-op

-- ===== stock (reserved 0). Receipts only for in-stock SKUs so on_hand == sum(delta) holds =====
insert into inventory.stock (sku_id, location_id, seller_id, on_hand, reserved, low_stock_threshold)
select pg_temp.uid(7, k.sku_n), pg_temp.uid(4, p.seller_n), pg_temp.uid(1, p.seller_n), k.on_hand, 0, 5
  from _ld_sku k join _ld_prod p on p.n = k.prod_n
on conflict do nothing;

insert into inventory.stock_movement (sku_id, location_id, delta, reason, ref_type, ref_id, actor_id)
select pg_temp.uid(7, k.sku_n), pg_temp.uid(4, p.seller_n), k.on_hand, 'receive', 'load_seed',
       pg_temp.uid(7, k.sku_n), pg_temp.uid(2, p.seller_n)
  from _ld_sku k join _ld_prod p on p.n = k.prod_n
 where k.on_hand > 0
   and not exists (select 1 from inventory.stock_movement m
                    where m.ref_type = 'load_seed' and m.ref_id = pg_temp.uid(7, k.sku_n) and m.reason = 'receive');

-- ===== listing_card read model (no projector yet): cheapest SKU price, in_stock = made_to_order or any stock =====
insert into catalog.listing_card
  (listing_id, seller_id, slug, title, category_id, price_paise, mrp_paise, stock_type, in_stock, lead_time_days,
   promise_days, delivery_modes, rating_avg, rating_count, image_path, updated_at)
select pg_temp.uid(8, p.n), pg_temp.uid(1, p.seller_n), 'zzload-' || p.slug, p.title, pg_temp.uid(5, p.cat_n),
       ch.sell, ch.mrp, ch.stock_type, (p.mto or not p.oos), ch.lead, null::int, '{SELF}'::text[], null::numeric, 0,
       '/zzload/' || p.n || '.jpg', p.published_at
  from _ld_prod p
  join lateral (select k.sell, k.mrp, k.stock_type, k.lead from _ld_sku k where k.prod_n = p.n
                 order by k.sell, k.sku_n limit 1) ch on true
on conflict do nothing;

raise notice 'dev_search_load: % products, % skus, % sellers requested (existing rows were skipped)',
  v_n, (select count(*) from _ld_sku), v_sellers;
end
$seed$;

-- Quick verification (run inside the same transaction):
--   select count(*) from catalog.listing where slug like 'zzload-%';                       -- = n_products
--   select count(*) from catalog.sku s join catalog.product p on p.id = s.product_id where p.seller_id::text like '10ad0001-%';
--   select round(100.0 * count(*) filter (where title ~* '\mmen\M') / count(*), 1) as pct_men from catalog.product where id::text like '10ad0006-%';
--   select round(100.0 * count(*) filter (where not in_stock) / count(*), 1) as pct_oos from catalog.listing_card where slug like 'zzload-%';
