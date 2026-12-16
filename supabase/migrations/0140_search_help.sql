-- 0140_search_help: "Did you mean" and help for a search that found nothing. docs/DBSCHEMA.md C-140. Depends on 0049 (search.phonetic, search.suggestion),
-- 0050 (search.build_query, search.candidates, search.live_rows; their LATEST text, no later migration replaces them).
--
-- NEW functions only. search.search_products and api.search_products are NOT touched: a normal search pays nothing. The storefront calls
-- api.search_help ONLY when a first page came back empty.
--
--   search.edit_distance(a, b, max)    Damerau (optimal string alignment) distance of two short phonetic keys; max+1 when it is more than max or the words are long
--   search.help_count(key, window)     how many live products a phonetic key finds (retrieval + live join, the same as a search; no log row)
--   search.search_help(query, filters) { query, suggestions: [{text}], without_filters: {count, at_least} | null, categories: [{slug, name}] }
--   api.search_help(query, filters)    public wrapper (anon + authenticated)
--
-- Rules:
--   * Spelling help uses ONLY what is already in the database: search.suggestion (terms, categories, popular queries) and the phonetic normaliser,
--     so Latin, Hinglish and Devanagari typing all work (a Devanagari word is matched through its phonetic key; the suggestion is shown as the
--     suggestion table spells it). No new extension, no vendor.
--   * A word is "known" when some suggestion key starts with it or contains it as a word; known words are never changed, and fillers (ka, ke, the, for...)
--     are never changed. An unknown word of 4+ letters is replaced by the closest single-word suggestion (trigram similarity >= 0.4, short words
--     >= 0.55, or a edit distance of 1 (2 for words of 6+ letters, a swap of two letters counts 1), ties by weight). Whole-query matches against popular queries are added (similarity >= 0.45).
--   * A suggestion is shown only if it finds at least one LIVE product (checked with the real retrieval), at most 3 are returned, at most 4 are checked.
--   * When filters were set and the query finds products WITHOUT them, the answer is without_filters (the problem is the filters, not the spelling)
--     and no spelling suggestion is returned. The count is a lower bound when the 300-candidate window was full (at_least = true).
--   * categories = up to 6 top-level active categories that hold at least one indexed product, for a "browse instead" row.
--   * Nothing is logged, nothing identifies the visitor. Errors: invalid_input (null, blank, filters not an object).
set lock_timeout = '5s';

-- Trigram similarity is poor on short words and transpositions ("dyia" for "diya" shares one trigram), so the word fix also uses this.
-- Pure, bounded (words of 24 letters or fewer, length gap checked first), no extension.
create function search.edit_distance(a text, b text, p_max int default 2) returns int
language plpgsql immutable parallel safe security definer set search_path = '' as $$
declare
  la int := char_length(coalesce(a, ''));
  lb int := char_length(coalesce(b, ''));
  w  int := lb + 1;
  d  int[];
  i  int;
  j  int;
  v  int;
  c  int;
begin
  if a is null or b is null then return p_max + 1; end if;
  if a = b then return 0; end if;
  if abs(la - lb) > p_max or la > 24 or lb > 24 then return p_max + 1; end if;
  d := array_fill(0, array[(la + 1) * w]);
  for i in 0 .. la loop d[i * w + 1] := i; end loop;
  for j in 0 .. lb loop d[j + 1] := j; end loop;
  for i in 1 .. la loop
    for j in 1 .. lb loop
      c := case when substr(a, i, 1) = substr(b, j, 1) then 0 else 1 end;
      v := least(d[(i - 1) * w + j + 1] + 1, d[i * w + j] + 1, d[(i - 1) * w + j] + c);
      if i > 1 and j > 1 and substr(a, i, 1) = substr(b, j - 1, 1) and substr(a, i - 1, 1) = substr(b, j, 1) then
        v := least(v, d[(i - 2) * w + j - 1] + 1);
      end if;
      d[i * w + j + 1] := v;
    end loop;
  end loop;
  return d[la * w + lb + 1];
end $$;

create function search.help_count(p_key text, p_window int) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_bq  jsonb;
  v_ids uuid[];
  v_n   int;
begin
  v_bq := search.build_query(p_key);
  if v_bq is null then return jsonb_build_object('n', 0, 'truncated', false); end if;
  select array_agg(x.pid), count(*)::int into v_ids, v_n
    from (select c.pid from search.candidates(v_bq ->> 'tsq', v_bq ->> 'tsq_or', p_key, null, null) c
           order by c.score desc, c.pid limit p_window) x;
  if v_ids is null then return jsonb_build_object('n', 0, 'truncated', false); end if;
  return jsonb_build_object('n', (select count(*)::int from search.live_rows(v_ids)), 'truncated', v_n >= p_window);
end $$;

create function search.search_help(p_query text, p_filters jsonb default '{}'::jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  c_stop    constant text[] := array['ka','ki','ke','ko','se','me','mein','ek','aur','ya','par','wala','wali','and','or','of',
                                     'the','for','in','on','with','a','an','to','is','by','at','from'];    -- the same fillers as search.build_query
  c_window  constant int := 300;
  c_check   constant int := 4;
  c_return  constant int := 3;
  v_query   text;
  v_key     text;
  v_words   text[];
  v_fixed   text[] := '{}';
  v_changed boolean := false;
  v_cands   text[] := '{}';
  v_stopk   text[];
  v_out     jsonb := '[]'::jsonb;
  v_seen    text[] := array[]::text[];
  v_w       text;
  v_wk      text;
  v_best    text;
  v_whole   text[];
  v_known   boolean;
  v_thr     float4;
  v_max     int;
  v_c       text;
  v_ck      text;
  v_cnt     jsonb;
  v_checked int := 0;
  v_wof     jsonb := null;
  v_cats    jsonb;
begin
  if p_query is null or btrim(p_query) = '' or (p_filters is not null and jsonb_typeof(p_filters) <> 'object') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_query := left(btrim(p_query), 200);
  p_filters := coalesce(p_filters, '{}'::jsonb);
  v_key := search.phonetic(v_query);

  select coalesce(jsonb_agg(jsonb_build_object('slug', x.slug, 'name', x.name) order by x.sort_order, x.name), '[]'::jsonb) into v_cats
    from (select c.slug, c.name, c.sort_order from catalog.category c
           where c.parent_id is null and c.active
             and exists (select 1 from search.product_doc d where d.category_ids @> array[c.id])
           order by c.sort_order, c.name limit 6) x;

  if v_key = '' then
    return jsonb_build_object('query', v_query, 'suggestions', '[]'::jsonb, 'without_filters', null, 'categories', v_cats);
  end if;

  -- filters set: does the query find anything without them? then the filters are the problem
  if p_filters <> '{}'::jsonb then
    v_cnt := search.help_count(v_key, c_window);
    if (v_cnt ->> 'n')::int > 0 then
      v_wof := jsonb_build_object('count', (v_cnt ->> 'n')::int, 'at_least', (v_cnt ->> 'truncated')::boolean);
      return jsonb_build_object('query', v_query, 'suggestions', '[]'::jsonb, 'without_filters', v_wof, 'categories', v_cats);
    end if;
  end if;

  -- candidate 1: fix the unknown words one by one (raw words, so a correct word keeps the visitor's own spelling)
  select array_agg(search.phonetic(w)) into v_stopk from unnest(c_stop) w;
  select array_agg(w) into v_words
    from (select w from regexp_split_to_table(v_query, '\s+') w where w <> '' limit 8) s;
  foreach v_w in array coalesce(v_words, '{}') loop
    v_wk := search.phonetic(v_w);
    if char_length(v_wk) < 4 or v_wk ~ '^[0-9]+$' or v_wk = any (v_stopk) then
      v_fixed := v_fixed || v_w; continue;
    end if;
    select exists (select 1 from search.suggestion s where s.key = v_wk or s.key like v_wk || '%' or s.key like '% ' || v_wk || '%') into v_known;
    if v_known then v_fixed := v_fixed || v_w; continue; end if;
    v_thr := case when char_length(v_wk) >= 5 then 0.4 else 0.55 end;
    v_max := case when char_length(v_wk) <= 5 then 1 else 2 end;
    select z.display into v_best
      from (select s.display, s.key, s.weight
              from search.suggestion s
             where s.key !~ ' ' and s.key <> v_wk and abs(char_length(s.key) - char_length(v_wk)) <= v_max
             order by s.weight desc, s.display limit 1500) z
     where search.edit_distance(v_wk, z.key, v_max) <= v_max or extensions.similarity(v_wk, z.key) >= v_thr
     order by search.edit_distance(v_wk, z.key, v_max), extensions.similarity(v_wk, z.key) desc, z.weight desc, z.display
     limit 1;
    if v_best is null then v_fixed := v_fixed || v_w; else v_fixed := v_fixed || v_best; v_changed := true; end if;
  end loop;
  if v_changed then v_cands := array_append(v_cands, array_to_string(v_fixed, ' ')); end if;

  -- candidates 2 and 3: a popular query / category / product name that looks like the whole query
  select coalesce(array_agg(z.display order by z.sim desc, z.weight desc, z.display), '{}') into v_whole
    from (select s.display, s.weight, extensions.similarity(v_key, s.key) as sim
            from search.suggestion s
           where s.key <> v_key and extensions.similarity(v_key, s.key) >= 0.45
           order by extensions.similarity(v_key, s.key) desc, s.weight desc, s.display limit 2) z;
  v_cands := v_cands || v_whole;

  -- verify with the real retrieval; keep at most c_return, at most c_check checked
  foreach v_c in array v_cands loop
    exit when v_checked >= c_check or jsonb_array_length(v_out) >= c_return;
    v_ck := search.phonetic(v_c);
    continue when v_ck = '' or v_ck = v_key or v_ck = any (v_seen);
    v_seen := v_seen || v_ck;
    v_checked := v_checked + 1;
    if (search.help_count(v_ck, 50) ->> 'n')::int > 0 then
      v_out := v_out || jsonb_build_object('text', v_c);
    end if;
  end loop;

  return jsonb_build_object('query', v_query, 'suggestions', v_out, 'without_filters', null, 'categories', v_cats);
end $$;

create function api.search_help(p_query text, p_filters jsonb default '{}'::jsonb) returns jsonb
language sql volatile security definer set search_path = '' as $$
  select search.search_help(p_query, p_filters);
$$;

revoke all on function search.edit_distance(text, text, int) from public, anon, authenticated, service_role;
revoke all on function search.help_count(text, int) from public, anon, authenticated, service_role;
revoke all on function search.search_help(text, jsonb) from public, anon, authenticated, service_role;
revoke all on function api.search_help(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function api.search_help(text, jsonb) to anon, authenticated;
