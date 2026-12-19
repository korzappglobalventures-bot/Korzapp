-- pgTAP: dev flash payout (migration 0214, DBSCHEMA C-214). Dev-marker gate, the seller one-click payout, the admin one-click settle,
-- the real request checks still applying, the ledger entry and the payout row, replay, authorisation and privileges. Fixtures roll back.
-- Ids are hex uuids prefixed 74. Seller S1 (owner o1, verified bank, payable 100000), seller S2 (owner o2, no bank), finance staff a1, customer-less.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure and privileges ----------
select is(has_function_privilege(v.r, 'api.dev_flash_payout(bigint,text,uuid)', 'EXECUTE'), v.e, v.r || ' EXECUTE dev_flash_payout = ' || v.e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select is(has_function_privilege(v.r, 'api.dev_flash_settle_request(uuid)', 'EXECUTE'), v.e, v.r || ' EXECUTE dev_flash_settle_request = ' || v.e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select is(has_function_privilege(v.r, 'api.dev_flash_enabled()', 'EXECUTE'), v.e, v.r || ' EXECUTE dev_flash_enabled = ' || v.e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select is(has_function_privilege(v.r, 'parties.dev_flash_settle(uuid,uuid)', 'EXECUTE'), false, v.r || ' cannot call the internal settle')
  from (values ('anon'), ('authenticated'), ('service_role')) as v(r);
select is(has_function_privilege('authenticated', 'parties.dev_marker_present()', 'EXECUTE'), false, 'the marker helper is internal');

-- ---------- fixtures ----------
create temp table res (tag text primary key, r jsonb);
grant all on res to anon, authenticated;
delete from platform.config_value where key = 'env.name';   -- start with NO dev marker (hosted dev already holds one; a fresh database has none)
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('56740000-0000-7000-8000-000000000001', '0a740000-0000-7000-8000-000000000001', 'Flash One', 'Flash One Pvt Ltd', 'flash-s1', 'A', '08AAAAA7401A1Z5', '08', 'approved', 'enabled', now(), '0a740000-0000-7000-8000-0000000000a9'),
  ('56740000-0000-7000-8000-000000000002', '0a740000-0000-7000-8000-000000000002', 'Flash Two', 'Flash Two Pvt Ltd', 'flash-s2', 'A', '08AAAAA7402A1Z5', '08', 'approved', 'enabled', now(), '0a740000-0000-7000-8000-0000000000a9');
insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, status, is_primary, verified_at) values
  ('ba740000-0000-7000-8000-000000000001', '56740000-0000-7000-8000-000000000001', 'Flash One Pvt Ltd', 'HDFC0001234', '\x00'::bytea, '4321', 'verified', true, now());
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a740000-0000-7000-8000-000000000001', '56740000-0000-7000-8000-000000000001'), ('0a740000-0000-7000-8000-000000000002', '56740000-0000-7000-8000-000000000002')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), '0a740000-0000-7000-8000-0000000000a1'::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role r where r.code = 'finance_maker';
select ledger.ensure_seller_accounts('56740000-0000-7000-8000-000000000001');
select ledger.ensure_seller_accounts('56740000-0000-7000-8000-000000000002');
-- S1 is owed 100000 (a direct balanced entry stands in for a delivered prepaid order; the posting itself is covered by ledger/002)
select ledger.post_entry('t74:credit:s1', 'adjustment', 'posted', now(), 'pgtap', 't74:credit:s1',
  jsonb_build_array(jsonb_build_object('account', 'pa_escrow_clearing', 'd', 100000),
                    jsonb_build_object('account', 'seller_payable', 'owner_id', '56740000-0000-7000-8000-000000000001', 'c', 100000)),
  '00000000-0000-7000-8000-000000000001');

-- ---------- A. no dev marker: everything refuses ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a740000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.dev_flash_enabled(), false, 'A1. without the dev marker the feature reports itself off');
select throws_ok($$select api.dev_flash_payout(50000, 'k-flash-a-0001')$$, 'P0001', 'dev_only', 'A2. a seller cannot flash a payout without the marker');
select set_config('request.jwt.claims', '{"sub":"0a740000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.dev_flash_settle_request('00000000-0000-7000-8000-0000000000ff')$$, 'P0001', 'dev_only', 'A3. nor can finance staff settle without the marker');
reset role;
select is((select count(*)::int from ledger.payout where seller_id = '56740000-0000-7000-8000-000000000001'), 0, 'A4. nothing was paid');

-- ---------- B. with the marker: the seller flash payout ----------
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a740000-0000-7000-8000-0000000000a2', 'test dev marker');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a740000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.dev_flash_enabled(), true, 'B1. with the marker the feature is on');
insert into res select 'f1', api.dev_flash_payout(60000, 'k-flash-b-0001');
select is(res.r ->> 'status', 'completed', 'B2. the payout is completed at once') from res where tag = 'f1';
reset role;
select is((select count(*)::int from ledger.payout where seller_id = '56740000-0000-7000-8000-000000000001' and amount_paise = 60000), 1, 'B4. one payout row of 60000');
select is((select method from ledger.payout where request_id = (select (r ->> 'id')::uuid from res where tag = 'f1')), 'imps', 'B5. method imps');
select ok((select utr ~ '^FLASH[A-F0-9]{10}$' from ledger.payout where request_id = (select (r ->> 'id')::uuid from res where tag = 'f1')), 'B6. the reference is FLASH plus ten characters');
select is((select status from ledger.settlement_request where id = (select (r ->> 'id')::uuid from res where tag = 'f1')), 'completed', 'B7. the request is completed');
select is(ledger.seller_balance('56740000-0000-7000-8000-000000000001', 'seller_payable'), 40000::bigint, 'B8. the payable fell by the payout (100000 - 60000)');
select is((select count(*)::int from ledger.journal_key where idempotency_key = 'payout:' || (select r ->> 'id' from res where tag = 'f1')), 1, 'B9. one journal entry under the real key payout:{request}');
select is((select actor_role from audit.audit_log where action = 'finance.payout.dev_flash' order by id desc limit 1), 'dev_flash', 'B10. the audit row says dev_flash');
select is((select count(*)::int from platform.outbox_event where event_type = 'settlement.completed' and payload ->> 'request_id' = (select r ->> 'id' from res where tag = 'f1')), 1, 'B11. the settlement.completed event was written');

-- ---------- C. the real request checks still apply ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a740000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.dev_flash_payout(50000, 'k-flash-c-0001')$$, 'P0001', 'exceeds_available', 'C1. more than what is left is refused');
select throws_ok($$select api.dev_flash_payout(0, 'k-flash-c-0002')$$, 'P0001', 'invalid_input', 'C2. a zero amount is refused');
select set_config('request.jwt.claims', '{"sub":"0a740000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.dev_flash_payout(100, 'k-flash-c-0003')$$, 'P0001', 'bank_not_verified', 'C3. a shop with no verified bank is refused');
select set_config('request.jwt.claims', '{"sub":"0a740000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.dev_flash_payout(100, 'k-flash-c-0004')$$, 'P0001', 'not_found', 'C4. someone who is not a shop member is refused');
reset role;

-- ---------- D. finance staff settle an open request at once ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a740000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'r2', api.seller_request_settlement(30000, 'k-flash-d-0001');                      -- a normal request, left pending
select is(res.r ->> 'status', 'pending', 'D1. a normal request starts pending') from res where tag = 'r2';
select set_config('request.jwt.claims', '{"sub":"0a740000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.dev_flash_settle_request((select (r ->> 'id')::uuid from res where tag = 'r2'))$$, 'P0001', 'forbidden', 'D2. a shop owner cannot settle through the admin function');
select set_config('request.jwt.claims', '{"sub":"0a740000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
insert into res select 'f2', api.dev_flash_settle_request((select (r ->> 'id')::uuid from res where tag = 'r2'));
select is(res.r ->> 'status', 'completed', 'D3. finance completes it at once') from res where tag = 'f2';
select is((api.dev_flash_settle_request((select (r ->> 'id')::uuid from res where tag = 'r2')) ->> 'replayed')::boolean, true, 'D4. pressing it again is a replay, not a second payout');
select throws_ok($$select api.dev_flash_settle_request('00000000-0000-7000-8000-0000000000ff')$$, 'P0001', 'not_found', 'D5. an unknown request is not_found');
reset role;
select is((select count(*)::int from ledger.payout where request_id = (select (r ->> 'id')::uuid from res where tag = 'r2')), 1, 'D6. exactly one payout for the request');
select is(ledger.seller_balance('56740000-0000-7000-8000-000000000001', 'seller_payable'), 10000::bigint, 'D7. payable now 100000 - 60000 - 30000');
select is((select approved_by from ledger.payout where request_id = (select (r ->> 'id')::uuid from res where tag = 'r2')), '00000000-0000-0000-0000-00000000f1a5'::uuid, 'D8. the approver is the fixed test id');
select ok((select recorded_by <> approved_by from ledger.payout where request_id = (select (r ->> 'id')::uuid from res where tag = 'r2')), 'D9. maker and approver still differ (the table check holds)');

-- ---------- E. a request the real checker already approved keeps that checker ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a740000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'r3', api.seller_request_settlement(5000, 'k-flash-e-0001');
reset role;
update ledger.settlement_request set status = 'approved', reviewed_by = '0a740000-0000-7000-8000-0000000000a3', reviewed_at = now()
 where id = (select (r ->> 'id')::uuid from res where tag = 'r3');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a740000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select is(api.dev_flash_settle_request((select (r ->> 'id')::uuid from res where tag = 'r3')) ->> 'status', 'completed', 'E1. an approved request is completed too');
reset role;
select is((select approved_by from ledger.payout where request_id = (select (r ->> 'id')::uuid from res where tag = 'r3')), '0a740000-0000-7000-8000-0000000000a3'::uuid, 'E2. the real checker stays the approver');

-- ---------- F. a closed request cannot be flashed ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a740000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'r4', api.seller_request_settlement(1000, 'k-flash-f-0001');
select api.seller_cancel_settlement((select (r ->> 'id')::uuid from res where tag = 'r4')) is not null as cancelled;
select set_config('request.jwt.claims', '{"sub":"0a740000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.dev_flash_settle_request((select (r ->> 'id')::uuid from res where tag = 'r4'))$$, 'P0001', 'invalid_state', 'F1. a cancelled request is invalid_state');
reset role;

select * from finish();
rollback;
