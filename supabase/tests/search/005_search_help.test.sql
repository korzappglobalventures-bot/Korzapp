-- pgTAP: "Did you mean" and help for a search with no results (0140, C-140).
-- Isolation: live listings are paused and categories deactivated first (rolled back), so only this file's rows can appear.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- privileges ----------
select has_function('api'::name, 'search_help'::name, array['text', 'jsonb'], 'api.search_help exists');
select is(has_function_privilege(r, 'api.search_help(text,jsonb)', 'EXECUTE'), true, r || ' may call api.search_help') from (values ('anon'), ('authenticated')) x(r);
select is(has_function_privilege('service_role', 'api.search_help(text,jsonb)', 'EXECUTE'), false, 'service_role may not');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where a.grantee = 0 and p.proname in ('search_help', 'help_count', 'edit_distance')), 0, 'none executable by PUBLIC');
select is(has_function_privilege(r, f, 'EXECUTE'), false, r || ' may not call ' || f)
  from (values ('anon'), ('authenticated')) x(r), (values ('search.search_help(text,jsonb)'), ('search.help_count(text,int)'), ('search.edit_distance(text,text,int)')) y(f);

-- ---------- edit distance ----------
select is(search.edit_distance('diya', 'diya'), 0, 'same word');
select is(search.edit_distance('dyia', 'diya'), 1, 'two letters swapped count 1');
select is(search.edit_distance('daiya', 'diya'), 1, 'one letter extra');
select is(search.edit_distance('kolhapri', 'kolhapuri'), 1, 'one letter missing');
select is(search.edit_distance('abc', 'xyz', 2), 3, 'more than max gives max + 1');
select is(search.edit_distance('abcdefgh', 'abc', 2), 3, 'a length gap above max is refused at once');
select is(search.edit_distance(repeat('a', 30), repeat('a', 29), 2), 3, 'words over 24 letters are not compared');
select is(search.edit_distance(null, 'a'), 3, 'null gives max + 1');

-- ---------- fixtures ----------
update catalog.listing  set status = 'paused' where status = 'live';
update catalog.category set active = false where active;
delete from search.suggestion;

insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('5ea40000-0000-7000-8000-000000000001', '0aa40000-0000-7000-8000-000000000001', 'Help Shop', 'help-shop', 'B', '29', 'approved',
        now(), '0aa40000-0000-7000-8000-0000000000ff');
insert into catalog.category (id, parent_id, slug, name, sort_order, active) values
  ('ca5ea400-0000-7000-8000-000000000001', null, 'hp-cat', 'Hp Cat', 1, true),
  ('ca5ea400-0000-7000-8000-000000000002', 'ca5ea400-0000-7000-8000-000000000001', 'hp-child', 'Hp Child', 1, true),
  ('ca5ea400-0000-7000-8000-000000000003', null, 'hp-empty', 'Hp Empty', 2, true);   -- active, no product: never offered
insert into catalog.product (id, seller_id, category_id, title, attributes, hsn_code, origin_country, status)
  select ('d5ea4000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, '5ea40000-0000-7000-8000-000000000001',
         'ca5ea400-0000-7000-8000-000000000002', t, '{}', '6109', 'IN', 'published'
    from (values (1, 'Zhelp Kolhapuri Chappal'), (2, 'Zhelp Brass Diya'), (3, 'Zhelp Handloom Cushion')) v(n, t);
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active)
  select ('c5ea4000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea4000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         'H' || n, '{}', 'made_to_order', 3, 200000, true from generate_series(1, 3) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
  select ('e5ea4000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea4000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         '5ea40000-0000-7000-8000-000000000001', 'hp-p' || n, 'live', now() from generate_series(1, 3) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
  select ('c5ea4000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, 10000 * n, 200000,
         tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001' from generate_series(1, 3) n;
select search.refresh_product_docs(array(select id from catalog.product where id::text like 'd5ea4000-%'));
select search.refresh_suggestions();

create function pg_temp.h(p_q text, p_f jsonb default '{}') returns jsonb language sql as $$ select api.search_help(p_q, p_f) $$;
create function pg_temp.sug(p_q text, p_f jsonb default '{}') returns text[] language sql as $$
  select coalesce(array_agg(s ->> 'text' order by o), '{}') from jsonb_array_elements(api.search_help(p_q, p_f) -> 'suggestions') with ordinality x(s, o) $$;

-- ---------- spelling ----------
select is((pg_temp.sug('kolhapri chapal'))[1], 'kolhapuri chapal', 'a missing letter in one word is fixed, the correct word keeps its own spelling');
select is((pg_temp.sug('zhelp kolhapri ke chapal'))[1], 'zhelp kolhapuri ke chapal', 'a filler word (ke) is never changed');
select ok(not ('kolhapuri chapal' = any (pg_temp.sug('kolhapuri chapal'))), 'the visitor''s own query is never suggested back');
select is((pg_temp.sug('zhelp brass dyia'))[1], 'zhelp brass diya', 'two swapped letters are fixed');
select is(pg_temp.sug('zzqqxx'), '{}'::text[], 'nothing close: no suggestion, no invented one');
select is(pg_temp.sug('123456'), '{}'::text[], 'a number is not corrected');
select ok(cardinality(pg_temp.sug('zhelp kolhapri chapl')) <= 3, 'at most three suggestions');
-- every suggestion finds something live
select ok((select bool_and((search.help_count(search.phonetic(s ->> 'text'), 50) ->> 'n')::int > 0)
             from jsonb_array_elements(pg_temp.h('kolhapri chapal') -> 'suggestions') s), 'every suggestion finds at least one live product');
-- a product that cannot be bought is never suggested
update catalog.listing set status = 'paused' where id = 'e5ea4000-0000-7000-8000-000000000002';
select is(pg_temp.sug('zhelp brass dyia'), '{}'::text[], 'a paused listing is not suggested (live check, not the stale document)');
update catalog.listing set status = 'live' where id = 'e5ea4000-0000-7000-8000-000000000002';
-- Devanagari typing goes through the same key (no error, valid shape)
select is(jsonb_typeof(pg_temp.h('कोल्हापुरी चप्पल') -> 'suggestions'), 'array', 'Devanagari query works');
select is(jsonb_typeof(pg_temp.h('कोल्हापरी') -> 'suggestions'), 'array', 'Devanagari typo works');
select is(jsonb_typeof(pg_temp.h('!!!') -> 'suggestions'), 'array', 'punctuation only gives an empty, valid answer');
select is(pg_temp.sug('!!!'), '{}'::text[], '... with no suggestion');
select is(pg_temp.h(repeat('kolhapri ', 40)) ->> 'query', left(btrim(repeat('kolhapri ', 40)), 200), 'a very long query is cut to 200 characters and answered');

-- ---------- filters ----------
select is(pg_temp.h('zhelp', '{"price_max_paise":1}') -> 'without_filters', '{"count": 3, "at_least": false}'::jsonb,
          'filters that remove everything: the count without them');
select is(pg_temp.h('zhelp', '{"price_max_paise":1}') -> 'suggestions', '[]'::jsonb, '... and no spelling suggestion (the filters are the problem)');
select is(pg_temp.h('zhelp') -> 'without_filters', 'null'::jsonb, 'no filters: no without_filters');
select is(pg_temp.h('zzqqxx', '{"price_max_paise":1}') -> 'without_filters', 'null'::jsonb, 'nothing without filters either: null');
select ok(cardinality(pg_temp.sug('dyia', '{"in_stock_only":true}')) >= 1, 'a typo with a filter still gets a spelling suggestion when the query itself finds nothing');

-- ---------- categories and shape ----------
select is(pg_temp.h('zzqqxx') -> 'categories', '[{"name": "Hp Cat", "slug": "hp-cat"}]'::jsonb, 'browse row: top-level active categories that hold a product (not the empty one, not the child)');
select is((select array_agg(k order by k) from jsonb_object_keys(pg_temp.h('zzqqxx')) k), array['categories', 'query', 'suggestions', 'without_filters'], 'key set');
select is(pg_temp.h('  zzqqxx  ') ->> 'query', 'zzqqxx', 'the query is trimmed');

-- ---------- errors, no log, no suggestions table ----------
select throws_ok($$select api.search_help(null)$$, 'P0001', 'invalid_input', 'null is invalid_input');
select throws_ok($$select api.search_help('   ')$$, 'P0001', 'invalid_input', 'blank is invalid_input');
select throws_ok($$select api.search_help('x', '[]')$$, 'P0001', 'invalid_input', 'filters must be an object');
select throws_ok($$select api.search_help('x', '"a"')$$, 'P0001', 'invalid_input', 'filters must be an object (text)');
select is((select count(*)::int from search.query_log where query like '%kolhapri%' or query like 'zzqqxx%'), 0, 'help writes nothing to the query log');
delete from search.suggestion;
select is(pg_temp.sug('kolhapri chapal'), '{}'::text[], 'an empty suggestion table gives no suggestion and no error');

select * from finish();
rollback;
