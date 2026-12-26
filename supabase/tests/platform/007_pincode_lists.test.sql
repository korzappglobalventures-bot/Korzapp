-- pgTAP: served and COD pincode lists, data only (migration 0256, DBSCHEMA C-259; the key comes from 0255). Rolled back.
--   Staff: a1 ops_admin, a2 catalog_moderator (no key).
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api'::name, f, 'api.' || f || ' exists') from unnest(array['admin_pincodes_list', 'admin_pincodes_add', 'admin_pincode_remove']) f;
select is(has_function_privilege(r.rname, f.sig, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.sig)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected),
       (values ('api.admin_pincodes_list(text, text, text, int)'), ('api.admin_pincodes_add(text, text[], text)'), ('api.admin_pincode_remove(text, text, text)')) f(sig);
select is(has_table_privilege('authenticated', 'platform.pincode_list', 'SELECT'), false, 'no client grant');
select is((select count(*)::int from platform.pincode_list), 0, 'nothing is seeded');

insert into auth.users (id, email)
select u.id::uuid, 'pgt-0256-' || right(u.id, 2) || '@korza.internal'
  from (values ('c0256000-0000-7000-8000-0000000000a1'), ('c0256000-0000-7000-8000-0000000000a2')) u(id);
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('c0256000-0000-7000-8000-0000000000a1', 'ops_admin'), ('c0256000-0000-7000-8000-0000000000a2', 'catalog_moderator')) as u(uid, code)
  join identity.role r on r.code = u.code;
grant usage on schema audit to authenticated;
grant select on audit.audit_log to authenticated;
create policy t0256_read on audit.audit_log for select to authenticated using (true);

set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_pincodes_list('served')$$, 'P0001', 'not_authenticated', 'list: no token');
select set_config('request.jwt.claims', '{"sub":"c0256000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_pincodes_list('served')$$, 'P0001', 'forbidden', 'list: moderator');
select throws_ok($$select api.admin_pincodes_add('served', array['324001'], null)$$, 'P0001', 'forbidden', 'add: moderator');
select throws_ok($$select api.admin_pincode_remove('served', '324001', 'entered by mistake')$$, 'P0001', 'forbidden', 'remove: moderator');
select set_config('request.jwt.claims', '{"sub":"c0256000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_pincodes_add('served', array['324001'], null)$$, 'P0001', 'forbidden', 'add: aal1');
select set_config('request.jwt.claims', '{"sub":"c0256000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);

select is(api.admin_pincodes_list('served'), jsonb_build_object('items', '[]'::jsonb, 'next', null, 'total', 0, 'limit', 30000), 'empty list');
select throws_ok($$select api.admin_pincodes_list('other')$$, 'P0001', 'invalid_input', 'unknown kind');
select throws_ok($$select api.admin_pincodes_list('served', 'abc')$$, 'P0001', 'invalid_input', 'prefix must be digits');
select throws_ok($$select api.admin_pincodes_list('served', null, '12')$$, 'P0001', 'invalid_input', 'bad cursor');
select throws_ok($$select api.admin_pincodes_add('served', array[]::text[], null)$$, 'P0001', 'invalid_input', 'nothing to add');
select throws_ok($$select api.admin_pincodes_add('other', array['324001'], null)$$, 'P0001', 'invalid_input', 'add: unknown kind');
select throws_ok($$select api.admin_pincodes_add('served', array['  ', ''], null)$$, 'P0001', 'invalid_input', 'only blanks');

select is(api.admin_pincodes_add('served', array['324001', '324002', '324002', ' 324003 ', '012345', 'abc', '32400'], 'Kota'),
          jsonb_build_object('added', 3, 'already_there', 0, 'invalid', '["012345", "32400", "abc"]'::jsonb, 'invalid_count', 3), 'add: duplicates folded, blanks trimmed, bad values reported');
select is(api.admin_pincodes_add('served', array['324001', '324004'], null)->>'added', '1', 'add: one new');
select is((api.admin_pincodes_add('served', array['324001'], null)->>'already_there')::int, 1, 'add: already there');
select is((api.admin_pincodes_add('cod', array['324001'], null)->>'added')::int, 1, 'the two lists are separate');
select is((select count(*)::int from audit.audit_log where action = 'platform.pincode_list.add'), 3, 'an add that changed nothing writes no audit row');
select is((select array_agg(i->>'pincode' order by i->>'pincode') from jsonb_array_elements(api.admin_pincodes_list('served')->'items') i),
          array['324001', '324002', '324003', '324004'], 'sorted list');
select is((api.admin_pincodes_list('served')->>'total')::int, 4, 'total');
select is((select array_agg(k order by k) from jsonb_object_keys(api.admin_pincodes_list('served')->'items'->0) k), array['added_at', 'by_you', 'note', 'pincode'], 'key set of an item');
select is(api.admin_pincodes_list('served')->'items'->0->>'note', 'Kota', 'note stored');

-- paging and prefix
select is((select jsonb_array_length(api.admin_pincodes_list('served', null, null, 2)->'items')), 2, 'page of two');
select is(api.admin_pincodes_list('served', null, null, 2)->>'next', '324002', 'cursor is the last pincode of the page');
select is((select array_agg(i->>'pincode' order by i->>'pincode') from jsonb_array_elements(api.admin_pincodes_list('served', null, '324002', 2)->'items') i), array['324003', '324004'], 'second page');
select is(api.admin_pincodes_list('served', null, '324002', 2)->>'next', null, 'no third page');
select is((api.admin_pincodes_list('served', '32400')->>'total')::int, 4, 'prefix total');
select is((api.admin_pincodes_list('served', '5')->>'total')::int, 0, 'prefix with no match');

-- remove
select throws_ok($$select api.admin_pincode_remove('served', '324001', 'no')$$, 'P0001', 'invalid_input', 'remove needs a reason');
select throws_ok($$select api.admin_pincode_remove('served', 'abc', 'entered by mistake')$$, 'P0001', 'invalid_input', 'remove: bad pincode');
select throws_ok($$select api.admin_pincode_remove('served', '999999', 'entered by mistake')$$, 'P0001', 'not_found', 'remove: not in the list');
select lives_ok($$select api.admin_pincode_remove('served', '324001', 'entered by mistake')$$, 'remove');
select is((api.admin_pincodes_list('served')->>'total')::int, 3, 'one fewer');
select is((api.admin_pincodes_list('cod')->>'total')::int, 1, 'the other list is untouched');
select is((select count(*)::int from audit.audit_log where action = 'platform.pincode_list.remove' and reason = 'entered by mistake'), 1, 'remove audited with reason');

select * from finish();
rollback;
