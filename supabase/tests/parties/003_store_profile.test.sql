-- pgTAP: seller store profile (migration 0043): parties.seller_profile, api.get_my_store, api.update_store_profile,
-- api.has_seller_permission and the 'store-logos' bucket policies. Real callers: `authenticated` role plus request.jwt.claims.
-- Users (hex uuids, all rolled back): O owner of S1, T plain staff of S1 (no Store settings), P staff of S1 holding store.settings
-- through a test-only role, X owner of S2, C customer, Q owner of suspended S3.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures (as the migrating role) ----------
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status) values
  ('b4300000-0000-7000-8000-0000000000a1', 'b4300000-0000-7000-8000-000000000001', 'Test Store One',   'pgt-store-one',   'B', '08', 'draft'),
  ('b4300000-0000-7000-8000-0000000000a2', 'b4300000-0000-7000-8000-000000000004', 'Test Store Two',   'pgt-store-two',   'B', '08', 'draft'),
  ('b4300000-0000-7000-8000-0000000000a3', 'b4300000-0000-7000-8000-000000000006', 'Test Store Three', 'pgt-store-three', 'B', '08', 'suspended');

insert into identity.role (id, code, scope) values ('ae430000-0000-7000-8000-000000000001', 'pgt_store_editor', 'seller');
insert into identity.permission (role_id, code) values ('ae430000-0000-7000-8000-000000000001', 'store.settings');

insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('b4300000-0000-7000-8000-000000000001', 'b4300000-0000-7000-8000-0000000000a1'),
               ('b4300000-0000-7000-8000-000000000004', 'b4300000-0000-7000-8000-0000000000a2'),
               ('b4300000-0000-7000-8000-000000000006', 'b4300000-0000-7000-8000-0000000000a3')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by)
select gen_random_uuid(), 'b4300000-0000-7000-8000-000000000002'::uuid, 'seller', 'b4300000-0000-7000-8000-0000000000a1'::uuid,
       id, 'active', '00000000-0000-7000-8000-000000000001'::uuid from identity.role where code = 'seller_staff';
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  (gen_random_uuid(), 'b4300000-0000-7000-8000-000000000003', 'seller', 'b4300000-0000-7000-8000-0000000000a1',
   'ae430000-0000-7000-8000-000000000001', 'active', '00000000-0000-7000-8000-000000000001');

-- ============================================================================
-- A. Structure, privileges, bucket
-- ============================================================================
select has_table('parties', 'seller_profile', 'parties.seller_profile exists');
select ok((select relrowsecurity from pg_class where oid = 'parties.seller_profile'::regclass), 'seller_profile has RLS enabled');
select has_function('api', 'get_my_store', array['uuid']::name[], 'api.get_my_store exists');
select has_function('api', 'update_store_profile', array['uuid', 'integer', 'jsonb', 'text']::name[], 'api.update_store_profile exists');
select has_function('api', 'has_seller_permission', array['uuid', 'text']::name[], 'api.has_seller_permission exists');
select ok((select prosecdef from pg_proc where oid = f::regprocedure), f || ' is SECURITY DEFINER')
  from unnest(array['api.get_my_store(uuid)', 'api.update_store_profile(uuid,integer,jsonb,text)',
                    'api.has_seller_permission(uuid,text)', 'parties.store_profile_json(uuid)']) as f;
select ok(exists (select 1 from pg_proc p, unnest(p.proconfig) cfg where p.oid = f::regprocedure and cfg = 'search_path=""'),
          f || ' pins search_path to empty')
  from unnest(array['api.get_my_store(uuid)', 'api.update_store_profile(uuid,integer,jsonb,text)',
                    'api.has_seller_permission(uuid,text)', 'parties.store_profile_json(uuid)']) as f;
select is(has_function_privilege(v.r, v.f, 'EXECUTE'), v.expected, v.r || ' EXECUTE ' || v.f || ' = ' || v.expected)
  from (values ('anon', 'api.get_my_store(uuid)', false), ('authenticated', 'api.get_my_store(uuid)', true),
               ('anon', 'api.update_store_profile(uuid,integer,jsonb,text)', false),
               ('authenticated', 'api.update_store_profile(uuid,integer,jsonb,text)', true),
               ('anon', 'api.has_seller_permission(uuid,text)', false),
               ('authenticated', 'api.has_seller_permission(uuid,text)', true),
               ('authenticated', 'parties.store_profile_json(uuid)', false)) as v(r, f, expected);
select is((select count(*)::int from storage.buckets where id = 'store-logos' and public and file_size_limit = 524288
            and allowed_mime_types = array['image/webp']), 1, 'bucket store-logos: public, 512 KB, image/webp only');

-- ============================================================================
-- B. has_seller_permission
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.has_seller_permission('b4300000-0000-7000-8000-0000000000a1', 'store.settings'), true, 'owner holds every key of their own seller');
select is(api.has_seller_permission('b4300000-0000-7000-8000-0000000000a1', 'anything.at.all'), true, 'owner holds even an unseeded key');
select is(api.has_seller_permission('b4300000-0000-7000-8000-0000000000a2', 'store.settings'), false, 'owner holds nothing for another seller');
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is(api.has_seller_permission('b4300000-0000-7000-8000-0000000000a1', 'store.settings'), false, 'plain staff (no grant) lacks store.settings');
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is(api.has_seller_permission('b4300000-0000-7000-8000-0000000000a1', 'store.settings'), true, 'staff whose role holds store.settings has it');
select is(api.has_seller_permission('b4300000-0000-7000-8000-0000000000a1', 'orders.view'), false, 'and only that key');
select is(api.has_seller_permission('b4300000-0000-7000-8000-0000000000a2', 'store.settings'), false, 'and only for their own seller');
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select is(api.has_seller_permission('b4300000-0000-7000-8000-0000000000a1', 'store.settings'), false, 'a customer has nothing');
select set_config('request.jwt.claims', '{}', true);
select is(api.has_seller_permission('b4300000-0000-7000-8000-0000000000a1', 'store.settings'), false, 'nobody signed in has nothing');

-- ============================================================================
-- C. get_my_store
-- ============================================================================
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.get_my_store() ->> 'display_name', 'Test Store One', 'owner reads their store without passing an id');
select is((api.get_my_store('b4300000-0000-7000-8000-0000000000a1') ->> 'version')::int, 0, 'a never-saved profile is version 0');
select is((api.get_my_store() ->> 'can_edit')::boolean, true, 'owner can edit a draft store');
select is(api.get_my_store() -> 'grievance' ->> 'email', null, 'no grievance email yet');
select throws_ok($$select api.get_my_store('b4300000-0000-7000-8000-0000000000a2')$$, 'P0001', 'not_found', 'another seller''s store is not_found');
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is((api.get_my_store() ->> 'can_edit')::boolean, false, 'plain staff can read but cannot edit');
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is((api.get_my_store() ->> 'can_edit')::boolean, true, 'staff with store.settings can edit');
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select throws_ok($$select api.get_my_store()$$, 'P0001', 'not_found', 'a customer has no store');
select set_config('request.jwt.claims', '{}', true);
select throws_ok($$select api.get_my_store()$$, 'P0001', 'not_authenticated', 'signed out is not_authenticated');
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select is((api.get_my_store() ->> 'can_edit')::boolean, false, 'a suspended store is read-only');

-- ============================================================================
-- D. update_store_profile
-- ============================================================================
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
insert into res select 'save1', api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 0,
  '{"display_name":"  Renamed Store  ","description":"Hand made in Jaipur","maker_story":"Three generations of potters.",
    "grievance_name":"Asha","grievance_phone":"+919876543210","grievance_email":"asha@example.com"}'::jsonb, 'idem-save-1');
select is((select r ->> 'version' from res where tag = 'save1'), '1', 'first save makes version 1');
select is((select r ->> 'display_name' from res where tag = 'save1'), 'Renamed Store', 'name is trimmed');
select is((select r -> 'grievance' ->> 'email' from res where tag = 'save1'), 'asha@example.com', 'grievance email saved');
select is((api.get_my_store() ->> 'description'), 'Hand made in Jaipur', 'get_my_store returns the saved description');

-- replay: same key and same request returns the stored body, nothing changes
insert into res select 'replay', api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 0,
  '{"display_name":"  Renamed Store  ","description":"Hand made in Jaipur","maker_story":"Three generations of potters.",
    "grievance_name":"Asha","grievance_phone":"+919876543210","grievance_email":"asha@example.com"}'::jsonb, 'idem-save-1');
select is((select r ->> 'replayed' from res where tag = 'replay'), 'true', 'same key and request replays');
select is((api.get_my_store() ->> 'version')::int, 1, 'a replay writes nothing');
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 0, '{"description":"different"}'::jsonb, 'idem-save-1')$$,
                 'P0001', 'idempotency_conflict', 'same key with a different request is idempotency_conflict');

-- stale version
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 0, '{"description":"x"}'::jsonb, 'idem-stale')$$,
                 'P0001', 'stale_version', 'an old version is stale_version');
-- a no-op save does not bump the version
insert into res select 'noop', api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 1, '{"description":"Hand made in Jaipur"}'::jsonb, 'idem-noop');
select is((select r ->> 'version' from res where tag = 'noop'), '1', 'saving identical values does not bump the version');
-- clearing an optional field
insert into res select 'clear', api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 1, '{"maker_story":"  ","grievance_phone":null}'::jsonb, 'idem-clear');
select is((select r ->> 'version' from res where tag = 'clear'), '2', 'clearing optional fields saves');
select is((select r ->> 'maker_story' from res where tag = 'clear'), null, 'blank maker story becomes null');
select is((select r -> 'grievance' ->> 'phone' from res where tag = 'clear'), null, 'null phone clears it');

-- validation
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 2, '{"display_name":"ab"}'::jsonb, 'v1')$$, 'P0001', 'invalid_input', 'name shorter than 3 is invalid');
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 2, ('{"display_name":"' || repeat('x', 61) || '"}')::jsonb, 'v2')$$, 'P0001', 'invalid_input', 'name longer than 60 is invalid');
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 2, ('{"description":"' || repeat('x', 301) || '"}')::jsonb, 'v3')$$, 'P0001', 'invalid_input', 'description over 300 is invalid');
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 2, ('{"maker_story":"' || repeat('x', 2001) || '"}')::jsonb, 'v4')$$, 'P0001', 'invalid_input', 'maker story over 2000 is invalid');
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 2, '{"grievance_phone":"12345"}'::jsonb, 'v5')$$, 'P0001', 'invalid_input', 'a bad phone is invalid');
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 2, '{"grievance_email":"not-an-email"}'::jsonb, 'v6')$$, 'P0001', 'invalid_input', 'a bad email is invalid');
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 2, '{"grievance_email":null}'::jsonb, 'v7')$$, 'P0001', 'invalid_input', 'the grievance email can never be cleared');
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 2, '{"slug":"hacked"}'::jsonb, 'v8')$$, 'P0001', 'invalid_input', 'an unknown field (slug) is invalid');
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 2, '{"description":123}'::jsonb, 'v9')$$, 'P0001', 'invalid_input', 'a non-text value is invalid');
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 2, '{}'::jsonb, 'v10')$$, 'P0001', 'invalid_input', 'an empty patch is invalid');
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 2, '{"logo_path":"sellers/b4300000-0000-7000-8000-0000000000a2/logo/b4300000-0000-7000-8000-0000000000f1.webp"}'::jsonb, 'v11')$$,
                 'P0001', 'invalid_input', 'another seller''s logo path is invalid');
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 2, '{"logo_path":"https://evil.example/x.png"}'::jsonb, 'v12')$$, 'P0001', 'invalid_input', 'a URL as the logo is invalid');
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 2, '{"description":"x"}'::jsonb, '')$$, 'P0001', 'invalid_input', 'an empty idempotency key is invalid');
insert into res select 'logo', api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 2,
  '{"logo_path":"sellers/b4300000-0000-7000-8000-0000000000a1/logo/b4300000-0000-7000-8000-0000000000f1.webp"}'::jsonb, 'idem-logo');
select is((select r ->> 'logo_path' from res where tag = 'logo'), 'sellers/b4300000-0000-7000-8000-0000000000a1/logo/b4300000-0000-7000-8000-0000000000f1.webp',
          'the store''s own logo path is accepted');

-- who may and may not
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 3, '{"description":"x"}'::jsonb, 'w1')$$, 'P0001', 'forbidden', 'plain staff is forbidden');
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 3, '{"description":"x"}'::jsonb, 'w2')$$, 'P0001', 'not_found', 'another seller''s owner gets not_found');
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 3, '{"description":"x"}'::jsonb, 'w3')$$, 'P0001', 'not_found', 'a customer gets not_found');
select set_config('request.jwt.claims', '{}', true);
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 3, '{"description":"x"}'::jsonb, 'w4')$$, 'P0001', 'not_authenticated', 'signed out is not_authenticated');
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'perm', api.update_store_profile('b4300000-0000-7000-8000-0000000000a1', 3, '{"description":"Edited by permitted staff"}'::jsonb, 'idem-perm');
select is((select r ->> 'description' from res where tag = 'perm'), 'Edited by permitted staff', 'staff holding store.settings may edit');
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select throws_ok($$select api.update_store_profile('b4300000-0000-7000-8000-0000000000a3', 0, '{"description":"x"}'::jsonb, 'w5')$$, 'P0001', 'seller_not_editable', 'a suspended store cannot be edited');

-- ============================================================================
-- E. What was written (as the migrating role)
-- ============================================================================
reset role;
select is((select display_name from parties.seller where id = 'b4300000-0000-7000-8000-0000000000a1'), 'Renamed Store', 'the seller display_name was renamed');
select is((select version from parties.seller where id = 'b4300000-0000-7000-8000-0000000000a1'), 2, 'the seller row version was bumped once (rename only)');
select is((select slug from parties.seller where id = 'b4300000-0000-7000-8000-0000000000a1'), 'pgt-store-one', 'the slug never changes');
select is((select count(*)::int from audit.audit_log where action = 'parties.store_profile.update' and target_id = 'b4300000-0000-7000-8000-0000000000a1'),
          4, 'one audit row per real change (save1, clear, logo, perm); the replay and the no-op write none');
select is((select after ->> 'email' from audit.audit_log where action = 'parties.store_profile.update'
            and target_id = 'b4300000-0000-7000-8000-0000000000a1' order by id limit 1), '***', 'the audit snapshot masks the email');
select is((select before ->> 'phone' from audit.audit_log where action = 'parties.store_profile.update'
            and target_id = 'b4300000-0000-7000-8000-0000000000a1' order by id desc limit 1), '***', 'and the phone');
select is((select count(*)::int from parties.seller_profile where seller_id = 'b4300000-0000-7000-8000-0000000000a2'), 0, 'a seller that never saved has no profile row');

-- ============================================================================
-- F. Storage policies on bucket store-logos
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select lives_ok($$insert into storage.objects (bucket_id, name) values ('store-logos', 'sellers/b4300000-0000-7000-8000-0000000000a1/logo/b4300000-0000-7000-8000-0000000000f2.webp')$$,
                'the owner may upload their own logo');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-logos', 'sellers/b4300000-0000-7000-8000-0000000000a2/logo/b4300000-0000-7000-8000-0000000000f3.webp')$$,
                 '42501', null, 'the owner may not upload into another seller''s folder');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-logos', 'sellers/b4300000-0000-7000-8000-0000000000a1/other/file.webp')$$,
                 '42501', null, 'a path of the wrong shape is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-logos', 'sellers/b4300000-0000-7000-8000-0000000000a1/logo/b4300000-0000-7000-8000-0000000000f4.png')$$,
                 '42501', null, 'a non-webp name is refused');
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-logos', 'sellers/b4300000-0000-7000-8000-0000000000a1/logo/b4300000-0000-7000-8000-0000000000f5.webp')$$,
                 '42501', null, 'plain staff may not upload');
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-logos', 'sellers/b4300000-0000-7000-8000-0000000000a1/logo/b4300000-0000-7000-8000-0000000000f6.webp')$$,
                 '42501', null, 'a customer may not upload');
select set_config('request.jwt.claims', '{"sub":"b4300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select lives_ok($$delete from storage.objects where bucket_id = 'store-logos' and name = 'sellers/b4300000-0000-7000-8000-0000000000a1/logo/b4300000-0000-7000-8000-0000000000f2.webp'$$,
                'the owner may delete their own logo object');

reset role;
select * from finish();
rollback;
