-- pgTAP: wishlist (migration 0068, DBSCHEMA C-69): growth.wishlist_item, api.wishlist_add / remove / list / product_ids,
-- the optional cap (config wishlist.max_items, no row = no cap), and the privacy-centre hooks (export, erasure).
-- Everything runs as real callers (set local role authenticated + request.jwt.claims). Ids use the 'f0670000' prefix;
-- the whole file is rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures ----------
insert into auth.users (id, email, phone) values
  ('f0670000-0000-7000-8000-0000000000a1', 'pgt-wl-1@korza.internal', '919999670001'),
  ('f0670000-0000-7000-8000-0000000000a2', 'pgt-wl-2@korza.internal', '919999670002');
insert into identity.user_profile (user_id, display_name) values
  ('f0670000-0000-7000-8000-0000000000a1', 'Wl One'), ('f0670000-0000-7000-8000-0000000000a2', 'Wl Two');
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('f0670000-0000-7000-8000-0000000000b1', '00000000-0000-7000-8000-000000000002', 'Wl Shop', 'pgt-wl-shop', 'B', '29', 'approved', now(), '00000000-0000-7000-8000-0000000000ff');
insert into catalog.category (id, slug, name) values ('f0670000-0000-7000-8000-0000000000c1', 'pgt-wl-cat', 'Wl category');
-- P1 two variants (multi), P2 one variant (single), P3 listing paused (unavailable), P4 one variant, no stock (out of stock)
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('f0670000-0000-7000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'f0670000-0000-7000-8000-0000000000b1',
       'f0670000-0000-7000-8000-0000000000c1', 'Wl product ' || n, '6109', 'published'
  from generate_series(1, 4) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise, active) values
  ('f0670000-0000-7000-8000-0000000002a1', 'f0670000-0000-7000-8000-000000000101', 'WL1A', 'ready', 100000, true),
  ('f0670000-0000-7000-8000-0000000002a2', 'f0670000-0000-7000-8000-000000000101', 'WL1B', 'ready', 100000, true),
  ('f0670000-0000-7000-8000-0000000002b1', 'f0670000-0000-7000-8000-000000000102', 'WL2',  'ready', 100000, true),
  ('f0670000-0000-7000-8000-0000000002c1', 'f0670000-0000-7000-8000-000000000103', 'WL3',  'ready', 100000, true),
  ('f0670000-0000-7000-8000-0000000002d1', 'f0670000-0000-7000-8000-000000000104', 'WL4',  'ready', 100000, true);
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('f0670000-0000-7000-8000-0000000003' || lpad(n::text, 2, '0'))::uuid,
       ('f0670000-0000-7000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'f0670000-0000-7000-8000-0000000000b1',
       'pgt-wl-l' || n, case when n = 3 then 'paused' else 'live' end
  from generate_series(1, 4) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select s, 40000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'
  from unnest(array['f0670000-0000-7000-8000-0000000002a1', 'f0670000-0000-7000-8000-0000000002a2', 'f0670000-0000-7000-8000-0000000002b1',
                    'f0670000-0000-7000-8000-0000000002c1', 'f0670000-0000-7000-8000-0000000002d1']::uuid[]) s;
select inventory.receive_stock(s, 'f0670000-0000-7000-8000-0000000000f1', 'f0670000-0000-7000-8000-0000000000b1', 5, '00000000-0000-7000-8000-000000000001')
  from unnest(array['f0670000-0000-7000-8000-0000000002a1', 'f0670000-0000-7000-8000-0000000002a2', 'f0670000-0000-7000-8000-0000000002b1',
                    'f0670000-0000-7000-8000-0000000002c1']::uuid[]) s;

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_table('growth', 'wishlist_item', 'A. growth.wishlist_item exists');
select col_is_pk('growth', 'wishlist_item', array['user_id', 'product_id'], 'A. one row per customer per product');
select is((select relrowsecurity from pg_class where oid = 'growth.wishlist_item'::regclass), true, 'A. RLS is on');
select is(pg_get_userbyid((select relowner from pg_class where oid = 'growth.wishlist_item'::regclass))::text, 'r_growth', 'A. owned by r_growth');
select is(has_table_privilege(r, 'growth.wishlist_item', p), false, 'A. ' || r || ' has no direct ' || p)
  from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p;
select has_function('api'::name, f.n::name, f.a::name[], 'A. api.' || f.n || ' exists')
  from (values ('wishlist_add', array['uuid']), ('wishlist_remove', array['uuid']), ('wishlist_product_ids', array[]::text[]),
               ('wishlist_list', array['integer', 'timestamp with time zone', 'uuid'])) f(n, a);
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'A. api.' || p.proname || ' is SECURITY DEFINER, empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname like 'wishlist\_%';
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(rname, expected)
 cross join (values ('api.wishlist_add(uuid)'), ('api.wishlist_remove(uuid)'), ('api.wishlist_product_ids()'),
                    ('api.wishlist_list(int, timestamptz, uuid)')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'api'::regnamespace and a.grantee = 0 and p.proname like 'wishlist\_%'), 0, 'A. none is executable by PUBLIC');

-- ============================================================================
-- B. No subject: forbidden
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.wishlist_add('f0670000-0000-7000-8000-000000000102')$$, 'P0001', 'forbidden', 'B. add without a user: forbidden');
select throws_ok($$select api.wishlist_remove('f0670000-0000-7000-8000-000000000102')$$, 'P0001', 'forbidden', 'B. remove without a user: forbidden');
select throws_ok($$select api.wishlist_list()$$, 'P0001', 'forbidden', 'B. list without a user: forbidden');
select throws_ok($$select api.wishlist_product_ids()$$, 'P0001', 'forbidden', 'B. product_ids without a user: forbidden');
reset role;
set local role anon;
select throws_ok($$select api.wishlist_list()$$, '42501', null, 'B. anon cannot call the list (permission denied)');
reset role;

-- ============================================================================
-- C. User 1: add, idempotency, validation
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0670000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select api.wishlist_add(null)$$, 'P0001', 'invalid_input', 'C. null product: invalid_input');
select throws_ok($$select api.wishlist_add(gen_random_uuid())$$, 'P0001', 'not_found', 'C. unknown product: not_found');
select throws_ok($$select api.wishlist_add('f0670000-0000-7000-8000-000000000103')$$, 'P0001', 'not_found', 'C. a product whose listing is paused cannot be added');
select is(api.wishlist_add('f0670000-0000-7000-8000-000000000101') ->> 'saved', 'true', 'C. add a multi-variant product');
select is(api.wishlist_add('f0670000-0000-7000-8000-000000000101') ->> 'saved', 'true', 'C. adding it again is fine');
select is(api.wishlist_add('f0670000-0000-7000-8000-000000000102') ->> 'saved', 'true', 'C. add a single-variant product');
select is(api.wishlist_add('f0670000-0000-7000-8000-000000000104') ->> 'saved', 'true', 'C. add an out-of-stock (still listed) product');
reset role;
select is((select count(*)::int from growth.wishlist_item where user_id = 'f0670000-0000-7000-8000-0000000000a1'), 3, 'C. three rows, the duplicate add made none');

-- ============================================================================
-- D. List shape: live price/stock reused from search.live_rows, skus, unavailable
-- ============================================================================
-- the listing of P2 is saved first then paused later: build that case with a row inserted directly (P3 cannot be added)
insert into growth.wishlist_item (user_id, product_id, created_at)
values ('f0670000-0000-7000-8000-0000000000a1', 'f0670000-0000-7000-8000-000000000103', now() - interval '1 hour');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0670000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
create temp table l1 as select api.wishlist_list() as j;
grant select on l1 to authenticated;
select is((select (j ->> 'total')::int from l1), 4, 'D. total counts every saved row');
select is((select jsonb_array_length(j -> 'items') from l1), 4, 'D. nothing is dropped silently');
select is((select j -> 'items' -> 3 ->> 'product_id' from l1), 'f0670000-0000-7000-8000-000000000103', 'D. oldest last');
select is((select (j -> 'items' -> 3 ->> 'unavailable')::boolean from l1), true, 'D. the paused product is marked unavailable');
select ok(not ((select j -> 'items' -> 3 from l1) ? 'price_paise'), 'D. and carries no price');
select is((select (e ->> 'price_paise')::int from l1, jsonb_array_elements(j -> 'items') e where e ->> 'product_id' = 'f0670000-0000-7000-8000-000000000102'),
          40000, 'D. live price comes through');
select is((select (e ->> 'in_stock')::boolean from l1, jsonb_array_elements(j -> 'items') e where e ->> 'product_id' = 'f0670000-0000-7000-8000-000000000102'),
          true, 'D. in stock');
select is((select (e ->> 'in_stock')::boolean from l1, jsonb_array_elements(j -> 'items') e where e ->> 'product_id' = 'f0670000-0000-7000-8000-000000000104'),
          false, 'D. out of stock is shown as such, not hidden');
select is((select (e ->> 'sku_count')::int from l1, jsonb_array_elements(j -> 'items') e where e ->> 'product_id' = 'f0670000-0000-7000-8000-000000000101'),
          2, 'D. the multi-variant product has sku_count 2');
select is((select e ->> 'sku_id' from l1, jsonb_array_elements(j -> 'items') e where e ->> 'product_id' = 'f0670000-0000-7000-8000-000000000101'),
          null, 'D. and no sku_id (the customer picks on the product page)');
select is((select e ->> 'sku_id' from l1, jsonb_array_elements(j -> 'items') e where e ->> 'product_id' = 'f0670000-0000-7000-8000-000000000102'),
          'f0670000-0000-7000-8000-0000000002b1', 'D. the single-variant product names its sku_id');
select is((api.wishlist_product_ids() -> 'product_ids') @> '["f0670000-0000-7000-8000-000000000102"]'::jsonb, true, 'D. product_ids lists saved ids');
select is(jsonb_array_length(api.wishlist_product_ids() -> 'product_ids'), 4, 'D. including the unavailable one');

-- keyset paging
select is((select jsonb_array_length(api.wishlist_list(2) -> 'items')), 2, 'D. limit 2 returns 2');
select is((api.wishlist_list(2) ->> 'has_more')::boolean, true, 'D. has_more');
create temp table l2 as select api.wishlist_list(2) as j;
grant select on l2 to authenticated;
select is((select jsonb_array_length(api.wishlist_list(2, (j -> 'next' ->> 'before_at')::timestamptz, (j -> 'next' ->> 'before_id')::uuid) -> 'items') from l2),
          2, 'D. the next page has the other 2');
select is((select (api.wishlist_list(2, (j -> 'next' ->> 'before_at')::timestamptz, (j -> 'next' ->> 'before_id')::uuid) ->> 'has_more')::boolean from l2),
          false, 'D. and is the last');
select throws_ok($$select api.wishlist_list(0)$$, 'P0001', 'invalid_input', 'D. limit 0: invalid_input');
select throws_ok($$select api.wishlist_list(10, now(), null)$$, 'P0001', 'invalid_input', 'D. a half cursor: invalid_input');
reset role;

-- one set-based statement: a single search.live_rows call, no loop in the function
select is((select array_length(regexp_split_to_array(p.prosrc, 'search\.live_rows'), 1) - 1 from pg_proc p where p.oid = 'api.wishlist_list(int, timestamptz, uuid)'::regprocedure),
          1, 'D. the list calls search.live_rows exactly once (the price/stock projection is reused, not rebuilt)');
select ok((select p.prosrc !~* '\m(loop|foreach)\M' and p.prosrc !~* '\mfor\s+\w+\s+in\M' from pg_proc p where p.oid = 'api.wishlist_list(int, timestamptz, uuid)'::regprocedure),
          'D. and has no loop (no per-item queries)');

-- ============================================================================
-- E. Isolation: another customer
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0670000-0000-7000-8000-0000000000a2","role":"authenticated"}', true);
select is((api.wishlist_list() ->> 'total')::int, 0, 'E. user 2 sees none of user 1''s items');
select is(jsonb_array_length(api.wishlist_product_ids() -> 'product_ids'), 0, 'E. nor their ids');
select is(api.wishlist_remove('f0670000-0000-7000-8000-000000000102'), false, 'E. user 2 cannot remove user 1''s row (nothing removed)');
select is(api.wishlist_add('f0670000-0000-7000-8000-000000000102') ->> 'saved', 'true', 'E. user 2 saves the same product independently');
reset role;
select is((select count(*)::int from growth.wishlist_item where user_id = 'f0670000-0000-7000-8000-0000000000a1' and product_id = 'f0670000-0000-7000-8000-000000000102'), 1,
          'E. user 1''s row is still there');

-- ============================================================================
-- F. Remove: idempotent, works for a delisted product
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0670000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is(api.wishlist_remove('f0670000-0000-7000-8000-000000000103'), true, 'F. removing a delisted (paused) product works, no error');
select is(api.wishlist_remove('f0670000-0000-7000-8000-000000000103'), false, 'F. removing it again: false, no error');
select is(api.wishlist_remove(gen_random_uuid()), false, 'F. an unknown id: false, no error');
select throws_ok($$select api.wishlist_remove(null)$$, 'P0001', 'invalid_input', 'F. null: invalid_input');
reset role;
-- a product that is unpublished after being saved
update catalog.product set status = 'archived' where id = 'f0670000-0000-7000-8000-000000000104';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0670000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is((select (e ->> 'unavailable')::boolean from jsonb_array_elements(api.wishlist_list() -> 'items') e where e ->> 'product_id' = 'f0670000-0000-7000-8000-000000000104'),
          true, 'F. an archived product is listed as unavailable');
select is(api.wishlist_remove('f0670000-0000-7000-8000-000000000104'), true, 'F. and can be removed');
reset role;

-- ============================================================================
-- G. The cap: config wishlist.max_items; no row = no cap
-- ============================================================================
select is(growth.wishlist_cap(), null, 'G. no config row: no cap');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('wishlist.max_items', 'global', '2'::jsonb, 'int', tstzrange(now() - interval '1 minute', null, '[)'),
        'f0670000-0000-7000-8000-0000000000c2', 'f0670000-0000-7000-8000-0000000000c3', 'pgTAP: wishlist cap');
select is(growth.wishlist_cap(), 2, 'G. an approved row sets the cap');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0670000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
-- user 1 holds P1 and P2 = 2 items now
select is(api.wishlist_add('f0670000-0000-7000-8000-000000000101') ->> 'saved', 'true', 'G. re-adding a saved item at the cap is fine');
reset role;
update catalog.product set status = 'published' where id = 'f0670000-0000-7000-8000-000000000104';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0670000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select api.wishlist_add('f0670000-0000-7000-8000-000000000104')$$, 'P0001', 'wishlist_full', 'G. a new item over the cap: wishlist_full');
select is(api.wishlist_remove('f0670000-0000-7000-8000-000000000102'), true, 'G. removing frees a slot');
select is(api.wishlist_add('f0670000-0000-7000-8000-000000000104') ->> 'saved', 'true', 'G. and a new item fits');
reset role;

-- ============================================================================
-- H. Privacy centre: export includes it, erasure deletes it
-- ============================================================================
insert into compliance.data_export_request (id, user_id, status) values ('f0670000-0000-7000-8000-0000000004e1', 'f0670000-0000-7000-8000-0000000000a1', 'building');
select is((select jsonb_array_length(compliance.build_export('f0670000-0000-7000-8000-0000000004e1') -> 'wishlist')), 2, 'H. the export lists the saved products');
select is((select compliance.build_export('f0670000-0000-7000-8000-0000000004e1') -> 'wishlist' -> 0 ? 'saved_at'), true, 'H. with the save date');
insert into compliance.erasure_request (id, user_id, status, requested_at, due_at)
values ('f0670000-0000-7000-8000-0000000004f1', 'f0670000-0000-7000-8000-0000000000a1', 'pending', now() - interval '30 days', now() - interval '1 day');
select is(compliance.erase_user('f0670000-0000-7000-8000-0000000004f1'), true, 'H. the erasure runs');
select is((select count(*)::int from growth.wishlist_item where user_id = 'f0670000-0000-7000-8000-0000000000a1'), 0, 'H. the saved list is gone');
select is((select count(*)::int from growth.wishlist_item where user_id = 'f0670000-0000-7000-8000-0000000000a2'), 1, 'H. another customer''s list is untouched');

select * from finish();
rollback;
