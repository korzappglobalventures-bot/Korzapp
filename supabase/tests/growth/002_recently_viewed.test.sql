-- pgTAP: recently viewed (migration 0078, DBSCHEMA C-80): growth.recently_viewed_item, api.record_product_view /
-- recently_viewed_products / clear_recently_viewed, the cap (config recently_viewed.max_items, no row = 50) and the
-- privacy-centre hooks (export, erasure). Real callers (set local role authenticated + request.jwt.claims). Ids use the
-- 'f0780000' prefix; the whole file is rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures (as the wishlist test: P1 two variants, P2 one, P3 listing paused, P4 one variant without stock) ----------

-- ---------- fixtures ----------
insert into auth.users (id, email, phone) values
  ('f0780000-0000-7000-8000-0000000000a1', 'pgt-rv-1@korza.internal', '919999780001'),
  ('f0780000-0000-7000-8000-0000000000a2', 'pgt-rv-2@korza.internal', '919999780002');
insert into identity.user_profile (user_id, display_name) values
  ('f0780000-0000-7000-8000-0000000000a1', 'Rv One'), ('f0780000-0000-7000-8000-0000000000a2', 'Rv Two');
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('f0780000-0000-7000-8000-0000000000b1', '00000000-0000-7000-8000-000000000002', 'Rv Shop', 'pgt-rv-shop', 'B', '29', 'approved', now(), '00000000-0000-7000-8000-0000000000ff');
insert into catalog.category (id, slug, name) values ('f0780000-0000-7000-8000-0000000000c1', 'pgt-rv-cat', 'Rv category');
-- P1 two variants (multi), P2 one variant (single), P3 listing paused (unavailable), P4 one variant, no stock (out of stock)
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('f0780000-0000-7000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'f0780000-0000-7000-8000-0000000000b1',
       'f0780000-0000-7000-8000-0000000000c1', 'Rv product ' || n, '6109', 'published'
  from generate_series(1, 4) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise, active) values
  ('f0780000-0000-7000-8000-0000000002a1', 'f0780000-0000-7000-8000-000000000101', 'RV1A', 'ready', 100000, true),
  ('f0780000-0000-7000-8000-0000000002a2', 'f0780000-0000-7000-8000-000000000101', 'RV1B', 'ready', 100000, true),
  ('f0780000-0000-7000-8000-0000000002b1', 'f0780000-0000-7000-8000-000000000102', 'RV2',  'ready', 100000, true),
  ('f0780000-0000-7000-8000-0000000002c1', 'f0780000-0000-7000-8000-000000000103', 'RV3',  'ready', 100000, true),
  ('f0780000-0000-7000-8000-0000000002d1', 'f0780000-0000-7000-8000-000000000104', 'RV4',  'ready', 100000, true);
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('f0780000-0000-7000-8000-0000000003' || lpad(n::text, 2, '0'))::uuid,
       ('f0780000-0000-7000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'f0780000-0000-7000-8000-0000000000b1',
       'pgt-rv-l' || n, case when n = 3 then 'paused' else 'live' end
  from generate_series(1, 4) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select s, 40000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'
  from unnest(array['f0780000-0000-7000-8000-0000000002a1', 'f0780000-0000-7000-8000-0000000002a2', 'f0780000-0000-7000-8000-0000000002b1',
                    'f0780000-0000-7000-8000-0000000002c1', 'f0780000-0000-7000-8000-0000000002d1']::uuid[]) s;
select inventory.receive_stock(s, 'f0780000-0000-7000-8000-0000000000f1', 'f0780000-0000-7000-8000-0000000000b1', 5, '00000000-0000-7000-8000-000000000001')
  from unnest(array['f0780000-0000-7000-8000-0000000002a1', 'f0780000-0000-7000-8000-0000000002a2', 'f0780000-0000-7000-8000-0000000002b1',
                    'f0780000-0000-7000-8000-0000000002c1']::uuid[]) s;

-- A. Structure and privileges
select has_table('growth', 'recently_viewed_item', 'A. growth.recently_viewed_item exists');
select col_is_pk('growth', 'recently_viewed_item', array['user_id', 'product_id'], 'A. one row per customer per product');
select is((select relrowsecurity from pg_class where oid = 'growth.recently_viewed_item'::regclass), true, 'A. RLS is on');
select is(pg_get_userbyid((select relowner from pg_class where oid = 'growth.recently_viewed_item'::regclass))::text, 'r_growth', 'A. owned by r_growth');
select is(has_table_privilege(r, 'growth.recently_viewed_item', p), false, 'A. ' || r || ' has no direct ' || p)
  from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p;
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'A. api.' || p.proname || ' is SECURITY DEFINER, empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('record_product_view', 'recently_viewed_products', 'clear_recently_viewed');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(rname, expected)
 cross join (values ('api.record_product_view(uuid)'), ('api.recently_viewed_products(int, uuid)'), ('api.clear_recently_viewed()')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'api'::regnamespace and a.grantee = 0 and p.proname in ('record_product_view', 'recently_viewed_products', 'clear_recently_viewed')), 0, 'A. none is executable by PUBLIC');

-- B. Callers
select throws_ok($$select api.record_product_view('f0780000-0000-7000-8000-000000000102')$$, 'P0001', 'forbidden', 'B. record without a user: forbidden');
select throws_ok($$select api.recently_viewed_products()$$, 'P0001', 'forbidden', 'B. list without a user: forbidden');
select throws_ok($$select api.clear_recently_viewed()$$, 'P0001', 'forbidden', 'B. clear without a user: forbidden');
set local role anon;
select throws_ok($$select api.recently_viewed_products()$$, '42501', null, 'B. anon cannot call the list (permission denied)');
select throws_ok($$select api.record_product_view('f0780000-0000-7000-8000-000000000102')$$, '42501', null, 'B. anon cannot record (permission denied)');
reset role;

-- C. Recording
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0780000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select api.record_product_view(null)$$, 'P0001', 'invalid_input', 'C. null product: invalid_input');
select is(api.record_product_view(gen_random_uuid()) ->> 'recorded', 'false', 'C. an unknown product is a silent no-op');
select is(api.record_product_view('f0780000-0000-7000-8000-000000000103') ->> 'recorded', 'false', 'C. a product whose listing is paused is a silent no-op');
select is(api.record_product_view('f0780000-0000-7000-8000-000000000102') ->> 'recorded', 'true', 'C. a product for sale is recorded');
select is(api.record_product_view('f0780000-0000-7000-8000-000000000102') ->> 'recorded', 'true', 'C. viewing it again is fine');
reset role;
select is((select count(*)::int from growth.recently_viewed_item where user_id = 'f0780000-0000-7000-8000-0000000000a1'), 1, 'C. one row only: the second view upserted, the paused product left none');
select is((select viewed_at from growth.recently_viewed_item where user_id = 'f0780000-0000-7000-8000-0000000000a1'), now(), 'C. a view inside 60 seconds does not write again (viewed_at unchanged)');
update growth.recently_viewed_item set viewed_at = now() - interval '2 minutes' where user_id = 'f0780000-0000-7000-8000-0000000000a1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0780000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select api.record_product_view('f0780000-0000-7000-8000-000000000102');
reset role;
select is((select viewed_at from growth.recently_viewed_item where user_id = 'f0780000-0000-7000-8000-0000000000a1'), now(), 'C. after a minute the view bumps viewed_at');
select is((select count(*)::int from growth.recently_viewed_item where user_id = 'f0780000-0000-7000-8000-0000000000a1'), 1, 'C. still one row');

-- D. The rail
delete from growth.recently_viewed_item;
insert into growth.recently_viewed_item (user_id, product_id, viewed_at) values
  ('f0780000-0000-7000-8000-0000000000a1', 'f0780000-0000-7000-8000-000000000101', now() - interval '4 minutes'), ('f0780000-0000-7000-8000-0000000000a1', 'f0780000-0000-7000-8000-000000000102', now() - interval '3 minutes'),
  ('f0780000-0000-7000-8000-0000000000a1', 'f0780000-0000-7000-8000-000000000103', now() - interval '2 minutes'), ('f0780000-0000-7000-8000-0000000000a1', 'f0780000-0000-7000-8000-000000000104', now() - interval '1 minute');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0780000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
create temp table r1 as select api.recently_viewed_products() as j;
select is((select jsonb_array_length(j -> 'items') from r1), 3, 'D. three items: the paused product is left out');
select is((select array_agg(e ->> 'product_id' order by o) from r1, jsonb_array_elements(j -> 'items') with ordinality x(e, o)),
          array['f0780000-0000-7000-8000-000000000104', 'f0780000-0000-7000-8000-000000000102', 'f0780000-0000-7000-8000-000000000101'], 'D. newest first');
select is((select (j -> 'items' -> 0 ->> 'in_stock')::boolean from r1), false, 'D. live stock: the stockless product is out of stock');
select is((select (j -> 'items' -> 1 ->> 'price_paise')::int from r1), 40000, 'D. live price');
select ok((select (j -> 'items' -> 0) ?& array['listing_id', 'slug', 'title', 'mrp_paise', 'image', 'category', 'seller', 'viewed_at'] from r1), 'D. the card fields are there');
select is((select array_agg(e ->> 'product_id' order by o) from jsonb_array_elements(api.recently_viewed_products(12, 'f0780000-0000-7000-8000-000000000104') -> 'items') with ordinality x(e, o)),
          array['f0780000-0000-7000-8000-000000000102', 'f0780000-0000-7000-8000-000000000101'], 'D. the product being viewed is excluded');
select is(jsonb_array_length(api.recently_viewed_products(1) -> 'items'), 1, 'D. limit 1 returns 1');
select throws_ok($$select api.recently_viewed_products(0)$$, 'P0001', 'invalid_input', 'D. limit 0: invalid_input');
select is((select array_length(regexp_split_to_array(p.prosrc, 'search\.live_rows'), 1) - 1 from pg_proc p where p.oid = 'api.recently_viewed_products(int, uuid)'::regprocedure),
          1, 'D. one call to search.live_rows (no second projection)');
select ok((select p.prosrc !~* '\m(loop|foreach)\M' and p.prosrc !~* '\mfor\s+\w+\s+in\M' from pg_proc p where p.oid = 'api.recently_viewed_products(int, uuid)'::regprocedure),
          'D. no per-item loop');
reset role;

-- E. Another customer's history is invisible and untouchable
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0780000-0000-7000-8000-0000000000a2","role":"authenticated"}', true);
select is(jsonb_array_length(api.recently_viewed_products() -> 'items'), 0, 'E. user 2 sees none of user 1''s history');
select is(api.clear_recently_viewed(), 0, 'E. user 2''s clear removes nothing of user 1''s');
select is(api.record_product_view('f0780000-0000-7000-8000-000000000102') ->> 'recorded', 'true', 'E. user 2 records the same product independently');
reset role;
select is((select count(*)::int from growth.recently_viewed_item where user_id = 'f0780000-0000-7000-8000-0000000000a1'), 4, 'E. user 1''s four rows are untouched');
select is((select count(*)::int from growth.recently_viewed_item where user_id = 'f0780000-0000-7000-8000-0000000000a2'), 1, 'E. user 2 has their own row');

-- F. The cap: config recently_viewed.max_items; no row = 50
select is(growth.recently_viewed_cap(), 50, 'F. no config row: 50');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('recently_viewed.max_items', 'global', '0'::jsonb, 'int', tstzrange(now() - interval '1 minute', null, '[)'),
        'f0780000-0000-7000-8000-0000000000c2', 'f0780000-0000-7000-8000-0000000000c3', 'pgTAP: malformed cap');
select is(growth.recently_viewed_cap(), 50, 'F. a malformed row (0) is ignored: 50');
delete from platform.config_value where key = 'recently_viewed.max_items';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('recently_viewed.max_items', 'global', '2'::jsonb, 'int', tstzrange(now() - interval '1 minute', null, '[)'),
        'f0780000-0000-7000-8000-0000000000c2', 'f0780000-0000-7000-8000-0000000000c3', 'pgTAP: cap');
select is(growth.recently_viewed_cap(), 2, 'F. an approved row sets the cap');
delete from growth.recently_viewed_item where user_id = 'f0780000-0000-7000-8000-0000000000a1';
insert into growth.recently_viewed_item (user_id, product_id, viewed_at) values
  ('f0780000-0000-7000-8000-0000000000a1', 'f0780000-0000-7000-8000-000000000101', now() - interval '3 minutes'), ('f0780000-0000-7000-8000-0000000000a1', 'f0780000-0000-7000-8000-000000000102', now() - interval '2 minutes');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0780000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is(api.record_product_view('f0780000-0000-7000-8000-000000000104') ->> 'recorded', 'true', 'F. a new product over the cap is recorded');
reset role;
select is((select count(*)::int from growth.recently_viewed_item where user_id = 'f0780000-0000-7000-8000-0000000000a1'), 2, 'F. the history is pruned back to the cap');
select is((select array_agg(product_id order by viewed_at desc) from growth.recently_viewed_item where user_id = 'f0780000-0000-7000-8000-0000000000a1'),
          array['f0780000-0000-7000-8000-000000000104', 'f0780000-0000-7000-8000-000000000102']::uuid[], 'F. the oldest went, the newest stayed');
select is((select count(*)::int from growth.recently_viewed_item where user_id = 'f0780000-0000-7000-8000-0000000000a2'), 1, 'F. pruning never touches another customer');
delete from platform.config_value where key = 'recently_viewed.max_items';

-- G. Clear
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0780000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is(api.clear_recently_viewed(), 2, 'G. clear returns how many rows went');
select is(jsonb_array_length(api.recently_viewed_products() -> 'items'), 0, 'G. the rail is empty');
select is(api.clear_recently_viewed(), 0, 'G. clearing again is fine');
reset role;
select is((select count(*)::int from growth.recently_viewed_item where user_id = 'f0780000-0000-7000-8000-0000000000a2'), 1, 'G. another customer''s history is untouched');

-- H. Privacy centre: export includes it, erasure deletes it, and nothing the earlier versions did is lost
insert into growth.recently_viewed_item (user_id, product_id, viewed_at) values
  ('f0780000-0000-7000-8000-0000000000a1', 'f0780000-0000-7000-8000-000000000101', now() - interval '3 minutes'), ('f0780000-0000-7000-8000-0000000000a1', 'f0780000-0000-7000-8000-000000000102', now() - interval '2 minutes');
insert into compliance.data_export_request (id, user_id, status) values ('f0780000-0000-7000-8000-0000000004e1', 'f0780000-0000-7000-8000-0000000000a1', 'building');
select is(jsonb_array_length(compliance.build_export('f0780000-0000-7000-8000-0000000004e1') -> 'recently_viewed'), 2, 'H. the export lists the viewed products');
select is(compliance.build_export('f0780000-0000-7000-8000-0000000004e1') -> 'recently_viewed' -> 0 ? 'viewed_at', true, 'H. with the view date');
select is(compliance.build_export('f0780000-0000-7000-8000-0000000004e1') ?& array['wishlist', 'reviews', 'questions', 'answers', 'orders', 'addresses', 'consents'], true,
          'H. every earlier export section (0064, 0068, 0077) is still there');
select ok((select p.prosrc like '%growth.wishlist_item%' and p.prosrc like '%reviews.review%' and p.prosrc like '%reviews.question%'
                  and p.prosrc like '%reviews.answer%' and p.prosrc like '%growth.recently_viewed_item%'
             from pg_proc p where p.oid = 'compliance.erase_user(uuid)'::regprocedure),
          'H. erase_user still handles the wishlist and the reviews (0077 anonymisation) and now the history');
insert into compliance.erasure_request (id, user_id, status, requested_at, due_at)
values ('f0780000-0000-7000-8000-0000000004f1', 'f0780000-0000-7000-8000-0000000000a1', 'pending', now() - interval '30 days', now() - interval '1 day');
select is(compliance.erase_user('f0780000-0000-7000-8000-0000000004f1'), true, 'H. the erasure runs');
select is((select count(*)::int from growth.recently_viewed_item where user_id = 'f0780000-0000-7000-8000-0000000000a1'), 0, 'H. the browsing history is gone');
select is((select count(*)::int from growth.recently_viewed_item where user_id = 'f0780000-0000-7000-8000-0000000000a2'), 1, 'H. another customer''s history is untouched');

select * from finish();
rollback;
