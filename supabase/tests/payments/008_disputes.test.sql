-- pgTAP: disputes, the release block, the lost posting and the finance desk lists (migration 0192, DBSCHEMA C-192, docs/RAZORPAY-PLAN.md slice S7).
-- NO Razorpay call exists: events are fed straight to api.apply_dispute_event, as the worker does. Fixtures roll back. Ids use the 'f1900000' prefix.
-- Users: 01 customer, 02 seller owner, 04 finance_maker, 05 finance_checker. Orders 1..6 (prepaid, one shipment and one item each):
--  1 not delivered (shipment confirmed)            2 delivered, clean                      3 delivered, open return
--  4 delivered, pending refund                     5 delivered, open grievance             6 delivered (a lost dispute is booked as an expense)
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

create function pg_temp.u(b int, n int) returns uuid language sql as $$ select ('f1900000-0000-7000-8000-' || lpad(to_hex(b + n), 12, '0'))::uuid $$;
-- one dispute event, the way the worker sends it: ad(event, dispute id, payment id, order id, amount, deducted, respond_by, minutes after the base time)
create function pg_temp.ad(p_ev text, p_did text, p_pay text, p_ord text, p_amt bigint, p_ded bigint, p_resp timestamptz, p_min int) returns jsonb
language sql as $$
  select api.apply_dispute_event('mock', p_ev, p_did, p_pay, p_ord, p_amt, p_ded, 'chargeback', 'chargeback', p_resp, timestamptz '2026-12-10 10:00+00',
                                 timestamptz '2026-12-10 10:00+00' + make_interval(mins => p_min))
$$;

insert into auth.users (id, email, phone)
select ('f1900000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-s7-' || n || '@korza.internal', '+9199919000' || lpad(n::text, 2, '0')
  from generate_series(1, 5) n;
insert into identity.user_profile (user_id, display_name)
select ('f1900000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'S7 User ' || n from generate_series(1, 5) n;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('f1900000-0000-7000-8000-000000000011', 'f1900000-0000-7000-8000-000000000002', 'S7 Seller 1', 'pgt-s7-s1', 'B', '08', 'approved', now(), '00000000-0000-7000-8000-0000000000ff');
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('f1900000-0000-7000-8000-000000000004', 'finance_maker'), ('f1900000-0000-7000-8000-000000000005', 'finance_checker')) u(uid, code)
  join identity.role r on r.code = u.code;
insert into catalog.category (id, slug, name, path) values ('f1900000-0000-7000-8000-000000000031', 'pgt-s7-cat', 'S7 Category', 'pgt-s7-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values ('f1900000-0000-7000-8000-0000000000d1', 'f1900000-0000-7000-8000-000000000011', 'f1900000-0000-7000-8000-000000000031', 'S7 lamp', '6913', 'published');

insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
select pg_temp.u(768, n), 'S7TEST-O' || n, 'f1900000-0000-7000-8000-000000000001'::uuid, 'confirmed', 'prepaid', '08',
       '{"name":"Test Customer","line1":"1 Main Road","city":"Jaipur","pincode":"302021","phone_e164":"+919919000001"}'::jsonb, 50000, 50000, '{}', 's7test:o' || n, now() + interval '15 minutes'
  from generate_series(1, 6) n;
insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, cod_amount_paise, delivered_at)
select pg_temp.u(1024, n), pg_temp.u(768, n), 'f1900000-0000-7000-8000-000000000011'::uuid, 'SELF',
       case n when 1 then 'confirmed' else 'delivered' end, 'prepaid', 0, case n when 1 then null else now() - interval '3 days' end
  from generate_series(1, 6) n;
insert into oms.order_item (id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, customisation_values, seller_legal_name, seller_tax_id,
                            tax_segment, hsn, gst_rate_bps, place_of_supply_state, mrp_paise, unit_price_paise, taxable_value_paise,
                            line_total_paise, commission_rate_bps, commission_rate_id, fee_config_version, stock_type, return_policy, delivery_mode)
select pg_temp.u(1280, n), pg_temp.u(768, n), 1, 'f1900000-0000-7000-8000-000000000011'::uuid, 'f1900000-0000-7000-8000-0000000000d1'::uuid, gen_random_uuid(), 1,
       jsonb_build_object('en', 'Item ' || n, 'hi', 'वस्तु ' || n), '{}'::jsonb, 'x', 'y', 'B', '6911', 0, '08', 1000, 1000, 1000, 1000, 0, 7, 'v1', 'ready',
       '{"window_days":7,"returnable":true,"reasons":[]}'::jsonb, 'SELF'
  from generate_series(1, 6) n;
insert into oms.shipment_item (shipment_id, order_item_id, qty) select pg_temp.u(1024, n), pg_temp.u(1280, n), 1 from generate_series(1, 6) n;
insert into returns.return_request (id, order_id, shipment_id, customer_id, seller_id, status, customer_choice, request_key)
values (pg_temp.u(1536, 3), pg_temp.u(768, 3), pg_temp.u(1024, 3), 'f1900000-0000-7000-8000-000000000001', 'f1900000-0000-7000-8000-000000000011', 'return_requested', 'dropoff', 's7-return-key-3');
alter table support.grievance disable trigger grievance_rate_guard;
insert into support.grievance (id, grievance_no, complainant_name, complainant_contact, against_type, description, status, order_id, acknowledge_due_at, resolve_due_at)
values (pg_temp.u(2304, 5), 'S7-G5', 'Asha Test', '+919919000001', 'seller', 'open', 'received', pg_temp.u(768, 5), now() + interval '2 days', now() + interval '30 days');
-- one intent per order; a captured attempt carries the payment id the provider would send
insert into payments.payment_intent (id, order_id, method, amount_paise, status, pa_provider, pa_order_id, expires_at, idempotency_key)
select pg_temp.u(2048, n), pg_temp.u(768, n), 'prepaid', 50000, 'captured', 'mock', 'order_s7_' || n, now() + interval '1 day', 's7-pi-' || n from generate_series(1, 6) n;
insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, amount_paise, captured_at)
select pg_temp.u(2560, n), pg_temp.u(2048, n), 'pay_s7_' || n, 'captured', 50000, now() from generate_series(1, 6) n;
insert into payments.refund (id, intent_id, shipment_id, reason, amount_paise, status, idempotency_key)
values (pg_temp.u(1792, 4), pg_temp.u(2048, 4), pg_temp.u(1024, 4), 'cancel', 500, 'pending', 's7-refund-4');

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_table('payments', 'dispute', 'A. payments.dispute exists');
select is((select c.relrowsecurity and pg_get_userbyid(c.relowner) = 'r_payments' from pg_class c where c.oid = 'payments.dispute'::regclass), true, 'A. RLS on, owned by r_payments');
select is(has_table_privilege(r.rname, 'payments.dispute', p.priv), false, 'A. ' || r.rname || ' has no ' || p.priv || ' on payments.dispute')
  from (values ('anon'), ('authenticated'), ('service_role')) r(rname) cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) p(priv);
select is((select count(*)::int from pg_policy where polrelid = 'payments.dispute'::regclass), 0, 'A. no client policy');
select is((select a.normal_side from ledger.account a where a.code = 'chargeback_expense' and a.owner_id is null), 'debit', 'A. chargeback_expense is a platform debit account');
select ok((select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'ledger.account'::regclass and c.conname = 'account_code_check') ~ 'chargeback_expense'
          and (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'ledger.account'::regclass and c.conname = 'account_code_check') ~ 'provider_payable'
          and (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'ledger.account'::regclass and c.conname = 'account_code_check') ~ 'promo_expense',
          'A. the account list kept the older names and gained chargeback_expense');
select is(has_function_privilege(v.r, v.f, 'EXECUTE'), v.want, 'A. ' || v.r || ' / ' || v.f)
  from (values ('anon', 'api.apply_dispute_event(text,text,text,text,text,bigint,bigint,text,text,timestamptz,timestamptz,timestamptz)', false),
               ('authenticated', 'api.apply_dispute_event(text,text,text,text,text,bigint,bigint,text,text,timestamptz,timestamptz,timestamptz)', false),
               ('r_worker', 'api.apply_dispute_event(text,text,text,text,text,bigint,bigint,text,text,timestamptz,timestamptz,timestamptz)', true),
               ('authenticated', 'parties.sweep_dispute_alerts()', false), ('authenticated', 'parties.dispute_alert_hours()', false),
               ('anon', 'api.admin_payments_alerts()', false), ('anon', 'api.admin_payments_overview()', false),
               ('authenticated', 'api.admin_payments_alerts()', true), ('authenticated', 'api.admin_payments_overview()', true)) v(r, f, want);
select ok(exists (select 1 from cron.job where jobname = 'payments-dispute-alerts' and schedule = '17 * * * *'), 'A. the near-deadline alert is scheduled hourly');
select is((select count(*)::int from pg_proc where pronamespace = 'payments'::regnamespace and proname like '%dispute%'), 0, 'A. no function was added to the payments schema (payments/001 pins ownership there)');

-- ============================================================================
-- B. The state machine (order 1: not delivered)
-- ============================================================================
select is(parties.dispute_alert_hours(), 72, 'B. the alert window defaults to 72 hours');
insert into res select 'c1', pg_temp.ad('created', 'disp_s7_1', 'pay_s7_1', 'order_s7_1', 50000, 0, now() + interval '2 days', 0);
select is((select r ->> 'result' from res where tag = 'c1'), 'created', 'B. a first event creates the row');
select is((select (r ->> 'status') || '|' || (r ->> 'matched') from res where tag = 'c1'), 'open|true', 'B. open, matched to the payment through the order id');
select is((select d.order_id from payments.dispute d where d.pa_dispute_id = 'disp_s7_1'), pg_temp.u(768, 1), 'B. the order is the payment''s order');
select is((select count(*)::int from platform.outbox_event where event_type = 'payments.dispute_opened' and aggregate_id = (select r ->> 'dispute_id' from res where tag = 'c1')), 1, 'B. one opened alert with respond_by');
select is(pg_temp.ad('created', 'disp_s7_1', 'pay_s7_1', 'order_s7_1', 50000, 0, now() + interval '2 days', 0) ->> 'result', 'duplicate', 'B. the same event again changes nothing');
select is((select count(*)::int from payments.dispute where pa_dispute_id = 'disp_s7_1'), 1, 'B. still one row');
select is(pg_temp.ad('under_review', 'disp_s7_1', 'pay_s7_1', null, null, null, null, 60) ->> 'status', 'under_review', 'B. under_review moves forward (no amount needed for a known dispute)');
select is(pg_temp.ad('created', 'disp_s7_1', 'pay_s7_1', 'order_s7_1', 50000, 0, now() + interval '9 days', 30) ->> 'result', 'ignored', 'B. a stale created event after under_review is ignored');
select is((select status from payments.dispute where pa_dispute_id = 'disp_s7_1'), 'under_review', 'B. and the status did not go back');
select is(parties.release_blockers(pg_temp.u(1024, 1)), array['not_delivered', 'open_dispute']::text[], 'B. under_review still blocks release (order 1 also is not delivered)');
select is(pg_temp.ad('action_required', 'disp_s7_1', 'pay_s7_1', 'order_s7_1', null, null, now() + interval '3 days', 120) ->> 'status', 'open', 'B. a newer action_required reopens an under_review dispute (a new phase)');
select is((select count(*)::int from platform.outbox_event where event_type = 'payments.dispute_opened' and aggregate_id = (select r ->> 'dispute_id' from res where tag = 'c1')), 2, 'B. and raises a second alert');
select is((select alerted_at is null from payments.dispute where pa_dispute_id = 'disp_s7_1'), true, 'B. a changed respond_by clears the near-deadline mark');
insert into res select 'l1', pg_temp.ad('lost', 'disp_s7_1', 'pay_s7_1', 'order_s7_1', null, 0, null, 180);
select is((select r ->> 'status' from res where tag = 'l1'), 'lost', 'B. lost');
select is((select lost_basis || '|' || (lost_posted_at is not null)::text from payments.dispute where pa_dispute_id = 'disp_s7_1'), 'undelivered|true', 'B. booked once, no shipment of the order delivered yet');

-- ============================================================================
-- C. The books on lost
-- ============================================================================
select is((select string_agg(a.code || ':' || l.direction || ':' || l.amount_paise, ',' order by a.code)
             from ledger.journal_line l join ledger.journal_entry e on e.id = l.entry_id and e.created_at = l.entry_created_at
             join ledger.account a on a.id = l.account_id
            where e.idempotency_key = 'dispute:' || (select r ->> 'dispute_id' from res where tag = 'c1') || ':lost'),
          'customer_order_liability:D:50000,pa_escrow_clearing:C:50000', 'C. not delivered: D customer_order_liability / C pa_escrow_clearing, balanced, the dispute amount');
select is((select a.owner_id from ledger.journal_line l join ledger.journal_entry e on e.id = l.entry_id and e.created_at = l.entry_created_at
             join ledger.account a on a.id = l.account_id
            where e.idempotency_key = 'dispute:' || (select r ->> 'dispute_id' from res where tag = 'c1') || ':lost' and a.code = 'customer_order_liability'),
          'f1900000-0000-7000-8000-000000000001'::uuid, 'C. the liability line is on the customer''s account');
select is((select e.status || '|' || e.kind || '|' || e.source_type from ledger.journal_entry e where e.idempotency_key = 'dispute:' || (select r ->> 'dispute_id' from res where tag = 'c1') || ':lost'),
          'posted|adjustment|dispute', 'C. posted, kind adjustment');
select is(pg_temp.ad('lost', 'disp_s7_1', 'pay_s7_1', 'order_s7_1', null, 0, null, 180) ->> 'result', 'duplicate', 'C. the same lost event again');
select is(pg_temp.ad('lost', 'disp_s7_1', 'pay_s7_1', 'order_s7_1', null, 0, null, 190) ->> 'result', 'duplicate', 'C. a later copy of lost');
select is((select count(*)::int from ledger.journal_entry e where e.idempotency_key = 'dispute:' || (select r ->> 'dispute_id' from res where tag = 'c1') || ':lost'), 1, 'C. one entry only');
select is(pg_temp.ad('won', 'disp_s7_1', 'pay_s7_1', 'order_s7_1', null, null, null, 240) ->> 'result', 'conflict', 'C. a different final answer is a conflict');
select is((select status || '|' || needs_review::text from payments.dispute where pa_dispute_id = 'disp_s7_1'), 'lost|true', 'C. the loss stands, a person must look');
select is((select count(*)::int from audit.audit_log where action = 'payments.dispute_conflict' and target_id = (select r ->> 'dispute_id' from res where tag = 'c1')), 1, 'C. and one audit row says so');
select is(pg_temp.ad('closed', 'disp_s7_1', 'pay_s7_1', null, null, null, null, 250) ->> 'result', 'ignored', 'C. closed after lost is harmless');
select is((select count(*)::int from audit.audit_log where action = 'payments.dispute_lost_posted' and target_id = (select r ->> 'dispute_id' from res where tag = 'c1')), 1, 'C. one audit row for the posting');
-- order 6 is delivered: the loss is an expense, and the deducted amount wins over the dispute amount
select pg_temp.ad('created', 'disp_s7_6', 'pay_s7_6', 'order_s7_6', 50000, 0, now() + interval '5 days', 0);
insert into res select 'l6', pg_temp.ad('lost', 'disp_s7_6', 'pay_s7_6', 'order_s7_6', null, 30000, null, 60);
select is((select string_agg(a.code || ':' || l.direction || ':' || l.amount_paise, ',' order by a.code)
             from ledger.journal_line l join ledger.journal_entry e on e.id = l.entry_id and e.created_at = l.entry_created_at
             join ledger.account a on a.id = l.account_id
            where e.idempotency_key = 'dispute:' || (select r ->> 'dispute_id' from res where tag = 'l6') || ':lost'),
          'chargeback_expense:D:30000,pa_escrow_clearing:C:30000', 'C. delivered: D chargeback_expense / C pa_escrow_clearing for the amount deducted');
select is((select lost_basis from payments.dispute where pa_dispute_id = 'disp_s7_6'), 'delivered', 'C. basis delivered');
select is((select sum(case l.direction when 'D' then l.amount_paise else -l.amount_paise end)::bigint
             from ledger.journal_line l join ledger.journal_entry e on e.id = l.entry_id and e.created_at = l.entry_created_at
            where e.source_type = 'dispute'), 0::bigint, 'C. every dispute entry is balanced');
-- not matched: recorded, flagged, never booked
insert into res select 'u1', pg_temp.ad('created', 'disp_s7_u', 'pay_unknown', 'order_unknown', 7000, 0, now() + interval '4 days', 0);
select is((select (r ->> 'matched') || '|' || (r ->> 'needs_review') from res where tag = 'u1'), 'false|true', 'C. an unknown payment is recorded and flagged');
select is(pg_temp.ad('lost', 'disp_s7_u', 'pay_unknown', 'order_unknown', null, null, null, 30) ->> 'result', 'lost_unmatched', 'C. a lost dispute without an order is not booked');
select is((select count(*)::int from ledger.journal_entry e where e.idempotency_key = 'dispute:' || (select d.id::text from payments.dispute d where d.pa_dispute_id = 'disp_s7_u') || ':lost'), 0, 'C. no entry exists for it');
-- input checks
select throws_ok($$select api.apply_dispute_event('mock', 'mystery', 'd', 'p', null)$$, 'P0001', 'invalid_input', 'C. an unknown event name');
select throws_ok($$select api.apply_dispute_event('mock', 'created', 'disp_new', 'pay_s7_2', 'order_s7_2')$$, 'P0001', 'invalid_input', 'C. a new dispute needs an amount');
select throws_ok($$select api.apply_dispute_event('mock', 'created', 'disp_new', 'pay_s7_2', 'order_s7_2', 0)$$, 'P0001', 'invalid_input', 'C. a zero amount');

-- ============================================================================
-- D. The release block, with every older blocker still working
-- ============================================================================
select is(parties.release_blockers(pg_temp.u(1024, 2)), array[]::text[], 'D. order 2: delivered, clean, no dispute: nothing blocks');
select pg_temp.ad('created', 'disp_s7_2', 'pay_s7_2', 'order_s7_2', 50000, 0, now() + interval '5 days', 0);
select is(parties.release_blockers(pg_temp.u(1024, 2)), array['open_dispute']::text[], 'D. an open dispute blocks');
select pg_temp.ad('won', 'disp_s7_2', 'pay_s7_2', 'order_s7_2', null, null, null, 30);
select is(parties.release_blockers(pg_temp.u(1024, 2)), array[]::text[], 'D. a won dispute no longer blocks');
select is(parties.release_blockers(pg_temp.u(1024, 6)), array[]::text[], 'D. a lost dispute is a book entry, not an open block (order 6)');
select is(parties.release_blockers(pg_temp.u(1024, 3)), array['open_return']::text[], 'D. open_return still works');
select is(parties.release_blockers(pg_temp.u(1024, 4)), array['open_refund']::text[], 'D. open_refund still works');
-- 0201: an open grievance blocks only when the approved row says so (no row = it does not)
select is(parties.release_blockers(pg_temp.u(1024, 5)), array[]::text[], 'D. an open grievance does NOT block by default (0201 policy)');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('payments.release.block_on_grievance', 'global', 'true'::jsonb, 'bool', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(parties.release_blockers(pg_temp.u(1024, 5)), array['open_grievance']::text[], 'D. open_grievance blocks once the approved row says true');
select is(parties.release_blockers(pg_temp.u(1024, 1)), array['not_delivered']::text[], 'D. not_delivered still works (the order 1 dispute is lost, not open)');
select is(parties.release_blockers(gen_random_uuid()), array['no_shipment']::text[], 'D. no_shipment still works');
select pg_temp.ad('created', 'disp_s7_5', 'pay_s7_5', 'order_s7_5', 50000, 0, now() + interval '5 days', 0);
select is(parties.release_blockers(pg_temp.u(1024, 5)), array['open_grievance', 'open_dispute']::text[], 'D. blockers add up in a fixed order');

-- ============================================================================
-- E. The near-deadline alert
-- ============================================================================
select pg_temp.ad('created', 'disp_s7_near', 'pay_s7_4', 'order_s7_4', 50000, 0, now() + interval '10 hours', 0);
select pg_temp.ad('created', 'disp_s7_far', 'pay_s7_3', 'order_s7_3', 50000, 0, now() + interval '29 days', 0);
update payments.dispute set alerted_at = now() where pa_dispute_id = 'disp_s7_5';   -- the order 5 dispute is not under test here
select is(parties.sweep_dispute_alerts(), 1, 'E. only the dispute inside the 72 hour window is alerted');
select is(parties.sweep_dispute_alerts(), 0, 'E. and only once');
select is((select count(*)::int from platform.outbox_event where event_type = 'payments.dispute_respond_by_near' and payload ->> 'pa_dispute_id' = 'disp_s7_near'), 1, 'E. one near-deadline event carries it');
select is((select alerted_at is null from payments.dispute where pa_dispute_id = 'disp_s7_far'), true, 'E. the far one is untouched');
-- a config row changes the window; an unapproved row is ignored
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('payments.dispute.alert_hours', 'global', '5'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', 'pgTAP draft');
select is(parties.dispute_alert_hours(), 72, 'E. an unapproved row is ignored');
delete from platform.config_value where key = 'payments.dispute.alert_hours';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('payments.dispute.alert_hours', 'global', '720'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(parties.dispute_alert_hours(), 720, 'E. an approved row sets the window');
select is(parties.sweep_dispute_alerts(), 1, 'E. a wider window alerts the far dispute too');

-- ============================================================================
-- F. Finance desk lists
-- ============================================================================
insert into payments.refund (id, intent_id, shipment_id, reason, amount_paise, status, idempotency_key)
values (pg_temp.u(1792, 3), pg_temp.u(2048, 3), pg_temp.u(1024, 3), 'cancel', 700, 'manual', 's7-refund-manual-3');
insert into payments.invariant_break (seller_id, kind, check_date, payable_paise, held_paise, reserved_paise)
values ('f1900000-0000-7000-8000-000000000011', 'held_exceeds_payable', current_date, 1000, 5000, 0);
insert into payments.shipment_hold (shipment_id, seller_id, amount_paise, state, created_at)
values (pg_temp.u(1024, 2), 'f1900000-0000-7000-8000-000000000011', 12345, 'held', now() - interval '5 days');
insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, after)
values (null, 'system', 'payments.kyc_decrypt_refused', 'parties.seller', 'f1900000-0000-7000-8000-000000000011', 'pgTAP', '{}'::jsonb);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1900000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_payments_alerts()$$, 'P0001', 'forbidden', 'F. a customer cannot read the alerts');
select throws_ok($$select api.admin_payments_overview()$$, 'P0001', 'forbidden', 'F. a customer cannot read the overview');
select set_config('request.jwt.claims', '{"sub":"f1900000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select throws_ok($$select api.admin_payments_alerts()$$, 'P0001', 'forbidden', 'F. finance without the second factor is refused');
select set_config('request.jwt.claims', '{"sub":"f1900000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
insert into res select 'al', api.admin_payments_alerts();
insert into res select 'ov', api.admin_payments_overview();
select set_config('request.jwt.claims', '{"sub":"f1900000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select lives_ok($$select api.admin_payments_alerts()$$, 'F. the checker holds the desk too');
reset role;

select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'al')) k),
          array['alert_hours', 'counts', 'disputes', 'invariant_breaks', 'kyc_decrypt', 'refunds']::text[], 'F. alerts: the exact key set');
select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'ov')) k),
          array['disputes', 'held', 'recon', 'transfers']::text[], 'F. overview: the exact key set');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'disputes' -> 0 from res where tag = 'al')) k),
          array['amount_paise', 'id', 'matched', 'near', 'needs_review', 'order_no', 'overdue', 'pa_dispute_id', 'phase', 'respond_by', 'status']::text[],
          'F. alerts: the dispute key set');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'disputes' -> 0 from res where tag = 'ov')) k),
          array['amount_deducted_paise', 'amount_paise', 'id', 'lost_basis', 'lost_posted', 'matched', 'needs_review', 'order_no', 'pa_dispute_id', 'phase',
                'raised_at', 'reason_code', 'respond_by', 'status']::text[], 'F. overview: the dispute key set');
select is(((select r from res where tag = 'al') -> 'counts' ->> 'refunds')::int, 1, 'F. one refund waits (the manual one; a plain pending refund is not an alert)');
select is(((select r from res where tag = 'al') -> 'counts' ->> 'invariant_breaks')::int, 1, 'F. one payout invariant break');
select is(((select r from res where tag = 'al') -> 'counts' ->> 'kyc_decrypt_refusals')::int, 1, 'F. one decrypt refusal');
select is(((select r from res where tag = 'al') -> 'counts' ->> 'disputes')::int, (select count(*)::int from payments.dispute d where d.status = 'open' or d.needs_review),
          'F. disputes counted: open or flagged');
select is(((select r from res where tag = 'al') -> 'counts' ->> 'total')::int, 3 + (select count(*)::int from payments.dispute d where d.status = 'open' or d.needs_review),
          'F. the total adds them (decrypt refusals count once)');
select is((select count(*)::int from jsonb_array_elements((select r from res where tag = 'al') -> 'disputes') e where (e ->> 'near')::boolean),
          (select count(*)::int from payments.dispute d where d.status = 'open' and d.respond_by <= now() + interval '720 hours'),
          'F. near-deadline disputes are marked with the window in force (720 hours here)');
select is(((select r from res where tag = 'ov') -> 'held' ->> 'total_paise')::bigint, 12345::bigint, 'F. the held total');
select is(((select r from res where tag = 'ov') -> 'held' -> 'items' -> 0 ->> 'age_days')::int, 5, 'F. the age of a held marker in days');
select is(((select r from res where tag = 'ov') -> 'transfers' ->> 'available')::boolean, true, 'F. transfers are real since 0202 (none exist in this fixture, so the list is empty)');
select is(jsonb_array_length((select r from res where tag = 'ov') -> 'transfers' -> 'items'), 0, 'F. no transfer rows in this fixture');
select is(((select r from res where tag = 'ov') -> 'recon' ->> 'available')::boolean, false, 'F. reconciliation is an extension point until S6');
select is(position('+919919000001' in (select string_agg(r::text, ' ') from res where tag in ('al', 'ov'))), 0, 'F. no customer phone leaves through the lists');
select is(position('Test Customer' in (select string_agg(r::text, ' ') from res where tag in ('al', 'ov'))), 0, 'F. no customer name either');

select * from finish();
rollback;
