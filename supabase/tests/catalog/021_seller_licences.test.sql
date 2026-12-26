-- pgTAP: licence kinds and the per-seller licence checklist (migration 0254, DBSCHEMA C-257). Rolled back.
--   Staff: a1 catalog_moderator, a2 ops_admin (no keys), a3 super_admin. Seller owners b1 (shop e1), b2 (shop e2); a1 owns shop e3 (maker-checker).
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api'::name, f, 'api.' || f || ' exists')
  from unnest(array['admin_licence_kinds', 'admin_licence_kind_save', 'admin_licence_kind_delete', 'admin_seller_licences', 'admin_seller_licence_save',
                    'admin_seller_licence_verify', 'admin_seller_licence_remove', 'seller_my_licences']) f;
select is(has_function_privilege(r.rname, f.sig, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.sig)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected),
       (values ('api.admin_licence_kinds()'), ('api.admin_licence_kind_save(text, text, text)'), ('api.admin_licence_kind_delete(text, text)'),
               ('api.admin_seller_licences(uuid)'), ('api.admin_seller_licence_save(uuid, text, text, date, text)'),
               ('api.admin_seller_licence_verify(uuid, text)'), ('api.admin_seller_licence_remove(uuid, text, text)'), ('api.seller_my_licences(uuid)')) f(sig);
select is(has_function_privilege('authenticated', f, 'EXECUTE'), false, f || ' has no client grant')
  from unnest(array['parties.licence_checklist(uuid, uuid)', 'parties.licence_guard(uuid)']) f;
select is(has_table_privilege('authenticated', 'catalog.licence_kind', 'SELECT'), false, 'kinds: no client grant');
select is(has_table_privilege('authenticated', 'parties.seller_licence', 'SELECT'), false, 'licences: no client grant');
select is((select count(*)::int from catalog.licence_kind), 0, 'no kind is seeded');
select is(catalog.licence_codes(), array['bis', 'cosmetics', 'drug_licence', 'fssai', 'legal_metrology', 'toys']::text[], 'the vocabulary is the six words with no kind');

insert into auth.users (id, email)
select u.id::uuid, 'pgt-0254-' || right(u.id, 2) || '@korza.internal'
  from (values ('c0254000-0000-7000-8000-0000000000a1'), ('c0254000-0000-7000-8000-0000000000a2'), ('c0254000-0000-7000-8000-0000000000a3'),
               ('c0254000-0000-7000-8000-0000000000b1'), ('c0254000-0000-7000-8000-0000000000b2')) u(id);
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('c0254000-0000-7000-8000-0000000000a1', 'catalog_moderator'), ('c0254000-0000-7000-8000-0000000000a2', 'ops_admin'),
               ('c0254000-0000-7000-8000-0000000000a3', 'super_admin')) as u(uid, code)
  join identity.role r on r.code = u.code;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by, created_by) values
  ('c0254000-0000-7000-8000-0000000000e1', 'c0254000-0000-7000-8000-0000000000b1', 'Zz0254 One', 'zz0254-one', 'B', '08', 'approved', now(), 'c0254000-0000-7000-8000-0000000000a1', 'c0254000-0000-7000-8000-0000000000b1'),
  ('c0254000-0000-7000-8000-0000000000e2', 'c0254000-0000-7000-8000-0000000000b2', 'Zz0254 Two', 'zz0254-two', 'B', '08', 'approved', now(), 'c0254000-0000-7000-8000-0000000000a1', 'c0254000-0000-7000-8000-0000000000b2'),
  ('c0254000-0000-7000-8000-0000000000e3', 'c0254000-0000-7000-8000-0000000000a1', 'Zz0254 Own', 'zz0254-own', 'B', '08', 'approved', now(), 'c0254000-0000-7000-8000-0000000000a3', 'c0254000-0000-7000-8000-0000000000a1');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'c0254000-0000-7000-8000-0000000000b1'::uuid, r.id, 'c0254000-0000-7000-8000-0000000000e1'::uuid, '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'seller_owner';
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'c0254000-0000-7000-8000-0000000000b2'::uuid, r.id, 'c0254000-0000-7000-8000-0000000000e2'::uuid, '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'seller_owner';
insert into catalog.category (id, slug, name, required_licences) values
  ('c0254000-0000-7000-8000-0000000000c1', 'zz0254-food', 'Zz0254 Food', array['fssai']),
  ('c0254000-0000-7000-8000-0000000000c2', 'zz0254-toy', 'Zz0254 Toy', array['toys', 'bis']),
  ('c0254000-0000-7000-8000-0000000000c3', 'zz0254-plain', 'Zz0254 Plain', '{}');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('c0254000-0000-7000-8000-0000000000f1', 'c0254000-0000-7000-8000-0000000000e1', 'c0254000-0000-7000-8000-0000000000c1', 'Zz0254 Pickle', '2001', 'draft'),
  ('c0254000-0000-7000-8000-0000000000f2', 'c0254000-0000-7000-8000-0000000000e1', 'c0254000-0000-7000-8000-0000000000c3', 'Zz0254 Pot', '6912', 'draft'),
  ('c0254000-0000-7000-8000-0000000000f3', 'c0254000-0000-7000-8000-0000000000e1', 'c0254000-0000-7000-8000-0000000000c2', 'Zz0254 Old toy', '9503', 'archived'),
  ('c0254000-0000-7000-8000-0000000000f4', 'c0254000-0000-7000-8000-0000000000e3', 'c0254000-0000-7000-8000-0000000000c1', 'Zz0254 Own pickle', '2001', 'draft');
grant usage on schema catalog, audit to authenticated;
grant select on audit.audit_log to authenticated;
create policy t0254_read on audit.audit_log for select to authenticated using (true);

set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_licence_kinds()$$, 'P0001', 'not_authenticated', 'kinds: no token');
select throws_ok($$select api.admin_seller_licences('c0254000-0000-7000-8000-0000000000e1')$$, 'P0001', 'not_authenticated', 'checklist: no token');
select throws_ok($$select api.seller_my_licences()$$, 'P0001', 'not_authenticated', 'seller view: no token');
select set_config('request.jwt.claims', '{"sub":"c0254000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_licence_kinds()$$, 'P0001', 'forbidden', 'kinds: ops_admin');
select throws_ok($$select api.admin_licence_kind_save('halal', 'Halal', null)$$, 'P0001', 'forbidden', 'kind save: ops_admin');
select is(api.admin_seller_licences('c0254000-0000-7000-8000-0000000000e1') ->> 'can_edit', 'false', 'checklist: ops_admin may read it (licences.view) but can not edit');
select throws_ok($$select api.admin_seller_licence_verify('c0254000-0000-7000-8000-0000000000e1', 'fssai')$$, 'P0001', 'forbidden', 'verify: ops_admin');
select throws_ok($$select api.admin_seller_licence_save('c0254000-0000-7000-8000-0000000000e1', 'fssai', '12345678901234', null, null)$$, 'P0001', 'forbidden', 'save: ops_admin');
select throws_ok($$select api.seller_my_licences()$$, 'P0001', 'not_found', 'seller view: staff with no shop');
select set_config('request.jwt.claims', '{"sub":"c0254000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_licence_kinds()$$, 'P0001', 'forbidden', 'kinds: aal1');
select throws_ok($$select api.admin_seller_licence_verify('c0254000-0000-7000-8000-0000000000e1', 'fssai')$$, 'P0001', 'forbidden', 'verify: aal1');
select set_config('request.jwt.claims', '{"sub":"c0254000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_seller_licences('c0254000-0000-7000-8000-0000000000e1') ->> 'can_edit', 'true', 'checklist: a listing moderator can edit');

-- kinds
select is((select jsonb_array_length(api.admin_licence_kinds()->'kinds')), 0, 'no kind yet');
select is((select array_agg(k order by k) from jsonb_object_keys(api.admin_licence_kinds()) k), array['fixed', 'kinds', 'limit'], 'key set of the kinds answer');
select throws_ok($$select api.admin_licence_kind_save('fssai', 'Food', null)$$, 'P0001', 'code_reserved', 'a PRD word is reserved');
select throws_ok($$select api.admin_licence_kind_save('Bad Code', 'Halal', null)$$, 'P0001', 'invalid_input', 'bad code');
select throws_ok($$select api.admin_licence_kind_save('halal', 'x', null)$$, 'P0001', 'invalid_input', 'short name');
select is(api.admin_licence_kind_save('halal', 'Halal certificate', 'private note'), jsonb_build_object('code', 'halal', 'name', 'Halal certificate', 'note', 'private note'), 'kind saved');
select is(api.admin_licence_kind_save('halal', 'Halal cert', null)->>'name', 'Halal cert', 'kind edited');
reset role;
select ok('halal' = any (catalog.licence_codes()), 'the vocabulary now has the kind');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0254000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from audit.audit_log where action = 'catalog.licence_kind.save' and target_id = 'halal'), 2, 'two audit rows');
select is((api.admin_licence_kinds()->'kinds'->0->>'by_you')::boolean, true, 'by_you');
-- a category can now require the new kind (the 0128 guard uses the vocabulary)
select lives_ok($$select api.admin_category_update('c0254000-0000-7000-8000-0000000000c3', '{"required_licences":["halal"]}'::jsonb, 'needs halal cert')$$, 'a category may require a staff kind');
select throws_ok($$select api.admin_licence_kind_delete('halal', 'no longer needed')$$, 'P0001', 'kind_in_use', 'in use by a category');
select lives_ok($$select api.admin_category_update('c0254000-0000-7000-8000-0000000000c3', '{"required_licences":[]}'::jsonb, 'dropped halal')$$, 'category requirement dropped');
select throws_ok($$select api.admin_licence_kind_delete('halal', 'no')$$, 'P0001', 'invalid_input', 'short reason');
select throws_ok($$select api.admin_licence_kind_delete('nokind', 'no longer needed')$$, 'P0001', 'not_found', 'unknown kind');

-- checklist of shop one: fssai required (draft pickle); toys and bis only via an archived product, so not required; plain needs nothing
select is((select jsonb_agg(c->>'code' order by c->>'code') from jsonb_array_elements(api.admin_seller_licences('c0254000-0000-7000-8000-0000000000e1')->'checklist') c),
          '["fssai"]'::jsonb, 'only the licence a live product needs');
select is(api.admin_seller_licences('c0254000-0000-7000-8000-0000000000e1')->'checklist'->0->>'status', 'missing', 'missing');
select is((select array_agg(k order by k) from jsonb_object_keys(api.admin_seller_licences('c0254000-0000-7000-8000-0000000000e1')->'checklist'->0) k),
          array['categories', 'code', 'entered_at', 'entered_by_shop', 'expires_on', 'name', 'note', 'number', 'required', 'required_count', 'status', 'verified_at', 'verified_by_you'], 'key set of a checklist row');
select throws_ok($$select api.admin_seller_licences('00000000-0000-7000-8000-00000000dead')$$, 'P0001', 'not_found', 'unknown shop');
select is(jsonb_array_length(api.admin_seller_licences('c0254000-0000-7000-8000-0000000000e2')->'checklist'), 0, 'a shop with no requirement has an empty list');

-- save and verify
select throws_ok($$select api.admin_seller_licence_save('c0254000-0000-7000-8000-0000000000e1', 'nokind', '12345678901234', null, null)$$, 'P0001', 'invalid_input', 'unknown kind');
select throws_ok($$select api.admin_seller_licence_save('c0254000-0000-7000-8000-0000000000e1', 'fssai', 'x', null, null)$$, 'P0001', 'invalid_input', 'short number');
select throws_ok($$select api.admin_seller_licence_save('c0254000-0000-7000-8000-0000000000e3', 'fssai', '12345678901234', null, null)$$, 'P0001', 'maker_checker', 'own shop');
select throws_ok($$select api.admin_seller_licence_verify('c0254000-0000-7000-8000-0000000000e1', 'fssai')$$, 'P0001', 'not_found', 'verify with no record');
select is(api.admin_seller_licence_save('c0254000-0000-7000-8000-0000000000e1', 'fssai', '12345678901234', current_date + 30, 'seen original')->>'status', 'unverified', 'saved, unverified');
select is(api.admin_seller_licences('c0254000-0000-7000-8000-0000000000e1')->'checklist'->0->>'status', 'unverified', 'listed as unverified');
select is(api.admin_seller_licence_verify('c0254000-0000-7000-8000-0000000000e1', 'fssai')->>'status', 'verified', 'verified');
select is((api.admin_seller_licences('c0254000-0000-7000-8000-0000000000e1')->'checklist'->0->>'verified_by_you')::boolean, true, 'verifier is recorded');
select throws_ok($$select api.admin_seller_licence_verify('c0254000-0000-7000-8000-0000000000e1', 'fssai')$$, 'P0001', 'invalid_state', 'verify twice');
select is(api.admin_seller_licence_save('c0254000-0000-7000-8000-0000000000e1', 'fssai', '12345678901234', current_date + 30, 'seen again')->>'status', 'verified', 'saving only the note keeps the verification');
select is(api.admin_seller_licence_save('c0254000-0000-7000-8000-0000000000e1', 'fssai', '99999999999999', current_date + 30, null)->>'status', 'unverified', 'a new number clears the verification');
select is((select count(*)::int from audit.audit_log where action = 'parties.seller_licence.save' and (after->>'verification_cleared')::boolean), 1, 'the audit row says verification was cleared');
select is(api.admin_seller_licence_save('c0254000-0000-7000-8000-0000000000e1', 'fssai', '99999999999999', current_date - 1, null)->>'status', 'expired', 'past expiry is expired');
select throws_ok($$select api.admin_seller_licence_verify('c0254000-0000-7000-8000-0000000000e1', 'fssai')$$, 'P0001', 'licence_expired', 'an expired licence cannot be verified');
-- a record for a kind nothing requires still shows
select lives_ok($$select api.admin_seller_licence_save('c0254000-0000-7000-8000-0000000000e1', 'halal', 'HAL-1', null, null)$$, 'record of an unrequired kind');
select is((select jsonb_agg(c->>'code' || ':' || (c->>'required') order by c->>'code') from jsonb_array_elements(api.admin_seller_licences('c0254000-0000-7000-8000-0000000000e1')->'checklist') c),
          '["fssai:true", "halal:false"]'::jsonb, 'required ones first, others after');
select throws_ok($$select api.admin_licence_kind_delete('halal', 'no longer needed')$$, 'P0001', 'kind_in_use', 'in use by a shop record');

-- the shop's own view
select set_config('request.jwt.claims', '{"sub":"c0254000-0000-7000-8000-0000000000b1","role":"authenticated","aal":"aal1"}', true);
select is((select array_agg(k order by k) from jsonb_object_keys(api.seller_my_licences()->'checklist'->0) k),
          array['categories', 'code', 'entered_at', 'expires_on', 'name', 'number', 'required', 'required_count', 'status', 'verified_at'], 'seller row: no staff identity and no staff note');
select is(api.seller_my_licences('c0254000-0000-7000-8000-0000000000e1')->'checklist'->0->>'status', 'expired', 'seller sees the status');
select throws_ok($$select api.seller_my_licences('c0254000-0000-7000-8000-0000000000e2')$$, 'P0001', 'not_found', 'another shop');
select set_config('request.jwt.claims', '{"sub":"c0254000-0000-7000-8000-0000000000b2","role":"authenticated","aal":"aal1"}', true);
select is(api.seller_my_licences()->'checklist', '[]'::jsonb, 'a shop with nothing required sees an empty list, not an error');
select set_config('request.jwt.claims', '{"sub":"c0254000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);

-- remove, then delete the kind
select throws_ok($$select api.admin_seller_licence_remove('c0254000-0000-7000-8000-0000000000e1', 'halal', 'no')$$, 'P0001', 'invalid_input', 'remove: short reason');
select throws_ok($$select api.admin_seller_licence_remove('c0254000-0000-7000-8000-0000000000e1', 'toys', 'entered by mistake')$$, 'P0001', 'not_found', 'remove: nothing there');
select lives_ok($$select api.admin_seller_licence_remove('c0254000-0000-7000-8000-0000000000e1', 'halal', 'entered by mistake')$$, 'remove');
select is((select count(*)::int from audit.audit_log where action = 'parties.seller_licence.remove' and reason = 'entered by mistake'), 1, 'remove audited');
select lives_ok($$select api.admin_licence_kind_delete('halal', 'no longer needed')$$, 'unused kind deleted');
reset role;
select ok(not ('halal' = any (catalog.licence_codes())), 'the vocabulary is back to the six');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0254000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);

select * from finish();
rollback;
