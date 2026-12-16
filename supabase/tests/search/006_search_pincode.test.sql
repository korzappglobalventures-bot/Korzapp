-- pgTAP: delivery to a pincode in search (0141, C-141): api.delivery_availability and the deliverable_only filter.
-- Isolation: live listings are paused and categories deactivated first (rolled back), so only this file's rows can appear.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- privileges ----------
select has_function('api'::name, 'delivery_availability'::name, array['text', 'uuid[]'], 'api.delivery_availability exists');
select is(has_function_privilege(r, 'api.delivery_availability(text,uuid[])', 'EXECUTE'), true, r || ' may call it') from (values ('anon'), ('authenticated')) x(r);
select is(has_function_privilege('service_role', 'api.delivery_availability(text,uuid[])', 'EXECUTE'), false, 'service_role may not');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where a.grantee = 0 and p.proname in ('delivery_availability', 'delivery_state')), 0, 'none executable by PUBLIC');
select is(has_function_privilege(r, f, 'EXECUTE'), false, r || ' may not call ' || f)
  from (values ('anon'), ('authenticated')) x(r), (values ('search.delivery_state(jsonb)'), ('search.delivery_states(uuid[],text)')) y(f);

-- ---------- the mapping of an offer ----------
select is(search.delivery_state('{"offered":["SELF"],"zones_not_set":false}'), 'delivers', 'SELF in a zone');
select is(search.delivery_state('{"offered":["SELF","PICKUP"],"zones_not_set":false}'), 'delivers', 'SELF and PICKUP: delivers');
select is(search.delivery_state('{"offered":["SELF"],"zones_not_set":true}'), 'area_unlisted', 'SELF with no zones set');
select is(search.delivery_state('{"offered":["PICKUP"],"zones_not_set":false}'), 'pickup_only', 'PICKUP alone');
select is(search.delivery_state('{"offered":[],"reason":"outside_zone"}'), 'not_available', 'nothing offered');
select is(search.delivery_state('{}'), 'not_available', 'an empty offer');
select is(search.delivery_state(null), 'not_available', 'null');

-- ---------- fixtures ----------
update catalog.listing  set status = 'paused' where status = 'live';
update catalog.category set active = false where active;

-- 1 zone with the pincode, 2 no zone row at all, 3 PICKUP only, 4 zone elsewhere, 5 zone switched off, 6 HYPERLOCAL only, 7 suspended seller
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
select ('5ea50000-0000-7000-8000-00000000000' || n)::uuid, ('0aa50000-0000-7000-8000-00000000000' || n)::uuid,
       'Pin Shop ' || n, 'pn-shop-' || n, 'B', '29', case when n = 7 then 'suspended' else 'approved' end,
       now(), '0aa50000-0000-7000-8000-0000000000ff'
  from generate_series(1, 7) n;
insert into parties.seller_delivery_settings (seller_id, modes, cutoff_time, slots) values
  ('5ea50000-0000-7000-8000-000000000001', '{SELF}', null, null),
  ('5ea50000-0000-7000-8000-000000000002', '{SELF}', null, null),
  ('5ea50000-0000-7000-8000-000000000003', '{PICKUP}', null, null),
  ('5ea50000-0000-7000-8000-000000000004', '{SELF}', null, null),
  ('5ea50000-0000-7000-8000-000000000005', '{SELF}', null, null),
  ('5ea50000-0000-7000-8000-000000000006', '{HYPERLOCAL}', null, null),
  ('5ea50000-0000-7000-8000-000000000007', '{SELF}', null, null);
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active) values
  ('2ea50000-0000-7000-8000-000000000001', '5ea50000-0000-7000-8000-000000000001', 'Zone 1', '{560001,560002}', true),
  ('2ea50000-0000-7000-8000-000000000004', '5ea50000-0000-7000-8000-000000000004', 'Zone 4', '{110001}', true),
  ('2ea50000-0000-7000-8000-000000000005', '5ea50000-0000-7000-8000-000000000005', 'Zone 5', '{560001}', false),
  ('2ea50000-0000-7000-8000-000000000007', '5ea50000-0000-7000-8000-000000000007', 'Zone 7', '{560001}', true);

insert into catalog.category (id, parent_id, slug, name, sort_order, active) values
  ('ca5ea500-0000-7000-8000-000000000001', null, 'pn-cat', 'Pn Cat', 1, true);
insert into catalog.product (id, seller_id, category_id, title, attributes, hsn_code, origin_country, status)
  select ('d5ea5000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('5ea50000-0000-7000-8000-00000000000' || n)::uuid,
         'ca5ea500-0000-7000-8000-000000000001', 'Zpin item ' || n, '{}', '6109', 'IN', 'published'
    from generate_series(1, 7) n;
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active)
  select ('c5ea5000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea5000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         'P' || n, '{}', 'made_to_order', 3, 200000, true from generate_series(1, 7) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
  select ('e5ea5000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea5000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         ('5ea50000-0000-7000-8000-00000000000' || n)::uuid, 'pn-p' || n, 'live', now() - n * interval '1 hour' from generate_series(1, 7) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
  select ('c5ea5000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, 10000 * n, 200000,
         tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001' from generate_series(1, 7) n;
select search.refresh_product_docs(array(select id from catalog.product where id::text like 'd5ea5000-%'));

create function pg_temp.st(p_pin text) returns jsonb language sql as $$
  select coalesce(jsonb_object_agg(right(i ->> 'seller_id', 1), i ->> 'state'), '{}')
    from jsonb_array_elements(api.delivery_availability(p_pin, array(select id from parties.seller where slug like 'pn-shop-%')) -> 'items') i $$;
create function pg_temp.titles(p_filters jsonb, p_pin text, p_sort text default 'relevance') returns text[]
language sql as $$
  select coalesce(array_agg(i ->> 'title' order by i ->> 'title'), '{}')
    from jsonb_array_elements(api.search_products('zpin', p_filters, p_pin, p_sort, 24, null) -> 'items') i $$;

-- ---------- api.delivery_availability ----------
select is(pg_temp.st('560001'), '{"1":"delivers","2":"area_unlisted","3":"pickup_only","4":"not_available","5":"not_available","6":"not_available"}'::jsonb,
          '560001: zone match delivers; no zone row = area not listed; PICKUP alone; elsewhere; switched-off zone; HYPERLOCAL never; the suspended seller is left out');
select is(pg_temp.st('110001'), '{"1":"not_available","2":"area_unlisted","3":"pickup_only","4":"delivers","5":"not_available","6":"not_available"}'::jsonb, '110001');
select is(api.delivery_availability(' 560001 ', array['5ea50000-0000-7000-8000-000000000001']::uuid[]) ->> 'pincode', '560001', 'the pincode is trimmed and echoed');
select is(jsonb_array_length(api.delivery_availability('560001', array['5ea50000-0000-7000-8000-000000000001', '5ea50000-0000-7000-8000-000000000001']::uuid[]) -> 'items'), 1, 'a repeated id is answered once');
select is(api.delivery_availability('560001', array['5ea50000-0000-7000-8000-000000000007']::uuid[]) -> 'items', '[]'::jsonb, 'a seller that is not approved is not answered');
select is(api.delivery_availability('560001', array['5ea50000-0000-7000-8000-0000000000aa']::uuid[]) -> 'items', '[]'::jsonb, 'an unknown seller is not answered');
select is(api.delivery_availability('560001', '{}'::uuid[]) -> 'items', '[]'::jsonb, 'no ids: an empty list');
select is(api.delivery_availability('560001', array[null]::uuid[]) -> 'items', '[]'::jsonb, 'a null id is skipped');
select throws_ok(format($$select api.delivery_availability(%L, '{}'::uuid[])$$, v), 'P0001', 'invalid_input', 'pincode ' || coalesce(v, 'null') || ' is invalid_input')
  from (values ('56000'), ('5600011'), ('060001'), ('abcdef'), ('56 0001'), (''), (null::text)) x(v);
select throws_ok($$select api.delivery_availability('560001', null)$$, 'P0001', 'invalid_input', 'null ids is invalid_input');
select throws_ok($$select api.delivery_availability('560001', array_fill('5ea50000-0000-7000-8000-000000000001'::uuid, array[101]))$$, 'P0001', 'invalid_input', 'more than 100 ids is invalid_input');
-- one rule: the answer follows a change of the zone at once
update parties.self_delivery_zone set active = true where id = '2ea50000-0000-7000-8000-000000000005';
select is(pg_temp.st('560001') -> '5', '"delivers"'::jsonb, 'switching a zone on changes the answer at once');
update parties.self_delivery_zone set active = false where id = '2ea50000-0000-7000-8000-000000000005';

-- ---------- search: the filter ----------
select is(cardinality(pg_temp.titles('{}', null)), 6, 'no filter: every approved seller''s product, the pincode is ignored');
select is(cardinality(pg_temp.titles('{}', 'not a pincode')), 6, 'no filter: even a bad pincode is ignored (as before)');
select is(pg_temp.titles('{"deliverable_only":true}', '560001'), array['Zpin item 1', 'Zpin item 2'], '560001: delivers and area-not-listed only; PICKUP alone is not deliverable');
select is(pg_temp.titles('{"deliverable_only":true}', '110001'), array['Zpin item 2', 'Zpin item 4'], '110001');
select is(pg_temp.titles('{"deliverable_only":true}', '799999'), array['Zpin item 2'], 'a pincode nobody lists: only the seller with no zone rows');
select is(pg_temp.titles('{"deliverable_only":false}', '560001'), pg_temp.titles('{}', null), 'deliverable_only false is the same as no filter');
select throws_ok($$select api.search_products('zpin', '{"deliverable_only":true}', null)$$, 'P0001', 'invalid_input', 'the filter without a pincode is invalid_input');
select throws_ok($$select api.search_products('zpin', '{"deliverable_only":true}', '12345')$$, 'P0001', 'invalid_input', 'a bad pincode with the filter is invalid_input');
select throws_ok($$select api.search_products('zpin', '{"deliverable_only":"yes please"}', '560001')$$, 'P0001', 'invalid_input', 'a non-boolean filter is invalid_input');
-- composes with other filters and the split pool (category filter), facets follow
select is(pg_temp.titles('{"deliverable_only":true,"category_slug":"pn-cat"}', '560001'), array['Zpin item 1', 'Zpin item 2'], 'composes with the category filter');
select is(pg_temp.titles('{"deliverable_only":true,"price_max_paise":10000}', '560001'), array['Zpin item 1'], 'composes with the price filter');
select is((api.search_products('zpin', '{"deliverable_only":true,"category_slug":"pn-cat"}', '560001') -> 'facets' -> 'categories' -> 0 ->> 'count')::int, 2, 'the category facet follows the filter (split pool)');
select is((api.search_products('zpin', '{"deliverable_only":true}', '560001') -> 'facets' -> 'in_stock' ->> 'in')::int, 2, 'the stock facet follows the filter');
select is((api.search_products('zpin', '{}', '560001') -> 'facets' -> 'in_stock' ->> 'in')::int, 6, '... and is unchanged without it');
-- paging walks the filtered set
with p1 as (select api.search_products('zpin', '{"deliverable_only":true}', '560001', 'price_asc', 1, null) r),
     p2 as (select api.search_products('zpin', '{"deliverable_only":true}', '560001', 'price_asc', 1, (select r ->> 'next_cursor' from p1)) r)
select is(array[(select r -> 'items' -> 0 ->> 'title' from p1), (select r -> 'items' -> 0 ->> 'title' from p2)], array['Zpin item 1', 'Zpin item 2'], 'paging walks the filtered set in order')
  where (select (r ->> 'has_more')::boolean from p1) and not (select (r ->> 'has_more')::boolean from p2);
-- contract: unchanged keys, and the pincode is never logged
select is((select array_agg(k order by k) from jsonb_object_keys(api.search_products('zpin', '{"deliverable_only":true}', '560001')) k),
          array['currency','facets','has_more','items','next_cursor','query','tax_mode'], 'top-level keys unchanged');
select is((select array_agg(k order by k) from jsonb_object_keys(api.search_products('zpin', '{"deliverable_only":true}', '560001') -> 'items' -> 0) k),
          array['category','image','in_stock','listing_id','mrp_paise','price_paise','product_id','seller','slug','title'], 'item keys unchanged');
select is((select count(*)::int from search.query_log where query like '%560001%' or normalized like '%560001%'), 0, 'the pincode is never written to the query log');
-- a seller that turns off SELF stops being deliverable (the kill switch lives in the rule)
delete from parties.seller_delivery_settings where seller_id = '5ea50000-0000-7000-8000-000000000002';
select is(pg_temp.titles('{"deliverable_only":true}', '560001'), array['Zpin item 1'], 'a seller with no delivery set up is not deliverable');

-- ---------- the set-based form equals the rule (search.delivery_states vs search.delivery_state(parties.delivery_offer(..))) ----------
-- extra kinds: 8 SELF and PICKUP with a zone match, 9 SELF switched off by staff, 10 an empty modes list, 11 no settings row, 12 SELF + HYPERLOCAL no zone, 13 SELF in two zones (one off)
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
select ('5ea50000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, ('0aa50000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       'Pin Extra ' || n, 'pn-extra-' || n, 'B', '29', 'approved', now(), '0aa50000-0000-7000-8000-0000000000ff'
  from generate_series(8, 13) n;
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('5ea50000-0000-7000-8000-000000000008', '{SELF,PICKUP}'),
  ('5ea50000-0000-7000-8000-000000000009', '{SELF,PICKUP}'),
  ('5ea50000-0000-7000-8000-000000000012', '{SELF,HYPERLOCAL}'),
  ('5ea50000-0000-7000-8000-000000000013', '{SELF}');
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active) values
  ('2ea50000-0000-7000-8000-000000000008', '5ea50000-0000-7000-8000-000000000008', 'Zone 8', '{560001}', true),
  ('2ea50000-0000-7000-8000-000000000009', '5ea50000-0000-7000-8000-000000000009', 'Zone 9', '{560001}', true),
  ('2ea50000-0000-7000-8000-000000000013', '5ea50000-0000-7000-8000-000000000013', 'Zone 13a', '{110001}', true),
  ('2ea50000-0000-7000-8000-000000000113', '5ea50000-0000-7000-8000-000000000013', 'Zone 13b', '{560001}', false);
insert into platform.seller_switch (switch, seller_id, reason, created_by)
values ('self_delivery', '5ea50000-0000-7000-8000-000000000009', 'test', '00000000-0000-7000-8000-000000000001');
select is((search.delivery_states(array[s.id], p.pin)).state, search.delivery_state(parties.delivery_offer(s.id, p.pin)),
          'same answer as the rule for ' || s.slug || ' at ' || p.pin)
  from parties.seller s, (values ('560001'), ('110001'), ('799999')) p(pin)
 where s.slug like 'pn-shop-%' or s.slug like 'pn-extra-%';
select is((select state from search.delivery_states(array['5ea50000-0000-7000-8000-000000000009']::uuid[], '560001')), 'pickup_only', 'a SELF switch turned off by staff leaves only PICKUP');
select is((select state from search.delivery_states(array['5ea50000-0000-7000-8000-000000000008']::uuid[], '560001')), 'delivers', 'SELF in a zone with PICKUP too');
select is((select count(*)::int from search.delivery_states(array['5ea50000-0000-7000-8000-000000000001', '5ea50000-0000-7000-8000-000000000001', null]::uuid[], '560001')), 1, 'duplicates and nulls are answered once');
select is((select count(*)::int from search.delivery_states(null, '560001')), 0, 'a null list gives nothing');
select is((select count(*)::int from search.delivery_states(array['5ea50000-0000-7000-8000-0000000000aa']::uuid[], '560001') where state <> 'not_available'), 0, 'an unknown seller is simply not available');

select * from finish();
rollback;
