-- 0245_synonym_restore (DBSCHEMA C-248): put a search synonym back to an earlier wording from the "Recent changes" list.
-- 0181 gave the audit log every edit and delete with the old words in `before`, but the only way back was to type them again.
--   api.admin_synonym_restore(history_id, expected_version, reason)   one audit row, one person (same as every other synonym change)
--       * an EDIT entry (search.synonym.update or .restore) puts the row back to the words in `before`; the row must still exist and
--         expected_version must be its current version (error version_conflict otherwise);
--       * a DELETE entry creates the row again from `before` (expected_version must be null; a new id, because the old one is gone);
--       * a create, review or entry without old words cannot be restored (invalid_input); words already current: invalid_state;
--       * a restored row is NOT marked checked (a native reader has not seen it in this form again); reason 1 to 500 characters is required;
--       * the words go through the same cleaner and the same one-row-per-phonetic-key rule as a normal save (duplicate_term).
--   api.admin_synonym_history is replaced from its 0181 text with two added keys per item: `restorable` and `current_version`, so the screen
--   shows the Restore button only where the server would accept it and knows the version to send.
-- Audit: action search.synonym.restore, before = the row as it was (null for a re-created row), after = the words now, reason, and the
-- history id it came from. Gate: search.synonyms.manage (AAL2 through has_permission). No new key, table or config row.
-- Error codes (P0001): not_authenticated, forbidden, invalid_input, not_found, version_conflict, duplicate_term, invalid_state.
set lock_timeout = '5s';

create or replace function api.admin_synonym_history(p_id bigint default null, p_limit int default 20, p_after bigint default null) returns jsonb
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
  n as (select h.*, row_number() over (order by h.id desc) as rn from h),
  r as (
    select n.*,
           cur.version as cur_version,
           case
             when n.before is null or not (n.before ? 'term') or n.before ->> 'locale' not in ('hi', 'en') then false
             when n.action in ('search.synonym.update', 'search.synonym.restore') then
               cur.id is not null and (cur.term, to_jsonb(cur.equivalents), cur.locale) is distinct from (n.before ->> 'term', n.before -> 'equivalents', n.before ->> 'locale')
             when n.action = 'search.synonym.delete' then
               not exists (select 1 from search.synonym x where x.locale = n.before ->> 'locale' and x.term_key = search.phonetic(n.before ->> 'term'))
             else false
           end as restorable
      from n
      left join search.synonym cur on n.target_id ~ '^[0-9]+$' and cur.id = n.target_id::bigint)
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'at', r.at, 'action', r.action, 'synonym_id', r.target_id, 'reason', r.reason,
                                               'before', r.before, 'after', r.after, 'by_me', r.actor_id = v_uid,
                                               'restorable', r.restorable,
                                               'current_version', case when r.action = 'search.synonym.delete' then null else r.cur_version end)
                           order by r.id desc) filter (where r.rn <= v_limit), '[]'::jsonb),
         coalesce(bool_or(r.rn > v_limit), false)
    into v_rows, v_more from r;
  return jsonb_build_object('items', v_rows,
           'next_after', case when v_more then (select min((e ->> 'id')::bigint) from jsonb_array_elements(v_rows) e) end);
end $$;

create function api.admin_synonym_restore(p_history_id bigint, p_expected_version int, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  h        audit.audit_log%rowtype;
  v_clean  jsonb;
  v_loc    text;
  v_old    jsonb;
  v_other  bigint;
  s        search.synonym%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('search.synonyms.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_history_id is null or char_length(v_reason) not between 1 and 500 or (p_expected_version is not null and p_expected_version < 1) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into h from audit.audit_log where id = p_history_id and target_type = 'search.synonym';
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if h.action not in ('search.synonym.update', 'search.synonym.restore', 'search.synonym.delete')
     or h.before is null or not (h.before ? 'term') or jsonb_typeof(h.before -> 'equivalents') <> 'array'
     or h.before ->> 'locale' not in ('hi', 'en') or h.target_id !~ '^[0-9]+$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_loc := h.before ->> 'locale';
  v_clean := search.synonym_clean(h.before ->> 'term', array(select jsonb_array_elements_text(h.before -> 'equivalents')));

  if h.action = 'search.synonym.delete' then
    if p_expected_version is not null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    select x.id into v_other from search.synonym x where x.locale = v_loc and x.term_key = v_clean ->> 'term_key' limit 1;
    if v_other is not null then raise exception 'duplicate_term' using errcode = 'P0001', detail = v_other::text; end if;
    begin
      insert into search.synonym (term, equivalents, locale, created_by, updated_by)
      values (v_clean ->> 'term', array(select jsonb_array_elements_text(v_clean -> 'equivalents')), v_loc, v_uid, v_uid)
      returning * into s;
    exception when unique_violation then raise exception 'duplicate_term' using errcode = 'P0001';
    end;
    v_old := null;
  else
    if p_expected_version is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    select * into s from search.synonym where id = h.target_id::bigint for update;
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
    if s.version <> p_expected_version then raise exception 'version_conflict' using errcode = 'P0001'; end if;
    if s.term = v_clean ->> 'term' and to_jsonb(s.equivalents) = v_clean -> 'equivalents' and s.locale = v_loc then
      raise exception 'invalid_state' using errcode = 'P0001';
    end if;
    select x.id into v_other from search.synonym x where x.locale = v_loc and x.term_key = v_clean ->> 'term_key' and x.id <> s.id limit 1;
    if v_other is not null then raise exception 'duplicate_term' using errcode = 'P0001', detail = v_other::text; end if;
    v_old := jsonb_build_object('term', s.term, 'equivalents', to_jsonb(s.equivalents), 'locale', s.locale, 'reviewed', s.reviewed_at is not null);
    begin
      update search.synonym
         set term = v_clean ->> 'term', equivalents = array(select jsonb_array_elements_text(v_clean -> 'equivalents')), locale = v_loc,
             reviewed_at = null, reviewed_by = null,
             version = s.version + 1, updated_at = now(), updated_by = v_uid
       where id = s.id
       returning * into s;
    exception when unique_violation then raise exception 'duplicate_term' using errcode = 'P0001';
    end;
  end if;

  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, before, after, request_id)
  values (v_uid, 'staff', 'search.synonym.restore', 'search.synonym', s.id::text, v_reason, v_old,
          jsonb_build_object('term', s.term, 'equivalents', to_jsonb(s.equivalents), 'locale', s.locale, 'reviewed', false,
                             'restored_from', p_history_id),
          nullif(current_setting('app.request_id', true), ''));
  return search.synonym_row_json(s);
end $$;

revoke all on function api.admin_synonym_restore(bigint, int, text) from public, anon, service_role;
grant execute on function api.admin_synonym_restore(bigint, int, text) to authenticated;
