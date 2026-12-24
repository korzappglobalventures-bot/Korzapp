-- pgTAP: restore a synonym from its history (migration 0245, DBSCHEMA C-248).
-- Staff (hex uuids, rolled back): a1 super_admin, a5 ops_admin, a9 support_agent (no key).
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), m.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a5e1300-0000-7000-8000-0000000000a1', 'super_admin'), ('0a5e1300-0000-7000-8000-0000000000a5', 'ops_admin'),
               ('0a5e1300-0000-7000-8000-0000000000a9', 'support_agent')) as m(uid, code)
  join identity.role r on r.code = m.code;

-- ---------- privileges ----------
select is(has_function_privilege(r, 'api.admin_synonym_restore(bigint,integer,text)', 'EXECUTE'), e, r || ' EXECUTE restore = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);

set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_synonym_restore(1, 1, 'because')$$, 'P0001', 'not_authenticated', 'no token');
select set_config('request.jwt.claims', '{"sub":"0a5e1300-0000-7000-8000-0000000000a9","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_synonym_restore(1, 1, 'because')$$, 'P0001', 'forbidden', 'support_agent holds no key');
select set_config('request.jwt.claims', '{"sub":"0a5e1300-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_synonym_restore(1, 1, 'because')$$, 'P0001', 'forbidden', 'aal1 is refused');
select set_config('request.jwt.claims', '{"sub":"0a5e1300-0000-7000-8000-0000000000a5","role":"authenticated","aal":"aal2"}', true);

-- ---------- an edit, then restore it ----------
select set_config('t.s1', api.admin_synonym_save(null, null, 'zqrest kulhad', array['zqrest cup'], 'hi', true, 'first') ->> 'id', true);
select is(api.admin_synonym_save(current_setting('t.s1')::bigint, 1, 'zqrest kulhad', array['zqrest mug', 'zqrest glass'], 'hi', true, 'second') ->> 'version', '2', 'edited to version 2');

select set_config('t.h_upd', (select (e ->> 'id') from jsonb_array_elements(api.admin_synonym_history(current_setting('t.s1')::bigint) -> 'items') e
                               where e ->> 'action' = 'search.synonym.update'), true);
select is((select (e ->> 'restorable')::boolean from jsonb_array_elements(api.admin_synonym_history(current_setting('t.s1')::bigint) -> 'items') e where e ->> 'id' = current_setting('t.h_upd')),
  true, 'the edit entry is restorable');
select is((select (e ->> 'current_version')::int from jsonb_array_elements(api.admin_synonym_history(current_setting('t.s1')::bigint) -> 'items') e where e ->> 'id' = current_setting('t.h_upd')),
  2, 'and carries the current version');
select is((select (e ->> 'restorable')::boolean from jsonb_array_elements(api.admin_synonym_history(current_setting('t.s1')::bigint) -> 'items') e where e ->> 'action' = 'search.synonym.create'),
  false, 'a create entry is not restorable');

select throws_ok(format($$select api.admin_synonym_restore(%s, 2, '')$$, current_setting('t.h_upd')), 'P0001', 'invalid_input', 'a reason is required');
select throws_ok(format($$select api.admin_synonym_restore(%s, 2, %L)$$, current_setting('t.h_upd'), repeat('x', 501)), 'P0001', 'invalid_input', 'a reason over 500 characters');
select throws_ok(format($$select api.admin_synonym_restore(%s, null, 'because')$$, current_setting('t.h_upd')), 'P0001', 'invalid_input', 'an edit entry needs a version');
select throws_ok(format($$select api.admin_synonym_restore(%s, 1, 'because')$$, current_setting('t.h_upd')), 'P0001', 'version_conflict', 'a stale version is refused');
select throws_ok($$select api.admin_synonym_restore(999999999, 1, 'because')$$, 'P0001', 'not_found', 'an unknown history id');
select throws_ok(format($$select api.admin_synonym_restore(%s, 1, 'because')$$, (select (e ->> 'id') from jsonb_array_elements(api.admin_synonym_history(current_setting('t.s1')::bigint) -> 'items') e where e ->> 'action' = 'search.synonym.create')),
  'P0001', 'invalid_input', 'a create entry cannot be restored');

reset role;
select is((select count(*)::int from audit.audit_log where action = 'search.synonym.restore'), 0, 'refusals wrote no restore audit row');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a5e1300-0000-7000-8000-0000000000a5","role":"authenticated","aal":"aal2"}', true);

select is(api.admin_synonym_restore(current_setting('t.h_upd')::bigint, 2, 'back to the first words') ->> 'version', '3', 'restore bumps the version');
select is(api.admin_synonyms_list('zqrest') -> 'items' -> 0 -> 'equivalents', '["zqrest cup"]'::jsonb, 'the old words are back');
select is(api.admin_synonyms_list('zqrest') -> 'items' -> 0 ->> 'reviewed', 'false', 'the restored row is not marked checked');
select throws_ok(format($$select api.admin_synonym_restore(%s, 3, 'again')$$, current_setting('t.h_upd')), 'P0001', 'invalid_state', 'words already current');

reset role;
select is((select count(*)::int from audit.audit_log where action = 'search.synonym.restore' and target_id = current_setting('t.s1')), 1, 'one audit row for the restore');
select is((select a.reason from audit.audit_log a where a.action = 'search.synonym.restore' and a.target_id = current_setting('t.s1')), 'back to the first words', 'it holds the reason');
select is((select (a.after ->> 'restored_from') from audit.audit_log a where a.action = 'search.synonym.restore' and a.target_id = current_setting('t.s1')), current_setting('t.h_upd'), 'and where it came from');
select is((select a.before -> 'equivalents' from audit.audit_log a where a.action = 'search.synonym.restore' and a.target_id = current_setting('t.s1')), '["zqrest mug","zqrest glass"]'::jsonb, 'and the words it replaced');
select is((select a.actor_id from audit.audit_log a where a.action = 'search.synonym.restore' and a.target_id = current_setting('t.s1')), '0a5e1300-0000-7000-8000-0000000000a5'::uuid, 'by the caller');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a5e1300-0000-7000-8000-0000000000a5","role":"authenticated","aal":"aal2"}', true);

-- the restore entry itself can be undone (it has old words)
select is((select (e ->> 'restorable')::boolean from jsonb_array_elements(api.admin_synonym_history(current_setting('t.s1')::bigint) -> 'items') e where e ->> 'action' = 'search.synonym.restore'),
  true, 'a restore entry can itself be restored');

-- ---------- a delete, then restore it ----------
select set_config('t.s2', api.admin_synonym_save(null, null, 'zqrest lota', array['zqrest pot'], 'hi', true, null) ->> 'id', true);
select is(api.admin_synonym_delete(current_setting('t.s2')::bigint, 1, 'gone by mistake') ->> 'deleted', 'true', 'deleted');
select set_config('t.h_del', (select (e ->> 'id') from jsonb_array_elements(api.admin_synonym_history(current_setting('t.s2')::bigint) -> 'items') e where e ->> 'action' = 'search.synonym.delete'), true);
select is((select (e ->> 'restorable')::boolean from jsonb_array_elements(api.admin_synonym_history(current_setting('t.s2')::bigint) -> 'items') e where e ->> 'id' = current_setting('t.h_del')), true, 'the delete entry is restorable');
select throws_ok(format($$select api.admin_synonym_restore(%s, 1, 'because')$$, current_setting('t.h_del')), 'P0001', 'invalid_input', 'a delete entry takes no version');
select set_config('t.s2b', api.admin_synonym_restore(current_setting('t.h_del')::bigint, null, 'it was needed') ->> 'id', true);
select ok(current_setting('t.s2b')::bigint <> current_setting('t.s2')::bigint, 'the row is created again with a new id');
select is(api.admin_synonyms_list('zqrest lota') -> 'items' -> 0 -> 'equivalents', '["zqrest pot"]'::jsonb, 'with its old words');
select is(api.admin_synonyms_list('zqrest lota') -> 'items' -> 0 ->> 'reviewed', 'false', 'unchecked');
select throws_ok(format($$select api.admin_synonym_restore(%s, null, 'twice')$$, current_setting('t.h_del')), 'P0001', 'duplicate_term', 'a second restore of the same delete is refused');
select is((select (e ->> 'restorable')::boolean from jsonb_array_elements(api.admin_synonym_history(current_setting('t.s2')::bigint) -> 'items') e where e ->> 'id' = current_setting('t.h_del')), false, 'and the entry no longer offers it');

-- ---------- another row now holds the words (key clash) ----------
select set_config('t.s3', api.admin_synonym_save(null, null, 'zqrest thali', array['zqrest plate'], 'hi', false, null) ->> 'id', true);
select api.admin_synonym_save(current_setting('t.s3')::bigint, 1, 'zqrest thali', array['zqrest dish'], 'hi', false, null);
select set_config('t.h3', (select (e ->> 'id') from jsonb_array_elements(api.admin_synonym_history(current_setting('t.s3')::bigint) -> 'items') e where e ->> 'action' = 'search.synonym.update'), true);
select api.admin_synonym_delete(current_setting('t.s3')::bigint, 2, 'oops');
select api.admin_synonym_save(null, null, 'zqrest thali', array['zqrest tray'], 'hi', false, null);
select throws_ok(format($$select api.admin_synonym_restore(%s, 2, 'because')$$, current_setting('t.h3')), 'P0001', 'not_found', 'an edit entry of a deleted row cannot be restored');
select is((select (e ->> 'restorable')::boolean from jsonb_array_elements(api.admin_synonym_history(current_setting('t.s3')::bigint) -> 'items') e where e ->> 'id' = current_setting('t.h3')), false, 'and is not offered');
select is((select (e ->> 'restorable')::boolean from jsonb_array_elements(api.admin_synonym_history(current_setting('t.s3')::bigint) -> 'items') e where e ->> 'action' = 'search.synonym.delete'), false, 'a delete entry whose words are taken again is not offered');

select * from finish();
rollback;
