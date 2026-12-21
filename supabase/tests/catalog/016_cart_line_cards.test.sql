-- pgTAP: api.cart_line_cards (0217, C-217): photo, product link and shop name for cart lines.
-- Fixtures are this file's own rows (rolled back). Cases: a public product with two photos (lowest position wins, a processing photo is ignored),
-- a paused product (photo and name, no link), an archived one, a draft one (left out), a public product of a suspended seller (no links),
-- a product in an inactive category (no product link), a product with no photo.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures ----------
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by) values
  ('5ec10000-0000-7000-8000-000000000001', '0ec10000-0000-7000-8000-000000000001', 'Clc Shop', 'clc-shop', 'B', '08', 'approved', now(), '0ec10000-0000-7000-8000-0000000000ff'),
  ('5ec10000-0000-7000-8000-000000000002', '0ec10000-0000-7000-8000-000000000002', 'Clc Gone', 'clc-gone', 'B', '08', 'suspended', now(), '0ec10000-0000-7000-8000-0000000000ff');
insert into catalog.category (id, parent_id, slug, name, sort_order, active) values
  ('cac10000-0000-7000-8000-000000000001', null, 'clc-on', 'Clc On', 1, true),
  ('cac10000-0000-7000-8000-000000000002', null, 'clc-off', 'Clc Off', 2, false);

-- products: 1 public, 2 paused, 3 archived, 4 draft, 5 public of the suspended seller, 6 public in the inactive category, 7 public with no photo
insert into catalog.product (id, seller_id, category_id, title, attributes, hsn_code, origin_country, status)
select ('dec10000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
       case when n = 5 then '5ec10000-0000-7000-8000-000000000002' else '5ec10000-0000-7000-8000-000000000001' end::uuid,
       case when n = 6 then 'cac10000-0000-7000-8000-000000000002' else 'cac10000-0000-7000-8000-000000000001' end::uuid,
       'Clc item ' || n, '{}', '6109', 'IN',
       case n when 2 then 'paused' when 3 then 'archived' when 4 then 'draft' else 'published' end
  from generate_series(1, 7) n;
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active)
select ('cec10000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('dec10000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
       'CLC' || n, '{}', 'made_to_order', 3, 50000, true
  from generate_series(1, 7) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
select ('eec10000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('dec10000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
       case when n = 5 then '5ec10000-0000-7000-8000-000000000002' else '5ec10000-0000-7000-8000-000000000001' end::uuid,
       'clc-' || n, case n when 2 then 'paused' when 3 then 'delisted' when 4 then 'draft' else 'live' end, now()
  from generate_series(1, 7) n;
-- product 1: position 1 'second.webp' ready, position 0 'main.webp' ready, position -1 'wip.webp' still processing (ignored)
insert into catalog.media (id, owner_type, owner_id, kind, storage_path, alt_text, position, status) values
  ('aec10000-0000-7000-8000-000000000011', 'product', 'dec10000-0000-7000-8000-000000000001', 'image', 'product-media/clc/second.webp', 'Second', 1, 'ready'),
  ('aec10000-0000-7000-8000-000000000012', 'product', 'dec10000-0000-7000-8000-000000000001', 'image', 'product-media/clc/main.webp', 'Main', 0, 'ready'),
  ('aec10000-0000-7000-8000-000000000013', 'product', 'dec10000-0000-7000-8000-000000000001', 'image', 'product-media/clc/wip.webp', 'Wip', -1, 'processing');
insert into catalog.media (id, owner_type, owner_id, kind, storage_path, alt_text, position, status)
select ('aec10000-0000-7000-8000-0000000000' || n || '1')::uuid, 'product', ('dec10000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
       'image', 'product-media/clc/p' || n || '.webp', null, 0, 'ready'
  from generate_series(2, 6) n;

create function pg_temp.card(p_n int) returns jsonb language sql as $$
  select e from jsonb_array_elements(api.cart_line_cards(array[('cec10000-0000-7000-8000-' || lpad(p_n::text, 12, '0'))::uuid])) e $$;

-- ---------- shape and privileges ----------
select has_function('api'::name, 'cart_line_cards'::name, array['uuid[]'], 'api.cart_line_cards exists');
select is(has_function_privilege(r, 'api.cart_line_cards(uuid[])', 'EXECUTE'), true, r || ' may call cart_line_cards')
  from (values ('anon'), ('authenticated')) x(r);
select is(has_function_privilege('service_role', 'api.cart_line_cards(uuid[])', 'EXECUTE'), false, 'service_role may not');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where a.grantee = 0 and p.proname = 'cart_line_cards'), 0,
          'not executable by PUBLIC');
select is((select array_agg(k order by k) from jsonb_object_keys(pg_temp.card(1)) k),
          array['image', 'product_slug', 'seller_id', 'seller_name', 'seller_slug', 'sku_id'],
          'exactly these keys: no price, stock, person or tax identifier');

-- ---------- the cases ----------
select is(pg_temp.card(1) ->> 'product_slug', 'clc-1', 'public product: link');
select is(pg_temp.card(1) -> 'image', '{"path":"product-media/clc/main.webp","alt":"Main"}'::jsonb,
          'main photo = lowest position among ready photos; a processing photo is ignored');
select is(pg_temp.card(1) ->> 'seller_name', 'Clc Shop', 'shop name');
select is(pg_temp.card(1) ->> 'seller_slug', 'clc-shop', 'shop link for an approved seller');
select is(pg_temp.card(2) ->> 'product_slug', null, 'paused product: no link');
select is(pg_temp.card(2) -> 'image' ->> 'path', 'product-media/clc/p2.webp', 'paused product: still its photo');
select is(pg_temp.card(3) ->> 'product_slug', null, 'archived product: no link');
select is(pg_temp.card(3) ->> 'seller_name', 'Clc Shop', 'archived product: still the shop name');
select is(pg_temp.card(4), null::jsonb, 'draft product (never public): left out entirely');
select is(pg_temp.card(5) ->> 'product_slug', null, 'suspended seller: no product link');
select is(pg_temp.card(5) ->> 'seller_slug', null, 'suspended seller: no shop link');
select is(pg_temp.card(5) ->> 'seller_name', 'Clc Gone', 'suspended seller: name kept (the customer has it in the cart)');
select is(pg_temp.card(6) ->> 'product_slug', null, 'inactive category: no product link (same rule as api.get_product)');
select is(pg_temp.card(7) -> 'image', 'null'::jsonb, 'no photo: image is null');
select is(pg_temp.card(7) ->> 'product_slug', 'clc-7', 'no photo: link still there');

-- ---------- batching and limits ----------
select is(jsonb_array_length(api.cart_line_cards(array(
            select ('cec10000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1, 7) n)
            || '00000000-0000-7000-8000-00000000dead'::uuid)), 6,
          'one call for the whole cart: 7 SKUs, the draft and an unknown id left out');
select is(jsonb_array_length(api.cart_line_cards(array['cec10000-0000-7000-8000-000000000001', 'cec10000-0000-7000-8000-000000000001']::uuid[])), 1,
          'a repeated id is answered once');
select is(api.cart_line_cards('{}'), '[]'::jsonb, 'empty list gives an empty array');
select throws_ok($$select api.cart_line_cards(null)$$, 'P0001', 'invalid_input', 'null is invalid_input');
select throws_ok($$select api.cart_line_cards(array_fill('cec10000-0000-7000-8000-000000000001'::uuid, array[101]))$$,
                 'P0001', 'invalid_input', 'more than 100 ids is invalid_input');

-- ---------- as the roles that call it ----------
set local role anon;
select is(jsonb_array_length(api.cart_line_cards(array['cec10000-0000-7000-8000-000000000001']::uuid[])), 1, 'a guest (anon) can read it');
reset role;

select * from finish();
rollback;
