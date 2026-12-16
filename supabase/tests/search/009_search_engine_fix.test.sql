-- pgTAP: phrase synonyms, no prefix below 4 letters, exact words before synonyms (0155, C-155).
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- build_query: prefix rule ----------
select is(search.build_query('dup') ->> 'tsq', '((dup))', 'a 3-letter word is not a prefix');
select is(search.build_query(search.phonetic('dhoop')) ->> 'tsq', '((dup))', '"dhoop" is an exact word in the query, not a prefix of dupatta');
select alike(search.build_query('kurta') ->> 'tsq', '%kurta:*%', 'a word of 4 letters or more is still a prefix');
select is(search.build_query('kurta') ->> 'tsq_lit', '(kurta:*)', 'tsq_lit holds the words with no synonyms');
select is((search.build_query(''))::text, null::text, 'an empty key gives null');

-- ---------- build_query: phrases ----------
select alike(search.build_query(search.phonetic('rolling pin')) ->> 'tsq', '%(belan)%', 'the phrase "rolling pin" reaches belan');
select unalike(search.build_query(search.phonetic('rolling pin')) ->> 'tsq', '%) & (%', 'a phrase is one unit, not two groups');
select alike(search.build_query(search.phonetic('belan')) ->> 'tsq', '%roling & pin%', 'belan reaches the phrase "rolling pin"');
select alike(search.build_query(search.phonetic('incense sticks')) ->> 'tsq', '%(agarbati)%', '"incense sticks" reaches agarbatti');
select alike(search.build_query(search.phonetic('aarti thali')) ->> 'tsq', '%puja & tali%', '"aarti thali" reaches puja thali');
select unalike(search.build_query(search.phonetic('aarti thali')) ->> 'tsq', '%plate%', 'the words of a phrase are not expanded one by one (thali is not a plate here)');
select alike(search.build_query(search.phonetic('thali')) ->> 'tsq', '%plate%', 'the single word thali still reaches plate');
select alike(search.build_query(search.phonetic('kooda dan')) ->> 'tsq', '%(dustbin)%', '"kooda dan" reaches dustbin');
select alike(search.build_query(search.phonetic('ghar ka bana achar')) ->> 'tsq', '%(homemade)%', 'the filler ka is dropped before the phrase "ghar bana" is looked up');
select alike(search.build_query(search.phonetic('ghar ka bana achar')) ->> 'tsq', '%(pikle)%', 'the word after the phrase keeps its own synonyms');
select is((select count(*)::int from regexp_matches(search.build_query(search.phonetic('rolling pin rolling pin')) ->> 'tsq', '\(belan\)', 'g')), 2,
          'a phrase said twice is two units');
select is(search.build_query(search.phonetic('rolling')) ->> 'tsq', '((roling:*))', 'half a phrase is just a word');
select ok((search.build_query(search.phonetic('a b c d e f g h i j k l')) ->> 'tsq') is not null, 'a long query is cut to 8 words and still builds');
select lives_ok($$select to_tsquery('simple', (search.build_query(search.phonetic('rolling pin ka belan dry fruits gift box mitti')) ->> 'tsq'))$$,
                'every query text is valid tsquery text');

-- ---------- phrase rows ----------
select is((select count(*)::int from search.synonym where (term_key like '% %' or exists (select 1 from unnest(equivalent_keys) k where k like '% %'))
             and (array_to_string(array[term_key] || equivalent_keys, ' ') ~ '(^| )(ka|ki|ke|ko|se|me|mein|ek|aur|ya|par|wala|wali|and|or|of|the|for|in|on|with|a|an|to|is|by|at|from)( |$)')),
          0, 'no phrase row holds a filler word (fillers are dropped before the lookup, so it could never match)');
select is((select count(*)::int from search.synonym where array_length(string_to_array(term_key, ' '), 1) > 3
                or exists (select 1 from unnest(equivalent_keys) k where array_length(string_to_array(k, ' '), 1) > 3)), 0,
          'no phrase has more than 3 words (the lookup stops at 3)');

-- ---------- fixtures ----------
update catalog.listing  set status = 'paused' where status = 'live';
update catalog.category set active = false where active;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('5ea90000-0000-7000-8000-000000000001', '0aa90000-0000-7000-8000-000000000001', 'Engine Shop', 'eng-shop', 'B', '29', 'approved',
        now(), '0aa90000-0000-7000-8000-0000000000ff');
insert into catalog.category (id, parent_id, slug, name, sort_order, active) values
  ('ca5ea900-0000-7000-8000-000000000001', null, 'eng-cat', 'Eng Cat', 1, true);
insert into catalog.product (id, seller_id, category_id, title, attributes, hsn_code, origin_country, status)
  select ('d5ea9000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, '5ea90000-0000-7000-8000-000000000001',
         'ca5ea900-0000-7000-8000-000000000001', t, '{}', '6109', 'IN', 'published'
    from (values (1, 'Zqeng Sandal Leather'), (2, 'Zqeng Chappal Kolhapuri'), (3, 'Zqeng Slipper Foam'), (4, 'Zqeng Dupatta Silk'),
                 (5, 'Zqeng Dhoop Cone'), (6, 'Zqeng Wooden Belan'), (7, 'Zqeng Agarbatti Rose'), (8, 'Zqeng Puja Thali Brass'),
                 (9, 'Zqeng Steel Plate'), (10, 'Zqeng Dustbin Steel')) v(n, t);
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active)
  select ('c5ea9000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea9000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         'E' || n, '{}', 'made_to_order', 3, 200000, true from generate_series(1, 10) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
  select ('e5ea9000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea9000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         '5ea90000-0000-7000-8000-000000000001', 'eng-l' || n, 'live', now() - n * interval '1 hour' from generate_series(1, 10) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
  select ('c5ea9000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, 10000 + n * 100, 200000,
         tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001' from generate_series(1, 10) n;
select search.refresh_product_docs(array(select id from catalog.product where id::text like 'd5ea9%'));

set local role anon;
-- exact word first, synonyms after
select is(api.search_products('zqeng chappal') -> 'items' -> 0 ->> 'slug', 'eng-l2', 'chappal: the chappal comes first');
select ok((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('zqeng chappal') -> 'items') i) @> array['eng-l1', 'eng-l3'], 'chappal: the sandal and the slipper follow');
select is(api.search_products('zqeng sandal') -> 'items' -> 0 ->> 'slug', 'eng-l1', 'sandal: the sandal comes first');
select is(api.search_products('zqeng slipper') -> 'items' -> 0 ->> 'slug', 'eng-l3', 'slipper: the slipper comes first');
-- no prefix below 4 letters
-- with so few exact hits the typo retriever may add fuzzy ones after them (as for any short word), so the order is what is checked
select is(api.search_products('dhoop') -> 'items' -> 0 ->> 'slug', 'eng-l5', '"dhoop" lists the dhoop first');
select is(api.search_products('dupatta') -> 'items' -> 0 ->> 'slug', 'eng-l4', '"dupatta" lists the dupatta first');
-- phrases
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('rolling pin') -> 'items') i), array['eng-l6'], '"rolling pin" finds the belan');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('belan') -> 'items') i), array['eng-l6'], '"belan" finds it too');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('incense sticks') -> 'items') i), array['eng-l7'], '"incense sticks" finds the agarbatti');
select is((select array_agg(i ->> 'slug' order by i ->> 'slug') from jsonb_array_elements(api.search_products('aarti thali') -> 'items') i), array['eng-l8'],
          '"aarti thali" finds the puja thali and not the steel plate');
select is((select array_agg(i ->> 'slug' order by i ->> 'slug') from jsonb_array_elements(api.search_products('thali') -> 'items') i), array['eng-l8', 'eng-l9'],
          '"thali" alone still finds the plate as well');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('kooda dan') -> 'items') i), array['eng-l10'], '"kooda dan" finds the dustbin');
-- a 3-letter word typed in part is still found by the typo retriever
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('dus') -> 'items') i), array['eng-l10'], '"dus" (3 letters, typed in part) still finds the dustbin');
reset role;

select * from finish();
rollback;
