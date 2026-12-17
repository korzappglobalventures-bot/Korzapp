begin;
set local search_path to extensions, public;
select no_plan();

create temp table res (tag text primary key, r jsonb);
grant all on res to anon, authenticated, r_worker, service_role;

-- ============================================================================
-- A. Fixtures
-- ============================================================================
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('5f000000-0000-7000-8000-000000000001', '0c6f0000-0000-7000-8000-0000000000a1', 'Rz One', 'Rz One Pvt Ltd', 'rzp-s1', 'A', '08AAAAA0061A1Z5', '08', 'approved', 'enabled', now(), '0c6f0000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('6f000000-0000-7000-8000-000000000001', '5f000000-0000-7000-8000-000000000001', 'W1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('5f000000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('7f000000-0000-7000-8000-000000000001', 'rzp-cat', 'Rz Category', 'rzp-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('df000000-0000-7000-8000-000000000001', '5f000000-0000-7000-8000-000000000001', '7f000000-0000-7000-8000-000000000001', 'Rz vase', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('af000000-0000-7000-8000-000000000001', 'df000000-0000-7000-8000-000000000001', 'RZP', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('ef000000-0000-7000-8000-000000000001', 'df000000-0000-7000-8000-000000000001', '5f000000-0000-7000-8000-000000000001', 'rzp-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('af000000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0c6f0000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('af000000-0000-7000-8000-000000000001', '6f000000-0000-7000-8000-000000000001', '5f000000-0000-7000-8000-000000000001', 100, '0c6f0000-0000-7000-8000-0000000000a2');

insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('adf' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, ('c6f' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid,
       'U' || n || ' Home', '+91999962000' || n, n || ' Main Road', 'Jaipur', '08', '302001'
  from generate_series(1, 3) n;
insert into cart.cart (id, user_id, pincode)
select ('caf' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, ('c6f' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, '302001'
  from generate_series(1, 3) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cbf00000-0000-7000-8000-00000000000' || n)::uuid, ('caf' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid,
       'af000000-0000-7000-8000-000000000001', '5f000000-0000-7000-8000-000000000001', 1, '{}', 50000
  from generate_series(1, 3) n;

-- pgTAP: Razorpay slice S8 cutover rehearsal (migration 0203, DBSCHEMA C-203, docs/runbooks/razorpay-cutover.md). The readiness function against fixtures in every combination that matters, plus the rollback rehearsal in SQL.

-- the cutover rehearsal adds: two finance staff, a customer who is not staff, and helpers
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('f2030000-0000-7000-8000-0000000000a1', 'finance_maker')) as u(uid, code)
  join identity.role r on r.code = u.code;

create function pg_temp.cfg(p_key text, p_value jsonb) returns void language sql as $$
  insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
  values (p_key, 'global', p_value, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP')
$$;
create function pg_temp.as_finance() returns void language sql as $$
  select set_config('request.jwt.claims', '{"sub":"f2030000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true)
$$;
-- run the readiness function, return "state|reason" of one gate
create function pg_temp.gate(p_gate text) returns text language sql as $$
  select e ->> 'state' || '|' || (e ->> 'reason') from jsonb_array_elements(api.admin_payments_go_live_checks() -> 'gates') e where e ->> 'key' = p_gate
$$;
-- run some SQL in a sub-transaction that is always rolled back, and answer "state|reason" of one gate as it was INSIDE
create function pg_temp.probe(p_sql text, p_gate text) returns text language plpgsql as $$
declare r text;
begin
  begin
    execute p_sql;
    r := pg_temp.gate(p_gate);
    raise exception 'undo' using errcode = 'P0099';
  exception when sqlstate 'P0099' then null;
  end;
  return r;
end $$;
create function pg_temp.state(p text) returns text language sql as $$ select split_part(p, '|', 1) $$;
select pg_temp.as_finance();

-- the ground state of a clean test database: no dev marker, none of the rows the cutover creates
delete from platform.config_value where key in ('env.name', 'payments.model', 'payments.pa_provider', 'payments.release.enabled', 'returns.window_days.default',
  'payments.refund.speed', 'payments.hold_alert_days', 'payments.transfer.min_paise', 'tax.tcs_bps', 'tax.tds_bps', 'tax.gst_on_commission_bps', 'payments.recon.stale_hours');
update platform.feature_flag set enabled = false where key in ('prepaid.disabled', 'checkout.disabled', 'cod.disabled', 'payments.release.disabled', 'coupons.disabled');

-- ============================================================================
-- A. who may read
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select api.admin_payments_go_live_checks()$$, 'P0001', 'not_authenticated', 'A. no user, no read');
select set_config('request.jwt.claims', '{"sub":"c6f00001-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_payments_go_live_checks()$$, 'P0001', 'forbidden', 'A. a customer is refused');
select set_config('request.jwt.claims', '{"sub":"f2030000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select api.admin_payments_go_live_checks()$$, 'P0001', 'forbidden', 'A. finance staff without an AAL2 token is refused');
select set_config('request.jwt.claims', '{"sub":"f2030000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select lives_ok($$select api.admin_payments_go_live_checks()$$, 'A. finance staff with AAL2 may read');
reset role;
select is((select has_function_privilege('anon', 'api.admin_payments_go_live_checks()', 'execute')), false, 'A. anon cannot execute it');
select is((select p.provolatile::text from pg_proc p where p.oid = 'api.admin_payments_go_live_checks()'::regprocedure), 's', 'A. it is declared stable (read only)');

-- ============================================================================
-- B. nothing configured: fail on the right gates, nothing leaks
-- ============================================================================
select pg_temp.as_finance();
create temp table r0 as select api.admin_payments_go_live_checks() as j;
select is((select count(*)::int from jsonb_array_elements((select j -> 'gates' from r0))), 28, 'B. fixed number of gates');
select is((select string_agg(e ->> 'key', ',' order by e ->> 'key') from jsonb_array_elements((select j -> 'gates' from r0)) e),
  'alerts_and_runbooks,card_upi_by_hand,disputes,held_unmatched,hold_transfer_config,kill_switches,kms_ready,kyc_decrypt_bursts,linked_accounts,live_payment,live_refund,live_transfer,mock_closed,mock_flag_env,model_row,paper_answers,payout_modes,platform_invariant,provider_actions,provider_row,recon_breaks,recon_clean_days,recon_fresh,release_config,rollback_rehearsed,secrets_present,tax_rows,webhook_registered',
  'B. the gate keys are fixed');
select is((select string_agg(distinct e ->> 'state', ',' order by e ->> 'state') from jsonb_array_elements((select j -> 'gates' from r0)) e), 'fail,not_checkable,pass', 'B. only the three states appear');
select is((select string_agg(k, ',' order by k) from (select distinct jsonb_object_keys(e) k from jsonb_array_elements((select j -> 'gates' from r0)) e) s), 'key,reason,state,step', 'B. each gate has exactly key, reason, state, step');
select is((select (j -> 'summary' ->> 'pass') || '/' || (j -> 'summary' ->> 'fail') || '/' || (j -> 'summary' ->> 'not_checkable') from r0), '10/10/8', 'B. summary counts add up (10 pass, 10 fail, 8 not checkable)');
select is((select string_agg(e ->> 'key', ',' order by e ->> 'key') from jsonb_array_elements((select j -> 'gates' from r0)) e where e ->> 'state' = 'fail'),
  'live_payment,live_refund,live_transfer,mock_closed,model_row,provider_row,recon_clean_days,recon_fresh,release_config,tax_rows',
  'B. the failing gates on an empty database are exactly these ten');
select is((select count(*)::int from jsonb_array_elements((select j -> 'gates' from r0)) e where e ->> 'state' = 'fail' and e ->> 'key' in
  ('model_row', 'provider_row', 'tax_rows', 'release_config', 'mock_closed', 'recon_fresh', 'recon_clean_days', 'live_payment', 'live_refund', 'live_transfer')), 10,
  'B. each of these ten gates fails on an empty database');
select is(pg_temp.state((select e ->> 'state' || '|' from jsonb_array_elements((select j -> 'gates' from r0)) e where e ->> 'key' = 'kill_switches')), 'pass', 'B. the five seeded switches are all off');
select is(pg_temp.state((select e ->> 'state' || '|' from jsonb_array_elements((select j -> 'gates' from r0)) e where e ->> 'key' = 'secrets_present')), 'not_checkable', 'B. environment facts are not checkable');
select is((select count(*)::int from r0 where j::text ~* '(rzp_(test|live)_[A-Za-z0-9]|acc_[A-Za-z0-9]{6}|pay_[A-Za-z0-9]{6}|[0-9]{9,})'), 0, 'B. no key, account, payment id or long number appears in the output');
select ok((select (j ->> 'generated_at') is not null from r0), 'B. it says when it was produced');

-- ============================================================================
-- C. the mock latch (rollback rehearsal: switching back to mock is impossible once a model row exists)
-- ============================================================================
insert into payments.payment_intent (id, order_id, method, amount_paise, status, pa_provider, pa_order_id, expires_at, idempotency_key)
values ('e2030001-0000-7000-8000-000000000001', '0a203001-0000-7000-8000-000000000001', 'prepaid', 100, 'created', 'mock', 'mock_order_c1', now() + interval '1 day', 'pi:cut-1');
select pass('C. before any model row a mock intent can be written (the dev and CI behaviour is unchanged)');
select pg_temp.cfg('payments.model', '"route"'::jsonb);
select throws_ok($$insert into payments.payment_intent (id, order_id, method, amount_paise, status, pa_provider, pa_order_id, expires_at, idempotency_key)
  values ('e2030002-0000-7000-8000-000000000001', '0a203002-0000-7000-8000-000000000001', 'prepaid', 100, 'created', 'mock', 'mock_order_c2', now() + interval '1 day', 'pi:cut-2')$$,
  'P0001', 'mock_provider_dev_only', 'C. with a model row and no dev marker a mock intent is refused');
insert into payments.payment_intent (id, order_id, method, amount_paise, status, pa_provider, pa_order_id, expires_at, idempotency_key)
values ('e2030003-0000-7000-8000-000000000001', '0a203003-0000-7000-8000-000000000001', 'prepaid', 100, 'created', 'razorpay', 'order_CUT000000003', now() + interval '1 day', 'pi:cut-3');
select pass('C. a razorpay intent is still accepted');
select throws_ok($$update payments.payment_intent set pa_provider = 'mock' where id = 'e2030003-0000-7000-8000-000000000001'$$, 'P0001', 'mock_provider_dev_only', 'C. a razorpay intent cannot be switched to mock');
-- the model row superseded (valid range closed) keeps the latch shut
delete from platform.config_value where key = 'payments.model';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('payments.model', 'global', '"route"'::jsonb, 'text', tstzrange('2026-01-01+00', '2026-01-02+00'), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP lapsed');
select throws_ok($$insert into payments.payment_intent (id, order_id, method, amount_paise, status, pa_provider, pa_order_id, expires_at, idempotency_key)
  values ('e2030004-0000-7000-8000-000000000001', '0a203004-0000-7000-8000-000000000001', 'prepaid', 100, 'created', 'mock', 'mock_order_c4', now() + interval '1 day', 'pi:cut-4')$$,
  'P0001', 'mock_provider_dev_only', 'C. a lapsed model row does not reopen the mock path');
-- a DRAFT model row (not approved) does not trip the latch
delete from platform.config_value where key = 'payments.model';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('payments.model', 'global', '"route"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', 'pgTAP draft');
insert into payments.payment_intent (id, order_id, method, amount_paise, status, pa_provider, pa_order_id, expires_at, idempotency_key)
values ('e2030005-0000-7000-8000-000000000001', '0a203005-0000-7000-8000-000000000001', 'prepaid', 100, 'created', 'mock', 'mock_order_c5', now() + interval '1 day', 'pi:cut-5');
select pass('C. a draft model row does not trip the latch');
select throws_ok($$insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
  values ('payments.pa_provider', 'global', '"razorpay"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000001', 'same person')$$,
  '23514', null, 'C. one person cannot create and approve a config row (table check)');
delete from platform.config_value where key = 'payments.model';
select pg_temp.cfg('payments.model', '"route"'::jsonb);
-- the dev marker lifts it
select pg_temp.cfg('env.name', '"dev"'::jsonb);
insert into payments.payment_intent (id, order_id, method, amount_paise, status, pa_provider, pa_order_id, expires_at, idempotency_key)
values ('e2030006-0000-7000-8000-000000000001', '0a203006-0000-7000-8000-000000000001', 'prepaid', 100, 'created', 'mock', 'mock_order_c6', now() + interval '1 day', 'pi:cut-6');
select pass('C. with the dev marker present a mock intent is accepted (dev databases keep working)');
select is(pg_temp.state(pg_temp.gate('mock_closed')), 'fail', 'C. the readiness check fails on a database that has the dev marker');
delete from platform.config_value where key = 'env.name';
select is(pg_temp.state(pg_temp.gate('mock_closed')), 'pass', 'C. without the marker, with the model row and the guard, mock_closed passes');

-- through the real checkout path: the provider row lapsed, model row present, no dev marker
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6f00002-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'pp2', api.place_order('k-cut-1', 'prepaid', 'adf00002-0000-7000-8000-000000000001');
select ok((select r ->> 'order_id' from res where tag = 'pp2') is not null, 'C. a prepaid ORDER can still be placed (the guard stops the payment, not the order)');
select throws_ok(format($$select api.create_payment_intent(%L, 'k-cut-pi')$$, (select r ->> 'order_id' from res where tag = 'pp2')),
                 'P0001', 'mock_provider_dev_only', 'C. no provider row in force: the payment intent is NOT created as mock');
reset role;
select is((select count(*)::int from payments.payment_intent where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'pp2')), 0, 'C. and no intent row exists');
select pg_temp.as_finance();

-- ============================================================================
-- D. rollback rehearsal: prepaid.disabled, then the release switch
-- ============================================================================
update platform.feature_flag set enabled = true where key = 'prepaid.disabled';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6f00001-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((select api.checkout_preview() -> 'switches' ->> 'prepaid_open'), 'false', 'D. prepaid.disabled on: checkout says the online option is closed');
select throws_ok($$select api.place_order('k-cut-2', 'prepaid', 'adf00001-0000-7000-8000-000000000001')$$, 'P0001', 'prepaid_disabled', 'D. a prepaid order is refused');
insert into res select 'cod1', api.place_order('k-cut-3', 'cod', 'adf00001-0000-7000-8000-000000000001');
select ok((select r ->> 'order_id' from res where tag = 'cod1') is not null, 'D. a cash on delivery order is accepted on the same cart');
reset role;
select pg_temp.as_finance();
select is(pg_temp.state(pg_temp.gate('kill_switches')), 'fail', 'D. the readiness check names the switch that is on');
select ok(pg_temp.gate('kill_switches') like '%prepaid.disabled%', 'D. and says which one');
update platform.feature_flag set enabled = false where key = 'prepaid.disabled';
select is(pg_temp.state(pg_temp.gate('kill_switches')), 'pass', 'D. back to pass when it is switched off again');
select is(pg_temp.state(pg_temp.probe($$update platform.feature_flag set enabled = true where key = 'payments.release.disabled'$$, 'kill_switches')), 'fail', 'D. each of the five switches counts (release)');
select is(pg_temp.state(pg_temp.probe($$update platform.feature_flag set enabled = true where key = 'checkout.disabled'$$, 'kill_switches')), 'fail', 'D. (checkout)');
select is(pg_temp.state(pg_temp.probe($$update platform.feature_flag set enabled = true where key = 'cod.disabled'$$, 'kill_switches')), 'fail', 'D. (cod)');
select is(pg_temp.state(pg_temp.probe($$update platform.feature_flag set enabled = true where key = 'coupons.disabled'$$, 'kill_switches')), 'fail', 'D. (coupons)');
select is(pg_temp.state(pg_temp.probe($$delete from platform.feature_flag where key = 'coupons.disabled'$$, 'kill_switches')), 'fail', 'D. a missing switch row fails closed');

-- the release kill switch: a held transfer is not released while it is on
insert into payments.payment_intent (id, order_id, method, amount_paise, status, pa_provider, pa_order_id, expires_at, idempotency_key, pa_key_mode)
values ('e2030010-0000-7000-8000-000000000001', '0a203010-0000-7000-8000-000000000001', 'prepaid', 10000, 'captured', 'razorpay', 'order_CUT000000010', now() + interval '1 day', 'pi:cut-10', 'live');
insert into payments.transfer (id, intent_id, order_id, shipment_id, seller_id, destination_account_id, amount_paise, plan_net_paise, state, pa_transfer_id)
values ('d2030010-0000-7000-8000-000000000001', 'e2030010-0000-7000-8000-000000000001', '0a203010-0000-7000-8000-000000000001', '5a203010-0000-7000-8000-000000000001',
        '5f000000-0000-7000-8000-000000000001', 'acc_PGTCUT00000001', 9000, 9000, 'created_on_hold', 'trf_PGTCUT000000001');
select pg_temp.cfg('payments.release.enabled', 'true'::jsonb);
update platform.feature_flag set enabled = true where key = 'payments.release.disabled';
select is(api.transfer_release_begin('d2030010-0000-7000-8000-000000000001') ->> 'reason', 'kill_switch', 'D. release switch on: the release is skipped for the stated reason');
select is(api.transfer_release_candidates(10), '[]'::jsonb, 'D. release switch on: no candidates at all');
update platform.feature_flag set enabled = false where key = 'payments.release.disabled';
select isnt(api.transfer_release_begin('d2030010-0000-7000-8000-000000000001') ->> 'reason', 'kill_switch', 'D. release switch off: the answer is no longer kill_switch');
select is((select state from payments.transfer where id = 'd2030010-0000-7000-8000-000000000001'), 'created_on_hold', 'D. nothing moved: the held transfer is still held');
delete from platform.config_value where key = 'payments.release.enabled';
select is(api.transfer_release_begin('d2030010-0000-7000-8000-000000000001') ->> 'reason', 'release_disabled', 'D. no approved release row: nothing is ever released');

-- ============================================================================
-- E. a fully configured fixture passes every gate the database can check
-- ============================================================================
select pg_temp.cfg('payments.pa_provider', '"razorpay"'::jsonb);
select pg_temp.cfg('payments.release.enabled', 'true'::jsonb);
select pg_temp.cfg('returns.window_days.default', '7'::jsonb);
select pg_temp.cfg('payments.refund.speed', '"normal"'::jsonb);
select pg_temp.cfg('payments.hold_alert_days', '20'::jsonb);
select pg_temp.cfg('payments.transfer.min_paise', '100'::jsonb);
select pg_temp.cfg('tax.tcs_bps', '50'::jsonb);
select pg_temp.cfg('tax.tds_bps', '10'::jsonb);
select pg_temp.cfg('tax.gst_on_commission_bps', '1800'::jsonb);
-- six clean days (2 to 7 days ago, finished three days ago): not yet seven, and stale
insert into payments.recon_run (provider, kind, recon_date, status, finished_at, rows_seen)
select 'razorpay', 'daily', (now() at time zone 'Asia/Kolkata')::date - i, 'completed', now() - interval '3 days', 3 from generate_series(2, 7) i;
select ok(pg_temp.gate('recon_clean_days') like 'fail|6 of the last 7%', 'E. six clean days are not seven');
select is(pg_temp.state(pg_temp.gate('recon_fresh')), 'fail', 'E. the newest run is three days old: stale (36 hour default)');
-- yesterday's run, finished 30 hours ago: seven clean days and fresh
insert into payments.recon_run (provider, kind, recon_date, status, finished_at, rows_seen)
values ('razorpay', 'daily', (now() at time zone 'Asia/Kolkata')::date - 1, 'completed', now() - interval '30 hours', 3);
-- a live capture, a live refund, a settled live transfer, an activated linked account
insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, amount_paise, captured_at)
values ('a2030010-0000-7000-8000-000000000001', 'e2030010-0000-7000-8000-000000000001', 'pay_PGTCUT00000010', 'captured', 10000, now());
insert into payments.refund (id, intent_id, reason, amount_paise, status, pa_refund_id, pa_payment_id, idempotency_key, processed_at)
values ('f2030010-0000-7000-8000-000000000001', 'e2030010-0000-7000-8000-000000000001', 'cancel', 100, 'processed', 'rfnd_PGTCUT00000010', 'pay_PGTCUT00000010', 'rf_cancel_cut10', now());
update payments.transfer set state = 'release_requested' where id = 'd2030010-0000-7000-8000-000000000001';
update payments.transfer set state = 'settled', settled_at = now() where id = 'd2030010-0000-7000-8000-000000000001';
insert into payments.linked_account (seller_id, state, pa_account_id) values ('5f000000-0000-7000-8000-000000000001', 'activated', 'acc_PGTCUT00000001');

create temp table r1 as select api.admin_payments_go_live_checks() as j;
select is((select (j -> 'summary' ->> 'fail') from r1), '0', 'E. nothing fails on a fully configured fixture');
select is((select (j -> 'summary' ->> 'not_checkable') from r1), '8', 'E. eight facts stay with a person (secrets, webhook, mock flag, KMS, paper answers, card and UPI, alerts, rollback)');
select is((select (j -> 'summary' ->> 'pass') from r1), '20', 'E. twenty gates pass');
select is((select string_agg(e ->> 'key', ',' order by e ->> 'key') from jsonb_array_elements((select j -> 'gates' from r1)) e where e ->> 'state' = 'not_checkable'),
  'alerts_and_runbooks,card_upi_by_hand,kms_ready,mock_flag_env,paper_answers,rollback_rehearsed,secrets_present,webhook_registered', 'E. the not-checkable ones are the paper and environment ones');
select is((select count(*)::int from r1 where j::text ~* '(rzp_(test|live)_[A-Za-z0-9]|acc_PGT|pay_PGT|trf_PGT|rfnd_PGT)'), 0, 'E. even with provider ids in the tables, none appears in the output');

-- ============================================================================
-- F. single changes make exactly their gate fail
-- ============================================================================
select is(pg_temp.state(pg_temp.probe($$delete from platform.config_value where key = 'payments.pa_provider'$$, 'provider_row')), 'fail', 'F. provider row gone: fail (the provider in force would be mock)');
select is(pg_temp.state(pg_temp.probe($$delete from platform.config_value where key = 'payments.pa_provider'; select pg_temp.cfg('payments.pa_provider', '"mock"'::jsonb)$$, 'provider_row')), 'fail', 'F. provider row says mock: fail');
select is(pg_temp.state(pg_temp.probe($$delete from platform.config_value where key = 'payments.model'; select pg_temp.cfg('payments.model', '"other"'::jsonb)$$, 'model_row')), 'fail', 'F. unknown model value: fail');
select is(pg_temp.state(pg_temp.probe($$delete from platform.config_value where key = 'payments.model'; insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason) values ('payments.model', 'global', '"route"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', 'draft')$$, 'model_row')), 'fail', 'F. a draft model row: fail');
select is(pg_temp.state(pg_temp.probe($$delete from platform.config_value where key = 'tax.tds_bps'$$, 'tax_rows')), 'fail', 'F. one tax row missing: fail');
select ok(pg_temp.gate('tax_rows') like 'pass%' and pg_temp.probe($$delete from platform.config_value where key = 'tax.tds_bps'$$, 'tax_rows') like '%tax.tds_bps%', 'F. and the reason names the missing row');
select is(pg_temp.state(pg_temp.probe($$delete from platform.config_value where key = 'payments.release.enabled'; select pg_temp.cfg('payments.release.enabled', 'false'::jsonb)$$, 'release_config')), 'fail', 'F. release.enabled false: fail');
select is(pg_temp.state(pg_temp.probe($$delete from platform.config_value where key = 'returns.window_days.default'$$, 'release_config')), 'fail', 'F. no return window row: fail');
select is(pg_temp.state(pg_temp.probe($$delete from platform.config_value where key = 'payments.refund.speed'$$, 'release_config')), 'fail', 'F. no refund speed row: fail');
select is(pg_temp.state(pg_temp.probe($$delete from platform.config_value where key = 'payments.transfer.min_paise'$$, 'hold_transfer_config')), 'fail', 'F. no transfer minimum row on the route model: fail');
select is(pg_temp.state(pg_temp.probe($$insert into payments.recon_break (provider, break_key, type, severity, subject_type, subject_id, suggested_fix) values ('razorpay', 'unknown_payment:pay_PGTX1', 'unknown_payment', 'critical', 'payment', 'pay_PGTX1', 'Look it up.')$$, 'recon_breaks')), 'fail', 'F. an open critical break: fail');
select is(pg_temp.state(pg_temp.probe($$insert into payments.recon_break (provider, break_key, type, severity, subject_type, subject_id, suggested_fix) values ('razorpay', 'amount_mismatch:pay_PGTX2', 'amount_mismatch', 'warning', 'payment', 'pay_PGTX2', 'Look it up.')$$, 'recon_breaks')), 'fail', 'F. an open warning break: fail');
select is(pg_temp.state(pg_temp.probe($$insert into payments.recon_break (provider, break_key, type, severity, subject_type, subject_id, suggested_fix) values ('razorpay', 'adjustment_row:x', 'adjustment_row', 'info', 'adjustment', 'x', 'Read it.')$$, 'recon_breaks')), 'pass', 'F. an open info finding does not fail the gate');
select is(pg_temp.state(pg_temp.probe($$insert into payments.recon_break (provider, break_key, type, severity, subject_type, subject_id, suggested_fix, first_run_id)
  select 'razorpay', 'unknown_payment:pay_PGTX3', 'unknown_payment', 'warning', 'payment', 'pay_PGTX3', 'Look it up.', id from payments.recon_run order by recon_date desc limit 1$$, 'recon_clean_days')),
  'fail', 'F. a break first seen in a day''s run makes that day not clean');
select is(pg_temp.state(pg_temp.probe($$insert into payments.recon_run (provider, kind, recon_date, status, finished_at, rows_seen) values ('razorpay', 'daily', (now() at time zone 'Asia/Kolkata')::date - 20, 'no_data', now(), 0)$$, 'recon_clean_days')), 'pass', 'F. (control) an old no-data run does not disturb the last seven days');
select is(pg_temp.state(pg_temp.probe($$insert into payments.provider_action (key, kind, provider, wire_key, status) values ('rf_cutx', 'rf', 'razorpay', 'rf' || left(encode(sha256(convert_to('rf_cutx', 'UTF8')), 'hex'), 32), 'unknown')$$, 'provider_actions')), 'fail', 'F. a provider call with an unknown outcome: fail');
select is(pg_temp.state(pg_temp.probe($$insert into payments.provider_action (key, kind, provider, wire_key, status, created_at) values ('rf_cuty', 'rf', 'razorpay', 'rf' || left(encode(sha256(convert_to('rf_cuty', 'UTF8')), 'hex'), 32), 'intended', now() - interval '2 hours')$$, 'provider_actions')), 'fail', 'F. an intent older than an hour with no answer: fail');
select is(pg_temp.state(pg_temp.probe($$insert into payments.provider_action (key, kind, provider, wire_key, status) values ('rf_cutz', 'rf', 'razorpay', 'rf' || left(encode(sha256(convert_to('rf_cutz', 'UTF8')), 'hex'), 32), 'done')$$, 'provider_actions')), 'pass', 'F. a finished call does not fail the gate');
select is(pg_temp.state(pg_temp.probe($$insert into payments.dispute (provider, pa_dispute_id, pa_payment_id, amount_paise, status, last_event) values ('razorpay', 'disp_PGTX1', 'pay_PGTX1', 100, 'open', 'created')$$, 'disputes')), 'fail', 'F. an open dispute: fail');
select is(pg_temp.state(pg_temp.probe($$insert into payments.dispute (provider, pa_dispute_id, pa_payment_id, amount_paise, status, last_event, needs_review) values ('razorpay', 'disp_PGTX2', 'pay_PGTX2', 100, 'won', 'won', true)$$, 'disputes')), 'fail', 'F. a closed dispute that needs review: fail');
select is(pg_temp.state(pg_temp.probe($$insert into payments.dispute (provider, pa_dispute_id, pa_payment_id, amount_paise, status, last_event) values ('razorpay', 'disp_PGTX3', 'pay_PGTX3', 100, 'lost', 'lost')$$, 'disputes')), 'pass', 'F. a lost, reviewed dispute does not fail the gate (books handle it)');
select is(pg_temp.state(pg_temp.probe($$insert into payments.invariant_break (seller_id, kind, check_date, payable_paise, held_paise, reserved_paise)
  values ('5f000000-0000-7000-8000-000000000001', 'held_exceeds_payable', (now() at time zone 'Asia/Kolkata')::date, 0, 100, 0)$$, 'platform_invariant')), 'fail', 'F. a payout invariant break today: fail');
select is(pg_temp.state(pg_temp.probe($$select platform.emit_outbox_event('payments', 'kyc_decrypt', 'payments.kyc_decrypt_burst', '{}'::jsonb, null)$$, 'kyc_decrypt_bursts')), 'fail', 'F. a KYC decrypt burst event: fail');
select is(pg_temp.state(pg_temp.probe($$update payments.linked_account set state = 'suspended' where seller_id = '5f000000-0000-7000-8000-000000000001'$$, 'linked_accounts')), 'fail', 'F. no activated linked account on the route model: fail');
select is(pg_temp.state(pg_temp.probe($$insert into payments.seller_payout_mode (seller_id, mode, reason, changed_by) values ('5f000000-0000-7000-8000-000000000009', 'route', 'pgtap', '00000000-0000-7000-8000-000000000001')$$, 'linked_accounts')), 'fail', 'F. a route shop without an activated account: fail');
select is(pg_temp.state(pg_temp.probe($$update payments.payment_intent set pa_key_mode = 'test' where id = 'e2030010-0000-7000-8000-000000000001'$$, 'live_payment')), 'fail', 'F. a TEST mode payment is not live evidence');
select is(pg_temp.state(pg_temp.probe($$update payments.payment_intent set pa_key_mode = 'test' where id = 'e2030010-0000-7000-8000-000000000001'$$, 'live_refund')), 'fail', 'F. a TEST mode refund is not live evidence');
select is(pg_temp.state(pg_temp.probe($$update payments.payment_intent set pa_key_mode = 'test' where id = 'e2030010-0000-7000-8000-000000000001'$$, 'live_transfer')), 'fail', 'F. a TEST mode transfer is not live evidence');

select is(pg_temp.state(pg_temp.probe($$select pg_temp.cfg('payments.recon.stale_hours', '24'::jsonb)$$, 'recon_fresh')), 'fail', 'F. a 24 hour limit makes a 30 hour old run stale');
select is(pg_temp.state(pg_temp.probe($$insert into payments.transfer (id, intent_id, order_id, shipment_id, seller_id, destination_account_id, amount_paise, plan_net_paise, state, pa_transfer_id, attention, attention_at)
  values ('d2030011-0000-7000-8000-000000000001', 'e2030010-0000-7000-8000-000000000001', '0a203010-0000-7000-8000-000000000001', '5a203011-0000-7000-8000-000000000001',
          '5f000000-0000-7000-8000-000000000001', 'acc_PGTCUT00000001', 100, 100, 'created_on_hold', 'trf_PGTCUT000000002', 'release_failed', now())$$, 'held_unmatched')), 'fail', 'F. a held transfer needing attention: fail');
select is(pg_temp.state(pg_temp.probe($$insert into payments.recon_break (provider, break_key, type, severity, subject_type, subject_id, suggested_fix) values ('razorpay', 'unmatched_transfer:trf_X', 'unmatched_transfer', 'info', 'transfer', 'trf_X', 'Look.')$$, 'held_unmatched')), 'fail', 'F. an open unmatched transfer finding: fail');

-- no gate ever raises: a broken table makes THAT gate fail, the call still answers
select is(pg_temp.state(pg_temp.probe($$alter table payments.dispute rename column needs_review to nr_gone$$, 'disputes')), 'fail', 'G. a gate whose query errors reports fail with the fixed sentence, not an error');
select ok(pg_temp.probe($$alter table payments.dispute rename column needs_review to nr_gone$$, 'disputes') like '%could not run%', 'G. and says so in plain words');
select is(pg_temp.state(pg_temp.probe($$alter table payments.dispute rename column needs_review to nr_gone$$, 'model_row')), 'pass', 'G. while the other gates are unaffected');

-- the function wrote nothing
select is((select count(*)::int from audit.audit_log where action ilike '%go_live%'), 0, 'H. it writes no audit row (it shows no personal data)');

select * from finish();
rollback;
