-- 0181_search_synonym_admin (DBSCHEMA C-181): the admin desk for search synonyms.
-- Until now a synonym (a Hindi, Hinglish or English word that must find the same products as another) could only be changed by a migration, so the
-- native-speaker review of the draft list (PHASES section 15 #75) had no way back into the database. This adds the staff side.
--   * search.synonym gains version, updated_at, updated_by, reviewed_at, reviewed_by (a row is "checked" once a person who reads the language has said so).
--   * New permission key search.synonyms.manage (super_admin and ops_admin, a DRAFT mapping; the owner decides: CLIENT-DECISIONS A 64). Not an entry key.
--   * RPCs (security definer, search_path '', AAL2 through has_permission, authenticated only):
--       api.admin_synonyms_list(q, locale, review, limit, after)   keyset page, alphabetical, with the phonetic keys the engine really matches on
--       api.admin_synonym_preview(term, equivalents, locale, id)   what the engine will store (cleaned words, keys), how many live products each key
--                                                                  matches, and warnings (empty key, same key as another row, a key that matches most of the shop)
--       api.admin_synonym_save(id, expected_version, term, equivalents, locale, reviewed, reason)   create (id null) or edit; one audit row
--       api.admin_synonym_delete(id, expected_version, reason)     reason required; one audit row holding the whole row
--       api.admin_synonym_set_reviewed(id, reviewed)               tick or untick "checked"; one audit row
--       api.admin_synonym_history(id, limit, after)                audit rows of one synonym, or of all synonyms when id is null (so a deleted row can be found)
--       api.admin_search_explain(query)                            how the engine reads a query (key, expanded query) and the first 10 products
-- One person is enough (no maker-checker): a synonym changes the order and reach of search results only, touches no money or personal data and is
-- undone by the next edit; the audit row holds the old words. The storefront caches search pages for about a minute, up to an hour (cacheLife minutes),
-- so a change reaches shoppers within that time.
-- Rules the server enforces (developer values, no business rule): a term is 1 to 3 words (the engine looks up phrases of up to 3 words) and 60 characters;
-- an equivalent is 60 characters; 1 to 20 equivalents (the table check); no control characters; an equivalent whose phonetic key equals the term's is dropped;
-- two equivalents with one key keep the first; locale hi or en; one row per phonetic key and locale (error duplicate_term, detail = the other row's id).
-- A row a later migration upserts (ON CONFLICT term, locale) is merged with the staff's words, never replaced.
-- Error codes (SQLSTATE P0001): not_authenticated, forbidden, invalid_input, not_found, version_conflict, duplicate_term.
-- Privacy: no staff id is returned (only by_me); search text typed into the explain box is not logged.
set lock_timeout = '5s';

insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-000000000005', 'search.synonyms.manage'),
  ('00000000-0000-7000-9000-000000000006', 'search.synonyms.manage')
on conflict do nothing;

alter table search.synonym
  add column if not exists version     int         not null default 1,
  add column if not exists updated_at  timestamptz not null default now(),
  add column if not exists updated_by  uuid,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid;
alter table search.synonym add constraint synonym_locale_check check (locale in ('hi', 'en')) not valid;

-- ===== helper: clean a typed row. Returns {term, equivalents, term_key, equivalent_keys}; raises invalid_input. =====
create function search.synonym_clean(p_term text, p_equivalents text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_term text := lower(btrim(regexp_replace(coalesce(p_term, ''), '\s+', ' ', 'g')));
  v_tk   text;
  v_eq   text[] := '{}';
  v_keys text[] := '{}';
  e      text;
  k      text;
begin
  if v_term = '' or char_length(v_term) > 60 or v_term ~ '[[:cntrl:]]'
     or cardinality(string_to_array(v_term, ' ')) > 3
     or p_equivalents is null or cardinality(p_equivalents) > 40 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_tk := search.phonetic(v_term);
  if v_tk = '' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  foreach e in array p_equivalents loop
    e := lower(btrim(regexp_replace(coalesce(e, ''), '\s+', ' ', 'g')));
    if e = '' then continue; end if;
    if char_length(e) > 60 or e ~ '[[:cntrl:]]' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    k := search.phonetic(e);
    if k = '' or k = v_tk or k = any (v_keys) then continue; end if;
    v_eq := v_eq || e;
    v_keys := v_keys || k;
  end loop;
  if cardinality(v_eq) not between 1 and 20 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  return jsonb_build_object('term', v_term, 'equivalents', to_jsonb(v_eq), 'term_key', v_tk, 'equivalent_keys', to_jsonb(v_keys));
end $$;
revoke all on function search.synonym_clean(text, text[]) from public, anon, authenticated, service_role;

create function search.synonym_row_json(s search.synonym) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', s.id, 'term', s.term, 'equivalents', to_jsonb(s.equivalents), 'locale', s.locale,
                            'term_key', s.term_key, 'equivalent_keys', to_jsonb(s.equivalent_keys),
                            'source', case when s.created_by is null and s.updated_by is null then 'seed' else 'staff' end,
                            'reviewed', s.reviewed_at is not null, 'version', s.version, 'updated_at', s.updated_at);
$$;
revoke all on function search.synonym_row_json(search.synonym) from public, anon, authenticated, service_role;

-- ===== api.admin_synonyms_list =====
create function api.admin_synonyms_list(p_query text default null, p_locale text default null, p_review text default 'all',
                                        p_limit int default 50, p_after jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_q        text := nullif(btrim(coalesce(p_query, '')), '');
  v_like     text;
  v_key      text;
  v_limit    int := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_after_t  text;
  v_after_id bigint;
  v_total    int;
  v_rows     jsonb;
  v_more     boolean;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('search.synonyms.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if (v_q is not null and char_length(v_q) > 60) or (p_locale is not null and p_locale not in ('hi', 'en'))
     or coalesce(p_review, 'all') not in ('all', 'unreviewed', 'reviewed')
     or (p_after is not null and (jsonb_typeof(p_after) <> 'object' or jsonb_typeof(p_after -> 't') is distinct from 'string'
                                  or jsonb_typeof(p_after -> 'id') is distinct from 'number')) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_like := case when v_q is null then null else '%' || replace(replace(replace(lower(v_q), '\', ''), '%', ''), '_', '') || '%' end;
  v_key := case when v_q is null then null else search.phonetic(v_q) end;
  v_after_t := p_after ->> 't';
  v_after_id := (p_after ->> 'id')::bigint;

  with m as materialized (
    select s.id, lower(s.term) as tl
      from search.synonym s
     where (p_locale is null or s.locale = p_locale)
       and (coalesce(p_review, 'all') = 'all' or (p_review = 'reviewed') = (s.reviewed_at is not null))
       and (v_q is null
            or lower(s.term) like v_like
            or exists (select 1 from unnest(s.equivalents) e where lower(e) like v_like)
            or (v_key <> '' and (s.term_key = v_key or v_key = any (s.equivalent_keys))))),
  c as (select least(count(*), 5000)::int as total from m),
  p as (select m.id, m.tl, row_number() over (order by m.tl, m.id) as rn
          from m
         where v_after_t is null or (m.tl, m.id) > (v_after_t, v_after_id)
         order by m.tl, m.id
         limit v_limit + 1)
  select (select total from c),
         coalesce(jsonb_agg(search.synonym_row_json(s) order by p.tl, p.id) filter (where p.rn <= v_limit), '[]'::jsonb),
         coalesce(bool_or(p.rn > v_limit), false)
    into v_total, v_rows, v_more
    from p join search.synonym s on s.id = p.id;
  return jsonb_build_object('items', v_rows, 'total', coalesce(v_total, 0),
           'next', case when v_more then (select jsonb_build_object('t', lower(e ->> 'term'), 'id', (e ->> 'id')::bigint)
                                            from jsonb_array_elements(v_rows) e order by lower(e ->> 'term') desc, (e ->> 'id')::bigint desc limit 1) end);
end $$;

-- ===== api.admin_synonym_preview =====
create function api.admin_synonym_preview(p_term text, p_equivalents text[], p_locale text default 'hi', p_id bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_clean jsonb;
  v_other record;
  v_warn  jsonb := '[]'::jsonb;
  v_docs  int;
  v_terms jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('search.synonyms.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_locale is null or p_locale not in ('hi', 'en') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_clean := search.synonym_clean(p_term, p_equivalents);
  select count(*)::int into v_docs from search.product_doc;
  select s.id, s.term into v_other from search.synonym s
   where s.locale = p_locale and s.term_key = v_clean ->> 'term_key' and (p_id is null or s.id <> p_id) limit 1;
  if found then v_warn := v_warn || jsonb_build_array(jsonb_build_object('code', 'same_key_row', 'id', v_other.id, 'term', v_other.term)); end if;
  -- one entry per word: the word, its key, and how many live products contain that key (counted up to 1000)
  select jsonb_agg(jsonb_build_object('word', w.word, 'key', w.k,
           'products', (select count(*) from (select 1 from search.product_doc d where d.tsv @@ phraseto_tsquery('simple', w.k) limit 1000) x)) order by w.ord)
    into v_terms
    from (select 0 as ord, v_clean ->> 'term' as word, v_clean ->> 'term_key' as k
          union all
          select e.ord::int, e.word, search.phonetic(e.word)
            from jsonb_array_elements_text(v_clean -> 'equivalents') with ordinality as e(word, ord)) w;
  if exists (select 1 from jsonb_array_elements(v_terms) t where (t ->> 'products')::int >= 1000
                or (v_docs >= 40 and (t ->> 'products')::int * 4 > v_docs)) then
    v_warn := v_warn || jsonb_build_array(jsonb_build_object('code', 'very_common'));
  end if;
  return jsonb_build_object('term', v_clean -> 'term', 'equivalents', v_clean -> 'equivalents', 'words', v_terms, 'warnings', v_warn, 'live_products', v_docs);
end $$;

-- ===== api.admin_synonym_save =====
create function api.admin_synonym_save(p_id bigint, p_expected_version int, p_term text, p_equivalents text[], p_locale text,
                                       p_reviewed boolean default false, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_clean  jsonb;
  s        search.synonym%rowtype;
  v_old    jsonb;
  v_other  bigint;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('search.synonyms.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_locale is null or p_locale not in ('hi', 'en') or (v_reason is not null and char_length(v_reason) > 500)
     or (p_id is null) <> (p_expected_version is null) or (p_expected_version is not null and p_expected_version < 1) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_clean := search.synonym_clean(p_term, p_equivalents);
  select x.id into v_other from search.synonym x
   where x.locale = p_locale and x.term_key = v_clean ->> 'term_key' and (p_id is null or x.id <> p_id) limit 1;
  if v_other is not null then raise exception 'duplicate_term' using errcode = 'P0001', detail = v_other::text; end if;

  if p_id is null then
    begin
      insert into search.synonym (term, equivalents, locale, created_by, updated_by, reviewed_at, reviewed_by)
      values (v_clean ->> 'term', array(select jsonb_array_elements_text(v_clean -> 'equivalents')), p_locale, v_uid, v_uid,
              case when coalesce(p_reviewed, false) then now() end, case when coalesce(p_reviewed, false) then v_uid end)
      returning * into s;
    exception when unique_violation then raise exception 'duplicate_term' using errcode = 'P0001';
    end;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, before, after, request_id)
    values (v_uid, 'staff', 'search.synonym.create', 'search.synonym', s.id::text, v_reason, null,
            jsonb_build_object('term', s.term, 'equivalents', to_jsonb(s.equivalents), 'locale', s.locale, 'reviewed', s.reviewed_at is not null),
            nullif(current_setting('app.request_id', true), ''));
  else
    select * into s from search.synonym where id = p_id for update;
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
    if s.version <> p_expected_version then raise exception 'version_conflict' using errcode = 'P0001'; end if;
    v_old := jsonb_build_object('term', s.term, 'equivalents', to_jsonb(s.equivalents), 'locale', s.locale, 'reviewed', s.reviewed_at is not null);
    begin
      update search.synonym
         set term = v_clean ->> 'term', equivalents = array(select jsonb_array_elements_text(v_clean -> 'equivalents')), locale = p_locale,
             reviewed_at = case when coalesce(p_reviewed, false) then now() end, reviewed_by = case when coalesce(p_reviewed, false) then v_uid end,
             version = s.version + 1, updated_at = now(), updated_by = v_uid
       where id = p_id
       returning * into s;
    exception when unique_violation then raise exception 'duplicate_term' using errcode = 'P0001';
    end;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, before, after, request_id)
    values (v_uid, 'staff', 'search.synonym.update', 'search.synonym', s.id::text, v_reason, v_old,
            jsonb_build_object('term', s.term, 'equivalents', to_jsonb(s.equivalents), 'locale', s.locale, 'reviewed', s.reviewed_at is not null),
            nullif(current_setting('app.request_id', true), ''));
  end if;
  return search.synonym_row_json(s);
end $$;

-- ===== api.admin_synonym_delete =====
create function api.admin_synonym_delete(p_id bigint, p_expected_version int, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  s        search.synonym%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('search.synonyms.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_id is null or p_expected_version is null or p_expected_version < 1 or char_length(v_reason) not between 1 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into s from search.synonym where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if s.version <> p_expected_version then raise exception 'version_conflict' using errcode = 'P0001'; end if;
  delete from search.synonym where id = p_id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, before, after, request_id)
  values (v_uid, 'staff', 'search.synonym.delete', 'search.synonym', p_id::text, v_reason,
          jsonb_build_object('term', s.term, 'equivalents', to_jsonb(s.equivalents), 'locale', s.locale, 'reviewed', s.reviewed_at is not null), null,
          nullif(current_setting('app.request_id', true), ''));
  return jsonb_build_object('id', p_id, 'deleted', true);
end $$;

-- ===== api.admin_synonym_set_reviewed =====
-- Not a content change: no version check and no version bump, so a reviewer ticking rows never collides with an editor.
create function api.admin_synonym_set_reviewed(p_id bigint, p_reviewed boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s     search.synonym%rowtype;
  v_was boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('search.synonyms.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_id is null or p_reviewed is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into s from search.synonym where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  v_was := s.reviewed_at is not null;
  if v_was <> p_reviewed then
    update search.synonym set reviewed_at = case when p_reviewed then now() end, reviewed_by = case when p_reviewed then v_uid end
     where id = p_id returning * into s;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, before, after, request_id)
    values (v_uid, 'staff', 'search.synonym.review', 'search.synonym', p_id::text, null,
            jsonb_build_object('reviewed', v_was), jsonb_build_object('reviewed', p_reviewed), nullif(current_setting('app.request_id', true), ''));
  end if;
  return search.synonym_row_json(s);
end $$;

-- ===== api.admin_synonym_history =====
create function api.admin_synonym_history(p_id bigint default null, p_limit int default 20, p_after bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_rows  jsonb;
  v_more  boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('search.synonyms.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  with h as (
    select a.id, a.at, a.action, a.target_id, a.reason, a.before, a.after, a.actor_id
      from audit.audit_log a
     where a.target_type = 'search.synonym' and (p_id is null or a.target_id = p_id::text) and (p_after is null or a.id < p_after)
     order by a.id desc
     limit v_limit + 1),
  n as (select h.*, row_number() over (order by h.id desc) as rn from h)
  select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'at', n.at, 'action', n.action, 'synonym_id', n.target_id, 'reason', n.reason,
                                               'before', n.before, 'after', n.after, 'by_me', n.actor_id = v_uid) order by n.id desc) filter (where n.rn <= v_limit), '[]'::jsonb),
         coalesce(bool_or(n.rn > v_limit), false)
    into v_rows, v_more from n;
  return jsonb_build_object('items', v_rows,
           'next_after', case when v_more then (select min((e ->> 'id')::bigint) from jsonb_array_elements(v_rows) e) end);
end $$;

-- ===== api.admin_search_explain =====
-- Not logged (it calls search.search_products, not api.search_products). The expanded query shows which synonyms the engine added.
create function api.admin_search_explain(p_query text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_q   text := btrim(coalesce(p_query, ''));
  v_key text;
  v_bq  jsonb;
  v_res jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('search.synonyms.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if char_length(v_q) not between 1 and 100 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_key := search.phonetic(v_q);
  v_bq := search.build_query(v_key);
  v_res := search.search_products(v_q, '{}'::jsonb, null, 'relevance', 10, null);
  return jsonb_build_object(
    'key', v_key, 'expanded', v_bq ->> 'tsq', 'literal', v_bq ->> 'tsq_lit',
    'items', coalesce((select jsonb_agg(jsonb_build_object('product_id', i ->> 'product_id', 'title', i ->> 'title', 'category', i -> 'category' ->> 'name') order by o)
                         from jsonb_array_elements(coalesce(v_res -> 'items', '[]'::jsonb)) with ordinality as t(i, o)), '[]'::jsonb),
    'has_more', coalesce((v_res ->> 'has_more')::boolean, false));
end $$;

revoke all on function api.admin_synonyms_list(text, text, text, int, jsonb), api.admin_synonym_preview(text, text[], text, bigint),
  api.admin_synonym_save(bigint, int, text, text[], text, boolean, text), api.admin_synonym_delete(bigint, int, text),
  api.admin_synonym_set_reviewed(bigint, boolean), api.admin_synonym_history(bigint, int, bigint), api.admin_search_explain(text)
  from public, anon, service_role;
grant execute on function api.admin_synonyms_list(text, text, text, int, jsonb), api.admin_synonym_preview(text, text[], text, bigint),
  api.admin_synonym_save(bigint, int, text, text[], text, boolean, text), api.admin_synonym_delete(bigint, int, text),
  api.admin_synonym_set_reviewed(bigint, boolean), api.admin_synonym_history(bigint, int, bigint), api.admin_search_explain(text)
  to authenticated;
