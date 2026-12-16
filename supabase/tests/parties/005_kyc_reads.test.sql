-- pgTAP: KYC read RPCs (migration 0047, DBSCHEMA C-43): api.get_my_application, api.kyc_queue, api.access_kyc_document.
-- Real callers: `authenticated` role plus request.jwt.claims (with and without the aal claim).
-- Users (hex uuids, all rolled back): O1 owner of S1 (applied), O2 owner of S2 (kyc_info_needed, created by agent A), A creating field agent,
-- G another field agent, R reviewer (ops_admin holds sellers.kyc.review), O3..O6 owners of queue sellers S3..S6, O7 owner of approved S7,
-- O8 owner of S8 and S9 (two applications), X customer.
begin;
set local search_path to extensions, public;
select no_plan();

-- Real sellers may sit in the hosted dev queue, and other lanes' fixtures may share a database, so every list and count below looks only at THIS file's
-- sellers (ids starting b4700000-) and never at a position or a total. The GSTIN is one no real seller carries.
create temp table pgq (ids text[], pages int);
grant all on pgq to authenticated;
create function pg_temp.fx(p_items jsonb) returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(x order by ord), '[]'::jsonb) from jsonb_array_elements(p_items) with ordinality t(x, ord) where x ->> 'seller_id' like 'b4700000-%'
$$;

-- ---------- fixtures (as the migrating role) ----------
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, pan_enc, pan_last4, status, created_by,
                            approved_at, approved_by) values
  ('b4700000-0000-7000-8000-0000000000a1', 'b4700000-0000-7000-8000-000000000001', 'Kyc One',   null,          'pgt-kyc-one',   'B', null, '08', null, null, 'applied', null, null, null),
  ('b4700000-0000-7000-8000-0000000000a2', 'b4700000-0000-7000-8000-000000000002', 'Kyc Two',   'Two Legal',   'pgt-kyc-two',   'A', '08PGTKY4700K1Z5', '08', '\x00ff', '234F', 'kyc_info_needed',
   'b4700000-0000-7000-8000-000000000003', null, null),
  ('b4700000-0000-7000-8000-0000000000a3', 'b4700000-0000-7000-8000-000000000006', 'Kyc Three', null,          'pgt-kyc-three', 'B', null, '08', null, null, 'kyc_pending', null, null, null),
  ('b4700000-0000-7000-8000-0000000000a4', 'b4700000-0000-7000-8000-000000000007', 'Kyc Four',  null,          'pgt-kyc-four',  'B', null, '08', null, null, 'kyc_pending', null, null, null),
  ('b4700000-0000-7000-8000-0000000000a5', 'b4700000-0000-7000-8000-000000000008', 'Kyc Five',  null,          'pgt-kyc-five',  'B', null, '08', null, null, 'kyc_pending', null, null, null),
  ('b4700000-0000-7000-8000-0000000000a6', 'b4700000-0000-7000-8000-000000000009', 'Kyc Six',   null,          'pgt-kyc-six',   'B', null, '08', null, null, 'kyc_pending', null, null, null),
  ('b4700000-0000-7000-8000-0000000000a7', 'b4700000-0000-7000-8000-00000000000a', 'Kyc Seven', null,          'pgt-kyc-seven', 'B', null, '08', null, null, 'approved', null, now(),
   'b4700000-0000-7000-8000-000000000005'),
  ('b4700000-0000-7000-8000-0000000000a8', 'b4700000-0000-7000-8000-00000000000b', 'Kyc Eight', null,          'pgt-kyc-eight', 'B', null, '08', null, null, 'applied', null, null, null),
  ('b4700000-0000-7000-8000-0000000000a9', 'b4700000-0000-7000-8000-00000000000b', 'Kyc Nine',  null,          'pgt-kyc-nine',  'B', null, '08', null, null, 'applied', null, null, null);

insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('b4700000-0000-7000-8000-000000000003', 'field_agent'), ('b4700000-0000-7000-8000-000000000004', 'field_agent'),
               ('b4700000-0000-7000-8000-000000000005', 'ops_admin')) as u(uid, code)
  join identity.role r on r.code = u.code;

-- events: S2 full history; queue sellers submitted at fixed offsets (S3 and S4 tie on purpose); S7 decision
insert into parties.seller_application_event (id, seller_id, kind, to_status, actor_user_id, reason, created_at) values
  (gen_random_uuid(), 'b4700000-0000-7000-8000-0000000000a2', 'created',          'applied',         'b4700000-0000-7000-8000-000000000003', null, now() - interval '50 hours'),
  (gen_random_uuid(), 'b4700000-0000-7000-8000-0000000000a2', 'consent_recorded', null,              'b4700000-0000-7000-8000-000000000003', null, now() - interval '49 hours'),
  (gen_random_uuid(), 'b4700000-0000-7000-8000-0000000000a2', 'submitted',        'kyc_pending',     'b4700000-0000-7000-8000-000000000003', null, now() - interval '48 hours'),
  (gen_random_uuid(), 'b4700000-0000-7000-8000-0000000000a2', 'info_requested',   'kyc_info_needed', 'b4700000-0000-7000-8000-000000000005', 'Upload a clearer PAN', now() - interval '40 hours'),
  (gen_random_uuid(), 'b4700000-0000-7000-8000-0000000000a5', 'submitted',        'kyc_pending',     'b4700000-0000-7000-8000-000000000008', null, now() - interval '30 hours 10 minutes'),
  (gen_random_uuid(), 'b4700000-0000-7000-8000-0000000000a3', 'submitted',        'kyc_pending',     'b4700000-0000-7000-8000-000000000006', null, now() - interval '20 hours'),
  (gen_random_uuid(), 'b4700000-0000-7000-8000-0000000000a4', 'submitted',        'kyc_pending',     'b4700000-0000-7000-8000-000000000007', null, now() - interval '20 hours'),
  (gen_random_uuid(), 'b4700000-0000-7000-8000-0000000000a6', 'submitted',        'kyc_pending',     'b4700000-0000-7000-8000-000000000009', null, now() - interval '5 hours'),
  (gen_random_uuid(), 'b4700000-0000-7000-8000-0000000000a7', 'approved',         'approved',        'b4700000-0000-7000-8000-000000000005', 'All documents verified', now() - interval '1 hour');

insert into parties.seller_document (id, seller_id, doc_type, storage_path, status) values
  ('b4700000-0000-7000-8000-0000000000d1', 'b4700000-0000-7000-8000-0000000000a2', 'pan', 'sellers/b4700000-0000-7000-8000-0000000000a2/b4700000-0000-7000-8000-0000000000f1.pdf', 'uploaded'),
  ('b4700000-0000-7000-8000-0000000000d2', 'b4700000-0000-7000-8000-0000000000a2', 'gst_certificate', 'sellers/b4700000-0000-7000-8000-0000000000a2/b4700000-0000-7000-8000-0000000000f2.pdf', 'verified');
insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, status, is_primary) values
  (gen_random_uuid(), 'b4700000-0000-7000-8000-0000000000a2', 'Two Legal', 'HDFC0001234', '\x0102', '4321', 'verified', true);
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  (gen_random_uuid(), 'b4700000-0000-7000-8000-0000000000a2', 'Main', '{"line1":"1 Market Road"}'::jsonb, '302001');

-- ============================================================================
-- A. Structure
-- ============================================================================
select has_function('api', 'get_my_application', array['uuid']::name[], 'api.get_my_application exists');
select has_function('api', 'kyc_queue', array['text', 'integer', 'jsonb']::name[], 'api.kyc_queue exists');
select has_function('api', 'access_kyc_document', array['uuid']::name[], 'api.access_kyc_document exists');
select ok((select prosecdef from pg_proc where oid = f::regprocedure), f || ' is SECURITY DEFINER')
  from unnest(array['api.get_my_application(uuid)', 'api.kyc_queue(text,integer,jsonb)', 'api.access_kyc_document(uuid)']) as f;
select ok((select proconfig from pg_proc where oid = f::regprocedure) @> array['search_path=""'], f || ' pins an empty search_path')
  from unnest(array['api.get_my_application(uuid)', 'api.kyc_queue(text,integer,jsonb)', 'api.access_kyc_document(uuid)']) as f;
select is(has_function_privilege(v.r, v.f, 'EXECUTE'), v.expected, v.r || ' EXECUTE ' || v.f || ' = ' || v.expected)
  from (values ('anon', 'api.get_my_application(uuid)', false), ('authenticated', 'api.get_my_application(uuid)', true),
               ('anon', 'api.kyc_queue(text,integer,jsonb)', false), ('authenticated', 'api.kyc_queue(text,integer,jsonb)', true),
               ('anon', 'api.access_kyc_document(uuid)', false), ('authenticated', 'api.access_kyc_document(uuid)', true)) as v(r, f, expected);

set local role authenticated;

-- ============================================================================
-- B. get_my_application
-- ============================================================================
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.get_my_application() ->> 'seller_id', 'b4700000-0000-7000-8000-0000000000a1', 'O1: a null id resolves their only application');
select is(api.get_my_application() ->> 'status', 'applied', 'O1: status applied');
select is((api.get_my_application() ->> 'can_edit')::boolean, true, 'O1: can edit while applied');
select is((api.get_my_application() ->> 'can_submit')::boolean, false, 'O1: cannot submit without consent');
select is(api.get_my_application() -> 'required_documents', '[]'::jsonb, 'O1: required_documents is empty until the rule is decided');
select is(api.get_my_application() -> 'documents', '[]'::jsonb, 'O1: no documents yet');
select is(api.get_my_application() -> 'bank', 'null'::jsonb, 'O1: no bank yet');
select is((api.get_my_application() -> 'consent' ->> 'recorded')::boolean, false, 'O1: no consent yet');
select throws_ok($$select api.get_my_application('b4700000-0000-7000-8000-0000000000a2')$$, 'P0001', 'not_found', 'O1 cannot read another seller''s application');

select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is(api.get_my_application() ->> 'status', 'kyc_info_needed', 'O2: status kyc_info_needed');
select is(api.get_my_application() -> 'info_request' ->> 'reason', 'Upload a clearer PAN', 'O2: sees the info request reason');
select is((api.get_my_application() ->> 'can_edit')::boolean, true, 'O2: can edit when info is needed');
select is((api.get_my_application() ->> 'can_submit')::boolean, true, 'O2: can submit (consent recorded)');
select is(api.get_my_application() ->> 'pan_last4', '234F', 'O2: PAN last four only');
select is(api.get_my_application() -> 'bank' ->> 'account_last4', '4321', 'O2: bank last four only');
select is(api.get_my_application() -> 'bank' ->> 'ifsc', 'HDFC0001234', 'O2: bank ifsc');
select is(api.get_my_application() -> 'warehouse' ->> 'pincode', '302001', 'O2: warehouse');
select is(jsonb_array_length(api.get_my_application() -> 'documents'), 2, 'O2: two documents');
select is((select array_agg(x ->> 'kind' order by ord) from jsonb_array_elements(api.get_my_application() -> 'timeline') with ordinality t(x, ord)),
          array['created', 'consent_recorded', 'submitted', 'info_requested'], 'O2: timeline in order');
select ok(api.get_my_application()::text !~ '(pan_enc|account_no_enc|storage_path|b4700000-0000-7000-8000-0000000000f1)', 'O2: no ciphertext, account number or storage path in the payload');
select is(api.get_my_application() -> 'decision', 'null'::jsonb, 'O2: no decision yet');

-- agents
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal2"}', true);
select is(api.get_my_application('b4700000-0000-7000-8000-0000000000a2') ->> 'seller_id', 'b4700000-0000-7000-8000-0000000000a2', 'A at aal2: reads the seller they created');
select is(api.get_my_application() ->> 'seller_id', 'b4700000-0000-7000-8000-0000000000a2', 'A at aal2: a null id resolves their only created seller');
select throws_ok($$select api.get_my_application('b4700000-0000-7000-8000-0000000000a1')$$, 'P0001', 'not_found', 'A: cannot read a seller they did not create');
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.get_my_application('b4700000-0000-7000-8000-0000000000a2')$$, 'P0001', 'not_found', 'A at aal1: no access (2FA required)');
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.get_my_application('b4700000-0000-7000-8000-0000000000a2')$$, 'P0001', 'not_found', 'G: another agent has no access');
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.get_my_application('b4700000-0000-7000-8000-0000000000a2')$$, 'P0001', 'not_found', 'R: a reviewer reads through the queue, not this RPC');
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-00000000000f","role":"authenticated"}', true);
select throws_ok($$select api.get_my_application()$$, 'P0001', 'not_found', 'a customer has no application');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select api.get_my_application()$$, 'P0001', 'not_authenticated', 'no user: not_authenticated');

select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-00000000000a","role":"authenticated"}', true);
select is(api.get_my_application() -> 'decision' ->> 'outcome', 'approved', 'O7: the decision is shown');
select is(api.get_my_application() -> 'decision' ->> 'reason', 'All documents verified', 'O7: the decision reason is shown');
select is((api.get_my_application() ->> 'can_edit')::boolean, false, 'O7: an approved application cannot be edited');

select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-00000000000b","role":"authenticated"}', true);
select throws_ok($$select api.get_my_application()$$, 'P0001', 'invalid_input', 'O8 owns two applications: a null id is ambiguous');
select is(api.get_my_application('b4700000-0000-7000-8000-0000000000a9') ->> 'seller_id', 'b4700000-0000-7000-8000-0000000000a9', 'O8: an explicit id works');

-- ============================================================================
-- C. kyc_queue
-- ============================================================================
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select is((select array_agg(x ->> 'seller_id' order by ord) from jsonb_array_elements(pg_temp.fx(api.kyc_queue('kyc_pending', 50) -> 'items')) with ordinality t(x, ord)),
          array['b4700000-0000-7000-8000-0000000000a5', 'b4700000-0000-7000-8000-0000000000a3', 'b4700000-0000-7000-8000-0000000000a4',
                'b4700000-0000-7000-8000-0000000000a6'], 'queue: our sellers come oldest first, ties broken by id');
select is(api.kyc_queue('kyc_pending', 50) -> 'next', 'null'::jsonb, 'queue: no next page when everything fits in the biggest page');
select is((select (x ->> 'age_hours')::int from jsonb_array_elements(api.kyc_queue('kyc_pending', 50) -> 'items') x where x ->> 'seller_id' = 'b4700000-0000-7000-8000-0000000000a5'), 30, 'queue: age in whole hours');
select is((select (x ->> 'created_by_is_agent')::boolean from jsonb_array_elements(api.kyc_queue('kyc_info_needed', 50) -> 'items') x where x ->> 'seller_id' = 'b4700000-0000-7000-8000-0000000000a2'), true, 'queue: flags an agent-created seller');
select is((select (x ->> 'document_count')::int from jsonb_array_elements(api.kyc_queue('kyc_info_needed', 50) -> 'items') x where x ->> 'seller_id' = 'b4700000-0000-7000-8000-0000000000a2'), 2, 'queue: document count');
select is((select (x ->> 'documents_pending')::int from jsonb_array_elements(api.kyc_queue('kyc_info_needed', 50) -> 'items') x where x ->> 'seller_id' = 'b4700000-0000-7000-8000-0000000000a2'), 1, 'queue: documents still to review');
select is((select x ->> 'pan_last4' from jsonb_array_elements(api.kyc_queue('kyc_info_needed', 50) -> 'items') x where x ->> 'seller_id' = 'b4700000-0000-7000-8000-0000000000a2'), '234F', 'queue: masked PAN');
select is((select x ->> 'bank_last4' from jsonb_array_elements(api.kyc_queue('kyc_info_needed', 50) -> 'items') x where x ->> 'seller_id' = 'b4700000-0000-7000-8000-0000000000a2'), '4321', 'queue: masked bank');
select ok(pg_temp.fx(api.kyc_queue('kyc_info_needed', 50) -> 'items')::text !~ '(pan_enc|account_no|storage_path|phone|owner_user_id)', 'queue: no ciphertext, account number, storage path, phone or owner id');
select is((select array_agg(x ->> 'seller_id') from jsonb_array_elements(api.kyc_queue('approved', 50) -> 'items') x where x ->> 'seller_id' like 'b4700000-%'),
          array['b4700000-0000-7000-8000-0000000000a7'], 'queue: the approved tab');

-- keyset pagination
select is(jsonb_array_length(api.kyc_queue('kyc_pending', 2) -> 'items'), 2, 'page 1 has two rows');
select is(api.kyc_queue('kyc_pending', 2) -> 'next' ->> 'seller_id', api.kyc_queue('kyc_pending', 2) -> 'items' -> 1 ->> 'seller_id', 'page 1 cursor is its last row');
-- walk the whole queue two rows at a time: our four sellers must come out once each, in order, tie included, wherever real rows fall between them
do $walk$
declare c jsonb; r jsonb; ids text[] := '{}'; n int := 0;
begin
  loop
    r := api.kyc_queue('kyc_pending', 2, c);
    ids := ids || coalesce((select array_agg(x ->> 'seller_id' order by ord) from jsonb_array_elements(pg_temp.fx(r -> 'items')) with ordinality t(x, ord)), '{}');
    n := n + 1;
    exit when r -> 'next' = 'null'::jsonb or n >= 500;
    c := r -> 'next';
  end loop;
  insert into pgq values (ids, n);
end $walk$;
select is((select ids from pgq), array['b4700000-0000-7000-8000-0000000000a5', 'b4700000-0000-7000-8000-0000000000a3', 'b4700000-0000-7000-8000-0000000000a4',
          'b4700000-0000-7000-8000-0000000000a6'], 'paging continues after the tie without skipping or repeating one of our rows');
select ok((select pages from pgq) between 2 and 499, 'the walk ended on a last page with no next');
select is(api.kyc_queue('kyc_pending', jsonb_array_length(api.kyc_queue('kyc_pending', 50) -> 'items')) -> 'next', 'null'::jsonb, 'an exactly full page has no next');
select is(jsonb_array_length(api.kyc_queue('kyc_pending', 1) -> 'items'), 1, 'limit 1');

-- input checks
select throws_ok($$select api.kyc_queue('draft')$$, 'P0001', 'invalid_input', 'an unknown status is invalid');
select throws_ok($$select api.kyc_queue('kyc_pending', 0)$$, 'P0001', 'invalid_input', 'limit 0 is invalid');
select throws_ok($$select api.kyc_queue('kyc_pending', 51)$$, 'P0001', 'invalid_input', 'limit above 50 is invalid');
select throws_ok($$select api.kyc_queue('kyc_pending', 10, '{"submitted_at":"nope","seller_id":"x"}'::jsonb)$$, 'P0001', 'invalid_input', 'a bad cursor is invalid');
select throws_ok($$select api.kyc_queue('kyc_pending', 10, '{}'::jsonb)$$, 'P0001', 'invalid_input', 'an empty cursor is invalid');

-- permission
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.kyc_queue()$$, 'P0001', 'forbidden', 'a reviewer at aal1 is refused (2FA required)');
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.kyc_queue()$$, 'P0001', 'forbidden', 'a field agent has no review permission');
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.kyc_queue()$$, 'P0001', 'forbidden', 'a seller owner cannot read the queue');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select api.kyc_queue()$$, 'P0001', 'not_authenticated', 'no user: not_authenticated');

-- ============================================================================
-- D. access_kyc_document
-- ============================================================================
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is(api.access_kyc_document('b4700000-0000-7000-8000-0000000000d1') ->> 'bucket', 'kyc-documents', 'owner: may view their own document');
select is(api.access_kyc_document('b4700000-0000-7000-8000-0000000000d1') ->> 'path',
          'sellers/b4700000-0000-7000-8000-0000000000a2/b4700000-0000-7000-8000-0000000000f1.pdf', 'owner: gets the storage path (for the Edge Function)');
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal2"}', true);
select is(api.access_kyc_document('b4700000-0000-7000-8000-0000000000d2') ->> 'doc_type', 'gst_certificate', 'creating agent at aal2: may view');
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.access_kyc_document('b4700000-0000-7000-8000-0000000000d1')$$, 'P0001', 'not_found', 'agent at aal1: refused');
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.access_kyc_document('b4700000-0000-7000-8000-0000000000d1')$$, 'P0001', 'not_found', 'another agent: refused');
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select is(api.access_kyc_document('b4700000-0000-7000-8000-0000000000d1') ->> 'seller_id', 'b4700000-0000-7000-8000-0000000000a2', 'reviewer at aal2: may view');
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.access_kyc_document('b4700000-0000-7000-8000-0000000000d1')$$, 'P0001', 'not_found', 'reviewer at aal1: refused');
select set_config('request.jwt.claims', '{"sub":"b4700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.access_kyc_document('b4700000-0000-7000-8000-0000000000d1')$$, 'P0001', 'not_found', 'another seller''s owner: refused');
select throws_ok($$select api.access_kyc_document('b4700000-0000-7000-8000-0000000000ee')$$, 'P0001', 'not_found', 'an unknown document: not_found');
select throws_ok($$select api.access_kyc_document(null)$$, 'P0001', 'invalid_input', 'a null id is invalid');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select api.access_kyc_document('b4700000-0000-7000-8000-0000000000d1')$$, 'P0001', 'not_authenticated', 'no user: not_authenticated');

reset role;
select is((select count(*)::int from audit.audit_log where action = 'parties.kyc_document.view' and target_id like 'b4700000-%'), 4,
          'every successful view wrote an audit row (owner twice, agent, reviewer) and no refusal did');
select is((select array_agg(distinct actor_role order by actor_role) from audit.audit_log where action = 'parties.kyc_document.view' and target_id like 'b4700000-%'),
          array['field_agent', 'reviewer', 'seller'], 'audit rows record the actor role');
select ok(not exists (select 1 from audit.audit_log where action = 'parties.kyc_document.view' and target_id like 'b4700000-%' and (after::text like '%storage%' or after::text like '%sellers/%')),
          'audit rows carry no storage path');

select * from finish();
rollback;
