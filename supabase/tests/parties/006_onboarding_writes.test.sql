-- pgTAP: seller onboarding write RPCs (migration 0053, DBSCHEMA C-53): create / update / add document / consent / submit / review document /
-- review seller / reviewer read. Real callers: `authenticated` role plus request.jwt.claims (aal claim where it matters).
-- Users (hex uuids, all rolled back): 01 owner S1 (self-serve), 03 field agent A, 04 field agent G, 05 reviewer R (ops_admin),
-- 06 customer, 07 owner of S2 (created by A), 09 ops_admin who owns fixture S9 (kyc_pending), 0a owner of fixture S10 (kyc_pending, reject path).
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures (as the migrating role) ----------
insert into auth.users (id, email) values ('b4800000-0000-7000-8000-000000000007', 'pgt-onboard-07@korza.internal');
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('b4800000-0000-7000-8000-000000000003', 'field_agent'), ('b4800000-0000-7000-8000-000000000004', 'field_agent'),
               ('b4800000-0000-7000-8000-000000000005', 'ops_admin'), ('b4800000-0000-7000-8000-000000000009', 'ops_admin')) as u(uid, code)
  join identity.role r on r.code = u.code;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, created_by) values
  ('b4800000-0000-7000-8000-0000000000a9', 'b4800000-0000-7000-8000-000000000009', 'Own Reviewer', 'pgt-own-reviewer', 'B', '08', 'kyc_pending', null),
  ('b4800000-0000-7000-8000-0000000000aa', 'b4800000-0000-7000-8000-00000000000a', 'Reject Me',    'pgt-reject-me',    'B', '08', 'kyc_pending', null);

-- ============================================================================
-- A. Structure
-- ============================================================================
select has_function('api', 'create_seller_application', array['text','text','text','text','uuid']::name[], 'create_seller_application exists');
select has_function('api', 'update_seller_application', array['uuid','integer','jsonb','text']::name[], 'update_seller_application exists');
select has_function('api', 'add_kyc_document', array['uuid','text','text','text']::name[], 'add_kyc_document exists');
select has_function('api', 'record_consent', array['uuid','text','text']::name[], 'record_consent exists');
select has_function('api', 'submit_kyc', array['uuid','integer','text']::name[], 'submit_kyc exists');
select has_function('api', 'review_kyc_document', array['uuid','text','text','text']::name[], 'review_kyc_document exists');
select has_function('api', 'review_seller', array['uuid','text','text','integer','text']::name[], 'review_seller exists');
select has_function('api', 'kyc_application', array['uuid']::name[], 'kyc_application exists');
select has_column('parties', 'seller_document', 'reason', 'seller_document.reason exists');
select ok((select prosecdef from pg_proc where oid = f::regprocedure), f || ' is SECURITY DEFINER')
  from unnest(array['api.create_seller_application(text,text,text,text,uuid)', 'api.update_seller_application(uuid,integer,jsonb,text)',
                    'api.add_kyc_document(uuid,text,text,text)', 'api.record_consent(uuid,text,text)', 'api.submit_kyc(uuid,integer,text)',
                    'api.review_kyc_document(uuid,text,text,text)', 'api.review_seller(uuid,text,text,integer,text)', 'api.kyc_application(uuid)']) as f;
select is(has_function_privilege(v.r, v.f, 'EXECUTE'), v.expected, v.r || ' EXECUTE ' || v.f || ' = ' || v.expected)
  from (values ('anon', 'api.submit_kyc(uuid,integer,text)', false), ('authenticated', 'api.submit_kyc(uuid,integer,text)', true),
               ('anon', 'api.create_seller_application(text,text,text,text,uuid)', false),
               ('authenticated', 'api.review_seller(uuid,text,text,integer,text)', true),
               ('authenticated', 'parties.idem_claim(text,text,bytea)', false),
               ('authenticated', 'parties.application_json(uuid)', false)) as v(r, f, expected);

set local role authenticated;

-- ============================================================================
-- B. create_seller_application
-- ============================================================================
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select set_config('t.s1', api.create_seller_application('Pgt Store One', 'B', '08', 'k-create-1') ->> 'seller_id', true);
select ok(current_setting('t.s1') ~ '^[0-9a-f-]{36}$', 'O1: a seller was created');
select is(api.get_my_application() ->> 'status', 'applied', 'O1: status applied');
select is((api.get_my_application() ->> 'version')::int, 1, 'O1: version 1');
select is(api.create_seller_application('Pgt Store One', 'B', '08', 'k-create-1') ->> 'replayed', 'true', 'same key and body replays the stored answer');
select throws_ok($$select api.create_seller_application('Another Name', 'B', '08', 'k-create-1')$$, 'P0001', 'idempotency_conflict', 'same key, different body: idempotency_conflict');
select throws_ok($$select api.create_seller_application('Second Store', 'B', '08', 'k-create-2')$$, 'P0001', 'already_has_store', 'an owner gets one store');
select throws_ok($$select api.create_seller_application('ab', 'B', '08', 'k-bad-1')$$, 'P0001', 'invalid_input', 'name too short');
select throws_ok($$select api.create_seller_application('Good Name', 'D', '08', 'k-bad-2')$$, 'P0001', 'invalid_input', 'bad segment');
select throws_ok($$select api.create_seller_application('Good Name', 'B', '25', 'k-bad-3')$$, 'P0001', 'invalid_input', 'state code 25 is not a GST state');
select throws_ok($$select api.create_seller_application('Good Name', 'B', '27', 'k-bad-kota')$$, 'P0001', 'location_not_served', 'Korza serves Kota, Rajasthan only - a valid GST state other than 08 is refused');
select throws_ok($$select api.create_seller_application('Good Name', 'B', '08', '')$$, 'P0001', 'invalid_input', 'empty idempotency key');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select api.create_seller_application('Good Name', 'B', '08', 'k-anon')$$, 'P0001', 'not_authenticated', 'no user: not_authenticated');

-- assisted
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.create_seller_application('Assisted Shop', 'B', '08', 'k-as-1', 'b4800000-0000-7000-8000-000000000007')$$, 'P0001', 'forbidden', 'agent at aal1 cannot create for another owner');
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.create_seller_application('Assisted Shop', 'B', '08', 'k-as-2', 'b4800000-0000-7000-8000-000000000007')$$, 'P0001', 'forbidden', 'a customer cannot create for another owner');
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.create_seller_application('Assisted Shop', 'B', '08', 'k-as-3', 'b4800000-0000-7000-8000-0000000000ee')$$, 'P0001', 'invalid_input', 'owner must exist in auth.users');
select set_config('t.s2', api.create_seller_application('Pgt Assisted Shop', 'B', '08', 'k-as-4', 'b4800000-0000-7000-8000-000000000007') ->> 'seller_id', true);
select ok(current_setting('t.s2') ~ '^[0-9a-f-]{36}$', 'A at aal2: created a seller for owner 07');
select is(api.get_my_application() ->> 'seller_id', current_setting('t.s2'), 'A: reads it back');
select throws_ok($$select api.create_seller_application('Again', 'B', '08', 'k-as-5', 'b4800000-0000-7000-8000-000000000007')$$, 'P0001', 'already_has_store', 'the owner already has a store');

reset role;
select is((select created_by from parties.seller where id = current_setting('t.s2')::uuid), 'b4800000-0000-7000-8000-000000000003'::uuid, 'created_by is the agent');
select is((select owner_user_id from parties.seller where id = current_setting('t.s2')::uuid), 'b4800000-0000-7000-8000-000000000007'::uuid, 'owner is the seller');
select is((select count(*)::int from identity.user_role ur join identity.role r on r.id = ur.role_id
            where ur.seller_id = current_setting('t.s1')::uuid and r.code = 'seller_owner' and ur.user_id = 'b4800000-0000-7000-8000-000000000001'), 1, 'seller_owner role granted to O1');
select is((select count(*)::int from identity.user_role ur where ur.seller_id = current_setting('t.s2')::uuid and ur.user_id = 'b4800000-0000-7000-8000-000000000007'), 1, 'seller_owner role granted to the assisted owner');
select is((select slug from parties.seller where id = current_setting('t.s1')::uuid), 'pgt-store-one', 'slug generated');
select is((select count(*)::int from audit.audit_log where action = 'parties.seller_application.create' and target_id in (current_setting('t.s1'), current_setting('t.s2'))), 2, 'two audit rows for create');
select is((select count(*)::int from parties.seller_application_event where seller_id = current_setting('t.s1')::uuid and kind = 'created'), 1, 'created event');
set local role authenticated;

-- ============================================================================
-- C. update_seller_application (S1 versions: create 1, legal 2, gstin 3, pan 4, bank 5, bank 6, warehouse 7, warehouse 8)
-- ============================================================================
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.update_seller_application(current_setting('t.s1')::uuid, 1, '{"legal_name":"Store One Traders"}', 'k-up-1') ->> 'legal_name', 'Store One Traders', 'O1: legal name saved');
select is((api.get_my_application() ->> 'version')::int, 2, 'version bumped');
select throws_ok(format($$select api.update_seller_application(%L, 1, '{"legal_name":"X Y"}', 'k-up-2')$$, current_setting('t.s1')), 'P0001', 'stale_version', 'stale version rejected');
select throws_ok(format($$select api.update_seller_application(%L, 2, '{"status":"approved"}', 'k-up-3')$$, current_setting('t.s1')), 'P0001', 'invalid_input', 'unknown key rejected (no status writes)');
select throws_ok(format($$select api.update_seller_application(%L, 2, '{}', 'k-up-4')$$, current_setting('t.s1')), 'P0001', 'invalid_input', 'empty patch rejected');
select throws_ok(format($$select api.update_seller_application(%L, 2, '{"gstin":"nope"}', 'k-up-5')$$, current_setting('t.s1')), 'P0001', 'invalid_input', 'bad gstin shape maps to invalid_input');
select throws_ok(format($$select api.update_seller_application(%L, 2, '{"pan":{"enc":"not base64!","last4":"234F","key_id":"dev-1"}}', 'k-up-6')$$, current_setting('t.s1')), 'P0001', 'invalid_input', 'bad ciphertext rejected');
select throws_ok(format($$select api.update_seller_application(%L, 2, '{"pan":{"enc":"AAEC","last4":"234F"}}', 'k-up-7')$$, current_setting('t.s1')), 'P0001', 'invalid_input', 'pan without key_id rejected');
select is(api.update_seller_application(current_setting('t.s1')::uuid, 2, '{"gstin":"08PGTKY4800K1Z5","udyam_number":"UDYAM-RJ-01-0000001"}', 'k-up-8') ->> 'gstin', '08PGTKY4800K1Z5', 'gstin saved');
select is(api.update_seller_application(current_setting('t.s1')::uuid, 3, '{"pan":{"enc":"AAECAwQF","last4":"234F","key_id":"dev-1"}}', 'k-up-9') ->> 'pan_last4', '234F', 'pan saved as ciphertext, last four shown');
select ok(api.get_my_application()::text !~ 'AAECAwQF', 'the ciphertext is never returned');
select is(api.update_seller_application(current_setting('t.s1')::uuid, 4,
  '{"bank":{"holder":"Store One Traders","ifsc":"hdfc0001234","account_enc":"AAECAwQFBg==","account_last4":"4321","key_id":"dev-1"}}', 'k-up-10') -> 'bank' ->> 'account_last4', '4321', 'bank saved');
select is(api.update_seller_application(current_setting('t.s1')::uuid, 5,
  '{"bank":{"holder":"Store One Traders","ifsc":"HDFC0001234","account_enc":"AAECAwQFBg==","account_last4":"9999","key_id":"dev-1"}}', 'k-up-11') -> 'bank' ->> 'account_last4', '9999', 'a new bank account replaces the unverified one');
select is(api.update_seller_application(current_setting('t.s1')::uuid, 6,
  '{"warehouse":{"label":"Main","address":{"line1":"1 Market Road","city":"Kota","state_code":"08"},"pincode":"302001"}}', 'k-up-12') -> 'warehouse' ->> 'pincode', '302001', 'warehouse saved');
select is(api.update_seller_application(current_setting('t.s1')::uuid, 7,
  '{"warehouse":{"label":"Main 2","address":{"line1":"2 Market Road","city":"Kota","state_code":"08"},"pincode":"302002"}}', 'k-up-13') -> 'warehouse' ->> 'label', 'Main 2', 'warehouse updated in place');
select throws_ok(format($$select api.update_seller_application(%L, 8, '{"warehouse":{"label":"M","address":{},"pincode":"12"}}', 'k-up-14')$$, current_setting('t.s1')), 'P0001', 'invalid_input', 'bad pincode rejected');
select throws_ok(format($$select api.update_seller_application(%L, 8, '{"warehouse":{"label":"M","address":{"line1":"3 Market Road","city":"Jaipur","state_code":"08"},"pincode":"302003"}}', 'k-up-14b')$$, current_setting('t.s1')), 'P0001', 'location_not_served', 'a city other than Kota is rejected');
select throws_ok(format($$select api.update_seller_application(%L, 8, '{"home_state_code":"27"}', 'k-up-14c')$$, current_setting('t.s1')), 'P0001', 'location_not_served', 'a state other than Rajasthan is rejected');

-- others cannot touch S1
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.update_seller_application(%L, 8, '{"legal_name":"Hijack"}', 'k-up-15')$$, current_setting('t.s1')), 'P0001', 'not_found', 'another agent: not_found');
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select throws_ok(format($$select api.update_seller_application(%L, 8, '{"legal_name":"Hijack"}', 'k-up-16')$$, current_setting('t.s1')), 'P0001', 'not_found', 'a customer: not_found');

-- agent A on S2 (S2 versions: create 1, legal 2, pan 3); duplicate GSTIN
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal1"}', true);
select throws_ok(format($$select api.update_seller_application(%L, 1, '{"legal_name":"Agent Edit"}', 'k-up-17')$$, current_setting('t.s2')), 'P0001', 'not_found', 'agent at aal1: not_found');
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal2"}', true);
select is(api.update_seller_application(current_setting('t.s2')::uuid, 1, '{"legal_name":"Assisted Shop Pvt"}', 'k-up-18') ->> 'legal_name', 'Assisted Shop Pvt', 'agent at aal2 edits their seller');
select throws_ok(format($$select api.update_seller_application(%L, 2, '{"gstin":"08PGTKY4800K1Z5"}', 'k-up-19')$$, current_setting('t.s2')), 'P0001', 'duplicate_gstin', 'duplicate gstin');

-- ============================================================================
-- D. add_kyc_document + record_consent
-- ============================================================================
reset role;
insert into storage.objects (bucket_id, name) values
  ('kyc-documents', 'sellers/' || current_setting('t.s1') || '/b4800000-0000-7000-8000-0000000000f1.pdf'),
  ('kyc-documents', 'sellers/' || current_setting('t.s2') || '/b4800000-0000-7000-8000-0000000000f2.jpg');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(jsonb_array_length(api.add_kyc_document(current_setting('t.s1')::uuid, 'pan', 'sellers/' || current_setting('t.s1') || '/b4800000-0000-7000-8000-0000000000f1.pdf', 'k-doc-1') -> 'documents'), 1, 'document recorded');
select is(api.get_my_application() -> 'documents' -> 0 ->> 'status', 'uploaded', 'document starts as uploaded');
select ok(api.get_my_application()::text !~ 'kyc-documents|\.pdf', 'no storage path in the payload');
select throws_ok(format($$select api.add_kyc_document(%L, 'pan', 'sellers/%s/b4800000-0000-7000-8000-0000000000f9.pdf', 'k-doc-2')$$, current_setting('t.s1'), current_setting('t.s1')), 'P0001', 'invalid_input', 'the file must exist in storage');
select throws_ok(format($$select api.add_kyc_document(%L, 'pan', 'sellers/%s/b4800000-0000-7000-8000-0000000000f2.jpg', 'k-doc-3')$$, current_setting('t.s1'), current_setting('t.s2')), 'P0001', 'invalid_input', 'a file in another seller folder is refused');
select throws_ok(format($$select api.add_kyc_document(%L, 'selfie', 'sellers/%s/b4800000-0000-7000-8000-0000000000f1.pdf', 'k-doc-4')$$, current_setting('t.s1'), current_setting('t.s1')), 'P0001', 'invalid_input', 'unknown doc type refused');
select throws_ok(format($$select api.add_kyc_document(%L, 'pan', '../etc/passwd', 'k-doc-5')$$, current_setting('t.s1')), 'P0001', 'invalid_input', 'bad path shape refused');

select is(api.get_my_application() -> 'missing', '["consent"]'::jsonb, 'O1: only consent is missing');
select is((api.get_my_application() ->> 'can_submit')::boolean, false, 'O1: cannot submit before consent');
select throws_ok(format($$select api.submit_kyc(%L, 8, 'k-sub-0')$$, current_setting('t.s1')), 'P0001', 'incomplete', 'submit without consent: incomplete');
select throws_ok($$select api.record_consent(null, 'v1', 'k-con-0')$$, 'P0001', 'invalid_input', 'null seller');
select throws_ok(format($$select api.record_consent(%L, 'bad version!', 'k-con-1')$$, current_setting('t.s1')), 'P0001', 'invalid_input', 'bad notice version');
select is((api.record_consent(current_setting('t.s1')::uuid, 'v1', 'k-con-2') -> 'consent' ->> 'recorded')::boolean, true, 'consent recorded');
select is((api.record_consent(current_setting('t.s1')::uuid, 'v1', 'k-con-3') -> 'consent' ->> 'recorded')::boolean, true, 'same notice version again is a no-op');
reset role;
select is((select count(*)::int from parties.seller_application_event where seller_id = current_setting('t.s1')::uuid and kind = 'consent_recorded'), 1, 'one consent event per notice version');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.record_consent(%L, 'v1', 'k-con-4')$$, current_setting('t.s1')), 'P0001', 'not_found', 'another agent cannot record consent');

-- ============================================================================
-- E. submit_kyc
-- ============================================================================
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.get_my_application() ->> 'can_submit')::boolean, true, 'O1: can submit now');
select throws_ok(format($$select api.submit_kyc(%L, 1, 'k-sub-1')$$, current_setting('t.s1')), 'P0001', 'stale_version', 'stale version rejected');
select is(api.submit_kyc(current_setting('t.s1')::uuid, 8, 'k-sub-2') ->> 'status', 'kyc_pending', 'applied -> kyc_pending');
select is(api.submit_kyc(current_setting('t.s1')::uuid, 8, 'k-sub-2') ->> 'replayed', 'true', 'submit replays on the same key');
select throws_ok(format($$select api.submit_kyc(%L, 9, 'k-sub-3')$$, current_setting('t.s1')), 'P0001', 'not_editable', 'a submitted application cannot be submitted again');
select throws_ok(format($$select api.update_seller_application(%L, 9, '{"legal_name":"Late Edit"}', 'k-up-20')$$, current_setting('t.s1')), 'P0001', 'not_editable', 'no edits while under review');
select throws_ok(format($$select api.record_consent(%L, 'v2', 'k-con-5')$$, current_setting('t.s1')), 'P0001', 'not_editable', 'no consent changes while under review');
select is((api.get_my_application() ->> 'can_edit')::boolean, false, 'can_edit false under review');

-- required documents from config: S2 (segment B) now needs a pan document
reset role;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('kyc.required_documents', 'global', '{"B":["pan"],"A":["pan","gst_certificate"]}', 'json', tstzrange(now() - interval '1 hour', null, '[)'),
        '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal2"}', true);
select is(api.record_consent(current_setting('t.s2')::uuid, 'v1', 'k-con-6') -> 'required_documents', '["pan"]'::jsonb, 'required_documents comes from config');
select is(api.update_seller_application(current_setting('t.s2')::uuid, 2, '{"pan":{"enc":"AAECAwQF","last4":"111A","key_id":"dev-1"}}', 'k-up-21') -> 'missing', '["document:pan"]'::jsonb, 'the missing list names the document');
select throws_ok(format($$select api.submit_kyc(%L, 3, 'k-sub-4')$$, current_setting('t.s2')), 'P0001', 'incomplete', 'submit without the required document: incomplete');
select is(jsonb_array_length(api.add_kyc_document(current_setting('t.s2')::uuid, 'pan', 'sellers/' || current_setting('t.s2') || '/b4800000-0000-7000-8000-0000000000f2.jpg', 'k-doc-6') -> 'documents'), 1, 'agent adds the document');
select is(api.submit_kyc(current_setting('t.s2')::uuid, 3, 'k-sub-5') ->> 'status', 'kyc_pending', 'agent submits for the seller');

-- ============================================================================
-- F. review_kyc_document / review_seller / kyc_application (S1 version 9 under review, S2 version 4)
-- ============================================================================
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select is(api.kyc_application(current_setting('t.s1')::uuid) ->> 'status', 'kyc_pending', 'R reads the application');
select is((api.kyc_application(current_setting('t.s2')::uuid) ->> 'created_by_is_agent')::boolean, true, 'R sees that an agent created S2');
select set_config('t.d1', api.kyc_application(current_setting('t.s1')::uuid) -> 'documents' -> 0 ->> 'id', true);
select throws_ok(format($$select api.review_kyc_document(%L, 'rejected', null, 'k-rd-1')$$, current_setting('t.d1')), 'P0001', 'reason_required', 'rejecting a document needs a reason');
select throws_ok(format($$select api.review_kyc_document(%L, 'maybe', null, 'k-rd-2')$$, current_setting('t.d1')), 'P0001', 'invalid_input', 'bad decision');
select is(api.review_kyc_document(current_setting('t.d1')::uuid, 'rejected', 'Blurry scan', 'k-rd-3') -> 'documents' -> 0 ->> 'reason', 'Blurry scan', 'document rejected with a reason');
select throws_ok(format($$select api.review_seller(%L, 'approve', null, 9, 'k-rs-1')$$, current_setting('t.s1')), 'P0001', 'documents_pending', 'cannot approve with a rejected document');
select is(api.review_kyc_document(current_setting('t.d1')::uuid, 'verified', null, 'k-rd-4') -> 'documents' -> 0 ->> 'status', 'verified', 'document verified');
select is(api.kyc_application(current_setting('t.s1')::uuid) -> 'documents' -> 0 -> 'reason', 'null'::jsonb, 'reason cleared on verify');
select throws_ok(format($$select api.review_seller(%L, 'approve', null, 1, 'k-rs-2')$$, current_setting('t.s1')), 'P0001', 'stale_version', 'stale version rejected');
select throws_ok(format($$select api.review_seller(%L, 'reject', null, 9, 'k-rs-3')$$, current_setting('t.s1')), 'P0001', 'reason_required', 'reject needs a reason');
select throws_ok(format($$select api.review_seller(%L, 'request_info', '  ', 9, 'k-rs-4')$$, current_setting('t.s1')), 'P0001', 'reason_required', 'request_info needs a reason');
select throws_ok(format($$select api.review_seller(%L, 'hold', 'x', 9, 'k-rs-5')$$, current_setting('t.s1')), 'P0001', 'invalid_input', 'bad decision');
select is(api.review_seller(current_setting('t.s1')::uuid, 'approve', null, 9, 'k-rs-6') ->> 'status', 'approved', 'S1 approved');
select is(api.review_seller(current_setting('t.s1')::uuid, 'approve', null, 9, 'k-rs-6') ->> 'replayed', 'true', 'approve replays on the same key');
select throws_ok(format($$select api.review_seller(%L, 'approve', null, 10, 'k-rs-7')$$, current_setting('t.s1')), 'P0001', 'not_reviewable', 'an approved seller is not reviewable');
select throws_ok(format($$select api.review_kyc_document(%L, 'verified', null, 'k-rd-5')$$, current_setting('t.d1')), 'P0001', 'not_reviewable', 'documents of a decided application are not reviewable');

-- request info on S2, then the agent fixes and resubmits
select is(api.review_seller(current_setting('t.s2')::uuid, 'request_info', 'Upload a clearer PAN', 4, 'k-rs-8') ->> 'status', 'kyc_info_needed', 'S2: info requested');
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal2"}', true);
select is(api.get_my_application() -> 'info_request' ->> 'reason', 'Upload a clearer PAN', 'the seller side sees the reason');
select is((api.get_my_application() ->> 'can_edit')::boolean, true, 'editable again');
select is(api.submit_kyc(current_setting('t.s2')::uuid, 5, 'k-sub-6') ->> 'status', 'kyc_pending', 'resubmitted');
reset role;
select is((select count(*)::int from parties.seller_application_event where seller_id = current_setting('t.s2')::uuid and kind = 'resubmitted'), 1, 'resubmitted event');
select is((select count(*)::int from audit.audit_log where action = 'parties.seller.review' and target_id = current_setting('t.s1')), 1, 'review audited');
select is((select approved_by from parties.seller where id = current_setting('t.s1')::uuid), 'b4800000-0000-7000-8000-000000000005'::uuid, 'approved_by is the reviewer');
set local role authenticated;

-- permission checks
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal1"}', true);
select throws_ok(format($$select api.review_seller(%L, 'reject', 'No', 6, 'k-rs-9')$$, current_setting('t.s2')), 'P0001', 'forbidden', 'reviewer at aal1: forbidden');
select throws_ok(format($$select api.kyc_application(%L)$$, current_setting('t.s2')), 'P0001', 'forbidden', 'reviewer at aal1 cannot read applications');
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.review_seller(%L, 'approve', null, 6, 'k-rs-10')$$, current_setting('t.s2')), 'P0001', 'forbidden', 'the field agent cannot review');
select throws_ok(format($$select api.kyc_application(%L)$$, current_setting('t.s2')), 'P0001', 'forbidden', 'the field agent cannot use the reviewer read');
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.review_seller(%L, 'approve', null, 6, 'k-rs-11')$$, current_setting('t.s2')), 'P0001', 'forbidden', 'a seller cannot review');
select throws_ok(format($$select api.review_kyc_document(%L, 'verified', null, 'k-rd-6')$$, current_setting('t.d1')), 'P0001', 'forbidden', 'a seller cannot review documents');

-- maker / checker
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000009","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.review_seller('b4800000-0000-7000-8000-0000000000a9', 'approve', null, 1, 'k-rs-12')$$, 'P0001', 'maker_checker', 'a reviewer cannot approve their own store');
select is((api.kyc_application('b4800000-0000-7000-8000-0000000000a9') ->> 'own_application')::boolean, true, 'own_application flag is set for the reviewer UI');

-- reject path
select set_config('request.jwt.claims', '{"sub":"b4800000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select is(api.review_seller('b4800000-0000-7000-8000-0000000000aa', 'reject', 'Documents do not match', 1, 'k-rs-13') ->> 'status', 'rejected', 'reject works');
select is(api.kyc_application('b4800000-0000-7000-8000-0000000000aa') -> 'decision' ->> 'reason', 'Documents do not match', 'decision reason stored');
select throws_ok($$select api.kyc_application('b4800000-0000-7000-8000-0000000000ff')$$, 'P0001', 'not_found', 'unknown seller: not_found');

select * from finish();
rollback;
