-- pgTAP: public storefront read RPCs (migration 0033): api.list_categories, api.list_products, api.get_product,
-- api.get_product_by_slug. docs/DBSCHEMA.md sections 6-9, C-25 (GST placeholder). "Purchasable" is the cart's definition
-- (0030) plus product.status = 'published' and an active category.
--
-- Isolation: the hosted dev database may already hold demo seed rows. The first fixture step (rolled back) pauses every
-- live listing and deactivates every category so the counts below only see this file's rows.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure and privileges ----------
select has_function('api'::name, f.n::name, f.a::name[], 'api.' || f.n || ' exists')
  from (values ('list_categories', array[]::text[]), ('list_products', array['text','integer','integer']),
               ('get_product', array['uuid']), ('get_product_by_slug', array['text'])) f(n, a);
select is(pg_get_userbyid(p.proowner)::text, 'postgres', 'api.' || p.proname || ' is owned by the migrating role')
  from pg_proc p where p.pronamespace = 'api'::regnamespace
   and p.proname in ('list_categories','list_products','get_product','get_product_by_slug');
select ok(p.prosecdef and p.provolatile = 's' and coalesce(p.proconfig @> array['search_path=""'], false),
          'api.' || p.proname || ' is STABLE SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace
   and p.proname in ('list_categories','list_products','get_product','get_product_by_slug');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', true), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join (values ('api.list_categories()'), ('api.list_products(text, int, int)'), ('api.get_product(uuid)'),
                    ('api.get_product_by_slug(text)')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'api'::regnamespace and a.grantee = 0
              and p.proname in ('list_categories','list_products','get_product','get_product_by_slug')),
          0, 'no catalog read RPC is executable by PUBLIC');

-- ---------- fixtures (as the migrating role; rolled back) ----------
update catalog.listing  set status = 'paused' where status = 'live';
update catalog.category set active = false where active;

-- sellers: SA approved (segment A, with PAN/GSTIN so leaks are detectable), SB suspended
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, pan_enc, pan_last4, home_state_code, status, approved_at, approved_by) values
  ('5e330000-0000-7000-8000-000000000001', '0a330000-0000-7000-8000-000000000001', 'Shop Alpha', 'Alpha Legal Pvt Ltd', 'c33-shop-alpha', 'A', '29PGTKY3301F1Z5', convert_to('PGTKY3301F', 'UTF8'), '301F', '29', 'approved', now(), '0a330000-0000-7000-8000-0000000000ff');
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status) values
  ('5e330000-0000-7000-8000-000000000002', '0a330000-0000-7000-8000-000000000002', 'Shop Beta', 'c33-shop-beta', 'B', '29', 'suspended');

-- categories: root (1) > child (2); other root (3); inactive (4); active orphan under the inactive one (5)
insert into catalog.category (id, parent_id, slug, name, sort_order, active) values
  ('ca330000-0000-7000-8000-000000000001', null, 'c33-root',   'C33 Root',   1, true),
  ('ca330000-0000-7000-8000-000000000002', 'ca330000-0000-7000-8000-000000000001', 'c33-child', 'C33 Child', 1, true),
  ('ca330000-0000-7000-8000-000000000003', null, 'c33-other',  'C33 Other',  2, true),
  ('ca330000-0000-7000-8000-000000000004', null, 'c33-hidden', 'C33 Hidden', 3, false),
  ('ca330000-0000-7000-8000-000000000005', 'ca330000-0000-7000-8000-000000000004', 'c33-orphan', 'C33 Orphan', 1, true);

-- products
--  P1 child cat, SA, published/live, SKUs K1 K2 K3 (+K4 inactive, K5 no price)    -> listed
--  P2 root cat, SA, published/live, K6, no stock row                              -> listed, out of stock
--  P3 other cat, SA, made-to-order K7                                             -> listed, in stock
--  P10 other cat, SA, K14 with stock, same published_at as P3                     -> listed (tie-break by listing id)
--  P4 product DRAFT, listing live | P5 seller suspended | P6 listing paused | P7 no price | P8 inactive category |
--  P9 only an expired price                                                       -> all excluded
insert into catalog.brand (id, name) values ('b3300000-0000-7000-8000-000000000001', 'C33 Brand');
insert into catalog.product (id, seller_id, category_id, brand_id, title, description, attributes, hsn_code, status) values
  ('d3300000-0000-7000-8000-000000000001', '5e330000-0000-7000-8000-000000000001', 'ca330000-0000-7000-8000-000000000002', 'b3300000-0000-7000-8000-000000000001', 'Product one', 'Long description one', '{"material":"cotton"}', '6109', 'published'),
  ('d3300000-0000-7000-8000-000000000002', '5e330000-0000-7000-8000-000000000001', 'ca330000-0000-7000-8000-000000000001', null, 'Product two',   null, '{}', '6109', 'published'),
  ('d3300000-0000-7000-8000-000000000003', '5e330000-0000-7000-8000-000000000001', 'ca330000-0000-7000-8000-000000000003', null, 'Product three', null, '{}', '6109', 'published'),
  ('d3300000-0000-7000-8000-000000000004', '5e330000-0000-7000-8000-000000000001', 'ca330000-0000-7000-8000-000000000003', null, 'Product four',  null, '{}', '6109', 'draft'),
  ('d3300000-0000-7000-8000-000000000005', '5e330000-0000-7000-8000-000000000002', 'ca330000-0000-7000-8000-000000000003', null, 'Product five',  null, '{}', '6109', 'published'),
  ('d3300000-0000-7000-8000-000000000006', '5e330000-0000-7000-8000-000000000001', 'ca330000-0000-7000-8000-000000000003', null, 'Product six',   null, '{}', '6109', 'published'),
  ('d3300000-0000-7000-8000-000000000007', '5e330000-0000-7000-8000-000000000001', 'ca330000-0000-7000-8000-000000000003', null, 'Product seven', null, '{}', '6109', 'published'),
  ('d3300000-0000-7000-8000-000000000008', '5e330000-0000-7000-8000-000000000001', 'ca330000-0000-7000-8000-000000000004', null, 'Product eight', null, '{}', '6109', 'published'),
  ('d3300000-0000-7000-8000-000000000009', '5e330000-0000-7000-8000-000000000001', 'ca330000-0000-7000-8000-000000000003', null, 'Product nine',  null, '{}', '6109', 'published'),
  ('d3300000-0000-7000-8000-00000000000a', '5e330000-0000-7000-8000-000000000001', 'ca330000-0000-7000-8000-000000000003', null, 'Product ten',   null, '{}', '6109', 'published');
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active) values
  ('c3300000-0000-7000-8000-000000000001', 'd3300000-0000-7000-8000-000000000001', 'K1', '{"size":"M"}', 'ready', null, 100000, true),
  ('c3300000-0000-7000-8000-000000000002', 'd3300000-0000-7000-8000-000000000001', 'K2', '{"size":"S"}', 'ready', null, 90000, true),
  ('c3300000-0000-7000-8000-000000000003', 'd3300000-0000-7000-8000-000000000001', 'K3', '{"size":"L"}', 'ready', null, 100000, true),
  ('c3300000-0000-7000-8000-000000000004', 'd3300000-0000-7000-8000-000000000001', 'K4', '{"size":"XL"}', 'ready', null, 100000, false),
  ('c3300000-0000-7000-8000-000000000005', 'd3300000-0000-7000-8000-000000000001', 'K5', '{"size":"XXL"}', 'ready', null, 100000, true),
  ('c3300000-0000-7000-8000-000000000006', 'd3300000-0000-7000-8000-000000000002', 'K6', '{}', 'ready', null, 100000, true),
  ('c3300000-0000-7000-8000-000000000007', 'd3300000-0000-7000-8000-000000000003', 'K7', '{}', 'made_to_order', 5, 100000, true),
  ('c3300000-0000-7000-8000-000000000008', 'd3300000-0000-7000-8000-000000000004', 'K8', '{}', 'ready', null, 100000, true),
  ('c3300000-0000-7000-8000-000000000009', 'd3300000-0000-7000-8000-000000000005', 'K9', '{}', 'ready', null, 100000, true),
  ('c3300000-0000-7000-8000-00000000000a', 'd3300000-0000-7000-8000-000000000006', 'K10', '{}', 'ready', null, 100000, true),
  ('c3300000-0000-7000-8000-00000000000b', 'd3300000-0000-7000-8000-000000000007', 'K11', '{}', 'ready', null, 100000, true),
  ('c3300000-0000-7000-8000-00000000000c', 'd3300000-0000-7000-8000-000000000008', 'K12', '{}', 'ready', null, 100000, true),
  ('c3300000-0000-7000-8000-00000000000d', 'd3300000-0000-7000-8000-000000000009', 'K13', '{}', 'ready', null, 100000, true),
  ('c3300000-0000-7000-8000-00000000000e', 'd3300000-0000-7000-8000-00000000000a', 'K14', '{}', 'ready', null, 100000, true);
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at) values
  ('e3300000-0000-7000-8000-000000000001', 'd3300000-0000-7000-8000-000000000001', '5e330000-0000-7000-8000-000000000001', 'c33-l1',  'live',   now() - interval '1 hour'),
  ('e3300000-0000-7000-8000-000000000002', 'd3300000-0000-7000-8000-000000000002', '5e330000-0000-7000-8000-000000000001', 'c33-l2',  'live',   now() - interval '2 hours'),
  ('e3300000-0000-7000-8000-000000000003', 'd3300000-0000-7000-8000-000000000003', '5e330000-0000-7000-8000-000000000001', 'c33-l3',  'live',   now() - interval '3 hours'),
  ('e3300000-0000-7000-8000-000000000004', 'd3300000-0000-7000-8000-000000000004', '5e330000-0000-7000-8000-000000000001', 'c33-l4',  'live',   now() - interval '4 hours'),
  ('e3300000-0000-7000-8000-000000000005', 'd3300000-0000-7000-8000-000000000005', '5e330000-0000-7000-8000-000000000002', 'c33-l5',  'live',   now() - interval '5 hours'),
  ('e3300000-0000-7000-8000-000000000006', 'd3300000-0000-7000-8000-000000000006', '5e330000-0000-7000-8000-000000000001', 'c33-l6',  'paused', now() - interval '6 hours'),
  ('e3300000-0000-7000-8000-000000000007', 'd3300000-0000-7000-8000-000000000007', '5e330000-0000-7000-8000-000000000001', 'c33-l7',  'live',   now() - interval '7 hours'),
  ('e3300000-0000-7000-8000-000000000008', 'd3300000-0000-7000-8000-000000000008', '5e330000-0000-7000-8000-000000000001', 'c33-l8',  'live',   now() - interval '8 hours'),
  ('e3300000-0000-7000-8000-000000000009', 'd3300000-0000-7000-8000-000000000009', '5e330000-0000-7000-8000-000000000001', 'c33-l9',  'live',   now() - interval '9 hours'),
  ('e3300000-0000-7000-8000-00000000000a', 'd3300000-0000-7000-8000-00000000000a', '5e330000-0000-7000-8000-000000000001', 'c33-l10', 'live',   now() - interval '3 hours');
-- prices: K5 and K11 have none; K13 only an expired one
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('c3300000-0000-7000-8000-000000000001', 49900, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3300000-0000-7000-8000-000000000002', 30000,  90000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3300000-0000-7000-8000-000000000003', 40000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3300000-0000-7000-8000-000000000004', 10000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3300000-0000-7000-8000-000000000006', 20000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3300000-0000-7000-8000-000000000007', 10000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3300000-0000-7000-8000-000000000008', 10000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3300000-0000-7000-8000-000000000009', 10000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3300000-0000-7000-8000-00000000000a', 10000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3300000-0000-7000-8000-00000000000c', 10000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3300000-0000-7000-8000-00000000000d', 10000, 100000, tstzrange(now() - interval '2 days', now() - interval '1 day', '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3300000-0000-7000-8000-00000000000e', 15000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001');
-- stock: K1 10 (3 reserved below), K3 50, K14 5; K2, K6 have no stock row; K7 is made to order
select inventory.receive_stock('c3300000-0000-7000-8000-000000000001', 'f3300000-0000-7000-8000-0000000000f1', '5e330000-0000-7000-8000-000000000001', 10, '00000000-0000-7000-8000-000000000001');
select inventory.receive_stock('c3300000-0000-7000-8000-000000000003', 'f3300000-0000-7000-8000-0000000000f1', '5e330000-0000-7000-8000-000000000001', 50, '00000000-0000-7000-8000-000000000001');
select inventory.receive_stock('c3300000-0000-7000-8000-00000000000e', 'f3300000-0000-7000-8000-0000000000f1', '5e330000-0000-7000-8000-000000000001', 5,  '00000000-0000-7000-8000-000000000001');
select inventory.reserve('c33-hold', null, '[{"sku_id":"c3300000-0000-7000-8000-000000000001","location_id":"f3300000-0000-7000-8000-0000000000f1","qty":3}]'::jsonb, 15);
-- media for P1: ready #2 (primary), processing #1 (hidden), ready #5, a doc (hidden), a ready SKU image on K1
insert into catalog.media (id, owner_type, owner_id, kind, storage_path, alt_text, position, status) values
  ('a3300000-0000-7000-8000-000000000001', 'product', 'd3300000-0000-7000-8000-000000000001', 'image', 'p/c33/p1-processing.jpg', null, 1, 'processing'),
  ('a3300000-0000-7000-8000-000000000002', 'product', 'd3300000-0000-7000-8000-000000000001', 'image', 'p/c33/p1-a.jpg', 'front', 2, 'ready'),
  ('a3300000-0000-7000-8000-000000000003', 'product', 'd3300000-0000-7000-8000-000000000001', 'image', 'p/c33/p1-b.jpg', 'back', 5, 'ready'),
  ('a3300000-0000-7000-8000-000000000004', 'product', 'd3300000-0000-7000-8000-000000000001', 'doc',   'p/c33/p1-manual.pdf', null, 0, 'ready'),
  ('a3300000-0000-7000-8000-000000000005', 'sku',     'c3300000-0000-7000-8000-000000000001', 'image', 'p/c33/k1.jpg', 'k1', 0, 'ready');

-- ---------- list_categories (anon) ----------
set local role anon;
select is((select array_agg(c->>'slug' order by ord) from jsonb_array_elements(api.list_categories()->'categories') with ordinality t(c, ord)),
          array['c33-root','c33-other','c33-child'], 'categories: active only, parents before children, by sort order (inactive and orphan hidden)');
select is((select array_agg(k order by k) from jsonb_object_keys((api.list_categories()->'categories')->0) k),
          array['depth','id','name','name_hi','parent_id','slug','sort_order'], 'category keys are exactly the public set');
select is((select (c->>'depth')::int from jsonb_array_elements(api.list_categories()->'categories') c where c->>'slug' = 'c33-child'),
          2, 'child category has depth 2');
reset role;

-- ---------- list_products: contents (anon) ----------
set local role anon;
select is(api.list_products()->>'tax_mode', 'placeholder_no_gst', 'list: tax_mode is the GST placeholder');
select is(api.list_products()->>'currency', 'INR', 'list: currency INR');
select is((api.list_products()->>'total')::int, 4, 'list: total counts only purchasable products');
select is(jsonb_array_length(api.list_products()->'items'), 4, 'list: four items');
select is((select array_agg(i->>'product_id' order by ord) from jsonb_array_elements(api.list_products()->'items') with ordinality t(i, ord)),
          array['d3300000-0000-7000-8000-000000000001','d3300000-0000-7000-8000-000000000002',
                'd3300000-0000-7000-8000-00000000000a','d3300000-0000-7000-8000-000000000003'],
          'list: ordered by published_at desc, listing id desc as tie-break');
select is((select count(*)::int from jsonb_array_elements(api.list_products()->'items') i
            where i->>'product_id' in ('d3300000-0000-7000-8000-000000000004','d3300000-0000-7000-8000-000000000005',
                                       'd3300000-0000-7000-8000-000000000006','d3300000-0000-7000-8000-000000000007',
                                       'd3300000-0000-7000-8000-000000000008','d3300000-0000-7000-8000-000000000009')),
          0, 'list: draft product, suspended seller, paused listing, no price, inactive category and expired price are excluded');
select is((select i->>'price_paise' from jsonb_array_elements(api.list_products()->'items') i where i->>'product_id' = 'd3300000-0000-7000-8000-000000000001'),
          '30000', 'list: P1 price is the lowest live SKU price (inactive K4 at 10000 and unpriced K5 ignored)');
select is((select i->>'mrp_paise' from jsonb_array_elements(api.list_products()->'items') i where i->>'product_id' = 'd3300000-0000-7000-8000-000000000001'),
          '90000', 'list: mrp comes from the same SKU as the displayed price');
select is((select i->>'slug' from jsonb_array_elements(api.list_products()->'items') i where i->>'product_id' = 'd3300000-0000-7000-8000-000000000001'),
          'c33-l1', 'list: slug is the listing slug');
select is((select i->'image'->>'path' from jsonb_array_elements(api.list_products()->'items') i where i->>'product_id' = 'd3300000-0000-7000-8000-000000000001'),
          'p/c33/p1-a.jpg', 'list: primary image is the first READY image by position');
select is((select i->'image' from jsonb_array_elements(api.list_products()->'items') i where i->>'product_id' = 'd3300000-0000-7000-8000-000000000002'),
          'null'::jsonb, 'list: product without media has image null');
select is((select i->'seller'->>'display_name' from jsonb_array_elements(api.list_products()->'items') i where i->>'product_id' = 'd3300000-0000-7000-8000-000000000001'),
          'Shop Alpha', 'list: seller display name');
select is((select i->'category'->>'slug' from jsonb_array_elements(api.list_products()->'items') i where i->>'product_id' = 'd3300000-0000-7000-8000-000000000001'),
          'c33-child', 'list: category slug');
select is((select (i->>'in_stock')::boolean from jsonb_array_elements(api.list_products()->'items') i where i->>'product_id' = 'd3300000-0000-7000-8000-000000000001'),
          true, 'list: in_stock when any SKU has available stock');
select is((select (i->>'in_stock')::boolean from jsonb_array_elements(api.list_products()->'items') i where i->>'product_id' = 'd3300000-0000-7000-8000-000000000002'),
          false, 'list: out-of-stock product is still listed with in_stock false');
select is((select (i->>'in_stock')::boolean from jsonb_array_elements(api.list_products()->'items') i where i->>'product_id' = 'd3300000-0000-7000-8000-000000000003'),
          true, 'list: made-to-order product is in stock (not stock-checked, as in the cart)');

-- privacy: exact key sets and no private text anywhere in the payload
select is((select array_agg(k order by k) from jsonb_object_keys((api.list_products()->'items')->0) k),
          array['category','image','in_stock','listing_id','mrp_paise','price_paise','product_id','seller','slug','title'],
          'list: card keys are exactly the public set');
select is((select array_agg(k order by k) from jsonb_object_keys((api.list_products()->'items')->0->'seller') k),
          array['display_name','id','slug'], 'list: seller keys are display_name, id, slug only');
select ok(api.list_products()::text !~* '(gstin|PGTKY3301F|29PGTKY|legal|Alpha Legal|bank|commission|on_hand|reserved|hsn|cost|status)',
          'list: no PAN, GSTIN, legal name, bank, commission, stock counts, hsn or status in the payload');
reset role;

-- ---------- list_products: pagination, category filter, validation (anon) ----------
set local role anon;
select is((select array_agg(i->>'product_id' order by ord) from jsonb_array_elements(api.list_products(null, 2, 0)->'items') with ordinality t(i, ord)),
          array['d3300000-0000-7000-8000-000000000001','d3300000-0000-7000-8000-000000000002'], 'page 1 (limit 2, offset 0)');
select is((select array_agg(i->>'product_id' order by ord) from jsonb_array_elements(api.list_products(null, 2, 2)->'items') with ordinality t(i, ord)),
          array['d3300000-0000-7000-8000-00000000000a','d3300000-0000-7000-8000-000000000003'], 'page 2 (limit 2, offset 2) continues without gap or overlap');
select is((api.list_products(null, 2, 2)->>'total')::int, 4, 'total does not depend on the page');
select is(jsonb_array_length(api.list_products(null, 2, 4)->'items'), 0, 'offset past the end: empty page');
select is((api.list_products(null, 2, 4)->>'total')::int, 4, 'offset past the end still reports the total');
select is((api.list_products(null, 100, 0)->>'limit')::int, 60, 'limit above 60 is clamped to 60');
select is(api.list_products(null, 2, 1)->'items', (select jsonb_agg(i order by ord) from jsonb_array_elements(api.list_products()->'items') with ordinality t(i, ord) where ord between 2 and 3),
          'ordering is stable: a shifted page equals the same rows of the full list');
select is(api.list_products(), api.list_products(), 'two identical calls return identical output');

select is((api.list_products('c33-root')->>'total')::int, 2, 'category filter includes active descendants (root: P1 + P2)');
select is((select array_agg(i->>'product_id' order by ord) from jsonb_array_elements(api.list_products('c33-root')->'items') with ordinality t(i, ord)),
          array['d3300000-0000-7000-8000-000000000001','d3300000-0000-7000-8000-000000000002'], 'root filter returns P1 then P2');
select is((api.list_products('c33-child')->>'total')::int, 1, 'child category: only P1');
select is((select array_agg(i->>'product_id' order by ord) from jsonb_array_elements(api.list_products('c33-other')->'items') with ordinality t(i, ord)),
          array['d3300000-0000-7000-8000-00000000000a','d3300000-0000-7000-8000-000000000003'], 'other category: P10 then P3');
select is((api.list_products('c33-other', 1, 1)->>'total')::int, 2, 'category total ignores the page size');
select throws_ok($$select api.list_products('c33-hidden')$$, 'P0001', 'not_found', 'inactive category is not_found');
select throws_ok($$select api.list_products('c33-no-such')$$, 'P0001', 'not_found', 'unknown category is not_found');
select throws_ok($$select api.list_products(null, 0, 0)$$, 'P0001', 'invalid_input', 'limit 0 is invalid_input');
select throws_ok($$select api.list_products(null, -5, 0)$$, 'P0001', 'invalid_input', 'negative limit is invalid_input');
select throws_ok($$select api.list_products(null, null, 0)$$, 'P0001', 'invalid_input', 'null limit is invalid_input');
select throws_ok($$select api.list_products(null, 10, -1)$$, 'P0001', 'invalid_input', 'negative offset is invalid_input');
select throws_ok($$select api.list_products(null, 10, null)$$, 'P0001', 'invalid_input', 'null offset is invalid_input');
select throws_ok($$select api.list_products('  ')$$, 'P0001', 'invalid_input', 'blank category slug is invalid_input');
reset role;

-- ---------- get_product: happy path (anon) ----------
set local role anon;
select is(api.get_product('d3300000-0000-7000-8000-000000000001')->>'tax_mode', 'placeholder_no_gst', 'detail: tax_mode placeholder');
select is(api.get_product('d3300000-0000-7000-8000-000000000001')->>'title', 'Product one', 'detail: title');
select is(api.get_product('d3300000-0000-7000-8000-000000000001')->>'description', 'Long description one', 'detail: description');
select is(api.get_product('d3300000-0000-7000-8000-000000000001')->>'brand', 'C33 Brand', 'detail: brand name');
select is(api.get_product('d3300000-0000-7000-8000-000000000001')->'attributes'->>'material', 'cotton', 'detail: attributes');
select is(api.get_product('d3300000-0000-7000-8000-000000000001')->>'slug', 'c33-l1', 'detail: listing slug');
select is(api.get_product('d3300000-0000-7000-8000-000000000001')->'seller'->>'display_name', 'Shop Alpha', 'detail: seller display name');
select is((select array_agg(k order by k) from jsonb_object_keys(api.get_product('d3300000-0000-7000-8000-000000000001')->'seller') k),
          array['city','display_name','gstin','id','slug','state_code','udyam_number'],
          'detail: seller keys are the public identity set (0034: GSTIN/Udyam/city/state are public business identifiers by law, DESIGN 6.2)');
select is((select array_agg(c->>'slug' order by ord) from jsonb_array_elements(api.get_product('d3300000-0000-7000-8000-000000000001')->'category_path') with ordinality t(c, ord)),
          array['c33-root','c33-child'], 'detail: category path is root first and includes the category');
select is(jsonb_array_length(api.get_product('d3300000-0000-7000-8000-000000000001')->'skus'), 3,
          'detail: only purchasable SKUs (inactive K4 and unpriced K5 omitted)');
select is((select array_agg(s->>'price_paise' order by ord) from jsonb_array_elements(api.get_product('d3300000-0000-7000-8000-000000000001')->'skus') with ordinality t(s, ord)),
          array['30000','40000','49900'], 'detail: SKUs ordered by live price');
select is((select s->>'max_qty' from jsonb_array_elements(api.get_product('d3300000-0000-7000-8000-000000000001')->'skus') s where s->>'sku_id' = 'c3300000-0000-7000-8000-000000000001'),
          '7', 'detail: max_qty = available (10 on hand - 3 reserved), below the cap');
select is((select s->>'max_qty' from jsonb_array_elements(api.get_product('d3300000-0000-7000-8000-000000000001')->'skus') s where s->>'sku_id' = 'c3300000-0000-7000-8000-000000000003'),
          '20', 'detail: max_qty is capped at 20 when stock is 50');
select is((select s->>'max_qty' from jsonb_array_elements(api.get_product('d3300000-0000-7000-8000-000000000001')->'skus') s where s->>'sku_id' = 'c3300000-0000-7000-8000-000000000002'),
          '0', 'detail: SKU with no stock row has max_qty 0');
select is((select (s->>'in_stock')::boolean from jsonb_array_elements(api.get_product('d3300000-0000-7000-8000-000000000001')->'skus') s where s->>'sku_id' = 'c3300000-0000-7000-8000-000000000002'),
          false, 'detail: SKU with no stock is in_stock false');
select is((select s->'variant'->>'size' from jsonb_array_elements(api.get_product('d3300000-0000-7000-8000-000000000001')->'skus') s where s->>'sku_id' = 'c3300000-0000-7000-8000-000000000001'),
          'M', 'detail: SKU variant is exposed');
select is((api.get_product('d3300000-0000-7000-8000-000000000001')->>'in_stock')::boolean, true, 'detail: product in_stock when any SKU is');
select is((api.get_product('d3300000-0000-7000-8000-000000000001')->>'max_qty_per_line')::int, 20, 'detail: max_qty_per_line is 20');
select is((select array_agg(k order by k) from jsonb_object_keys((api.get_product('d3300000-0000-7000-8000-000000000001')->'skus')->0) k),
          array['in_stock','lead_time_days','max_qty','mrp_paise','perishable','price_paise','prior_price_paise','sku_id','stock_type','variant'],
          'detail: SKU keys are exactly the public set (no seller_sku, weight, dims, version)');
select is((select array_agg(m->>'path' order by ord) from jsonb_array_elements(api.get_product('d3300000-0000-7000-8000-000000000001')->'media') with ordinality t(m, ord)),
          array['p/c33/p1-a.jpg','p/c33/p1-b.jpg','p/c33/k1.jpg'],
          'detail: media is ready images only (processing and doc hidden), product media first, then SKU media');
select ok(api.get_product('d3300000-0000-7000-8000-000000000001')::text !~* '(legal|Alpha Legal|bank|commission|on_hand|reserved|hsn|cost)',
          'detail: no legal name, bank, commission, stock counts or hsn in the payload (GSTIN is public since 0034; a GSTIN embeds the PAN by design)');

-- out of stock product is still viewable; made-to-order is orderable up to the cap
select is((api.get_product('d3300000-0000-7000-8000-000000000002')->>'in_stock')::boolean, false, 'detail: out-of-stock product is viewable with in_stock false');
select is(api.get_product('d3300000-0000-7000-8000-000000000003')->'skus'->0->>'max_qty', '20', 'detail: made-to-order max_qty is the line cap');
select is(api.get_product('d3300000-0000-7000-8000-000000000003')->'skus'->0->>'lead_time_days', '5', 'detail: made-to-order lead time');

-- not found / not purchasable
select throws_ok($$select api.get_product('d3300000-0000-7000-8000-000000000004')$$, 'P0001', 'not_found', 'detail: draft product is not_found');
select throws_ok($$select api.get_product('d3300000-0000-7000-8000-000000000005')$$, 'P0001', 'not_found', 'detail: suspended seller is not_found');
select throws_ok($$select api.get_product('d3300000-0000-7000-8000-000000000006')$$, 'P0001', 'not_found', 'detail: paused listing is not_found');
select throws_ok($$select api.get_product('d3300000-0000-7000-8000-000000000007')$$, 'P0001', 'not_found', 'detail: no price is not_found');
select throws_ok($$select api.get_product('d3300000-0000-7000-8000-000000000008')$$, 'P0001', 'not_found', 'detail: inactive category is not_found');
select throws_ok($$select api.get_product('d3300000-0000-7000-8000-000000000009')$$, 'P0001', 'not_found', 'detail: expired price only is not_found');
select throws_ok($$select api.get_product('d3300000-0000-7000-8000-0000000000ff')$$, 'P0001', 'not_found', 'detail: unknown id is not_found');
select throws_ok($$select api.get_product(null)$$, 'P0001', 'invalid_input', 'detail: null id is invalid_input');

-- by slug
select is(api.get_product_by_slug('c33-l1'), api.get_product('d3300000-0000-7000-8000-000000000001'), 'by slug: same payload as get_product');
select throws_ok($$select api.get_product_by_slug('c33-l6')$$, 'P0001', 'not_found', 'by slug: paused listing is not_found');
select throws_ok($$select api.get_product_by_slug('c33-l4')$$, 'P0001', 'not_found', 'by slug: draft product is not_found');
select throws_ok($$select api.get_product_by_slug('c33-nope')$$, 'P0001', 'not_found', 'by slug: unknown slug is not_found');
select throws_ok($$select api.get_product_by_slug(null)$$, 'P0001', 'invalid_input', 'by slug: null is invalid_input');
select throws_ok($$select api.get_product_by_slug('')$$, 'P0001', 'invalid_input', 'by slug: empty is invalid_input');
reset role;

-- ---------- authenticated sees the same public data ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b3300000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is((api.list_products()->>'total')::int, 4, 'authenticated: list total matches');
select is(jsonb_array_length(api.list_categories()->'categories'), 3, 'authenticated: three public categories');
select is(api.get_product('d3300000-0000-7000-8000-000000000001')->>'title', 'Product one', 'authenticated: detail works');
select throws_ok($$select api.get_product('d3300000-0000-7000-8000-000000000004')$$, 'P0001', 'not_found', 'authenticated: draft product still not_found');
select throws_ok($$select api.list_products(null, 0, 0)$$, 'P0001', 'invalid_input', 'authenticated: limit 0 is invalid_input');
reset role;

-- ---------- a state change is visible immediately (live data, no cache) ----------
update catalog.listing set status = 'paused' where id = 'e3300000-0000-7000-8000-000000000001';
set local role anon;
select is((api.list_products()->>'total')::int, 3, 'pausing a listing removes it from browse at once');
select throws_ok($$select api.get_product('d3300000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'and from the detail page');
reset role;

select * from finish();
rollback;
