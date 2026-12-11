-- pgTAP: seller onboarding schema (migration 0046, DBSCHEMA C-40..C-42): PRD seller status names and edges, PAN as ciphertext,
-- created_by and approver <> created_by, the append-only application event table, the private 'kyc-documents' bucket and
-- api.can_upload_kyc_document (owner, or the creating field agent at AAL2).
-- Users (hex uuids, all rolled back): O1 owner of S1 (self-serve), O2 owner of S2 created by agent A, A field agent who created S2,
-- G another field agent, R reviewer-style admin (ops_admin), C customer.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures (as the migrating role) ----------
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, created_by) values
  ('b4600000-0000-7000-8000-0000000000a1', 'b4600000-0000-7000-8000-000000000001', 'Onboard One', 'pgt-onboard-one', 'B', '08', 'applied', null),
  ('b4600000-0000-7000-8000-0000000000a2', 'b4600000-0000-7000-8000-000000000002', 'Onboard Two', 'pgt-onboard-two', 'B', '08', 'applied',
   'b4600000-0000-7000-8000-000000000003');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('b4600000-0000-7000-8000-000000000001', 'b4600000-0000-7000-8000-0000000000a1'),
               ('b4600000-0000-7000-8000-000000000002', 'b4600000-0000-7000-8000-0000000000a2')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('b4600000-0000-7000-8000-000000000003', 'field_agent'), ('b4600000-0000-7000-8000-000000000004', 'field_agent'),
               ('b4600000-0000-7000-8000-000000000005', 'ops_admin')) as u(uid, code)
  join identity.role r on r.code = u.code;

-- ============================================================================
-- A. Structure (as the migrating role)
-- ============================================================================
select hasnt_column('parties', 'seller', 'pan', 'plaintext PAN column is gone');
select has_column('parties', 'seller', 'pan_enc', 'pan_enc exists');
select has_column('parties', 'seller', 'pan_last4', 'pan_last4 exists');
select has_column('parties', 'seller', 'created_by', 'created_by exists');
select col_not_null('parties', 'seller', 'created_by', 'created_by is NOT NULL');
select is((select column_default from information_schema.columns where table_schema = 'parties' and table_name = 'seller' and column_name = 'status'),
          '''applied''::text', 'new sellers start as applied');
select is((select created_by from parties.seller where id = 'b4600000-0000-7000-8000-0000000000a1'),
          'b4600000-0000-7000-8000-000000000001'::uuid, 'created_by defaults to the owner (self-serve)');
select is((select created_by from parties.seller where id = 'b4600000-0000-7000-8000-0000000000a2'),
          'b4600000-0000-7000-8000-000000000003'::uuid, 'created_by keeps an explicit agent');

-- status names
select lives_ok($$update parties.seller set status = 'kyc_pending' where id = 'b4600000-0000-7000-8000-0000000000a1'$$, 'kyc_pending is a status');
select lives_ok($$update parties.seller set status = 'kyc_info_needed' where id = 'b4600000-0000-7000-8000-0000000000a1'$$, 'kyc_info_needed is a status');
select lives_ok($$update parties.seller set status = 'live' where id = 'b4600000-0000-7000-8000-0000000000a1'$$, 'live is a status');
select lives_ok($$update parties.seller set status = 'warned' where id = 'b4600000-0000-7000-8000-0000000000a1'$$, 'warned is a status');
select lives_ok($$update parties.seller set status = 'on_hold' where id = 'b4600000-0000-7000-8000-0000000000a1'$$, 'on_hold is a status');
select lives_ok($$update parties.seller set status = 'closed' where id = 'b4600000-0000-7000-8000-0000000000a1'$$, 'closed is a status');
select throws_ok($$update parties.seller set status = 'draft' where id = 'b4600000-0000-7000-8000-0000000000a1'$$, '23514', null, 'the old draft name is rejected');
select throws_ok($$update parties.seller set status = 'kyc_submitted' where id = 'b4600000-0000-7000-8000-0000000000a1'$$, '23514', null, 'the old kyc_submitted name is rejected');
select throws_ok($$update parties.seller set status = 'offboarded' where id = 'b4600000-0000-7000-8000-0000000000a1'$$, '23514', null, 'the old offboarded name is rejected');
update parties.seller set status = 'applied' where id = 'b4600000-0000-7000-8000-0000000000a1';

-- Segment C enrolment rule follows the new names
select lives_ok($$insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status)
                  values (gen_random_uuid(), gen_random_uuid(), 'x', 'pgt-c-pending', 'C', '07', 'kyc_info_needed')$$,
                'a segment C seller may be in kyc_info_needed without an enrolment number');
select throws_ok($$insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status)
                   values (gen_random_uuid(), gen_random_uuid(), 'x', 'pgt-c-live', 'C', '07', 'live')$$,
                 '23514', null, 'a live segment C seller needs an enrolment number');

-- PAN
select lives_ok($$update parties.seller set pan_enc = '\x00ff'::bytea, pan_last4 = '234F' where id = 'b4600000-0000-7000-8000-0000000000a1'$$,
                'ciphertext plus last four is accepted');
select throws_ok($$update parties.seller set pan_enc = null where id = 'b4600000-0000-7000-8000-0000000000a1'$$, '23514', null,
                 'pan_enc and pan_last4 come as a pair');
select throws_ok($$update parties.seller set pan_last4 = 'ab' where id = 'b4600000-0000-7000-8000-0000000000a1'$$, '23514', null, 'pan_last4 has a fixed shape');

-- maker / checker
select throws_ok($$update parties.seller set status = 'approved', approved_at = now(), approved_by = 'b4600000-0000-7000-8000-000000000001'
                    where id = 'b4600000-0000-7000-8000-0000000000a1'$$, '23514', null, 'the owner cannot approve');
select throws_ok($$update parties.seller set status = 'approved', approved_at = now(), approved_by = 'b4600000-0000-7000-8000-000000000003'
                    where id = 'b4600000-0000-7000-8000-0000000000a2'$$, '23514', null, 'the field agent who created a seller cannot approve it');
select lives_ok($$update parties.seller set status = 'approved', approved_at = now(), approved_by = 'b4600000-0000-7000-8000-000000000005'
                    where id = 'b4600000-0000-7000-8000-0000000000a2'$$, 'a different reviewer can approve');
update parties.seller set status = 'applied', approved_at = null, approved_by = null where id = 'b4600000-0000-7000-8000-0000000000a2';

-- seller transitions
select ok(exists (select 1 from oms.transition where machine = 'seller' and from_state = 'applied' and to_state = 'kyc_pending' and required_permission is null),
          'edge applied -> kyc_pending (owner action)');
select ok(exists (select 1 from oms.transition where machine = 'seller' and from_state = 'kyc_pending' and to_state = 'kyc_info_needed'
                   and required_permission = 'sellers.kyc.review' and requires_reason), 'edge kyc_pending -> kyc_info_needed needs review permission and a reason');
select ok(exists (select 1 from oms.transition where machine = 'seller' and from_state = 'kyc_info_needed' and to_state = 'kyc_pending' and required_permission is null),
          'edge kyc_info_needed -> kyc_pending (resubmission by the owner)');
select ok(exists (select 1 from oms.transition where machine = 'seller' and from_state = 'kyc_pending' and to_state = 'rejected'
                   and required_permission = 'sellers.kyc.review' and requires_reason), 'edge kyc_pending -> rejected needs review permission and a reason');
select ok(exists (select 1 from oms.transition where machine = 'seller' and from_state = 'kyc_pending' and to_state = 'approved' and guard = 'maker_ne_checker'),
          'the 0014 edge kyc_pending -> approved is intact');
select is((select count(*)::int from oms.transition t
            where machine = 'seller' and not exists (select 1 from unnest(array['applied','kyc_pending','kyc_info_needed','approved','live','warned',
                    'on_hold','rejected','suspended','closed']) s where s = t.from_state) ), 0, 'no seller edge starts from an unknown state');
select is((select count(*)::int from oms.transition t
            where machine = 'seller' and not exists (select 1 from unnest(array['applied','kyc_pending','kyc_info_needed','approved','live','warned',
                    'on_hold','rejected','suspended','closed']) s where s = t.to_state) ), 0, 'no seller edge ends in an unknown state');

-- event table
select has_table('parties', 'seller_application_event', 'application event table exists');
select ok((select relrowsecurity from pg_class where oid = 'parties.seller_application_event'::regclass), 'event table has RLS enabled');
select is((select count(*)::int from pg_policies where schemaname = 'parties' and tablename = 'seller_application_event'), 0, 'event table has no client policy');
select is(has_table_privilege('authenticated', 'parties.seller_application_event', 'SELECT'), false, 'clients cannot select events directly');
select lives_ok($$insert into parties.seller_application_event (id, seller_id, kind, actor_user_id, to_status, reason)
                  values ('b4600000-0000-7000-8000-0000000000e1', 'b4600000-0000-7000-8000-0000000000a1', 'created',
                          'b4600000-0000-7000-8000-000000000001', 'applied', null)$$, 'an event can be appended');
select throws_ok($$insert into parties.seller_application_event (id, seller_id, kind, actor_user_id)
                   values (gen_random_uuid(), 'b4600000-0000-7000-8000-0000000000a1', 'bogus', 'b4600000-0000-7000-8000-000000000001')$$,
                 '23514', null, 'the event kind is restricted');
select throws_ok($$update parties.seller_application_event set reason = 'x'$$, 'P0001', null, 'events cannot be updated');
select throws_ok($$delete from parties.seller_application_event$$, 'P0001', null, 'events cannot be deleted');

-- bucket and helper
select is((select count(*)::int from storage.buckets where id = 'kyc-documents' and not public and file_size_limit = 5242880
            and allowed_mime_types = array['application/pdf','image/jpeg','image/png','image/webp']), 1, 'bucket kyc-documents: private, 5 MiB, pdf and images only');
select has_function('api', 'can_upload_kyc_document', array['uuid']::name[], 'api.can_upload_kyc_document exists');
select is(has_function_privilege('anon', 'api.can_upload_kyc_document(uuid)', 'EXECUTE'), false, 'anon cannot call can_upload_kyc_document');
select is(has_function_privilege('authenticated', 'api.can_upload_kyc_document(uuid)', 'EXECUTE'), true, 'authenticated can call it');
select is((select prosecdef from pg_proc where oid = 'api.can_upload_kyc_document(uuid)'::regprocedure), true, 'it is SECURITY DEFINER');
select ok((select proconfig from pg_proc where oid = 'api.can_upload_kyc_document(uuid)'::regprocedure) @> array['search_path=""'], 'it pins an empty search_path');
select is((select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'kyc_documents%'), 1,
          'exactly one kyc-documents policy: insert (no client read, update or delete)');

-- ============================================================================
-- B. can_upload_kyc_document and the storage policy (real callers)
-- ============================================================================
set local role authenticated;

-- O1: owner of S1 (applied)
select set_config('request.jwt.claims', '{"sub":"b4600000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.can_upload_kyc_document('b4600000-0000-7000-8000-0000000000a1'), true, 'owner may upload while applied');
select is(api.can_upload_kyc_document('b4600000-0000-7000-8000-0000000000a2'), false, 'owner may not upload for another seller');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('kyc-documents', 'sellers/b4600000-0000-7000-8000-0000000000a1/b4600000-0000-7000-8000-0000000000f1.pdf')$$,
                'owner uploads a PDF into their folder');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('kyc-documents', 'sellers/b4600000-0000-7000-8000-0000000000a2/b4600000-0000-7000-8000-0000000000f2.pdf')$$,
                 '42501', null, 'owner may not upload into another seller''s folder');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('kyc-documents', 'sellers/b4600000-0000-7000-8000-0000000000a1/notes.txt')$$,
                 '42501', null, 'a path of the wrong shape is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('kyc-documents', 'sellers/b4600000-0000-7000-8000-0000000000a1/b4600000-0000-7000-8000-0000000000f3.exe')$$,
                 '42501', null, 'an unsupported extension is refused');
select is((select count(*)::int from storage.objects where bucket_id = 'kyc-documents'), 0, 'the owner cannot read KYC documents back (no select policy)');

-- A: agent who created S2, at AAL2 and at AAL1
select set_config('request.jwt.claims', '{"sub":"b4600000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal1"}', true);
select is(api.can_upload_kyc_document('b4600000-0000-7000-8000-0000000000a2'), false, 'the agent at AAL1 may not upload (2FA required)');
select set_config('request.jwt.claims', '{"sub":"b4600000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal2"}', true);
select is(api.can_upload_kyc_document('b4600000-0000-7000-8000-0000000000a2'), true, 'the agent at AAL2 may upload for the seller they created');
select is(api.can_upload_kyc_document('b4600000-0000-7000-8000-0000000000a1'), false, 'the agent may not upload for a seller they did not create');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('kyc-documents', 'sellers/b4600000-0000-7000-8000-0000000000a2/b4600000-0000-7000-8000-0000000000f4.jpg')$$,
                'the creating agent uploads a JPEG');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('kyc-documents', 'sellers/b4600000-0000-7000-8000-0000000000a1/b4600000-0000-7000-8000-0000000000f5.jpg')$$,
                 '42501', null, 'the agent may not upload for a seller they did not create');

-- G: another agent, R: reviewer, C: customer
select set_config('request.jwt.claims', '{"sub":"b4600000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select is(api.can_upload_kyc_document('b4600000-0000-7000-8000-0000000000a2'), false, 'another agent may not upload for this seller');
select set_config('request.jwt.claims', '{"sub":"b4600000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select is(api.can_upload_kyc_document('b4600000-0000-7000-8000-0000000000a2'), false, 'a reviewer holds no onboarding upload right');
select set_config('request.jwt.claims', '{"sub":"b4600000-0000-7000-8000-000000000009","role":"authenticated"}', true);
select is(api.can_upload_kyc_document('b4600000-0000-7000-8000-0000000000a1'), false, 'a customer may not upload');

-- status gate: closed application, in review
reset role;
update parties.seller set status = 'kyc_pending' where id = 'b4600000-0000-7000-8000-0000000000a1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b4600000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.can_upload_kyc_document('b4600000-0000-7000-8000-0000000000a1'), false, 'no upload while the application is in review');
reset role;
update parties.seller set status = 'kyc_info_needed' where id = 'b4600000-0000-7000-8000-0000000000a1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b4600000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.can_upload_kyc_document('b4600000-0000-7000-8000-0000000000a1'), true, 'upload is open again when info is needed');

-- ============================================================================
-- C. Store profile follows the new status names
-- ============================================================================
select is((api.get_my_store('b4600000-0000-7000-8000-0000000000a1') ->> 'can_edit')::boolean, true, 'the owner can edit while kyc_info_needed');
select lives_ok($$select api.update_store_profile('b4600000-0000-7000-8000-0000000000a1', 0, '{"grievance_email":"asha@example.com"}'::jsonb, 'pgt-onb-1')$$,
                'the store profile can be saved while kyc_info_needed');
reset role;
update parties.seller set status = 'on_hold' where id = 'b4600000-0000-7000-8000-0000000000a1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b4600000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.get_my_store('b4600000-0000-7000-8000-0000000000a1') ->> 'can_edit')::boolean, false, 'an on_hold store cannot be edited');
select throws_ok($$select api.update_store_profile('b4600000-0000-7000-8000-0000000000a1', 1, '{"description":"again"}'::jsonb, 'pgt-onb-2')$$,
                 'P0001', 'seller_not_editable', 'saving is refused while on_hold');

reset role;
select * from finish();
rollback;
