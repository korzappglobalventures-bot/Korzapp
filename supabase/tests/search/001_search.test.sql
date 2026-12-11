-- pgTAP: search (migrations 0048-0050): the phonetic normaliser, the indexer, search.search_products / api wrappers,
-- autocomplete, query log, privileges. docs/DBSCHEMA.md 22.2, C-44..C-48.
-- Isolation: the first fixture step (rolled back) pauses every live listing and deactivates every category, so the
-- demo / other rows can never appear in a result. Counts below only see this file's rows (title word "zqtest"/"zqpage").
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- The query-log guard (0052) drops a repeat of the same query within 10 s. The log assertions below count repeated
-- calls on purpose, so this file switches the dedupe off with an approved config row; the guard section at the end
-- switches it back on and tests it.
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('search.query_log.dedupe_seconds', 'global', '0'::jsonb, 'int', tstzrange('2026-01-01+00', null),
        '5ea10000-0000-7000-8000-0000000000c1', '5ea10000-0000-7000-8000-0000000000c2', 'pgTAP: dedupe off for the log-count tests');

-- ---------- structure and privileges ----------
select has_function('api'::name, f.n::name, f.a::name[], 'api.' || f.n || ' exists')
  from (values ('search_products', array['text','jsonb','text','text','integer','text']),
               ('search_suggest', array['text','integer'])) f(n, a);
select is(pg_get_userbyid(p.proowner)::text, 'postgres', p.oid::regprocedure::text || ' is owned by the migrating role')
  from pg_proc p where p.pronamespace = 'search'::regnamespace
   or (p.pronamespace = 'api'::regnamespace and p.proname in ('search_products', 'search_suggest'));
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false),
          p.oid::regprocedure::text || ' is SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'search'::regnamespace and p.prokind = 'f' and p.proname <> 'tg_synonym_keys'
   and p.proname not in ('phonetic', 'devanagari_to_latin')
   or (p.pronamespace = 'api'::regnamespace and p.proname in ('search_products', 'search_suggest'));
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', true), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join (values ('api.search_products(text, jsonb, text, text, int, text)'), ('api.search_suggest(text, int)')) f(fn);
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), false, r.rname || ' cannot EXECUTE ' || f.fn)
  from (values ('anon'), ('authenticated'), ('service_role')) r(rname)
 cross join (values ('search.search_products(text, jsonb, text, text, int, text)'), ('search.suggest(text, int)'),
                    ('search.refresh_product_docs(uuid[], boolean)'), ('search.rebuild_all()'),
                    ('search.refresh_suggestions()'), ('search.phonetic(text)'), ('search.live_rows(uuid[])')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where a.grantee = 0
              and (p.pronamespace = 'search'::regnamespace or p.proname in ('search_products', 'search_suggest'))),
          0, 'no search function is executable by PUBLIC');
select is(has_function_privilege('r_worker', 'search.refresh_product_docs(uuid[], boolean)', 'EXECUTE'), true,
          'r_worker may call the indexer (future outbox consumer)');
select is(c.relrowsecurity, true, 'RLS enabled on search.' || c.relname)
  from pg_class c where c.relnamespace = 'search'::regnamespace and c.relkind in ('r', 'p')
   and c.relname in ('product_doc', 'synonym', 'query_log', 'suggestion');
select is(pg_get_userbyid(c.relowner)::text, 'r_search', 'search.' || c.relname || ' is owned by r_search')
  from pg_class c where c.relnamespace = 'search'::regnamespace and c.relkind in ('r', 'p')
   and c.relname in ('product_doc', 'synonym', 'query_log', 'suggestion');
select is(has_table_privilege(r.rname, 'search.product_doc', 'SELECT'), false, r.rname || ' has no direct SELECT on product_doc')
  from (values ('anon'), ('authenticated'), ('service_role')) r(rname);
select is(has_table_privilege('anon', 'search.query_log', 'SELECT'), false, 'anon cannot read the query log (P3)');
select is(has_schema_privilege('r_search', 'catalog', 'USAGE'), false, 'r_search has no access to catalog (module isolation)');
select is((select retention from partman.part_config where parent_table = 'search.query_log'), '90 days', 'query_log retention is 90 days');
select ok(exists (select 1 from cron.job where jobname = 'search-refresh-docs'), 'the refresh cron job exists');

-- ---------- the normaliser ----------
select is(search.phonetic(a), search.phonetic(b), 'phonetic: "' || a || '" = "' || b || '"')
  from (values ('chappal', 'chapal'), ('chappal', 'चप्पल'), ('kurta', 'kurtha'), ('kurta', 'कुर्ता'),
               ('saree', 'sarees'), ('saree', 'sari'), ('साड़ी', 'saree'), ('laddu', 'ladoo'), ('लड्डू', 'laddu'),
               ('diya', 'दिया'), ('Kurta', 'KURTA'), ('café', 'cafe'), ('cushion', 'kushion'), ('pikle', 'pickle'),
               ('phool', 'fool'), ('wood', 'vud'), ('फूलदान', 'phooldan'), ('लकड़ी', 'lakri'), ('कमरा', 'kamra'), ('कमल', 'kamal')) v(a, b);
select is(search.phonetic(''), '', 'phonetic of empty is empty');
select is(search.phonetic(null), '', 'phonetic of null is empty');
select is(search.phonetic('brass'), 'bras', 'a double s is not stripped as a plural (glass, brass)');
select isnt(search.phonetic('men'), search.phonetic('pen'), 'men and pen stay different');

-- ---------- fixtures (as the migrating role; rolled back) ----------
update catalog.listing  set status = 'paused' where status = 'live';
update catalog.category set active = false where active;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, pan_enc, pan_last4, home_state_code, status, approved_at, approved_by) values
  ('5ea10000-0000-7000-8000-000000000001', '0aa10000-0000-7000-8000-000000000001', 'Search Shop A', 'Search A Pvt Ltd', 'sea-shop-a', 'A', '29ABCDE1234F1Z5', convert_to('ABCDE1234F', 'UTF8'), '234F', '29', 'approved', now(), '0aa10000-0000-7000-8000-0000000000ff');
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status) values
  ('5ea10000-0000-7000-8000-000000000002', '0aa10000-0000-7000-8000-000000000002', 'Search Shop B', 'sea-shop-b', 'B', '29', 'suspended');

insert into catalog.category (id, parent_id, slug, name, sort_order, active) values
  ('ca5ea000-0000-7000-8000-000000000001', null, 'sea-clothes', 'Sea Clothes', 1, true),
  ('ca5ea000-0000-7000-8000-000000000002', 'ca5ea000-0000-7000-8000-000000000001', 'sea-kurtas', 'Sea Kurtas', 1, true),
  ('ca5ea000-0000-7000-8000-000000000003', null, 'sea-home', 'Sea Home', 2, true),
  ('ca5ea000-0000-7000-8000-000000000004', null, 'sea-hidden', 'Sea Hidden', 3, false);

--  P1 kurta cotton (kurtas, 500.00, stock)      P2 kurtha silk (kurtas, 900.00, stock)
--  P3 chappal leather (home, 300.00, NO stock)  P4 saree banarasi (clothes, 1500.00, stock, origin NP)
--  P5 draft | P6 seller suspended | P7 listing paused | P8 no price | P9 inactive category -> never returned
insert into catalog.product (id, seller_id, category_id, title, description, attributes, hsn_code, origin_country, status) values
  ('d5ea0000-0000-7000-8000-000000000001', '5ea10000-0000-7000-8000-000000000001', 'ca5ea000-0000-7000-8000-000000000002', 'Zqtest Kurta Cotton Men', 'handmade block print', '{"material":"cotton"}', '6109', 'IN', 'published'),
  ('d5ea0000-0000-7000-8000-000000000002', '5ea10000-0000-7000-8000-000000000001', 'ca5ea000-0000-7000-8000-000000000002', 'Zqtest Kurtha Silk Women', null, '{}', '6109', 'IN', 'published'),
  ('d5ea0000-0000-7000-8000-000000000003', '5ea10000-0000-7000-8000-000000000001', 'ca5ea000-0000-7000-8000-000000000003', 'Zqtest Chappal Leather', null, '{}', '6403', 'IN', 'published'),
  ('d5ea0000-0000-7000-8000-000000000004', '5ea10000-0000-7000-8000-000000000001', 'ca5ea000-0000-7000-8000-000000000001', 'Zqtest Saree Banarasi', null, '{}', '5007', 'NP', 'published'),
  ('d5ea0000-0000-7000-8000-000000000005', '5ea10000-0000-7000-8000-000000000001', 'ca5ea000-0000-7000-8000-000000000003', 'Zqtest Draft', null, '{}', '6109', 'IN', 'draft'),
  ('d5ea0000-0000-7000-8000-000000000006', '5ea10000-0000-7000-8000-000000000002', 'ca5ea000-0000-7000-8000-000000000003', 'Zqtest Suspended', null, '{}', '6109', 'IN', 'published'),
  ('d5ea0000-0000-7000-8000-000000000007', '5ea10000-0000-7000-8000-000000000001', 'ca5ea000-0000-7000-8000-000000000003', 'Zqtest Paused', null, '{}', '6109', 'IN', 'published'),
  ('d5ea0000-0000-7000-8000-000000000008', '5ea10000-0000-7000-8000-000000000001', 'ca5ea000-0000-7000-8000-000000000003', 'Zqtest Noprice', null, '{}', '6109', 'IN', 'published'),
  ('d5ea0000-0000-7000-8000-000000000009', '5ea10000-0000-7000-8000-000000000001', 'ca5ea000-0000-7000-8000-000000000004', 'Zqtest Hiddencat', null, '{}', '6109', 'IN', 'published');
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active)
  select ('c5ea0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         ('d5ea0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, 'S' || n, '{}', 'ready', null, 200000, true
    from generate_series(1, 9) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
  select ('e5ea0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         ('d5ea0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         case when n = 6 then '5ea10000-0000-7000-8000-000000000002' else '5ea10000-0000-7000-8000-000000000001' end::uuid,
         'sea-l' || n, case when n = 7 then 'paused' else 'live' end, now() - n * interval '1 hour'
    from generate_series(1, 9) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
  select ('c5ea0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         (array[50000, 90000, 30000, 150000, 10000, 10000, 10000, 10000, 10000])[n], 200000,
         tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'
    from generate_series(1, 9) n where n <> 8;
select inventory.receive_stock(('c5ea0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, 'f5ea0000-0000-7000-8000-0000000000f1',
                               '5ea10000-0000-7000-8000-000000000001', 10, '00000000-0000-7000-8000-000000000001')
  from generate_series(1, 9) n where n not in (3, 8);

-- 30 products for pagination: "Zqpage item n", category sea-home, price 100.00 + n rupees
insert into catalog.product (id, seller_id, category_id, title, attributes, hsn_code, origin_country, status)
  select ('d5ea1000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, '5ea10000-0000-7000-8000-000000000001',
         'ca5ea000-0000-7000-8000-000000000003', 'Zqpage item ' || n, '{}', '6109', 'IN', 'published'
    from generate_series(1, 30) n;
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active)
  select ('c5ea1000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea1000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         'P' || n, '{}', 'made_to_order', 3, 200000, true from generate_series(1, 30) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
  select ('e5ea1000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea1000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         '5ea10000-0000-7000-8000-000000000001', 'sea-pg' || lpad(n::text, 2, '0'), 'live', now() - (n + 20) * interval '1 minute'
    from generate_series(1, 30) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
  select ('c5ea1000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, 10000 + n * 100, 200000,
         tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001' from generate_series(1, 30) n;

-- ---------- the indexer ----------
select is((search.refresh_product_docs(array(select id from catalog.product where id::text like 'd5ea%')) ->> 'upserted')::int,
          38, 'indexer: 38 published fixture products get a document (draft excluded)');
select is((select count(*)::int from search.product_doc where product_id = 'd5ea0000-0000-7000-8000-000000000005'),
          0, 'indexer: a draft product has no document');
select is(search.refresh_product_docs(array(select id from catalog.product where id::text like 'd5ea%')),
          '{"upserted": 0, "deleted": 0, "skipped": false}'::jsonb, 'indexer is idempotent: a second run changes nothing');
select is((select category_ids from search.product_doc where product_id = 'd5ea0000-0000-7000-8000-000000000001'),
          array['ca5ea000-0000-7000-8000-000000000002', 'ca5ea000-0000-7000-8000-000000000001']::uuid[],
          'document category_ids = the category and its ancestors');
select is((select (tsv @@ to_tsquery('simple', 'kurta & koton')) from search.product_doc where product_id = 'd5ea0000-0000-7000-8000-000000000001'),
          true, 'document tsv is built over the phonetic form (cotton -> koton)');
select ok(not exists (select 1 from information_schema.columns where table_schema = 'search' and table_name = 'product_doc'
                        and column_name in ('price_paise', 'mrp_paise', 'stock_state', 'rating_avg', 'embedding')),
          'product_doc has no volatile columns (price, stock, rating) and no embedding yet');

-- ---------- search (anonymous browser) ----------
set local role anon;
select is((select array_agg(i ->> 'slug' order by i ->> 'slug') from jsonb_array_elements(api.search_products('kurta') -> 'items') i),
          array['sea-l1', 'sea-l2'], 'exact: "kurta" finds both kurta products (kurtha is the same word)');
select is((select array_agg(i ->> 'slug' order by i ->> 'slug') from jsonb_array_elements(api.search_products('kurtha') -> 'items') i),
          array['sea-l1', 'sea-l2'], 'Hinglish variant: "kurtha" finds the same set');
select is((select array_agg(i ->> 'slug' order by i ->> 'slug') from jsonb_array_elements(api.search_products('कुर्ता') -> 'items') i),
          array['sea-l1', 'sea-l2'], 'Devanagari: "कुर्ता" finds the same set');
select is(api.search_products('KURTA  Men!') -> 'items' -> 0 ->> 'slug', 'sea-l1',
          'case, spacing and punctuation do not matter; the product matching both words ranks first');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('bnarasi') -> 'items') i),
          array['sea-l4'], 'typo: "bnarasi" finds Banarasi (trigram retriever)');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('banaras') -> 'items') i),
          array['sea-l4'], 'prefix: "banaras" finds Banarasi');
select is(api.search_products('zqtest slipper') -> 'items' -> 0 ->> 'slug', 'sea-l3',
          'synonym at query time: "slipper" finds the chappal product and ranks it first (few exact hits: fuzzy ones follow)');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('slipper') -> 'items') i),
          array['sea-l3'], 'synonym: "slipper" alone finds only the chappal product');
select is((select (i ->> 'in_stock')::boolean from jsonb_array_elements(api.search_products('chapal') -> 'items') i),
          false, 'an out-of-stock product is listed with in_stock = false (same as browse)');
select is((select array_agg(i ->> 'slug' order by i ->> 'slug') from jsonb_array_elements(api.search_products('zqtest hamilton') -> 'items') i),
          array['sea-l1', 'sea-l2', 'sea-l3', 'sea-l4'], 'relaxed OR fallback: no AND match, so any word matches');
select is(jsonb_array_length(api.search_products('qqzzxxvv') -> 'items'), 0, 'no match: empty items, no error');
select is(jsonb_array_length(api.search_products('ifone 15 pro') -> 'items'), 0, 'the OR fallback ignores short words, numbers and prefixes: no junk results');
select is((select array_agg(i ->> 'slug' order by i ->> 'slug') from jsonb_array_elements(api.search_products('kurta ka') -> 'items') i),
          array['sea-l1', 'sea-l2'], 'filler words ("ka") are dropped from the query');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('ka') -> 'items') i), null, 'a query of only filler words is still searched (and finds nothing)');
select is(jsonb_array_length(api.search_products('!!!') -> 'items'), 0, 'only punctuation: empty items, no error');

-- purchasable exclusions: the same rules as api.list_products
select is((select array_agg(i ->> 'slug' order by i ->> 'slug') from jsonb_array_elements(api.search_products('zqtest') -> 'items') i),
          array['sea-l1', 'sea-l2', 'sea-l3', 'sea-l4'],
          'excluded: draft, suspended seller, paused listing, no price, inactive category');
reset role;
select is((select count(*)::int from search.product_doc where product_id in
            ('d5ea0000-0000-7000-8000-000000000006', 'd5ea0000-0000-7000-8000-000000000007',
             'd5ea0000-0000-7000-8000-000000000008', 'd5ea0000-0000-7000-8000-000000000009')),
          4, 'those four products DO have documents: they are removed by the live join, not by the index');
set local role anon;

-- card shape
select is((select array(select k from jsonb_object_keys(api.search_products('kurta') -> 'items' -> 0) k order by k)),
          array['category', 'image', 'in_stock', 'listing_id', 'mrp_paise', 'price_paise', 'product_id', 'seller', 'slug', 'title'],
          'card shape = api.list_products items');
select is(api.search_products('kurta') ->> 'tax_mode', 'placeholder_no_gst', 'tax_mode placeholder, like browse');
select is(api.search_products('kurta') -> 'query' ->> 'normalized', 'kurta', 'the normalised query is echoed');
select is((api.search_products('kurta') -> 'items' -> 0 ->> 'price_paise')::bigint, 50000::bigint, 'live price comes from the base tables');

-- filters
select is((select array_agg(i ->> 'slug' order by i ->> 'slug') from jsonb_array_elements(api.search_products('zqtest', '{"category_slug":"sea-clothes"}') -> 'items') i),
          array['sea-l1', 'sea-l2', 'sea-l4'], 'filter category: a parent category includes its children');
select is((select array_agg(i ->> 'slug' order by i ->> 'slug') from jsonb_array_elements(api.search_products('zqtest', '{"category_slug":"sea-kurtas"}') -> 'items') i),
          array['sea-l1', 'sea-l2'], 'filter category: a leaf category');
select is((select array_agg(i ->> 'slug' order by i ->> 'slug') from jsonb_array_elements(api.search_products('zqtest', '{"price_min_paise":40000,"price_max_paise":100000}') -> 'items') i),
          array['sea-l1', 'sea-l2'], 'filter price range (paise, inclusive)');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('zqtest', '{"origin_country":"np"}') -> 'items') i),
          array['sea-l4'], 'filter country of origin (case-insensitive)');
select is((select array_agg(i ->> 'slug' order by i ->> 'slug') from jsonb_array_elements(api.search_products('zqtest', '{"in_stock_only":true}') -> 'items') i),
          array['sea-l1', 'sea-l2', 'sea-l4'], 'filter in stock only');
select throws_ok($$select api.search_products('zqtest', '{"category_slug":"no-such-category"}')$$, 'P0001', 'not_found', 'unknown category: not_found');
select is(api.search_products('zqtest', '{"origin_country":"NP","in_stock_only":true,"category_slug":"sea-kurtas"}') -> 'items', '[]'::jsonb,
          'filters combine with AND');

-- facets
select is((select jsonb_object_agg(f ->> 'slug', f -> 'count') from jsonb_array_elements(api.search_products('zqtest') -> 'facets' -> 'categories') f),
          '{"sea-kurtas": 2, "sea-home": 1, "sea-clothes": 1}'::jsonb, 'facet: categories with counts');
select is(api.search_products('zqtest') -> 'facets' -> 'price', '{"min": 30000, "max": 150000}'::jsonb, 'facet: price range');
select is(api.search_products('zqtest') -> 'facets' -> 'in_stock', '{"in": 3, "out": 1}'::jsonb, 'facet: in-stock counts');
select is((select jsonb_object_agg(f ->> 'code', f -> 'count') from jsonb_array_elements(api.search_products('zqtest') -> 'facets' -> 'origin') f),
          '{"IN": 3, "NP": 1}'::jsonb, 'facet: country of origin');
select is(jsonb_array_length(api.search_products('zqtest', '{"category_slug":"sea-kurtas"}') -> 'facets' -> 'categories'), 3,
          'facets ignore the category filter, so the panel can widen it');
select is((api.search_products('zqtest', '{"price_min_paise":40000}') -> 'facets' -> 'price' ->> 'min')::bigint, 30000::bigint,
          'facet price ignores the price filter');

-- sorting
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('zqtest', '{}', null, 'price_asc') -> 'items') i),
          array['sea-l3', 'sea-l1', 'sea-l2', 'sea-l4'], 'sort price ascending');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('zqtest', '{}', null, 'price_desc') -> 'items') i),
          array['sea-l4', 'sea-l2', 'sea-l1', 'sea-l3'], 'sort price descending');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('zqtest', '{}', null, 'newest') -> 'items') i),
          array['sea-l1', 'sea-l2', 'sea-l3', 'sea-l4'], 'sort newest first');
select is((api.search_products('chapal') -> 'items' -> 0 ->> 'slug'), 'sea-l3', 'relevance: the exact word ranks');

-- pagination (keyset, stable, complete)
select is(jsonb_array_length(api.search_products('zqpage', '{}', null, 'price_asc', 10) -> 'items'), 10, 'page 1 has 10 items');
select is((api.search_products('zqpage', '{}', null, 'price_asc', 10) ->> 'has_more')::boolean, true, 'has_more on page 1');
select isnt(api.search_products('zqpage', '{}', null, 'price_asc', 10) ->> 'next_cursor', null, 'next_cursor on page 1');
select is(api.search_products('zqpage', '{}', null, 'price_asc', 1000) ->> 'has_more', 'false', 'limit is clamped to 60; 30 items fit one page');
reset role;
do $$
declare
  s text; c text; r jsonb; v_slugs text[]; v_all text[]; v_pages int;
begin
  foreach s in array array['price_asc', 'price_desc', 'relevance', 'newest'] loop
    c := null; v_all := '{}'; v_pages := 0;
    loop
      r := api.search_products('zqpage', '{}', null, s, 7, c);
      select array_agg(i ->> 'slug') into v_slugs from jsonb_array_elements(r -> 'items') i;
      v_all := v_all || v_slugs; v_pages := v_pages + 1;
      exit when not (r ->> 'has_more')::boolean or v_pages > 10;
      c := r ->> 'next_cursor';
    end loop;
    perform set_config('t.pages_' || s, v_pages::text, false);
    perform set_config('t.count_' || s, cardinality(v_all)::text, false);
    perform set_config('t.distinct_' || s, (select count(distinct x) from unnest(v_all) x)::text, false);
    perform set_config('t.first_' || s, v_all[1], false);
    perform set_config('t.last_' || s, v_all[cardinality(v_all)], false);
  end loop;
end $$;
select is(current_setting('t.pages_price_asc'), '5', 'keyset walk (7 per page): 5 pages for 30 items');
select is(current_setting('t.count_' || s), '30', s || ': the pages together hold all 30 items')
  from unnest(array['price_asc', 'price_desc', 'relevance', 'newest']) s;
select is(current_setting('t.distinct_' || s), '30', s || ': no item is repeated or skipped across pages (stable keyset)')
  from unnest(array['price_asc', 'price_desc', 'relevance', 'newest']) s;
select is(current_setting('t.first_price_asc') || '/' || current_setting('t.last_price_asc'), 'sea-pg01/sea-pg30', 'price_asc walks 01..30');
select is(current_setting('t.first_price_desc') || '/' || current_setting('t.last_price_desc'), 'sea-pg30/sea-pg01', 'price_desc walks 30..01');
select is(current_setting('t.first_newest') || '/' || current_setting('t.last_newest'), 'sea-pg01/sea-pg30', 'newest walks newest to oldest');

-- invalid input
set local role anon;
select throws_ok(format($$select api.search_products(%L)$$, q), 'P0001', 'invalid_input', 'invalid query: ' || coalesce(q, 'null'))
  from (values (''), ('   '), (null::text)) v(q);
select throws_ok($$select api.search_products('x', '{}', null, 'popularity')$$, 'P0001', 'invalid_input', 'unknown sort');
select throws_ok($$select api.search_products('x', '{}', null, 'relevance', 0)$$, 'P0001', 'invalid_input', 'limit 0');
select throws_ok($$select api.search_products('x', '{}', null, 'relevance', null)$$, 'P0001', 'invalid_input', 'limit null');
select throws_ok($$select api.search_products('x', '[]')$$, 'P0001', 'invalid_input', 'filters must be an object');
select throws_ok($$select api.search_products('x', '{"price_min_paise":"abc"}')$$, 'P0001', 'invalid_input', 'price is not a number');
select throws_ok($$select api.search_products('x', '{"price_min_paise":-5}')$$, 'P0001', 'invalid_input', 'negative price');
select throws_ok($$select api.search_products('x', '{"origin_country":"INDIA"}')$$, 'P0001', 'invalid_input', 'origin must be 2 letters');
select throws_ok($$select api.search_products('x', '{"in_stock_only":"maybe"}')$$, 'P0001', 'invalid_input', 'in_stock_only must be a boolean');
select throws_ok($$select api.search_products('x', '{}', null, 'relevance', 10, 'not-a-cursor!!')$$, 'P0001', 'invalid_input', 'garbage cursor');
select throws_ok(format($$select api.search_products('zqpage', '{}', null, 'price_desc', 5, %L)$$,
                        api.search_products('zqpage', '{}', null, 'price_asc', 5) ->> 'next_cursor'),
                 'P0001', 'invalid_input', 'a cursor from another sort order is refused');
select is(jsonb_array_length(api.search_products(repeat('kurta ', 100)) -> 'items'), 2, 'a very long query is cut to 200 characters and answered');
select is(api.search_products('kurta', '{}', '302001') ->> 'has_more', 'false', 'pincode is accepted and ignored');

-- ---------- query log ----------
reset role;
select ok((select count(*) from search.query_log where normalized = 'kurta') >= 3, 'searches are logged (first page only)');
select is((select count(*)::int from search.query_log where query = 'x'), 0, 'rejected requests are not logged');
select is((select user_id from search.query_log where normalized = 'kurta' order by id desc limit 1), null, 'anonymous search: user_id is null');
select is((select count(*)::int from search.query_log where char_length(query) > 100), 0, 'a query over 100 characters is not logged');
select is((select count(*)::int from search.query_log where query = 'zqpage'), 9,
          'zqpage: logged once per first-page call (3 + limit-1000 + 4 walks + 1 cursor source = 9), never for pages 2..n');

-- ---------- query log guard (0052, C-51) ----------
select has_trigger('search', 'query_log', 'query_log_guard', 'the query log has its guard trigger');
-- 1. dedupe: the same normalised query inside the window is logged once
update platform.config_value set value = '30'::jsonb where key = 'search.query_log.dedupe_seconds';
set local role anon;
select api.search_products('zqguard');
select api.search_products('ZQGUARD ');
select api.search_products('zqguard', '{"in_stock_only":true}');
select api.search_products('zqguard other');
reset role;
select is((select count(*)::int from search.query_log where normalized = search.phonetic('zqguard')), 1,
          'dedupe: the same query three times in the window is logged once');
select is((select count(*)::int from search.query_log where normalized = search.phonetic('zqguard other')), 1, 'dedupe: a different query is still logged');
-- the search itself still answers when its log row is dropped
select is(api.search_products('zqguard') ->> 'tax_mode', 'placeholder_no_gst', 'a dropped log row does not break the search');
-- 2. no approved row at all: the built-in default (10 s) applies
delete from platform.config_value where key = 'search.query_log.dedupe_seconds';
set local role anon;
select api.search_products('zqdefault');
select api.search_products('zqdefault');
reset role;
select is((select count(*)::int from search.query_log where normalized = search.phonetic('zqdefault')), 1, 'defaults: dedupe still applies with no config row');
-- 3. an unapproved row is ignored (two-person rule): its 0 would switch dedupe off if it counted
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('search.query_log.dedupe_seconds', 'global', '0'::jsonb, 'int', tstzrange('2026-01-01+00', null),
        '5ea10000-0000-7000-8000-0000000000c1', 'pgTAP: unapproved');
set local role anon;
select api.search_products('zqunappr');
select api.search_products('zqunappr');
reset role;
select is((select count(*)::int from search.query_log where normalized = search.phonetic('zqunappr')), 1, 'an unapproved config row is ignored');
delete from platform.config_value where key = 'search.query_log.dedupe_seconds';
-- 4. global cap per minute: allow exactly one more row, then the next distinct queries are dropped
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
select 'search.query_log.max_per_minute', 'global', to_jsonb(count(*) + 1), 'int', tstzrange('2026-01-01+00', null),
       '5ea10000-0000-7000-8000-0000000000c1', '5ea10000-0000-7000-8000-0000000000c2', 'pgTAP: cap'
  from search.query_log where at >= now() - interval '1 minute';
set local role anon;
select api.search_products('zqcap one');
select api.search_products('zqcap two');
select api.search_products('zqcap three');
reset role;
select is((select count(*)::int from search.query_log where normalized in (search.phonetic('zqcap one'), search.phonetic('zqcap two'), search.phonetic('zqcap three'))), 1, 'cap: only one more row fits in the minute');
update platform.config_value set value = '100000'::jsonb where key = 'search.query_log.max_per_minute';
set local role anon;
select api.search_products('zqcap four');
reset role;
select is((select count(*)::int from search.query_log where normalized = search.phonetic('zqcap four')), 1, 'cap: raising the limit lets rows in again');
delete from platform.config_value where key = 'search.query_log.max_per_minute';

-- ---------- autocomplete ----------
select ok((search.refresh_suggestions() ->> 'changed')::int >= 1, 'suggestions refreshed');
set local role anon;
select is((select array_agg(s ->> 'text') from jsonb_array_elements(api.search_suggest('zqte') -> 'suggestions') s where s ->> 'text' = 'zqtest'),
          array['zqtest'], 'suggest: a title word completes from a prefix');
select is((select array_agg(s ->> 'kind') from jsonb_array_elements(api.search_suggest('sea cl') -> 'suggestions') s), array['category'],
          'suggest: categories are suggested');
select is(api.search_suggest('  ') -> 'suggestions', '[]'::jsonb, 'suggest: blank prefix gives nothing');
select ok(api.search_suggest('कुर्') ? 'suggestions', 'suggest: Devanagari prefix is accepted');
select throws_ok($$select api.search_suggest(null)$$, 'P0001', 'invalid_input', 'suggest: null prefix');
select throws_ok($$select api.search_suggest('a', 0)$$, 'P0001', 'invalid_input', 'suggest: limit 0');
select ok(jsonb_array_length(api.search_suggest('z', 1000) -> 'suggestions') <= 10, 'suggest: limit is clamped to 10');

-- ---------- staleness: the index lags, the live join does not ----------
reset role;
update pricing.price set selling_paise = 77700 where sku_id = 'c5ea0000-0000-7000-8000-000000000001';
select is((select (i ->> 'price_paise')::bigint from jsonb_array_elements(api.search_products('kurta') -> 'items') i where i ->> 'slug' = 'sea-l1'),
          77700::bigint, 'a price change shows immediately (no reindex needed)');
update catalog.listing set status = 'paused' where id = 'e5ea0000-0000-7000-8000-000000000001';
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('kurta') -> 'items') i), array['sea-l2'],
          'a paused listing vanishes immediately even though its document still exists');
update catalog.product set title = 'Zqtest Dupatta Renamed', version = version + 1, updated_at = now()
 where id = 'd5ea0000-0000-7000-8000-000000000002';
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('dupatta') -> 'items') i), null,
          'before the refresh the old document still answers (stale text, never a stale price)');
select is((search.refresh_product_docs() ->> 'upserted')::int, 1, 'the cron call (no arguments) refreshes exactly the stale product');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('dupatta') -> 'items') i), array['sea-l2'],
          'after the refresh the new title is searchable');
update catalog.product set status = 'paused', version = version + 1, updated_at = now() where id = 'd5ea0000-0000-7000-8000-000000000004';
select is((search.refresh_product_docs() ->> 'deleted')::int, 1, 'an unpublished product has its document deleted');
select is((select count(*)::int from search.product_doc where product_id = 'd5ea0000-0000-7000-8000-000000000004'), 0, 'the document is gone');
select is((search.rebuild_all() ->> 'skipped'), 'false', 'rebuild_all runs');
select is((search.rebuild_all() ->> 'upserted')::int, 0, 'rebuild_all is idempotent: nothing changes the second time');

-- ---------- synonym trigger ----------
insert into search.synonym (term, equivalents) values ('Zqsyn Tohfa', array['Zqsyn Gift Items']);
select is((select term_key from search.synonym where term = 'Zqsyn Tohfa'), 'jksyn tohfa', 'synonym term key is the phonetic form');
select is((select equivalent_keys from search.synonym where term = 'Zqsyn Tohfa'), array['jksyn gift item'], 'equivalent keys are phonetic');
select throws_ok($$insert into search.synonym (term, equivalents) values ('!!!', array['x'])$$, 'P0001', 'invalid_input', 'a synonym term must normalise to something');

select * from finish();
rollback;
