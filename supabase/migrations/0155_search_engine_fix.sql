-- 0155_search_engine_fix (DBSCHEMA C-155): three query-side fixes found by the Hinglish evaluation set (tests/search/hinglish).
-- Replaces search.build_query and search.candidates from their LATEST text (0050; no later migration replaces them).
-- Neither signature changes, so api.search_products, search.search_help and every other caller are untouched.
--
--  1. A phrase can be a synonym. A synonym row may hold a phrase ("rolling pin" is a belan, "incense stick" an agarbatti).
--     The query is split into words, so before 0155 a phrase never matched. Now, after fillers are dropped, runs of 2 or 3
--     words are looked up as one unit, longest and leftmost first; a unit that is a synonym phrase is expanded as a whole and
--     its words are no longer expanded one by one ("aarti thali" is a puja thali, not a plate).
--  2. A word is no longer a prefix below 4 letters. "dhoop" has the key "dup", which as a prefix found every dupatta.
--     The typo retriever still catches a 3-letter word typed in part ("kur" finds kurta, word similarity 0.75).
--  3. An exact word ranks before its synonyms. build_query also returns tsq_lit (the query with no synonyms); in
--     search.candidates the products that match it fill the window first, each group ordered by ts_rank_cd as before.
--     "chappal" lists the chappals before the sandals and slippers; "sandal" the other way round.
set lock_timeout = '5s';

create or replace function search.build_query(p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c_stop   constant text[] := array['ka','ki','ke','ko','se','me','mein','ek','aur','ya','par','wala','wali','and','or','of',
                                    'the','for','in','on','with','a','an','to','is','by','at','from'];
  v_stop   text[];
  v_tokens text[];
  v_kept   text[];
  v_cand   text[] := '{}';
  v_phr    text[];
  n        int;
  i        int;
  len      int;
  p        text;
  v_unit   text[];
  v_lit    text;
  v_syn    text;
  v_groups text[] := '{}';
  v_or     text[] := '{}';
  v_lits   text[] := '{}';
begin
  select array_agg(x) into v_tokens
    from (select left(w, 32) as x from unnest(string_to_array(p_key, ' ')) w where w <> '' limit 8) s;
  if v_tokens is null then return null; end if;
  select array_agg(search.phonetic(w)) into v_stop from unnest(c_stop) w;
  select array_agg(x) into v_kept from unnest(v_tokens) x where x <> all (v_stop);
  if v_kept is not null then v_tokens := v_kept; end if;     -- only fillers: keep them, the user asked for them
  n := cardinality(v_tokens);

  -- every run of 2 or 3 words that is a synonym phrase (one lookup for all runs)
  for i in 1 .. n - 1 loop
    for len in 2 .. 3 loop
      if i + len - 1 <= n then v_cand := v_cand || array_to_string(v_tokens[i : i + len - 1], ' '); end if;
    end loop;
  end loop;
  if cardinality(v_cand) > 0 then
    select array_agg(distinct c) into v_phr
      from unnest(v_cand) c
     where exists (select 1 from search.synonym s where s.term_key = c or c = any (s.equivalent_keys));
  end if;
  v_phr := coalesce(v_phr, '{}');

  i := 1;
  while i <= n loop
    len := 1;
    if cardinality(v_phr) > 0 then
      if i + 2 <= n and array_to_string(v_tokens[i : i + 2], ' ') = any (v_phr) then len := 3;
      elsif i + 1 <= n and array_to_string(v_tokens[i : i + 1], ' ') = any (v_phr) then len := 2;
      end if;
    end if;
    v_unit := v_tokens[i : i + len - 1];
    p := array_to_string(v_unit, ' ');
    -- literal part: every word, a prefix only from 4 letters (a 3-letter key is usually a whole word, 0155)
    select string_agg(case when char_length(w) >= 4 then w || ':*' else w end, ' & ' order by o) into v_lit
      from unnest(v_unit) with ordinality u(w, o);
    v_lits := v_lits || ('(' || v_lit || ')');
    select string_agg('(' || replace(k, ' ', ' & ') || ')', ' | ' order by k) into v_syn
      from (select distinct k
              from (select s.term_key as k from search.synonym s where s.term_key = p or p = any (s.equivalent_keys)
                    union all
                    select e from search.synonym s, unnest(s.equivalent_keys) e
                     where s.term_key = p or p = any (s.equivalent_keys)) z
             where k <> p and k <> '') y;
    v_groups := v_groups || ('(' || '(' || v_lit || ')' || coalesce(' | ' || v_syn, '') || ')');
    if len > 1 or (char_length(p) >= 3 and p !~ '^[0-9]+$') then
      v_or := v_or || ('(' || '(' || replace(p, ' ', ' & ') || ')' || coalesce(' | ' || v_syn, '') || ')');
    end if;
    i := i + len;
  end loop;
  return jsonb_build_object(
    'tsq',     array_to_string(v_groups, ' & '),
    'tsq_or',  case when cardinality(v_groups) > 1 and cardinality(v_or) > 0 then array_to_string(v_or, ' | ') end,
    'tsq_lit', array_to_string(v_lits, ' & '));
end $$;

create or replace function search.candidates(p_tsq text, p_tsq_or text, p_qkey text, p_cat_ids uuid[], p_origin text)
returns table (pid uuid, score float8)
language plpgsql volatile security definer set search_path = '' as $$
declare
  c_k         constant int := 60;      -- RRF constant (spec: 50-60, tune on the golden set)
  c_fts_limit constant int := 1000;
  c_trg_limit constant int := 300;
  c_min_exact constant int := 12;      -- fewer exact hits than this: also run the typo retriever
  v_q   tsquery := to_tsquery('simple', p_tsq);
  v_lq  tsquery;                       -- the query with no synonyms: its matches are listed first (0155)
  v_lit text;
  v_fts uuid[];
  v_trg uuid[] := '{}';
begin
  -- A function-level SET of pg_trgm.* is refused on the hosted project (permission denied), so the threshold is set
  -- for this transaction here (C-48). It drives the `<%` operator below: 0.4 for keys of 5+ letters (one-letter typos
  -- in a 5-letter word score exactly 0.5), stricter 0.55 for short keys so "men" does not match "pen".
  perform set_config('pg_trgm.word_similarity_threshold', case when char_length(p_qkey) >= 5 then '0.4' else '0.55' end, true);
  v_lit := search.build_query(p_qkey) ->> 'tsq_lit';
  v_lq  := case when v_lit is null or v_lit = p_tsq then v_q else to_tsquery('simple', v_lit) end;
  select array_agg(f.product_id order by f.lit desc, f.r desc, f.product_id) into v_fts
    from (select d.product_id, (d.tsv @@ v_lq) as lit, ts_rank_cd(d.tsv, v_q, 32) as r
            from search.product_doc d
           where d.tsv @@ v_q
             and (p_cat_ids is null or d.category_id = any (p_cat_ids))
             and (p_origin is null or d.country_of_origin = p_origin)
           order by lit desc, r desc, d.product_id
           limit c_fts_limit) f;
  v_fts := coalesce(v_fts, '{}');

  if cardinality(v_fts) < c_min_exact and p_qkey <> '' then
    select array_agg(t.product_id order by t.r desc, t.product_id) into v_trg
      from (select d.product_id, extensions.word_similarity(p_qkey, d.title_trgm) as r
              from search.product_doc d
             where p_qkey operator(extensions.<%) d.title_trgm
               and (p_cat_ids is null or d.category_id = any (p_cat_ids))
               and (p_origin is null or d.country_of_origin = p_origin)
             order by r desc, d.product_id
             limit c_trg_limit) t;
    v_trg := coalesce(v_trg, '{}');
  end if;

  if cardinality(v_fts) = 0 and cardinality(v_trg) = 0 and p_tsq_or is not null then
    v_q := to_tsquery('simple', p_tsq_or);
    select array_agg(f.product_id order by f.r desc, f.product_id) into v_fts
      from (select d.product_id, ts_rank_cd(d.tsv, v_q, 32) as r
              from search.product_doc d
             where d.tsv @@ v_q
               and (p_cat_ids is null or d.category_id = any (p_cat_ids))
               and (p_origin is null or d.country_of_origin = p_origin)
             order by r desc, d.product_id
             limit c_fts_limit) f;
    v_fts := coalesce(v_fts, '{}');
  end if;

  return query
    select u.id, sum(1.0 / (c_k + u.rn))::float8
      from (select x.id, x.rn from unnest(v_fts) with ordinality x(id, rn)
            union all
            select y.id, y.rn from unnest(v_trg) with ordinality y(id, rn)) u
     group by u.id;
end $$;

-- Phrase rows (a phrase works as one synonym unit now). "belan -> rolling pin", "makhana -> fox nut" and the rest of 0154
-- already hold phrases as equivalents, so only the phrases that have no single-word home are added here.
insert into search.synonym (term, equivalents, locale) values
  ('kooda dan',      array['dustbin','koodadan','kachra dan'],      'hi'),
  ('incense stick',  array['agarbatti','dhoop batti'],               'en'),
  ('puja thali',     array['aarti thali'],             'hi'),
  ('ghar bana',      array['homemade'],                              'hi'),
  ('hath bana',      array['handmade','hand made'],                  'hi'),
  ('ghar',           array['homemade'],                              'hi')
on conflict (term, locale) do update
  set equivalents = (select array_agg(e order by e)
                       from (select distinct e from unnest(search.synonym.equivalents || excluded.equivalents) e) m);
