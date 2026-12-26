-- pgTAP: public shop pages (migration 0100): api.get_shop, api.list_shop_products. docs/DBSCHEMA.md C-105.
-- Fixtures are rolled back. Seller ids 5b0...: S1 shop with profile, warehouses, 7 products; S2 shop with nothing; one seller per
-- status (consistency with search.live_rows); six sellers for the Verified Maker rules.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures (as the migrating role) ----------
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, approved_at, approved_by) values
  ('5b000000-0000-7000-8000-0000000000a1', '5b000000-0000-7000-8000-000000000001', 'Shp Store One', 'Shp One Legal Pvt Ltd', 'shp-one', 'A', '27AAAAA0000A1Z5', '27',
   'approved', now(), '5b000000-0000-7000-8000-0000000000ff'),
  ('5b000000-0000-7000-8000-0000000000a2', '5b000000-0000-7000-8000-000000000002', 'Shp Store Two', null, 'shp-two', 'B', null, '27',
   'approved', now(), '5b000000-0000-7000-8000-0000000000ff');
insert into parties.seller_profile (seller_id, logo_path, description, maker_story, grievance_name, grievance_phone, grievance_email, version) values
  ('5b000000-0000-7000-8000-0000000000a1',
   'sellers/5b000000-0000-7000-8000-0000000000a1/logo/cccccccc-0000-7000-8000-000000000001.webp',
   'We weave cotton.', E'Line one <script>alert(1)</script>\nLine two', 'Sentinel Grievance', '+919999900077', 'sentinel-grv@example.test', 1);
insert into parties.seller_warehouse (id, seller_id, label, address, pincode, is_pickup, active) values
  ('5b000000-0000-7000-8000-0000000000b1', '5b000000-0000-7000-8000-0000000000a1', 'Old', '{"line1":"Ghost Road 1","city":"Ghost"}', '302001', true, false),
  ('5b000000-0000-7000-8000-0000000000b2', '5b000000-0000-7000-8000-0000000000a1', 'Main', '{"line1":"Sentinel Street 12","city":"Jaipur"}', '302001', true, true);

-- one seller per status, each with one product for sale
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
select ('5b000000-0000-7000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid, ('5b000000-0000-7000-8000-0000000002' || lpad(n::text, 2, '0'))::uuid,
       'Shp ' || st, 'shp-st-' || replace(st, '_', '-'), 'B', '27', st,
       case when st in ('approved', 'live', 'warned', 'on_hold', 'suspended', 'closed') then now() end,
       case when st in ('approved', 'live', 'warned', 'on_hold', 'suspended', 'closed') then '5b000000-0000-7000-8000-0000000000ff'::uuid end
  from unnest(array['applied', 'kyc_pending', 'kyc_info_needed', 'approved', 'live', 'warned', 'on_hold', 'rejected', 'suspended', 'closed'])
       with ordinality t(st, n);

insert into catalog.category (id, parent_id, slug, name, sort_order, active) values
  ('5b0ca000-0000-7000-8000-000000000001', null, 'shp-cat', 'Shp Cat', 1, true);

-- S1: 7 products for sale, prices 100,200,200,300,300,300,400 rupees (ties on purpose), published 1..7 hours ago.
-- Not for sale: draft product, paused listing, no price. Another seller's product does not belong in S1's list.
insert into catalog.product (id, seller_id, category_id, title, attributes, hsn_code, origin_country, status)
select ('5b0d0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
       case when n = 11 then '5b000000-0000-7000-8000-0000000000a2' else '5b000000-0000-7000-8000-0000000000a1' end::uuid,
       '5b0ca000-0000-7000-8000-000000000001', 'Shp item ' || n, '{}', '6109', 'IN', case when n = 8 then 'draft' else 'published' end
  from generate_series(1, 11) n;
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active)
select ('5b0c0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('5b0d0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
       'SHP' || n, '{}', 'made_to_order', 3, 200000, true from generate_series(1, 11) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
select ('5b0e0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('5b0d0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
       case when n = 11 then '5b000000-0000-7000-8000-0000000000a2' else '5b000000-0000-7000-8000-0000000000a1' end::uuid,
       'shp-l' || n, case when n = 9 then 'paused' else 'live' end, now() - n * interval '1 hour'
  from generate_series(1, 11) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('5b0c0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
       (array[10000, 20000, 20000, 30000, 30000, 30000, 40000, 10000, 10000, 10000, 10000])[n], 200000,
       tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'
  from generate_series(1, 11) n where n <> 10;
-- product 10 has no price; product 11 belongs to S2

-- status sellers: product, sku, listing, price
insert into catalog.product (id, seller_id, category_id, title, attributes, hsn_code, origin_country, status)
select ('5b0d1000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('5b000000-0000-7000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid,
       '5b0ca000-0000-7000-8000-000000000001', 'Shp status item ' || n, '{}', '6109', 'IN', 'published' from generate_series(1, 10) n;
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active)
select ('5b0c1000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('5b0d1000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
       'SHPST' || n, '{}', 'made_to_order', 3, 200000, true from generate_series(1, 10) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
select ('5b0e1000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('5b0d1000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
       ('5b000000-0000-7000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'shp-st-l' || n, 'live', now() - interval '1 day'
  from generate_series(1, 10) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('5b0c1000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, 15000, 200000, tstzrange(now() - interval '1 day', null, '[)'),
       '00000000-0000-7000-8000-000000000001' from generate_series(1, 10) n;

-- Verified Maker sellers vb1..vb6
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
select ('5b000000-0000-7000-8000-0000000003' || lpad(n::text, 2, '0'))::uuid, ('5b000000-0000-7000-8000-0000000004' || lpad(n::text, 2, '0'))::uuid,
       'Shp Badge ' || n, 'shp-vb' || n, 'B', '27', 'approved', now(), '5b000000-0000-7000-8000-0000000000ff' from generate_series(1, 6) n;
insert into parties.seller_maker_verification (id, seller_id, method, status, badge_valid_to)
select gen_random_uuid(), ('5b000000-0000-7000-8000-0000000003' || lpad(v.n::text, 2, '0'))::uuid, 'field_visit', v.st, v.dt
  from (values (1, 'pending', current_date + 100), (2, 'failed', current_date + 100), (3, 'passed', current_date - 1),
               (4, 'passed', null::date), (5, 'passed', (now() at time zone 'Asia/Kolkata')::date), (6, 'passed', current_date + 100),
               (6, 'passed', current_date - 400)) v(n, st, dt);

create temp table res (tag text primary key, r jsonb);
grant all on res to anon, authenticated;

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_function('api', 'get_shop', array['text']::name[], 'api.get_shop exists');
select has_function('api', 'list_shop_products', array['text', 'text', 'integer', 'text']::name[], 'api.list_shop_products exists');
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), p.oid::regprocedure::text || ' is SECURITY DEFINER, empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('get_shop', 'list_shop_products');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, r.rname || ' EXECUTE ' || f.fn || ' = ' || r.expected)
  from (values ('anon', true), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join (values ('api.get_shop(text)'), ('api.list_shop_products(text, text, int, text)')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where a.grantee = 0 and p.pronamespace = 'api'::regnamespace and p.proname in ('get_shop', 'list_shop_products')),
          0, 'neither shop read is executable by PUBLIC');
select is(has_table_privilege(r.rname, t.tbl, 'SELECT'), false, r.rname || ' has no direct SELECT on ' || t.tbl)
  from (values ('anon'), ('authenticated')) r(rname)
 cross join (values ('parties.seller'), ('parties.seller_profile'), ('parties.seller_maker_verification'), ('parties.seller_warehouse')) t(tbl);
select is(has_function_privilege('anon', 'api.get_my_store(uuid)', 'EXECUTE'), false, 'anon cannot call the owner read api.get_my_store');
set local role anon;
select throws_ok($$select * from parties.seller_profile$$, '42501', null, 'anon cannot read seller_profile (grievance contact) directly');
select throws_ok($$select * from parties.seller_maker_verification$$, '42501', null, 'anon cannot read maker verification rows directly');
reset role;

-- ============================================================================
-- B. get_shop: fixed key set, values, nothing private
-- ============================================================================
set local role anon;
select is((select array_agg(k order by k) from jsonb_object_keys(api.get_shop('shp-one')) k),
          array['city', 'description', 'display_name', 'holiday', 'logo_path', 'maker_story', 'pickup_hours', 'slug', 'verified_maker'],
          'anon: get_shop returns exactly the whitelisted keys');
select is(api.get_shop('shp-one') ->> 'display_name', 'Shp Store One', 'display name');
select is(api.get_shop('shp-one') ->> 'slug', 'shp-one', 'slug');
select is(api.get_shop('shp-one') ->> 'city', 'Jaipur', 'city comes from the ACTIVE pickup warehouse');
select is(api.get_shop('shp-one') ->> 'logo_path',
          'store-logos/sellers/5b000000-0000-7000-8000-0000000000a1/logo/cccccccc-0000-7000-8000-000000000001.webp', 'logo path includes the bucket');
select is(api.get_shop('shp-one') ->> 'description', 'We weave cotton.', 'description as written');
select is(api.get_shop('shp-one') ->> 'maker_story', E'Line one <script>alert(1)</script>\nLine two', 'story returned verbatim (clients render it as plain text)');
select is((api.get_shop('shp-one') ->> 'verified_maker')::boolean, false, 'no verification row: no badge');
select is(api.get_shop('shp-two'),
          '{"slug":"shp-two","display_name":"Shp Store Two","logo_path":null,"description":null,"maker_story":null,"city":null,"verified_maker":false,"holiday":null,"pickup_hours":null}'::jsonb,
          'a seller who never saved a profile and has no warehouse still has a shop, with nulls');
select ok(api.get_shop('shp-one')::text !~* ('sentinel|example\.test|9999900077|Ghost|27AAAAA0000A1Z5|Legal Pvt|'
                                             || '5b000000-0000-7000-8000-000000000001|"id"|owner|grievance|gstin|pan|bank|address|pincode|302001'
                                             || '|status|email|phone'),
          'get_shop output holds no grievance contact, owner, GSTIN, street, pincode, seller id or status');
reset role;

-- ============================================================================
-- C. Verified Maker: passed and not expired only
-- ============================================================================
select is((api.get_shop('shp-vb' || n) ->> 'verified_maker')::boolean, expected, 'badge: ' || why)
  from (values (1, false, 'pending verification gives none'), (2, false, 'failed verification gives none'),
               (3, false, 'passed but expired yesterday gives none'), (4, false, 'passed with no end date gives none'),
               (5, true, 'passed and valid through today (India date) shows'),
               (6, true, 'passed with a current row shows even next to an old expired row')) v(n, expected, why);

-- ============================================================================
-- D. Hidden, unknown and malformed slugs are one indistinguishable error
-- ============================================================================
create temp table errs (src text, slug text, sqlstate text, msg text, detail text, hint text);
grant all on errs to anon;
do $$
declare s text; v_state text; v_msg text; v_det text; v_hint text;
begin
  foreach s in array array['no-such-shop', 'x', '', 'Bad Slug!!', repeat('a', 300), '''; drop table x;--', 'shp-st-applied', 'shp-st-kyc-pending',
                           'shp-st-kyc-info-needed', 'shp-st-live', 'shp-st-warned', 'shp-st-on-hold', 'shp-st-rejected', 'shp-st-suspended', 'shp-st-closed']
  loop
    begin perform api.get_shop(s);
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_det = pg_exception_detail, v_hint = pg_exception_hint;
      insert into errs values ('get_shop', s, v_state, v_msg, v_det, v_hint);
    end;
    begin perform api.list_shop_products(s);
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_det = pg_exception_detail, v_hint = pg_exception_hint;
      insert into errs values ('list_shop_products', s, v_state, v_msg, v_det, v_hint);
    end;
  end loop;
  begin perform api.get_shop(null);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_det = pg_exception_detail, v_hint = pg_exception_hint;
    insert into errs values ('get_shop', null, v_state, v_msg, v_det, v_hint);
  end;
  begin perform api.list_shop_products(null);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_det = pg_exception_detail, v_hint = pg_exception_hint;
    insert into errs values ('list_shop_products', null, v_state, v_msg, v_det, v_hint);
  end;
end $$;
select is((select count(*)::int from errs), 32, 'every unknown, malformed, null and non-approved slug raised, on both reads');
select is((select count(distinct (sqlstate, msg, detail, hint))::int from errs), 1, 'and all 32 errors are identical (state, message, detail, hint)');
select is((select min(sqlstate || '/' || msg) from errs), 'P0001/not_found', 'the one error is P0001 not_found');

-- ============================================================================
-- E. Same visibility rule as search.live_rows, for every seller status
-- ============================================================================
create temp table cons (st text, shop_visible boolean, live_visible boolean);
do $$
declare r record; v boolean;
begin
  for r in select s.status, s.slug, p.id as pid
             from parties.seller s join catalog.product p on p.seller_id = s.id and p.id::text like '5b0d1000%'
  loop
    begin perform api.get_shop(r.slug); v := true; exception when others then v := false; end;
    insert into cons values (r.status, v, exists (select 1 from search.live_rows(array[r.pid])));
  end loop;
end $$;
select is((select count(*)::int from cons), 10, 'consistency: one row per seller status');
select is((select count(*)::int from cons where shop_visible is distinct from live_visible), 0,
          'consistency: a shop is visible exactly when its product is returned by search.live_rows (all ten statuses)');
select is((select array_agg(st) from cons where shop_visible), array['approved'], 'only an approved seller has a shop today (live and warned have no edge yet, C-49)');

-- ============================================================================
-- F. list_shop_products
-- ============================================================================
set local role anon;
select is((select array_agg(k order by k) from jsonb_object_keys(api.list_shop_products('shp-one')) k), array['items', 'next_cursor'], 'list: key set');
select is((select array_agg(k order by k) from jsonb_object_keys(api.list_shop_products('shp-one') -> 'items' -> 0) k),
          array['category', 'image', 'in_stock', 'listing_id', 'mrp_paise', 'price_paise', 'product_id', 'seller', 'slug', 'title'],
          'list: item key set is the search item shape');
select is((select array_agg(k order by k) from jsonb_object_keys(api.list_shop_products('shp-one') -> 'items' -> 0 -> 'seller') k),
          array['display_name', 'id', 'slug'], 'list: item seller key set');
select is(jsonb_array_length(api.list_shop_products('shp-one', 'newest', 60) -> 'items'), 7,
          'list: 7 products for sale (draft, paused listing, no price and another seller''s product are not there)');
select is((select array_agg(x ->> 'slug') from jsonb_array_elements(api.list_shop_products('shp-one', 'newest', 60) -> 'items') x),
          array['shp-l1', 'shp-l2', 'shp-l3', 'shp-l4', 'shp-l5', 'shp-l6', 'shp-l7'], 'newest: most recently published first');
select is(api.list_shop_products('shp-one', 'newest', 60) ->> 'next_cursor', null, 'no further page when everything fits');
select is(api.list_shop_products('shp-vb1') -> 'items', '[]'::jsonb, 'an approved shop with no products has an empty list, not an error');
select is((select array_agg(x ->> 'slug') from jsonb_array_elements(api.list_shop_products('shp-two') -> 'items') x), array['shp-l11'],
          'each shop lists only its own products');
select is(jsonb_array_length(api.list_shop_products('shp-one', 'newest', 1000) -> 'items'), 7, 'a large limit is clamped, not an error');

-- paging: 3 + 3 + 1, no repeat and no gap, for each sort (the price sorts have ties)
insert into res select 'n1', api.list_shop_products('shp-one', 'newest', 3);
insert into res select 'n2', api.list_shop_products('shp-one', 'newest', 3, (select r ->> 'next_cursor' from res where tag = 'n1'));
insert into res select 'n3', api.list_shop_products('shp-one', 'newest', 3, (select r ->> 'next_cursor' from res where tag = 'n2'));
insert into res select 'a1', api.list_shop_products('shp-one', 'price_asc', 3);
insert into res select 'a2', api.list_shop_products('shp-one', 'price_asc', 3, (select r ->> 'next_cursor' from res where tag = 'a1'));
insert into res select 'a3', api.list_shop_products('shp-one', 'price_asc', 3, (select r ->> 'next_cursor' from res where tag = 'a2'));
insert into res select 'd1', api.list_shop_products('shp-one', 'price_desc', 3);
insert into res select 'd2', api.list_shop_products('shp-one', 'price_desc', 3, (select r ->> 'next_cursor' from res where tag = 'd1'));
insert into res select 'd3', api.list_shop_products('shp-one', 'price_desc', 3, (select r ->> 'next_cursor' from res where tag = 'd2'));
reset role;

select is((select array_agg(x ->> 'slug' order by r.tag, o) from res r, jsonb_array_elements(r.r -> 'items') with ordinality e(x, o) where r.tag in ('n1', 'n2', 'n3')),
          array['shp-l1', 'shp-l2', 'shp-l3', 'shp-l4', 'shp-l5', 'shp-l6', 'shp-l7'], 'newest paging: all 7 once, in order');
select is((select array_agg(x ->> 'price_paise' order by r.tag, o) from res r, jsonb_array_elements(r.r -> 'items') with ordinality e(x, o) where r.tag in ('a1', 'a2', 'a3')),
          array['10000', '20000', '20000', '30000', '30000', '30000', '40000'], 'price_asc paging: prices ascend across pages');
select is((select count(distinct x ->> 'listing_id')::int from res r, jsonb_array_elements(r.r -> 'items') x where r.tag in ('a1', 'a2', 'a3')), 7,
          'price_asc paging: no repeat, no gap across the ties');
select is((select array_agg(x ->> 'price_paise' order by r.tag, o) from res r, jsonb_array_elements(r.r -> 'items') with ordinality e(x, o) where r.tag in ('d1', 'd2', 'd3')),
          array['40000', '30000', '30000', '30000', '20000', '20000', '10000'], 'price_desc paging: prices descend across pages');
select is((select count(distinct x ->> 'listing_id')::int from res r, jsonb_array_elements(r.r -> 'items') x where r.tag in ('d1', 'd2', 'd3')), 7,
          'price_desc paging: no repeat, no gap across the ties');
select ok((select r ->> 'next_cursor' from res where tag = 'a1') is not null and (select r ->> 'next_cursor' from res where tag = 'a3') is null,
          'next_cursor present on a full page, null on the last');

select throws_ok($$select api.list_shop_products('shp-one', 'cheapest')$$, 'P0001', 'invalid_input', 'unknown sort');
select throws_ok($$select api.list_shop_products('shp-one', 'newest', 0)$$, 'P0001', 'invalid_input', 'limit below 1');
select throws_ok($$select api.list_shop_products('shp-one', 'newest', 3, 'garbage')$$, 'P0001', 'invalid_input', 'malformed cursor');
select throws_ok($$select api.list_shop_products('shp-one', 'newest', 3, '1:not-a-uuid')$$, 'P0001', 'invalid_input', 'cursor with a bad id');
select is(api.list_shop_products('shp-one') ->> 'next_cursor', null, 'default limit (24) holds all 7');

select * from finish();
rollback;
