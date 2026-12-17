-- pgTAP: the synonym admin desk (migration 0181, DBSCHEMA C-181).
-- Staff (hex uuids, rolled back): a1 super_admin, a5 ops_admin, a9 support_agent (no key).
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), m.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a5e1100-0000-7000-8000-0000000000a1', 'super_admin'), ('0a5e1100-0000-7000-8000-0000000000a5', 'ops_admin'),
               ('0a5e1100-0000-7000-8000-0000000000a9', 'support_agent')) as m(uid, code)
  join identity.role r on r.code = m.code;

-- ---------- structure, privileges, permission ----------
select is((select count(*)::int from identity.permission where code = 'search.synonyms.manage'), 2, 'the key goes to two roles');
select is(has_function_privilege(r, 'api.admin_synonym_save(bigint,integer,text,text[],text,boolean,text)', 'EXECUTE'), e, r || ' EXECUTE save = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select is(has_function_privilege('authenticated', 'search.synonym_clean(text,text[])', 'EXECUTE'), false, 'the cleaner is not callable by clients');
select ok(exists (select 1 from information_schema.columns where table_schema = 'search' and table_name = 'synonym' and column_name = 'reviewed_at'), 'reviewed_at exists');

set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_synonyms_list()$$, 'P0001', 'not_authenticated', 'no token');
select set_config('request.jwt.claims', '{"sub":"0a5e1100-0000-7000-8000-0000000000a9","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_synonyms_list()$$, 'P0001', 'forbidden', 'support_agent holds no key');
select throws_ok($$select api.admin_search_explain('kurta')$$, 'P0001', 'forbidden', 'nor explain');
select set_config('request.jwt.claims', '{"sub":"0a5e1100-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_synonyms_list()$$, 'P0001', 'forbidden', 'super_admin at aal1 is refused');
select set_config('request.jwt.claims', '{"sub":"0a5e1100-0000-7000-8000-0000000000a5","role":"authenticated","aal":"aal2"}', true);

-- ---------- create ----------
select set_config('t.s1', api.admin_synonym_save(null, null, '  Zqsyn   Kulhad ', array['Zqsyn Cup', 'zqsyn  cup', 'zqsyn glass', ''], 'hi', false, 'first') ->> 'id', true);
select ok(current_setting('t.s1') ~ '^[0-9]+$', 'a synonym is created');
select is(api.admin_synonyms_list('zqsyn') -> 'items' -> 0 ->> 'term', 'zqsyn kulhad', 'the term is lower-cased and collapsed');
select is(api.admin_synonyms_list('zqsyn') -> 'items' -> 0 -> 'equivalents', '["zqsyn cup","zqsyn glass"]'::jsonb, 'equivalents are cleaned and deduplicated');
select is(api.admin_synonyms_list('zqsyn') -> 'items' -> 0 ->> 'source', 'staff', 'source staff');
select is(api.admin_synonyms_list('zqsyn') -> 'items' -> 0 ->> 'reviewed', 'false', 'not checked yet');
select is(jsonb_array_length(api.admin_synonyms_list('zqsyn') -> 'items' -> 0 -> 'equivalent_keys'), 2, 'the trigger filled the keys');
select throws_ok($$select api.admin_synonym_save(null, null, 'ZQSYN kulhad', array['x1'], 'hi', false, null)$$, 'P0001', 'duplicate_term', 'same key in the same language is refused');
select ok(api.admin_synonym_save(null, null, 'zqsyn kulhad', array['zqsyn mug'], 'en', false, null) ->> 'id' is not null, 'the same words in another language are allowed');
select throws_ok($$select api.admin_synonym_save(null, null, '', array['a1'], 'hi', false, null)$$, 'P0001', 'invalid_input', 'empty term');
select throws_ok($$select api.admin_synonym_save(null, null, 'one two three four', array['a1'], 'hi', false, null)$$, 'P0001', 'invalid_input', 'four words');
select throws_ok($$select api.admin_synonym_save(null, null, 'zqnone', array[]::text[], 'hi', false, null)$$, 'P0001', 'invalid_input', 'no equivalents');
select throws_ok($$select api.admin_synonym_save(null, null, 'zqnone', array['zqnone', 'Zqnone'], 'hi', false, null)$$, 'P0001', 'invalid_input', 'only the term itself');
select throws_ok(format($$select api.admin_synonym_save(null, null, 'zqnone', array[%L], 'hi', false, null)$$, 'a' || chr(7)), 'P0001', 'invalid_input', 'control character');
select throws_ok($$select api.admin_synonym_save(null, null, 'zqnone', array['a1'], 'fr', false, null)$$, 'P0001', 'invalid_input', 'unknown language');
select throws_ok($$select api.admin_synonym_save(1, null, 'zqnone', array['a1'], 'hi', false, null)$$, 'P0001', 'invalid_input', 'id without a version');
select throws_ok(format($$select api.admin_synonym_save(null, null, 'zqnone', %L::text[], 'hi', false, null)$$, (select array_agg('w' || i)::text from generate_series(1, 25) i)),
  'P0001', 'invalid_input', 'more than 20 equivalents');

-- ---------- the engine reads it ----------
reset role;
select set_config('t.k', search.phonetic('tumbler'), true);
select set_config('t.q', search.phonetic('zqsyn kulhad'), true);
select ok(search.build_query(search.phonetic('zqsyn kulhad')) ->> 'tsq' like '%' || search.phonetic('glass') || '%', 'the engine expands the new term');
select ok(search.build_query(search.phonetic('zqsyn glass')) ->> 'tsq' like '%kulhad%', 'and in the other direction');
select is((select count(*)::int from audit.audit_log where action = 'search.synonym.create' and target_id = current_setting('t.s1')), 1, 'one audit row for the create');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a5e1100-0000-7000-8000-0000000000a5","role":"authenticated","aal":"aal2"}', true);

-- ---------- update, version, reviewed ----------
select is(api.admin_synonym_save(current_setting('t.s1')::bigint, 1, 'zqsyn kulhad', array['zqsyn cup', 'zqsyn tumbler'], 'hi', true, 'native check') ->> 'version', '2', 'update moves the version');
select is(api.admin_synonyms_list('zqsyn', 'hi') -> 'items' -> 0 ->> 'reviewed', 'true', 'checked with the save');
select throws_ok(format($$select api.admin_synonym_save(%s, 1, 'zqsyn kulhad', array['zqsyn cup'], 'hi', false, null)$$, current_setting('t.s1')), 'P0001', 'version_conflict', 'stale version');
select throws_ok($$select api.admin_synonym_save(999999999, 1, 'zqother', array['zq2'], 'hi', false, null)$$, 'P0001', 'not_found', 'unknown id');
select is(api.admin_synonym_save(current_setting('t.s1')::bigint, 2, 'zqsyn kulhad', array['zqsyn cup', 'zqsyn tumbler'], 'hi', false, null) ->> 'reviewed', 'false', 'a save without the tick clears it');
select is(api.admin_synonym_set_reviewed(current_setting('t.s1')::bigint, true) ->> 'reviewed', 'true', 'tick');
select is(api.admin_synonym_set_reviewed(current_setting('t.s1')::bigint, true) ->> 'version', '3', 'ticking does not move the version');
select is(jsonb_array_length(api.admin_synonyms_list('zqsyn', null, 'reviewed') -> 'items'), 1, 'review filter: reviewed');
select is(jsonb_array_length(api.admin_synonyms_list('zqsyn', null, 'unreviewed') -> 'items'), 1, 'review filter: unreviewed (the English row)');
select throws_ok($$select api.admin_synonyms_list('zq', null, 'maybe')$$, 'P0001', 'invalid_input', 'bad review filter');
select throws_ok($$select api.admin_synonym_set_reviewed(999999999, true)$$, 'P0001', 'not_found', 'unknown id');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'search.synonym.review' and target_id = current_setting('t.s1')), 1, 'the second tick wrote no audit row');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a5e1100-0000-7000-8000-0000000000a5","role":"authenticated","aal":"aal2"}', true);

-- ---------- list: paging, search by key, total ----------
select api.admin_synonym_save(null, null, 'zqpage ' || n, array['zqpage eq ' || n], 'hi', false, null) from unnest(array['a','b','c','d','e']) n;
select is((api.admin_synonyms_list('zqpage', null, 'all', 2) ->> 'total')::int, 5, 'total counts all matches');
select is(jsonb_array_length(api.admin_synonyms_list('zqpage', null, 'all', 2) -> 'items'), 2, 'page of two');
select set_config('t.n1', (api.admin_synonyms_list('zqpage', null, 'all', 2) -> 'next')::text, true);
select is(api.admin_synonyms_list('zqpage', null, 'all', 2, current_setting('t.n1')::jsonb) -> 'items' -> 0 ->> 'term', 'zqpage c', 'the next page continues');
select is(api.admin_synonyms_list('zqpage', null, 'all', 2, current_setting('t.n1')::jsonb) -> 'next' is not null, true, 'and has a further page');
select is(api.admin_synonyms_list('zqpage e', null, 'all', 10) -> 'next', 'null'::jsonb, 'the last page has no next');
select is(jsonb_array_length(api.admin_synonyms_list('zqsyn cup') -> 'items'), 1, 'a word typed in an equivalent finds the row');
select is(jsonb_array_length(api.admin_synonyms_list('zqsyn') -> 'items'), 2, 'and the English twin shares the first word');
select throws_ok($$select api.admin_synonyms_list(null, null, 'all', 10, '{"t":5}'::jsonb)$$, 'P0001', 'invalid_input', 'bad cursor');
select is(jsonb_array_length(api.admin_synonyms_list('100%') -> 'items'), 0, 'a wildcard character is not a wildcard');

-- ---------- preview ----------
select is(api.admin_synonym_preview('zqprev', array['zqprev two', 'zqprev three'], 'hi') -> 'words' -> 0 ->> 'products', '0', 'a word nobody uses matches no product');
select is(jsonb_array_length(api.admin_synonym_preview('zqprev', array['zqprev two', 'zqprev three'], 'hi') -> 'words'), 3, 'one entry per word');
select is(api.admin_synonym_preview('zqsyn kulhad', array['zqsyn x'], 'hi') -> 'warnings' -> 0 ->> 'code', 'same_key_row', 'the same key as another row is flagged');
select is(jsonb_array_length(api.admin_synonym_preview('zqsyn kulhad', array['zqsyn x'], 'hi', current_setting('t.s1')::bigint) -> 'warnings'), 0, 'but not against itself');
select throws_ok($$select api.admin_synonym_preview('', array['x'], 'hi')$$, 'P0001', 'invalid_input', 'preview refuses bad input');

-- ---------- explain ----------
select is(api.admin_search_explain('zqsyn kulhad') ->> 'key', current_setting('t.q'), 'explain shows the key');
select ok(api.admin_search_explain('zqsyn kulhad') ->> 'expanded' like '%' || current_setting('t.k') || '%', 'and the expanded query');
select throws_ok($$select api.admin_search_explain('')$$, 'P0001', 'invalid_input', 'empty query');
select throws_ok(format($$select api.admin_search_explain(%L)$$, repeat('a', 101)), 'P0001', 'invalid_input', 'long query');

-- ---------- delete, history ----------
select throws_ok(format($$select api.admin_synonym_delete(%s, 3, '')$$, current_setting('t.s1')), 'P0001', 'invalid_input', 'a reason is required');
select throws_ok(format($$select api.admin_synonym_delete(%s, 1, 'x')$$, current_setting('t.s1')), 'P0001', 'version_conflict', 'stale version');
select is(api.admin_synonym_delete(current_setting('t.s1')::bigint, 3, 'wrong word') ->> 'deleted', 'true', 'delete');
select is(jsonb_array_length(api.admin_synonyms_list('zqsyn kulhad', 'hi') -> 'items'), 0, 'the row is gone');
select throws_ok(format($$select api.admin_synonym_delete(%s, 3, 'again')$$, current_setting('t.s1')), 'P0001', 'not_found', 'deleting twice');
select is(api.admin_synonym_history(null, 5) -> 'items' -> 0 ->> 'action', 'search.synonym.delete', 'the global history lists the delete first');
select is(api.admin_synonym_history(null, 5) -> 'items' -> 0 -> 'before' ->> 'term', 'zqsyn kulhad', 'with the whole old row');
select is(api.admin_synonym_history(null, 5) -> 'items' -> 0 ->> 'by_me', 'true', 'and by_me, not a staff id');
select is(jsonb_array_length(api.admin_synonym_history(current_setting('t.s1')::bigint, 50) -> 'items'), 5, 'one synonym history: create, update, update, tick, delete');
select ok(api.admin_synonym_history(null, 1) -> 'next_after' is not null, 'history pages');

select * from finish();
rollback;
