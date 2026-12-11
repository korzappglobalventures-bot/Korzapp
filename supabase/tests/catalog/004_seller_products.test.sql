-- pgTAP: the seller's own product list (migration 0056, DBSCHEMA C-57): api.seller_products.
-- Users (hex uuids, rolled back): 01 owner of S1, 02 owner of S2, 03 customer. S1 has five products, S2 one.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure and privileges ----------
select has_function('api', 'seller_products', array['text', 'text', 'integer', 'jsonb']::name[], 'api.seller_products exists');
select ok((select prosecdef from pg_proc where oid = 'api.seller_products(text,text,integer,jsonb)'::regprocedure), 'it is SECURITY DEFINER');
select ok((select proconfig from pg_proc where oid = 'api.seller_products(text,text,integer,jsonb)'::regprocedure) @> array['search_path=""'], 'it pins an empty search_path');
select is(has_function_privilege(r, 'api.seller_products(text,text,integer,jsonb)', 'EXECUTE'), e, r || ' EXECUTE = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);

-- ---------- fixtures (as the migrating role) ----------
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, created_by) values
  ('5e570000-0000-7000-8000-000000000001', '0a570000-0000-7000-8000-000000000001', 'List One', 'pgt-list-one', 'B', '08', 'applied', null),
  ('5e570000-0000-7000-8000-000000000002', '0a570000-0000-7000-8000-000000000002', 'List Two', 'pgt-list-two', 'B', '08', 'applied', null);
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a570000-0000-7000-8000-000000000001', '5e570000-0000-7000-8000-000000000001'),
               ('0a570000-0000-7000-8000-000000000002', '5e570000-0000-7000-8000-000000000002')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into catalog.category (id, slug, name) values ('ca570000-0000-7000-8000-000000000001', 'pgt-list-cat', 'List Category');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status, updated_at) values
  ('d5700000-0000-7000-8000-000000000001', '5e570000-0000-7000-8000-000000000001', 'ca570000-0000-7000-8000-000000000001', 'Blue Pot',         '6109', 'published', now() - interval '1 hour'),
  ('d5700000-0000-7000-8000-000000000002', '5e570000-0000-7000-8000-000000000001', 'ca570000-0000-7000-8000-000000000001', 'Draft Lamp',       '6109', 'draft',     now() - interval '2 hours'),
  ('d5700000-0000-7000-8000-000000000003', '5e570000-0000-7000-8000-000000000001', 'ca570000-0000-7000-8000-000000000001', '100% Cotton_Shawl', '6109', 'paused',    now() - interval '3 hours'),
  ('d5700000-0000-7000-8000-000000000004', '5e570000-0000-7000-8000-000000000001', 'ca570000-0000-7000-8000-000000000001', 'Old Archived',     '6109', 'archived',  now() - interval '4 hours'),
  ('d5700000-0000-7000-8000-000000000005', '5e570000-0000-7000-8000-000000000001', 'ca570000-0000-7000-8000-000000000001', 'Rejected Rug',     '6109', 'rejected',  now() - interval '5 hours'),
  ('d5700000-0000-7000-8000-000000000006', '5e570000-0000-7000-8000-000000000002', 'ca570000-0000-7000-8000-000000000001', 'Other Seller Item', '6109', 'published', now());
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active) values
  ('c5700000-0000-7000-8000-000000000001', 'd5700000-0000-7000-8000-000000000001', 'A1', '{}', 'ready', null, 100000, true),
  ('c5700000-0000-7000-8000-000000000002', 'd5700000-0000-7000-8000-000000000001', 'A2', '{}', 'ready', null, 90000, true),
  ('c5700000-0000-7000-8000-000000000003', 'd5700000-0000-7000-8000-000000000001', 'A3', '{}', 'ready', null, 90000, false),
  ('c5700000-0000-7000-8000-000000000004', 'd5700000-0000-7000-8000-000000000003', 'B1', '{}', 'made_to_order', 5, 50000, true);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e5700000-0000-7000-8000-000000000001', 'd5700000-0000-7000-8000-000000000001', '5e570000-0000-7000-8000-000000000001', 'pgt-list-l1', 'live');
insert into catalog.media (id, owner_type, owner_id, kind, storage_path, alt_text, position, status) values
  (gen_random_uuid(), 'product', 'd5700000-0000-7000-8000-000000000001', 'image', 'products/pot.webp', 'A blue pot', 0, 'ready'),
  (gen_random_uuid(), 'product', 'd5700000-0000-7000-8000-000000000001', 'image', 'products/unready.webp', null, 0, 'processing');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('c5700000-0000-7000-8000-000000000001', 49900, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c5700000-0000-7000-8000-000000000002', 30000,  90000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c5700000-0000-7000-8000-000000000003', 10000,  90000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001');
select inventory.receive_stock('c5700000-0000-7000-8000-000000000001', 'f5700000-0000-7000-8000-0000000000f1', '5e570000-0000-7000-8000-000000000001', 10, '00000000-0000-7000-8000-000000000001');
select inventory.receive_stock('c5700000-0000-7000-8000-000000000002', 'f5700000-0000-7000-8000-0000000000f1', '5e570000-0000-7000-8000-000000000001', 4, '00000000-0000-7000-8000-000000000001');
update inventory.stock set low_stock_threshold = 5 where sku_id = 'c5700000-0000-7000-8000-000000000002';

set local role authenticated;

-- ---------- reads ----------
select set_config('request.jwt.claims', '{"sub":"0a570000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(jsonb_array_length(api.seller_products() -> 'items'), 4, 'S1 owner: four products (archived hidden by default)');
select is((api.seller_products() -> 'items' -> 0 ->> 'title'), 'Blue Pot', 'newest-updated first');
select is((select array_agg(x ->> 'title' order by ord) from jsonb_array_elements(api.seller_products() -> 'items') with ordinality t(x, ord)),
          array['Blue Pot', 'Draft Lamp', '100% Cotton_Shawl', 'Rejected Rug'], 'order by updated_at desc');
select is(api.seller_products() -> 'counts', '{"draft":1,"paused":1,"rejected":1,"published":1}'::jsonb, 'counts per status, archived left out');
select ok(api.seller_products()::text !~ 'Other Seller Item', 'another seller''s product never appears');

select is((api.seller_products() -> 'items' -> 0 ->> 'price_min_paise')::int, 30000, 'price range minimum (active SKUs only)');
select is((api.seller_products() -> 'items' -> 0 ->> 'price_max_paise')::int, 49900, 'price range maximum');
select is((api.seller_products() -> 'items' -> 0 ->> 'sku_count')::int, 2, 'inactive SKU not counted');
select is((api.seller_products() -> 'items' -> 0 ->> 'stock_available')::int, 14, 'stock available sums ready SKUs');
select is((api.seller_products() -> 'items' -> 0 ->> 'low_stock')::boolean, true, 'low stock when available <= threshold');
select is(api.seller_products() -> 'items' -> 0 -> 'image' ->> 'path', 'products/pot.webp', 'first ready image');
select is(api.seller_products() -> 'items' -> 0 ->> 'listing_status', 'live', 'listing status');
select is(api.seller_products() -> 'items' -> 0 -> 'category' ->> 'name', 'List Category', 'category name');
select is(api.seller_products() -> 'items' -> 1 -> 'image', 'null'::jsonb, 'no image is null');
select is(api.seller_products() -> 'items' -> 1 -> 'price_min_paise', 'null'::jsonb, 'an unpriced product has no price');
select is((api.seller_products() -> 'items' -> 2 ->> 'has_made_to_order')::boolean, true, 'made-to-order flag');
select is((api.seller_products() -> 'items' -> 2 ->> 'stock_available')::int, 0, 'made-to-order adds no ready stock');
select ok(api.seller_products()::text !~ 'cost|commission|storage_path|pan_', 'no cost, commission or private fields');

-- ---------- filters ----------
select is(jsonb_array_length(api.seller_products('draft') -> 'items'), 1, 'status filter');
select is(api.seller_products('archived') -> 'items' -> 0 ->> 'title', 'Old Archived', 'archived only when asked');
select is(jsonb_array_length(api.seller_products(null, 'lamp') -> 'items'), 1, 'title search is case-insensitive');
select is(api.seller_products(null, '100%') -> 'items' -> 0 ->> 'title', '100% Cotton_Shawl', 'a percent sign is literal');
select is(jsonb_array_length(api.seller_products(null, 'Cotton_S') -> 'items'), 1, 'an underscore is literal');
select is(jsonb_array_length(api.seller_products(null, 'C_tton') -> 'items'), 0, 'an underscore is not a wildcard');
select throws_ok($$select api.seller_products('bogus')$$, 'P0001', 'invalid_input', 'unknown status');
select throws_ok($$select api.seller_products(null, null, 0)$$, 'P0001', 'invalid_input', 'bad limit');
select throws_ok($$select api.seller_products(null, null, 25, '{"id":"x"}')$$, 'P0001', 'invalid_input', 'bad cursor');

-- ---------- keyset paging ----------
select set_config('t.p1', api.seller_products(null, null, 3)::text, true);
select is(jsonb_array_length(current_setting('t.p1')::jsonb -> 'items'), 3, 'first page has 3');
select isnt(current_setting('t.p1')::jsonb -> 'next', 'null'::jsonb, 'a next cursor is given');
select is((select array_agg(x ->> 'title' order by ord) from jsonb_array_elements(api.seller_products(null, null, 3, current_setting('t.p1')::jsonb -> 'next') -> 'items') with ordinality t(x, ord)),
          array['Rejected Rug'], 'second page continues without repeats');
select is(api.seller_products(null, null, 3, current_setting('t.p1')::jsonb -> 'next') -> 'next', 'null'::jsonb, 'the last page has no cursor');

-- ---------- who sees what ----------
select set_config('request.jwt.claims', '{"sub":"0a570000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is(api.seller_products() -> 'items' -> 0 ->> 'title', 'Other Seller Item', 'S2 owner sees only their own product');
select is(jsonb_array_length(api.seller_products() -> 'items'), 1, 'S2: one product');
select set_config('request.jwt.claims', '{"sub":"0a570000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is(api.seller_products(), '{"items":[],"next":null,"counts":{}}'::jsonb, 'a customer gets an empty page');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select api.seller_products()$$, 'P0001', 'not_authenticated', 'no user: not_authenticated');

select * from finish();
rollback;
