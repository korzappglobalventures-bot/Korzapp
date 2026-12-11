-- 0049_search_normaliser_indexer
-- Source: 05 section 7 (normalise, derived read model), DBSCHEMA 22.2, C-43..C-47. Depends on 0007 (catalog), 0048.
--
-- Contents:
--   search.devanagari_to_latin(text)   Devanagari -> Latin (ITRANS-like, inherent "a" handling, final schwa dropped)
--   search.phonetic(text)              THE normaliser: lowercase, unaccent, Devanagari -> Latin, drop punctuation,
--                                      plural "s", ph->f, w->v, z->j, aspirate collapse (kh gh jh th dh bh), vowel
--                                      collapse (aa ee oo), hard/soft c, doubled letters. chappal=chapal, kurta=kurtha, laddu=ladoo,
--                                      saree=sari=सारी, चप्पल=chappal all give ONE key. The same function builds the
--                                      document and the query, so they always agree.
--   search.synonym trigger + starter synonym set (query-time expansion, never stored in documents)
--   search.refresh_product_docs(ids, full)   the indexer: idempotent, full or incremental
--   search.refresh_suggestions()             rebuilds the autocomplete table
--   pg_cron: refresh every minute (see "What triggers the indexer today"), suggestions hourly, full rebuild nightly.
--
-- What triggers the indexer today: no catalog outbox events exist yet (sellers cannot create products), so pg_cron
-- calls search.refresh_product_docs() every minute. With no argument it finds published products whose document is
-- missing or older than product.updated_at / product.version, and deletes documents of products that are no longer
-- published. A nightly full rebuild catches what updated_at cannot (category rename, brand rename). WHEN THE OUTBOX
-- PROJECTOR EXISTS: an `index`-lane consumer (r_worker, which is granted EXECUTE below) calls
-- search.refresh_product_docs(array[<product ids from catalog.product.* events>]) per batch and the cron job is
-- demoted to a safety net. The function and the document shape do not change.
--
-- Ownership: functions are SECURITY DEFINER owned by the migrating role, like api.* in 0033 (C-25 b): the indexer must
-- read catalog, which rule 3.2 forbids for a module role. search_path is empty, every object is qualified.
set lock_timeout = '5s';

-- ===== Devanagari -> Latin =====
create function search.devanagari_to_latin(p text) returns text
language plpgsql immutable parallel safe set search_path = '' as $$
declare
  -- code point (decimal) -> Latin. Generated from the Unicode Devanagari block; see C-44.
  c_cons constant jsonb := '{"2325":"k","2326":"kh","2327":"g","2328":"gh","2329":"n","2330":"ch","2331":"chh","2332":"j","2333":"jh","2334":"n","2335":"t","2336":"th","2337":"d","2338":"dh","2339":"n","2340":"t","2341":"th","2342":"d","2343":"dh","2344":"n","2346":"p","2347":"ph","2348":"b","2349":"bh","2350":"m","2351":"y","2352":"r","2354":"l","2355":"l","2357":"v","2358":"sh","2359":"sh","2360":"s","2361":"h","2392":"k","2393":"kh","2394":"g","2395":"j","2396":"r","2397":"rh","2398":"f","2399":"y"}';
  c_vow  constant jsonb := '{"2309":"a","2310":"aa","2311":"i","2312":"ee","2313":"u","2314":"oo","2315":"ri","2317":"e","2319":"e","2320":"ai","2321":"o","2323":"o","2324":"au"}';
  c_mat  constant jsonb := '{"2366":"aa","2367":"i","2368":"ee","2369":"u","2370":"oo","2371":"ri","2373":"e","2375":"e","2376":"ai","2377":"o","2379":"o","2380":"au"}';
  v_out     text := '';
  v_pending boolean := false;       -- the previous consonant still carries its inherent "a"
  v_prev_v  boolean := false;       -- the last unit written was a vowel (letter, matra or inherent a)
  v_c1_av   boolean := false;       -- the pending consonant was written right after a vowel
  v_nx      int;
  v_ch      text;
  v_cp      int;
  v_s       text;
  i         int;
begin
  if p is null or p = '' then return ''; end if;
  for i in 1 .. char_length(p) loop
    v_ch := substr(p, i, 1);
    v_cp := ascii(v_ch);
    if v_cp < 2304 or v_cp > 2431 then                  -- outside the Devanagari block: a word boundary for the schwa
      v_pending := false; v_prev_v := false;
      v_out := v_out || v_ch;
      continue;
    end if;
    if v_cp in (2404, 2405) then v_pending := false; v_prev_v := false; v_out := v_out || ' '; continue; end if;   -- danda
    if v_cp between 2406 and 2415 then v_pending := false; v_out := v_out || (v_cp - 2406)::text; continue; end if;
    v_s := c_cons ->> v_cp::text;
    if v_s is not null then
      if v_pending then
        -- medial schwa deletion (V C a C matra -> V C C matra): phool+a+daan -> phooldaan, lak+a+ri -> lakri
        v_nx := ascii(substr(p, i + 1, 1));
        if v_nx = 2364 then v_nx := ascii(substr(p, i + 2, 1)); end if;                           -- skip a nukta
        if not (v_c1_av and v_nx between 2366 and 2380) then v_out := v_out || 'a'; v_prev_v := true; end if;
      end if;
      v_c1_av := v_prev_v;
      v_out := v_out || v_s; v_pending := true; v_prev_v := false; continue;
    end if;
    v_s := c_mat ->> v_cp::text;
    if v_s is not null then v_pending := false; v_prev_v := true; v_out := v_out || v_s; continue; end if;
    if v_cp = 2381 then v_pending := false; continue; end if;                                       -- halant
    v_s := c_vow ->> v_cp::text;
    if v_s is not null then
      if v_pending then v_out := v_out || 'a'; end if;
      v_pending := false; v_prev_v := true; v_out := v_out || v_s; continue;
    end if;
    if v_cp in (2305, 2306) then                                                                    -- chandrabindu, anusvara
      if v_pending then v_out := v_out || 'a'; end if;
      v_pending := false; v_prev_v := false; v_out := v_out || 'n'; continue;
    end if;
    if v_cp = 2307 then                                                                             -- visarga
      if v_pending then v_out := v_out || 'a'; end if;
      v_pending := false; v_prev_v := false; v_out := v_out || 'h'; continue;
    end if;
    if v_cp = 2364 then                                                                             -- nukta: ड़ -> r, ढ़ -> rh
      if right(v_out, 2) = 'dh' then v_out := left(v_out, -2) || 'rh';
      elsif right(v_out, 1) = 'd' then v_out := left(v_out, -1) || 'r';
      end if;
      continue;
    end if;
    -- everything else in the block: ignored, the pending schwa is unchanged
  end loop;
  return v_out;
end $$;

-- ===== The normaliser =====
create function search.phonetic(p text) returns text
language plpgsql stable parallel safe set search_path = '' as $$
declare
  t text;
begin
  if p is null or p = '' then return ''; end if;
  t := lower(search.devanagari_to_latin(left(p, 20000)));
  t := extensions.unaccent('extensions.unaccent'::regdictionary, t);
  t := regexp_replace(t, '[^a-z0-9]+', ' ', 'g');
  -- plural "s": sarees, diyas, bangles, mens. Not after i/s ("glass", "iris"); at least 3 letters before the s.
  t := regexp_replace(t, '\m([a-z]{2,}[a-hj-rt-z])s\M', '\1', 'g');
  t := replace(t, 'chh', 'ch');
  t := replace(t, 'ph', 'f');
  t := replace(t, 'ck', 'k');
  t := regexp_replace(t, 'c(?=[eiy])', 's', 'g');            -- soft c: ceramic, city
  t := regexp_replace(t, 'c(?!h)', 'k', 'g');                -- hard c: cotton, picle (ch stays)
  t := translate(t, 'wzq', 'vjk');
  t := replace(t, 'x', 'ks');
  t := regexp_replace(t, '([kgjtdb])h', '\1', 'g');         -- kh gh jh th dh bh -> k g j t d b (ch, sh stay)
  t := replace(t, 'aa', 'a');
  t := replace(t, 'ee', 'i');
  t := replace(t, 'ii', 'i');
  t := replace(t, 'oo', 'u');
  t := replace(t, 'uu', 'u');
  t := regexp_replace(t, '([a-z])\1+', '\1', 'g');          -- doubled letters: chappal -> chapal
  return btrim(regexp_replace(t, '\s+', ' ', 'g'));
end $$;

-- ===== Synonym keys (trigger) and the starter set =====
create function search.tg_synonym_keys() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.term_key := search.phonetic(new.term);
  new.equivalent_keys := coalesce(
    (select array_agg(distinct k) from (select search.phonetic(e) as k from unnest(new.equivalents) e) s where k <> ''),
    '{}');
  if new.term_key = '' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger synonym_keys before insert or update of term, equivalents on search.synonym
  for each row execute function search.tg_synonym_keys();

-- Starter Hindi / Hinglish / English clusters (C-46). A cluster works in both directions: a query token matches a row
-- when it equals the term key OR one of the equivalent keys. REVIEW: a native speaker should extend this list.
insert into search.synonym (term, equivalents, locale) values
  ('chappal',   array['slipper','sandal','footwear','juta','shoe'],          'hi'),
  ('diya',      array['lamp','deepak','deep','deepam'],                     'hi'),
  ('ladoo',     array['sweet','mithai'],                                    'hi'),
  ('mithai',    array['sweet','sweets'],                                    'hi'),
  ('achar',     array['pickle'],                                            'hi'),
  ('bartan',    array['utensil','cookware','vessel'],                       'hi'),
  ('pital',     array['brass'],                                             'hi'),
  ('tamba',     array['copper'],                                            'hi'),
  ('kapda',     array['cloth','fabric','textile'],                          'hi'),
  ('sabun',     array['soap'],                                              'hi'),
  ('chai',      array['tea'],                                               'hi'),
  ('shahad',    array['honey'],                                             'hi'),
  ('masala',    array['spice','spices'],                                    'hi'),
  ('mombatti',  array['candle'],                                            'hi'),
  ('gehna',     array['jewellery','jewelry','ornament','zewar'],            'hi'),
  ('thali',     array['plate'],                                             'hi'),
  ('mitti',     array['clay','terracotta'],                                 'hi'),
  ('gents',     array['men','mens','male'],                                 'en'),
  ('ladies',    array['women','womens','female'],                           'en'),
  ('dupatta',   array['scarf','stole'],                                     'hi'),
  ('lehenga',   array['lehnga','ghagra'],                                   'hi'),
  ('topi',      array['cap','hat'],                                         'hi'),
  ('chadar',    array['bedsheet','sheet'],                                  'hi'),
  ('khilona',   array['toy'],                                               'hi'),
  ('kitab',     array['book'],                                              'hi'),
  ('jhumka',    array['earring'],                                           'hi'),
  ('chudi',     array['bangle'],                                            'hi'),
  ('payal',     array['anklet'],                                            'hi'),
  ('agarbatti', array['incense'],                                           'hi'),
  ('puja',      array['worship','prayer'],                                  'hi'),
  ('tohfa',     array['gift','upahar'],                                     'hi'),
  ('tel',       array['oil'],                                               'hi'),
  ('phooldan',  array['vase'],                                              'hi'),
  ('phool',     array['flower'],                                            'hi'),
  ('daan',      array['vase'],                                              'hi'),
  ('lakdi',     array['wood','wooden'],                                     'hi'),
  ('lakri',     array['wood','wooden'],                                     'hi'),
  ('hathi',     array['elephant'],                                          'hi'),
  ('kavar',     array['cover'],                                             'hi'),
  ('kushan',    array['cushion'],                                           'hi'),
  ('pooja',     array['diya','incense'],                                    'en'),
  ('thaila',    array['bag','sack'],                                        'hi')
on conflict (term, locale) do nothing;

-- ===== The indexer =====
-- search.refresh_product_docs(p_product_ids, p_full) -> {upserted, deleted, skipped}
--   p_product_ids given : refresh exactly those products (what the outbox consumer will call).
--   p_full = true       : rebuild every published product (nightly, after a category/brand rename, after a bug fix).
--   neither             : refresh only products whose document is missing or older than the product row (the cron call).
-- A product that is not 'published' has its document deleted. Idempotent: an unchanged document is not rewritten.
-- Stable text only (C-43): title, description, brand, category names, attributes, origin. No price, no stock.
create function search.refresh_product_docs(p_product_ids uuid[] default null, p_full boolean default false)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_up  int := 0;
  v_del int := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('search.refresh_product_docs')) then
    return jsonb_build_object('upserted', 0, 'deleted', 0, 'skipped', true);
  end if;

  with recursive anc(category_id, id, parent_id, depth, ids, names) as (
    select c.id, c.id, c.parent_id, 1, array[c.id], array[c.name] from catalog.category c
    union all
    select a.category_id, c.id, c.parent_id, a.depth + 1, a.ids || c.id, a.names || c.name
      from anc a join catalog.category c on c.id = a.parent_id where a.depth < 8
  ),
  cat as (
    select distinct on (category_id) category_id, ids, names from anc order by category_id, depth desc
  ),
  target as (
    select p.*
      from catalog.product p
     where p.status = 'published'
       and case
             when p_product_ids is not null then p.id = any (p_product_ids)
             when p_full then true
             else not exists (select 1 from search.product_doc d
                               where d.product_id = p.id and d.source_version = p.version and d.src_updated_at >= p.updated_at)
           end
  ),
  built as (
    select t.id as product_id, t.seller_id, t.category_id,
           coalesce(c.ids, array[t.category_id]) as category_ids,
           t.title as title_en, nullif(btrim(t.attributes ->> 'title_hi'), '') as title_hi, t.description,
           b.name as brand, a.attrs as attributes_text, t.origin_country,
           t.version::bigint as source_version, t.updated_at as src_updated_at,
           coalesce(c.names, '{}') as cat_names
      from target t
      left join cat c on c.category_id = t.category_id
      left join catalog.brand b on b.id = t.brand_id
      left join lateral (
        select string_agg(e.value, ' ') as attrs
          from jsonb_each_text(case when jsonb_typeof(t.attributes) = 'object' then t.attributes else '{}'::jsonb end) e
      ) a on true
  ),
  docs as (
    select bl.*,
           setweight(to_tsvector('simple', search.phonetic(bl.title_en || ' ' || coalesce(bl.title_hi, ''))), 'A')
        || setweight(to_tsvector('simple', search.phonetic(coalesce(bl.brand, '') || ' ' || array_to_string(bl.cat_names, ' '))), 'B')
        || setweight(to_tsvector('simple', search.phonetic(coalesce(bl.description, ''))), 'C')
        || setweight(to_tsvector('simple', search.phonetic(coalesce(bl.attributes_text, ''))), 'D') as tsv,
           search.phonetic(bl.title_en || ' ' || coalesce(bl.title_hi, '') || ' ' || coalesce(bl.brand, '')) as title_trgm
      from built bl
  ),
  up as (
    insert into search.product_doc as d
      (product_id, seller_id, category_id, category_ids, title_en, title_hi, description, brand, attributes_text,
       country_of_origin, tsv, title_trgm, source_version, src_updated_at, updated_at)
    select x.product_id, x.seller_id, x.category_id, x.category_ids, x.title_en, x.title_hi, x.description, x.brand,
           x.attributes_text, x.origin_country, x.tsv, x.title_trgm, x.source_version, x.src_updated_at, now()
      from docs x
    on conflict (product_id) do update
      set seller_id = excluded.seller_id, category_id = excluded.category_id, category_ids = excluded.category_ids,
          title_en = excluded.title_en, title_hi = excluded.title_hi, description = excluded.description,
          brand = excluded.brand, attributes_text = excluded.attributes_text,
          country_of_origin = excluded.country_of_origin, tsv = excluded.tsv, title_trgm = excluded.title_trgm,
          source_version = excluded.source_version, src_updated_at = excluded.src_updated_at, updated_at = now()
      where (d.seller_id, d.category_ids, d.title_en, d.title_hi, d.description, d.brand, d.attributes_text,
             d.country_of_origin, d.tsv, d.title_trgm)
            is distinct from
            (excluded.seller_id, excluded.category_ids, excluded.title_en, excluded.title_hi, excluded.description,
             excluded.brand, excluded.attributes_text, excluded.country_of_origin, excluded.tsv, excluded.title_trgm)
         or d.source_version <> excluded.source_version or d.src_updated_at <> excluded.src_updated_at
    returning 1
  )
  select count(*) into v_up from up;

  delete from search.product_doc d
   where (p_product_ids is null or d.product_id = any (p_product_ids))
     and not exists (select 1 from catalog.product p where p.id = d.product_id and p.status = 'published');
  get diagnostics v_del = row_count;

  return jsonb_build_object('upserted', v_up, 'deleted', v_del, 'skipped', false);
end $$;

-- Full rebuild (admin / nightly). Same function, different arguments.
create function search.rebuild_all() returns jsonb
language sql volatile security definer set search_path = '' as $$
  select search.refresh_product_docs(null, true);
$$;

-- ===== Autocomplete source =====
-- Three sources, priority category > query > term: active category names; frequent real queries from the last 30 days
-- (letters only, >= 5 occurrences, result_count > 0: no digits or symbols, so a typed phone number or e-mail can never
-- become a public suggestion); and title words of published products. Rebuilt wholesale (it is derived).
create function search.refresh_suggestions() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_n int;
begin
  with words as (
    select w, count(*) as df
      from search.product_doc d,
           lateral regexp_split_to_table(lower(d.title_en), '[^a-z0-9ऀ-ॿ]+') w
     where char_length(w) >= 3 and w !~ '^[0-9]+$'
     group by w
  ),
  term_src as (
    select search.phonetic(w) as key, w as display, 'query'::text as kind, least(df, 500)::int as weight, 3 as prio
      from (select w, df from words order by df desc, w limit 3000) top
  ),
  cat_src as (
    select search.phonetic(c.name) as key, c.name as display, 'category'::text as kind, 1000 as weight, 1 as prio
      from catalog.category c where c.active
  ),
  query_src as (
    select search.phonetic(q.display) as key, q.display, 'query'::text as kind, (q.n * 10)::int as weight, 2 as prio
      from (select mode() within group (order by lower(btrim(l.query))) as display, l.normalized, count(*)::int as n
              from search.query_log l
             where l.at > now() - interval '30 days' and l.result_count > 0 and l.normalized is not null
               and char_length(btrim(l.query)) between 2 and 40
               and lower(btrim(l.query)) ~ '^[a-zऀ-ॿ ]+$'
             group by l.normalized having count(*) >= 5) q
  ),
  src as (
    select distinct on (key) key, display, kind, weight
      from (select * from cat_src union all select * from query_src union all select * from term_src) u
     where key <> ''
     order by key, prio, weight desc
  ),
  up as (
    insert into search.suggestion as s (key, display, kind, weight, updated_at)
    select key, display, kind, weight, now() from src
    on conflict (key) do update set display = excluded.display, kind = excluded.kind, weight = excluded.weight, updated_at = now()
     where (s.display, s.kind, s.weight) is distinct from (excluded.display, excluded.kind, excluded.weight)
    returning 1
  ),
  del as (
    delete from search.suggestion s where not exists (select 1 from src where src.key = s.key) returning 1
  )
  select (select count(*) from up) + (select count(*) from del) into v_n;
  return jsonb_build_object('changed', v_n);
end $$;

-- ===== Privileges: internal. Only the migrating role (cron) and the worker (the future outbox consumer). =====
revoke all on function search.devanagari_to_latin(text) from public, anon, authenticated, service_role;
revoke all on function search.phonetic(text) from public, anon, authenticated, service_role;
revoke all on function search.tg_synonym_keys() from public, anon, authenticated, service_role;
revoke all on function search.refresh_product_docs(uuid[], boolean) from public, anon, authenticated, service_role;
revoke all on function search.rebuild_all() from public, anon, authenticated, service_role;
revoke all on function search.refresh_suggestions() from public, anon, authenticated, service_role;
grant usage on schema search to r_worker;
grant execute on function search.refresh_product_docs(uuid[], boolean) to r_worker;

-- ===== Cron: the only trigger today (see the header) =====
select cron.schedule('search-refresh-docs',        '* * * * *',  $$select search.refresh_product_docs()$$);
select cron.schedule('search-refresh-suggestions', '17 * * * *', $$select search.refresh_suggestions()$$);
select cron.schedule('search-rebuild-nightly',     '30 21 * * *', $$select search.rebuild_all()$$);   -- 03:00 IST
