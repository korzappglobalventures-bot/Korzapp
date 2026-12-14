-- pgTAP: finance follow-ups (migration 0080, DBSCHEMA C-83): bank change after approval, payout proof path in the queue, financial audit history.
-- Ids are hex uuids prefixed 80. S1 owner o1 (and a delivery agent d1), S2 owner o2; maker a1, checker a2, super admin a3. Fixtures roll back.
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api', f.n::name, f.a::name[], 'api.' || f.n || ' exists')
  from (values ('seller_change_bank_account', array['text','text','text','text','text','text','uuid']), ('admin_finance_audit', array['uuid','date','date','text','integer','jsonb']),
               ('seller_finance_activity', array['integer','jsonb','uuid'])) as f(n, a);
select is(has_function_privilege(v.r, 'api.seller_change_bank_account(text,text,text,text,text,text,uuid)', 'EXECUTE'), v.e, v.r || ' EXECUTE change_bank = ' || v.e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select is(has_function_privilege('authenticated', 'parties.finance_audit_rows(uuid,date,date,text,integer,jsonb,boolean)', 'EXECUTE'), false, 'the audit reader is not callable by clients');

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('56800000-0000-7000-8000-000000000001', '0a800000-0000-7000-8000-000000000001', 'Bank One', 'Bank One Pvt Ltd', 'bank-s1', 'A', '08AAAAA8001A1Z5', '08', 'approved', 'enabled', now(), '0a800000-0000-7000-8000-0000000000a9'),
  ('56800000-0000-7000-8000-000000000002', '0a800000-0000-7000-8000-000000000002', 'Bank Two', 'Bank Two Pvt Ltd', 'bank-s2', 'A', '08AAAAA8002A1Z5', '08', 'approved', 'enabled', now(), '0a800000-0000-7000-8000-0000000000a9');
insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, status, is_primary, verified_at) values
  ('ba800000-0000-7000-8000-000000000001', '56800000-0000-7000-8000-000000000001', 'Bank One Pvt Ltd', 'HDFC0001234', '\x00'::bytea, '4321', 'verified', true, now());
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a800000-0000-7000-8000-000000000001', '56800000-0000-7000-8000-000000000001', 'seller_owner'), ('0a800000-0000-7000-8000-000000000002', '56800000-0000-7000-8000-000000000002', 'seller_owner'),
               ('0a800000-0000-7000-8000-0000000000d1', '56800000-0000-7000-8000-000000000001', 'seller_delivery_agent')) as u(uid, sid, code)
  join identity.role r on r.code = u.code;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a800000-0000-7000-8000-0000000000a1', 'finance_maker'), ('0a800000-0000-7000-8000-0000000000a2', 'finance_checker'), ('0a800000-0000-7000-8000-0000000000a3', 'super_admin')) as u(uid, code)
  join identity.role r on r.code = u.code;
-- S1 is owed 100000 paise: D pa_escrow_clearing / C seller_payable
select ledger.ensure_seller_accounts('56800000-0000-7000-8000-000000000001');
select ledger.post_entry('pgt-bank-credit-1', 'sale', 'posted', now(), 'seller', '56800000-0000-7000-8000-000000000001',
  '[{"account":"pa_escrow_clearing","d":100000},{"account":"seller_payable","owner_id":"56800000-0000-7000-8000-000000000001","c":100000}]'::jsonb, '0a800000-0000-7000-8000-0000000000a9');

-- ---------- A. bank change ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a800000-0000-7000-8000-0000000000d1","role":"authenticated"}', true);
select throws_ok($$select api.seller_change_bank_account('New Holder', 'ICIC0004321', 'QUJDRA==', '9876', 'dev-1', 'k-bank-chg-d1')$$, 'P0001', 'forbidden', 'a delivery agent cannot change the bank account');
select set_config('request.jwt.claims', '{"sub":"0a800000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.seller_change_bank_account('New Holder', 'ICIC0004321', 'QUJDRA==', '9876', 'dev-1', 'k-bank-chg-o2', '56800000-0000-7000-8000-000000000001')$$, 'P0001', 'invalid_input', 'another seller''s owner cannot');
select set_config('request.jwt.claims', '{"sub":"0a800000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.seller_change_bank_account('N', 'ICIC0004321', 'QUJDRA==', '9876', 'dev-1', 'k-bank-chg-1')$$, 'P0001', 'invalid_input', 'a holder name needs 2 characters');
select throws_ok($$select api.seller_change_bank_account('New Holder', 'BAD', 'QUJDRA==', '9876', 'dev-1', 'k-bank-chg-2')$$, 'P0001', 'invalid_input', 'a bad IFSC');
select throws_ok($$select api.seller_change_bank_account('New Holder', 'ICIC0004321', 'not base64!', '9876', 'dev-1', 'k-bank-chg-3')$$, 'P0001', 'invalid_input', 'ciphertext must be base64');
select throws_ok($$select api.seller_change_bank_account('New Holder', 'ICIC0004321', 'QUJDRA==', '98', 'dev-1', 'k-bank-chg-4')$$, 'P0001', 'invalid_input', 'last four digits');
select set_config('t.b1', api.seller_change_bank_account('New Holder', 'icic0004321', 'QUJDRA==', '9876', 'dev-1', 'k-bank-chg-5') ->> 'id', true);
select ok(current_setting('t.b1') ~ '^[0-9a-f-]{36}$', 'a change request is created');
select is(api.seller_change_bank_account('New Holder', 'icic0004321', 'QUJDRA==', '9876', 'dev-1', 'k-bank-chg-5') ->> 'id', current_setting('t.b1'), 'the same key replays');
select is(api.seller_finance_summary() -> 'bank' ->> 'last4', '4321', 'the verified account stays in force');
select is(api.seller_finance_summary() -> 'bank_pending' ->> 'last4', '9876', 'the new one is shown as waiting');
select is(api.seller_finance_summary() -> 'bank_pending' ->> 'status', 'pending', 'pending, not trusted');
select throws_ok($$select api.seller_request_settlement(1000, 'k-req-bankpend-1')$$, 'P0001', 'bank_change_pending', 'no payout request while a change waits');
reset role;
select is((select is_primary from parties.seller_bank_account where id = current_setting('t.b1')::uuid), false, 'the new row is not primary');
select is((select ifsc from parties.seller_bank_account where id = current_setting('t.b1')::uuid), 'ICIC0004321', 'the IFSC is stored upper case');
select is((select count(*)::int from audit.audit_log where action = 'finance.bank_account.change_requested' and target_id = current_setting('t.b1')), 1, 'one audit row');
select is((select (after::text ~ '9876') and not (after::text ~ 'QUJD') from audit.audit_log where action = 'finance.bank_account.change_requested' and target_id = current_setting('t.b1')), true, 'it holds the last four digits and no ciphertext');
-- a newer change replaces the older pending one
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a800000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select set_config('t.b2', api.seller_change_bank_account('Newer Holder', 'SBIN0001234', 'QUJDREVG', '1111', 'dev-1', 'k-bank-chg-6') ->> 'id', true);
reset role;
select is((select status from parties.seller_bank_account where id = current_setting('t.b1')::uuid), 'retired', 'the older pending change is retired');
-- finance verifies the newer one: the old verified account is retired
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a800000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_verify_bank_account(current_setting('t.b2')::uuid, 'verify', null) ->> 'status', 'verified', 'a finance maker verifies it');
reset role;
select is((select status from parties.seller_bank_account where id = 'ba800000-0000-7000-8000-000000000001'), 'retired', 'the old verified account is retired');
select is((select is_primary from parties.seller_bank_account where id = current_setting('t.b2')::uuid), true, 'the new one is primary');
-- with a request open, no change
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a800000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select set_config('t.r1', api.seller_request_settlement(1000, 'k-req-after-chg-1') ->> 'id', true);
select throws_ok($$select api.seller_change_bank_account('Third Holder', 'HDFC0009999', 'QUJDREVG', '2222', 'dev-1', 'k-bank-chg-7')$$, 'P0001', 'request_open', 'no change while a payout request is open');
-- a pending change blocks the checker's approval, and the queue says so
reset role;
insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, status, is_primary)
values ('ba800000-0000-7000-8000-0000000000b9', '56800000-0000-7000-8000-000000000001', 'Late Change', 'HDFC0009999', '\x00'::bytea, '2222', 'pending', false);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a800000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select is((api.admin_settlement_queue('pending') -> 'items' -> 0 ->> 'bank_change_pending')::boolean, true, 'the queue flags a pending bank change');
select throws_ok(format($$select api.admin_settlement_decide(%L, 'approve', null, 1)$$, current_setting('t.r1')), 'P0001', 'bank_change_pending', 'the checker cannot approve while a change is pending');
reset role;
delete from parties.seller_bank_account where id = 'ba800000-0000-7000-8000-0000000000b9';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a800000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select is((api.admin_settlement_queue('pending') -> 'items' -> 0 ->> 'bank_change_pending')::boolean, false, 'the flag clears');
select is(api.admin_settlement_decide(current_setting('t.r1')::uuid, 'approve', null, 1) ->> 'status', 'approved', 'and the approval goes through');
reset role;
-- the queue carries the proof path of a recorded payout
insert into ledger.payout (id, request_id, seller_id, amount_paise, method, utr, transfer_date, proof_path, bank_account_id, recorded_by, approved_by, journal_key)
values ('f0800000-0000-7000-8000-000000000001', current_setting('t.r1')::uuid, '56800000-0000-7000-8000-000000000001', 1000, 'neft', 'UTR800000001', current_date,
        'payouts/' || current_setting('t.r1') || '/b0800000-0000-7000-8000-000000000001.pdf', current_setting('t.b2')::uuid, '0a800000-0000-7000-8000-0000000000a1', '0a800000-0000-7000-8000-0000000000a2', 'x');
update ledger.settlement_request set status = 'completed' where id = current_setting('t.r1')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a800000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_settlement_queue('completed') -> 'items' -> 0 -> 'payout' ->> 'proof_path', 'payouts/' || current_setting('t.r1') || '/b0800000-0000-7000-8000-000000000001.pdf', 'the queue returns the proof path');

-- ---------- B. audit history ----------
select set_config('request.jwt.claims', '{"sub":"0a800000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select ok(jsonb_array_length(api.admin_finance_audit() -> 'items') >= 3, 'the super admin sees the finance audit rows');
select ok((select bool_and(i ->> 'action' like 'finance.%') from jsonb_array_elements(api.admin_finance_audit(null, null, null, null, 50) -> 'items') i), 'only finance actions');
select ok((select count(*) from jsonb_array_elements(api.admin_finance_audit('56800000-0000-7000-8000-000000000001', null, null, null, 50) -> 'items') i where i ->> 'action' = 'finance.bank_account.change_requested') = 2, 'both bank change requests are found through their seller');
select is(jsonb_array_length(api.admin_finance_audit('56800000-0000-7000-8000-000000000002', null, null, null, 50) -> 'items'), 0, 'a seller with no actions has no rows');
select is(jsonb_array_length(api.admin_finance_audit(null, null, null, 'finance.bank_account.change_requested', 50) -> 'items'), 2, 'the action filter');
select ok((select bool_and(not (i -> 'detail' ? 'account_enc')) from jsonb_array_elements(api.admin_finance_audit(null, null, null, null, 50) -> 'items') i), 'details are a whitelist: no ciphertext');
select is(jsonb_array_length(api.admin_finance_audit(null, current_date + 1, current_date + 2, null, 50) -> 'items'), 0, 'a future window is empty');
select throws_ok($$select api.admin_finance_audit(null, current_date, current_date - 1)$$, 'P0001', 'invalid_input', 'from after to');
select throws_ok($$select api.admin_finance_audit(null, current_date - 400, current_date)$$, 'P0001', 'invalid_input', 'more than a year');
select throws_ok($$select api.admin_finance_audit(null, null, null, 'ledger.anything')$$, 'P0001', 'invalid_input', 'only finance actions can be asked for');
select set_config('t.p1', (api.admin_finance_audit(null, null, null, null, 1) -> 'items' -> 0 ->> 'id'), true);
select is(jsonb_array_length(api.admin_finance_audit(null, null, null, null, 1) -> 'items'), 1, 'a page of one');
select ok(api.admin_finance_audit(null, null, null, null, 1) ->> 'next' is not null, 'with a next cursor');
select isnt((api.admin_finance_audit(null, null, null, null, 1, api.admin_finance_audit(null, null, null, null, 1) -> 'next') -> 'items' -> 0 ->> 'id'), current_setting('t.p1'), 'the next page starts after the first row');
select set_config('request.jwt.claims', '{"sub":"0a800000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.admin_finance_audit()$$, 'P0001', 'forbidden', 'a seller cannot read the staff audit');
select ok(jsonb_array_length(api.seller_finance_activity() -> 'items') >= 2, 'the owner sees their own finance activity');
select ok((select bool_and(i ->> 'seller_id' = '56800000-0000-7000-8000-000000000001' and (i -> 'actor') = 'null'::jsonb and (i -> 'reason') = 'null'::jsonb) from jsonb_array_elements(api.seller_finance_activity(50) -> 'items') i), 'only their own rows, with no actor id and no staff reason');
select set_config('request.jwt.claims', '{"sub":"0a800000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is(jsonb_array_length(api.seller_finance_activity(50) -> 'items'), 0, 'another seller sees none of it');
select set_config('request.jwt.claims', '{"sub":"0a800000-0000-7000-8000-0000000000d1","role":"authenticated"}', true);
select throws_ok($$select api.seller_finance_activity()$$, 'P0001', 'forbidden', 'a delivery agent cannot read it');
reset role;

select * from finish();
rollback;
