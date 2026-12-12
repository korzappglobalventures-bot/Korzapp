-- pgTAP: grievance intake (migration 0064, DBSCHEMA C-63): api.submit_grievance, api.grievance_status,
-- api.grievance_officer_contact, the rate-limit trigger on support.grievance.
-- Everything runs as real callers: `set local role anon` / `authenticated` plus request.jwt.claims where it matters.
-- All ids are hex uuids under the 'f0640000...' prefix, rolled back with the transaction.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures ----------
insert into auth.users (id, email) values ('f0640000-0000-7000-8000-000000000001', 'pgt-grv-01@korza.internal');
insert into identity.user_profile (user_id, display_name) values ('f0640000-0000-7000-8000-000000000001', 'Grv Customer');
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('f0640000-0000-7000-8000-000000000002', '00000000-0000-7000-8000-000000000001', 'Grv Seller', 'pgt-grv-seller', 'B', '29', 'approved', now(), '00000000-0000-7000-8000-0000000000ff');
-- order owned by the fixture customer, and one owned by someone else (to check order_id ownership)
insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to,
                         items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
values ('f0640000-0000-7000-8000-000000000003', 'GRVTEST-ORDER-OWN', 'f0640000-0000-7000-8000-000000000001', 'confirmed', 'cod', '07', '{"line1":"pgtap"}',
        10000, 10000, '{}', 'grvtest:order-own', now() + interval '15 minutes'),
       ('f0640000-0000-7000-8000-000000000004', 'GRVTEST-ORDER-OTHER', '00000000-0000-7000-8000-000000000001', 'confirmed', 'cod', '07', '{"line1":"pgtap"}',
        10000, 10000, '{}', 'grvtest:order-other', now() + interval '15 minutes');

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_function('api'::name, f.n::name, f.a::name[], 'api.' || f.n || ' exists')
  from (values ('submit_grievance', array['text','text','text','text','text','uuid','text']),
               ('grievance_status', array['text','text']),
               ('grievance_officer_contact', array[]::text[])) f(n, a);
select ok(exists (select 1 from pg_proc p where p.oid = f::regprocedure and p.prosecdef
                     and exists (select 1 from unnest(p.proconfig) c where c = 'search_path=""')),
          f || ' is SECURITY DEFINER with an empty search_path')
  from unnest(array['api.submit_grievance(text,text,text,text,text,uuid,text)',
                    'api.grievance_status(text,text)', 'api.grievance_officer_contact()']) as f;
select is(has_function_privilege(r, f, 'EXECUTE'), true, r || ' can execute ' || f)
  from unnest(array['anon', 'authenticated']) as r,
       unnest(array['api.submit_grievance(text,text,text,text,text,uuid,text)',
                    'api.grievance_status(text,text)', 'api.grievance_officer_contact()']) as f;
select is(has_function_privilege('service_role', f, 'EXECUTE'), false, 'service_role cannot execute ' || f)
  from unnest(array['api.submit_grievance(text,text,text,text,text,uuid,text)',
                    'api.grievance_status(text,text)', 'api.grievance_officer_contact()']) as f;
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.oid = f::regprocedure and a.grantee = 0),
          f || ' is not executable by PUBLIC')
  from unnest(array['api.submit_grievance(text,text,text,text,text,uuid,text)',
                    'api.grievance_status(text,text)', 'api.grievance_officer_contact()']) as f;
select is(relrowsecurity, true, 'support.grievance has RLS enabled') from pg_class where oid = 'support.grievance'::regclass;
select has_trigger('support', 'grievance', 'grievance_rate_guard', 'the grievance table has its rate-limit trigger');
select col_is_unique('support', 'grievance', 'grievance_no', 'grievance_no is unique');
select is(has_table_privilege('anon', 'support.grievance', 'SELECT'), false, 'anon has no direct table access');
select is(has_table_privilege('authenticated', 'support.grievance', 'INSERT'), false, 'authenticated cannot insert directly (writes go through the RPC)');

-- ============================================================================
-- B. Validation (anon)
-- ============================================================================
set local role anon;
select throws_ok($$select api.submit_grievance('', '+919876500001', 'platform', 'something went wrong')$$,
  'P0001', 'invalid_input', 'B. an empty name is invalid_input');
select throws_ok($$select api.submit_grievance('A Customer', 'not-a-contact', 'platform', 'something went wrong')$$,
  'P0001', 'invalid_contact', 'B. a contact that is neither a phone nor an email is invalid_contact');
select throws_ok($$select api.submit_grievance('A Customer', '+919876500001', 'bogus', 'something went wrong')$$,
  'P0001', 'invalid_input', 'B. an against_type outside the fixed list is invalid_input');
select throws_ok($$select api.submit_grievance('A Customer', '+919876500001', 'platform', '')$$,
  'P0001', 'invalid_input', 'B. an empty description is invalid_input');
select throws_ok($$select api.submit_grievance('A Customer', '+919876500001', 'platform', repeat('x', 4001))$$,
  'P0001', 'invalid_input', 'B. a description over 4000 characters is invalid_input');
select throws_ok($$select api.submit_grievance('A Customer', 'pgt-grv@example.com', 'seller', 'bad seller', null, 'f0640000-0000-7000-8000-00000000009a')$$,
  'P0001', 'not_found', 'B. an unknown seller_id is not_found');
reset role;
select is((select count(*)::int from support.grievance), 0, 'none of the rejected attempts created a row');

-- ============================================================================
-- C. Successful submit (anon, no order/seller cited)
-- ============================================================================
set local role anon;
create temp table res (tag text primary key, r jsonb);
grant all on res to anon, authenticated;
insert into res select 'c1', api.submit_grievance('Priya', '+919876500002', 'delivery', 'parcel arrived damaged');
reset role;
select ok((select r->>'grievance_no' from res where tag = 'c1') ~ '^GRV-[0-9]{4}-[0-9]{6}$', 'C. grievance_no has the expected shape');
select ok(abs(extract(epoch from (select (r->>'acknowledge_due_at')::timestamptz from res where tag = 'c1') - (now() + interval '48 hours'))) < 5,
          'C. acknowledge_due_at is 48 hours out');
select ok(abs(extract(epoch from (select (r->>'resolve_due_at')::timestamptz from res where tag = 'c1') - (now() + interval '1 month'))) < 5,
          'C. resolve_due_at is 1 month out');
select is((select status from support.grievance where grievance_no = (select r->>'grievance_no' from res where tag = 'c1')), 'received',
          'C. the row starts received');
select is((select complainant_id from support.grievance where grievance_no = (select r->>'grievance_no' from res where tag = 'c1')), null,
          'C. an anon submission has no complainant_id');

-- ============================================================================
-- D. Successful submit (authenticated, citing their own order; another's order is refused)
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0640000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.submit_grievance('Grv Customer', '+919876500001', 'seller', 'wrong item', 'GRVTEST-ORDER-OTHER', 'f0640000-0000-7000-8000-000000000002')$$,
  'P0001', 'not_found', 'D. citing an order_no that belongs to someone else is not_found');
select throws_ok($$select api.submit_grievance('Grv Customer', '+919876500001', 'seller', 'wrong item', 'GRVTEST-NO-SUCH-ORDER', 'f0640000-0000-7000-8000-000000000002')$$,
  'P0001', 'not_found', 'D. an unknown order_no is also not_found (same error, no oracle)');
insert into res select 'd1', api.submit_grievance('Grv Customer', '+919876500001', 'seller', 'wrong item', 'GRVTEST-ORDER-OWN', 'f0640000-0000-7000-8000-000000000002');
reset role;
select is((select complainant_id from support.grievance where grievance_no = (select r->>'grievance_no' from res where tag = 'd1')), 'f0640000-0000-7000-8000-000000000001',
          'D. a signed-in submission records the complainant_id');
select is((select order_id from support.grievance where grievance_no = (select r->>'grievance_no' from res where tag = 'd1')), 'f0640000-0000-7000-8000-000000000003',
          'D. the cited order is stored');

-- ============================================================================
-- E. Idempotency (double submit / retry must not create a second row)
-- ============================================================================
set local role anon;
insert into res select 'e1', api.submit_grievance('Rahul', '+919876500003', 'listing', 'fake photos', null, null, 'grvtest-idem-key-1');
insert into res select 'e2', api.submit_grievance('Rahul', '+919876500003', 'listing', 'fake photos', null, null, 'grvtest-idem-key-1');
select throws_ok($$select api.submit_grievance('Rahul', '+919876500003', 'listing', 'a different complaint', null, null, 'grvtest-idem-key-1')$$,
  'P0001', 'idempotency_conflict', 'E. the same key with a different payload is idempotency_conflict');
reset role;
select is((select r->>'grievance_no' from res where tag = 'e1'), (select r->>'grievance_no' from res where tag = 'e2'),
          'E. a retried submit with the same key returns the same reference number');
select is((select count(*)::int from support.grievance where complainant_contact = '+919876500003'), 1,
          'E. only one row was created for the two identical calls');

-- ============================================================================
-- F. Status lookup leaks nothing beyond status and the four timestamps
-- ============================================================================
set local role anon;
select is((select api.grievance_status((select r->>'grievance_no' from res where tag = 'c1'), '+919876500002') -> 'status'), '"received"'::jsonb,
          'F. correct reference + contact returns the status');
select is((select array_agg(k order by k) from jsonb_object_keys(
            api.grievance_status((select r->>'grievance_no' from res where tag = 'c1'), '+919876500002')) k),
          array['acknowledge_due_at','acknowledged_at','grievance_no','received_at','resolve_due_at','resolved_at','status'],
          'F. the payload has exactly the allowed keys (no name, message, order or seller id)');
select throws_ok($$select api.grievance_status('GRV-2026-999999', '+919876500002')$$, 'P0001', 'not_found', 'F. an unknown reference is not_found');
select throws_ok(format($$select api.grievance_status(%L, '+919999999999')$$, (select r->>'grievance_no' from res where tag = 'c1')),
  'P0001', 'not_found', 'F. a valid reference with the wrong contact is also not_found (same error, no oracle)');
reset role;

-- ============================================================================
-- G. Rate limit: caps and raises rather than silently dropping (deviation 3)
-- ============================================================================
-- 1. per-minute cap: allow exactly one more row in the trailing minute, then the next is refused
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
select 'support.grievance.max_per_minute', 'global', to_jsonb(count(*) + 1), 'int', tstzrange('2026-01-01+00', null),
       '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-0000000000ff', 'pgTAP: cap'
  from support.grievance where received_at >= now() - interval '1 minute';
set local role anon;
select lives_ok($$select api.submit_grievance('Capped One', '+919876500010', 'other', 'cap test one')$$, 'G. the one row the cap still allows succeeds');
select throws_ok($$select api.submit_grievance('Capped Two', '+919876500011', 'other', 'cap test two')$$, 'P0001', 'rate_limited',
  'G. the next distinct submission over the cap is rate_limited, not silently dropped');
reset role;
select is((select count(*)::int from support.grievance where complainant_contact = '+919876500011'), 0,
          'G. a rate-limited call creates no row');
delete from platform.config_value where key = 'support.grievance.max_per_minute';
-- 2. same-contact dedupe window
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('support.grievance.dedupe_seconds', 'global', '600'::jsonb, 'int', tstzrange('2026-01-01+00', null),
        '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-0000000000ff', 'pgTAP: dedupe window');
set local role anon;
select lives_ok($$select api.submit_grievance('Dedupe One', '+919876500020', 'other', 'dedupe test one')$$, 'G. the first submission from this contact succeeds');
select throws_ok($$select api.submit_grievance('Dedupe Two', '+919876500020', 'other', 'a second, different complaint')$$, 'P0001', 'rate_limited',
  'G. the same contact again inside the dedupe window is rate_limited even with a different message');
reset role;
select is((select count(*)::int from support.grievance where complainant_contact = '+919876500020'), 1,
          'G. the deduped call created no second row');
delete from platform.config_value where key = 'support.grievance.dedupe_seconds';

-- ============================================================================
-- H. Grievance officer contact: placeholder until a config row is approved (DESIGN.md 6.2)
-- ============================================================================
select is(api.grievance_officer_contact(), '{"name":null,"contact":null}'::jsonb, 'H. no approved row: both fields are null, nothing invented');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('support.grievance_officer.name', 'global', '"Unapproved Name"'::jsonb, 'text', tstzrange('2026-01-01+00', null),
        '00000000-0000-7000-8000-000000000001', 'pgTAP: unapproved, must be ignored');
select is(api.grievance_officer_contact() -> 'name', 'null'::jsonb, 'H. an unapproved row is ignored (two-person rule)');
delete from platform.config_value where key = 'support.grievance_officer.name';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('support.grievance_officer.name', 'global', '"Test Officer"'::jsonb, 'text', tstzrange('2026-01-01+00', null),
        '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-0000000000ff', 'pgTAP: approved'),
       ('support.grievance_officer.contact', 'global', '"grievance@korza.test"'::jsonb, 'text', tstzrange('2026-01-01+00', null),
        '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-0000000000ff', 'pgTAP: approved');
select is(api.grievance_officer_contact(), '{"name":"Test Officer","contact":"grievance@korza.test"}'::jsonb, 'H. an approved row is served');
delete from platform.config_value where key in ('support.grievance_officer.name', 'support.grievance_officer.contact');

select * from finish();
rollback;
