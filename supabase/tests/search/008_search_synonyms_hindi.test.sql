-- pgTAP: the Hindi / Hinglish synonym set, second batch (0154, C-154).
-- Data checks over every row (so a bad row added by hand later is caught), then query behaviour on fixture products.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- every synonym row, old and new ----------
select is((select count(*)::int from search.synonym where term_key = '' or term_key is null), 0, 'every row has a term key');
select is((select count(*)::int from search.synonym where term_key = any (equivalent_keys)), 0,
          'no row lists a word that has the same key as its own term (it would do nothing)');
select is((select count(*)::int from search.synonym where cardinality(equivalents) not between 1 and 20), 0, 'at most 20 words per row');
select is((select count(*)::int from search.synonym where cardinality(equivalent_keys) = 0), 0, 'every row has at least one equivalent key');
select is((select count(*)::int from (select term_key, locale from search.synonym group by 1, 2 having count(*) > 1) d), 0,
          'one row per term key and locale');
select is((select count(*)::int
             from search.synonym s, lateral unnest(array[s.term_key] || s.equivalent_keys) k
            where k = any (array['ka','ki','ke','ko','se','me','mein','ek','aur','ya','par','wala','wali','and','or','of','the','for','in','on',
                                 'with','a','an','to','is','by','at','from'])), 0,
          'no row uses a filler word, which the query drops before it looks for synonyms');
select ok((select count(*) from search.synonym) >= 150, 'the starter set plus the second batch hold at least 150 rows');

-- ---------- every stored key follows the current phonetic rules (0154 re-keys the old rows) ----------
select is((select count(*)::int from search.synonym s
            where s.term_key <> search.phonetic(s.term)
               or s.equivalent_keys <> coalesce((select array_agg(distinct k order by k) from (select search.phonetic(e) k from unnest(s.equivalents) e) z where k <> ''), '{}')),
          0, 'no row holds a key from older rules');

-- ---------- the second batch is in, and the old words survived the merge ----------
select ok((select equivalents @> array['almond'] from search.synonym where term = 'badam' and locale = 'hi'), 'badam -> almond');
select ok((select equivalents @> array['cashew'] from search.synonym where term = 'kaju' and locale = 'hi'), 'kaju -> cashew');
select ok((select equivalents @> array['copper', 'tambe', 'tanbe'] from search.synonym where term = 'tamba' and locale = 'hi'),
          'tamba kept copper (0049) and gained the inflected spellings');
select ok((select equivalents @> array['lamp', 'deepak', 'diye', 'dia'] from search.synonym where term = 'diya' and locale = 'hi'),
          'diya kept lamp and deepak (0049) and gained diye and dia');
select ok((select equivalents @> array['लहंगा', 'lehnga', 'ghagra'] from search.synonym where term = 'lehenga' and locale = 'hi'),
          'lehenga kept lehnga and ghagra and gained the Devanagari spelling');

-- ---------- the query side ----------
select ok(search.build_query(search.phonetic('badam')) ->> 'tsq' like '%almond%', 'a query for badam also accepts almond');
select is(search.build_query(search.phonetic('बादाम')) ->> 'tsq', search.build_query(search.phonetic('badam')) ->> 'tsq',
          'the Devanagari spelling gives the same query as the Roman one');
select ok(search.build_query(search.phonetic('गुड़')) ->> 'tsq' like '%jagery%', 'गुड़ (which has its own key, gur) still reaches jaggery');
select ok(search.build_query(search.phonetic('झाड़ू')) ->> 'tsq' like '%brum%', 'झाड़ू reaches broom');
select ok(search.build_query(search.phonetic('diye')) ->> 'tsq' like '%lamp%', 'diye (plural of diya) reaches lamp');
select ok(search.build_query(search.phonetic('पेड़ा')) ->> 'tsq' like '%(peda)%', 'पेड़ा (key pera) reaches peda');
select ok(search.build_query(search.phonetic('almond')) ->> 'tsq' like '%badam%', 'the English word reaches the Hindi one (a row works both ways)');
select ok(search.build_query(search.phonetic('mitti ke diye')) ->> 'tsq' like '%(' || search.phonetic('clay') || ')%', 'the filler ke is dropped, mitti keeps clay');

-- ---------- fixtures: the search finds them by the Hindi word ----------
update catalog.listing  set status = 'paused' where status = 'live';
update catalog.category set active = false where active;

insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('5ea80000-0000-7000-8000-000000000001', '0aa80000-0000-7000-8000-000000000001', 'Synonym Shop', 'syn-shop', 'B', '29', 'approved',
        now(), '0aa80000-0000-7000-8000-0000000000ff');
insert into catalog.category (id, parent_id, slug, name, sort_order, active) values
  ('ca5ea800-0000-7000-8000-000000000001', null, 'syn-cat', 'Syn Cat', 1, true);
insert into catalog.product (id, seller_id, category_id, title, attributes, hsn_code, origin_country, status)
  select ('d5ea8000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, '5ea80000-0000-7000-8000-000000000001',
         'ca5ea800-0000-7000-8000-000000000001', t, '{}', '6109', 'IN', 'published'
    from (values (1, 'Zqsyn Almonds Gift Box'), (2, 'Zqsyn Cotton Curtain'), (3, 'Zqsyn Cast Iron Kadhai'), (4, 'Zqsyn Clay Oil Lamp'),
                 (5, 'Zqsyn Jaggery Block'), (6, 'Zqsyn Bamboo Basket')) v(n, t);
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active)
  select ('c5ea8000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea8000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         'Y' || n, '{}', 'made_to_order', 3, 200000, true from generate_series(1, 6) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
  select ('e5ea8000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea8000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         '5ea80000-0000-7000-8000-000000000001', 'syn-l' || n, 'live', now() - n * interval '1 hour' from generate_series(1, 6) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
  select ('c5ea8000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, 10000 + n * 100, 200000,
         tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001' from generate_series(1, 6) n;
select search.refresh_product_docs(array(select id from catalog.product where id::text like 'd5ea8%'));

set local role anon;
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('badam') -> 'items') i), array['syn-l1'],
          '"badam" finds the almonds');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('बादाम') -> 'items') i), array['syn-l1'],
          '"बादाम" finds the almonds');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('parda') -> 'items') i), array['syn-l2'],
          '"parda" finds the curtain');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('pardey') -> 'items') i), array['syn-l2'],
          '"pardey" (a plural spelling) finds the curtain');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('lohe ki karahi') -> 'items') i), array['syn-l3'],
          '"lohe ki karahi" finds the iron kadhai (two synonyms and a filler)');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('mitti ke diye') -> 'items') i), array['syn-l4'],
          '"mitti ke diye" finds the clay lamp');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('गुड़') -> 'items') i), array['syn-l5'],
          '"गुड़" finds the jaggery');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('bans ki tokri') -> 'items') i), array['syn-l6'],
          '"bans ki tokri" finds the bamboo basket');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('almond') -> 'items') i), array['syn-l1'],
          'the English word still finds it');
reset role;

select * from finish();
rollback;
