-- pgTAP: Razorpay slice S6 (migration 0193, DBSCHEMA C-193): reconciliation, fee and settlement posting, break alerts, the poller lease.
-- No provider is called: report rows are inserted through api.recon_ingest_rows exactly as the worker does. Fixtures (payment intents, attempts and one refund)
-- are inserted directly as the migrating role; ids are hex uuids prefixed e187 / a187 / 0a187 and Razorpay-style ids contain "S6", so nothing collides with
-- hosted dev data. Everything rolls back.
-- Scenario (dates in IST): yesterday D1 daily run with 12 report rows (clean P1; amount mismatch P2; unknown X1; a refund of another amount; a duplicate
-- capture; an inconsistent row; a transfer; an adjustment; two unknown payments on one order; one malformed row), a repeat of it, fixes that clear
-- breaks, no-data days, candidates and provider checks, the schedule, evidence guards, the lease, privileges and the admin reads.
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Fixtures: intents I1..I8 (provider razorpay), attempts, one refund, two finance staff
-- ============================================================================
insert into payments.payment_intent (id, order_id, method, amount_paise, status, pa_provider, pa_order_id, expires_at, idempotency_key)
select ('e187000' || n || '-0000-7000-8000-000000000001')::uuid, ('0a18700' || n || '-0000-7000-8000-000000000001')::uuid, 'prepaid', amt, 'captured', 'razorpay',
       'order_S6A' || n, now() + interval '1 day', 'pi:s6-' || n
  from (values (1, 50000), (2, 30000), (3, 12000), (4, 20000), (5, 40000), (6, 10000), (7, 15000), (8, 9000)) v(n, amt);
-- one captured attempt per intent; ages: A3 20 days, A8 8 days, A7 four days before today-3, the rest now
insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, amount_paise, captured_at)
select ('a187000' || n || '-0000-7000-8000-000000000001')::uuid, ('e187000' || n || '-0000-7000-8000-000000000001')::uuid, 'pay_S6A' || n, 'captured', amt, cap
  from (values (1, 50000, now()),
               (2, 30000, now()),
               (3, 12000, now() - interval '20 days'),
               (5, 40000, now()),
               (6, 10000, now()),
               (7, 15000, ((now() at time zone 'Asia/Kolkata')::date - 4)::timestamptz),
               (8, 9000,  now() - interval '8 days')) v(n, amt, cap);
-- intent 4 has its captured attempt (pay_S6A4o) and a SECOND payment stored as a duplicate capture (pay_S6A4)
insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, amount_paise, captured_at)
values ('a1870004-0000-7000-8000-000000000001', 'e1870004-0000-7000-8000-000000000001', 'pay_S6A4o', 'captured', 20000, now());
insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, amount_paise, failure_code)
values ('a1870014-0000-7000-8000-000000000001', 'e1870004-0000-7000-8000-000000000001', 'pay_S6A4', 'failed', 20000, 'duplicate_capture');
-- a processed refund of 10000 on intent 5 (the report will say 9000)
insert into payments.refund (id, intent_id, reason, amount_paise, status, pa_refund_id, pa_payment_id, idempotency_key, processed_at)
values ('f1870005-0000-7000-8000-000000000001', 'e1870005-0000-7000-8000-000000000001', 'cancel', 10000, 'processed', 'rfnd_S6A5', 'pay_S6A5', 'rf_cancel_s6a5', now());

insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('f1870000-0000-7000-8000-0000000000a1', 'finance_maker'), ('f1870000-0000-7000-8000-0000000000a2', 'finance_checker')) as u(uid, code)
  join identity.role r on r.code = u.code;

create temp table t_ctx (k text primary key, v text);
grant all on t_ctx to anon, authenticated, r_worker;
insert into t_ctx values ('d1', ((now() at time zone 'Asia/Kolkata')::date - 1)::text), ('today', ((now() at time zone 'Asia/Kolkata')::date)::text);

-- ============================================================================
-- B. Structure and privileges
-- ============================================================================
select has_table('payments', t, 'payments.' || t || ' exists')
  from unnest(array['recon_run', 'recon_row', 'recon_settlement', 'recon_break', 'poller_state']) t;
select is((select count(*)::int from pg_class c where c.relnamespace = 'payments'::regnamespace and c.relname in ('recon_run', 'recon_row', 'recon_settlement', 'recon_break', 'poller_state')
            and c.relrowsecurity and pg_get_userbyid(c.relowner) = 'r_payments'), 5, 'B. the five tables have RLS on and belong to r_payments');
select is((select count(*)::int from ledger.account where code in ('gst_input_on_fees', 'bank_operating') and owner_type = 'platform' and normal_side = 'debit'), 2,
          'B. the two new platform accounts exist, debit-normal');
select is(has_function_privilege('authenticated', 'api.recon_begin_run(text,date,text)', 'EXECUTE'), false, 'B. authenticated cannot run the worker begin function');
select is(has_function_privilege('anon', 'api.recon_ingest_rows(bigint,jsonb)', 'EXECUTE'), false, 'B. anon cannot ingest rows');
select is(has_function_privilege('service_role', 'api.poller_acquire(text,text,int)', 'EXECUTE'), false, 'B. service_role cannot take the poller lease');
select is(has_function_privilege('r_worker', 'api.recon_finish_run(bigint,text,text)', 'EXECUTE'), true, 'B. the worker role can finish a run');
select is(has_function_privilege('r_worker', 'parties.recon_evaluate(bigint)', 'EXECUTE'), false, 'B. the worker role cannot call the evaluator directly');
select is(has_function_privilege('authenticated', 'api.admin_recon_breaks(text,text,text,int,bigint)', 'EXECUTE'), true, 'B. a staff caller can read the breaks (the function checks the key)');
select is(has_table_privilege('authenticated', 'payments.recon_break', 'SELECT'), false, 'B. no client reads the break table directly');

-- ============================================================================
-- C. Freshness before any run: payments were captured on razorpay and nothing has been reconciled
-- ============================================================================
select is(parties.check_recon_freshness(), 1, 'C. a stale reconciliation raises one finding');
select is((select severity || '|' || status || '|' || subject_type from payments.recon_break where type = 'recon_stale'), 'critical|open|system', 'C. recon_stale is critical and open');
select is((select count(*)::int from platform.outbox_event where event_type = 'payments.recon_break' and payload ->> 'type' = 'recon_stale'), 1, 'C. and one alert event');
select is(parties.check_recon_freshness(), 0, 'C. a second check the same day raises nothing new');

-- ============================================================================
-- D. run 1: the daily run of yesterday
-- ============================================================================
select throws_ok($$select api.recon_begin_run('razorpay', (now() at time zone 'Asia/Kolkata')::date + 1, 'daily')$$, 'P0001', 'invalid_input', 'D. a future day is refused');
select throws_ok($$select api.recon_begin_run('razorpay', (now() at time zone 'Asia/Kolkata')::date - 61, 'daily')$$, 'P0001', 'invalid_input', 'D. a day older than 60 is refused');
select throws_ok($$select api.recon_begin_run('Razor pay', (now() at time zone 'Asia/Kolkata')::date, 'daily')$$, 'P0001', 'invalid_input', 'D. a bad provider name is refused');
insert into t_ctx select 'run1', api.recon_begin_run('razorpay', (select v::date from t_ctx where k = 'd1'), 'daily')::text;
select throws_ok($$select api.recon_begin_run('razorpay', (select v::date from t_ctx where k = 'd1'), 'daily')$$, 'P0001', 'run_in_progress', 'D. a second run of the same day and kind waits');

create temp table t_rows as
select jsonb_build_array(
  -- P1: clean. net 50000 - 1000 - 180
  jsonb_build_object('type', 'payment', 'entity_id', 'pay_S6A1', 'amount', 50000, 'debit', 0, 'credit', 48820, 'fee', 1000, 'tax', 180, 'currency', 'INR',
    'settlement_id', 'setl_S6A', 'settlement_utr', 'UTR_S6A', 'order_id', 'order_S6A1', 'settled', true, 'settled_at', extract(epoch from now())::bigint, 'method', 'upi'),
  -- P2: the report says 29900, we captured 30000
  jsonb_build_object('type', 'payment', 'entity_id', 'pay_S6A2', 'amount', 29900, 'debit', 0, 'credit', 29310, 'fee', 500, 'tax', 90, 'currency', 'INR',
    'settlement_id', 'setl_S6B', 'settlement_utr', 'UTR_S6B', 'order_id', 'order_S6A2'),
  -- X1: a payment we have no attempt for
  jsonb_build_object('type', 'payment', 'entity_id', 'pay_S6X1', 'amount', 7000, 'debit', 0, 'credit', 6882, 'fee', 100, 'tax', 18, 'currency', 'INR',
    'settlement_id', 'setl_S6B', 'settlement_utr', 'UTR_S6B', 'order_id', 'order_S6X1'),
  -- P5: clean payment; its refund row says 9000, ours says 10000
  jsonb_build_object('type', 'payment', 'entity_id', 'pay_S6A5', 'amount', 40000, 'debit', 0, 'credit', 40000, 'fee', 0, 'tax', 0, 'currency', 'INR',
    'settlement_id', 'setl_S6B', 'settlement_utr', 'UTR_S6B', 'order_id', 'order_S6A5'),
  jsonb_build_object('type', 'refund', 'entity_id', 'rfnd_S6A5', 'amount', 9000, 'debit', 9000, 'credit', 0, 'fee', 0, 'tax', 0, 'currency', 'INR', 'payment_id', 'pay_S6A5',
    'settlement_id', 'setl_S6B', 'settlement_utr', 'UTR_S6B'),
  -- the duplicate capture we stored as failed (no refund yet)
  jsonb_build_object('type', 'payment', 'entity_id', 'pay_S6A4', 'amount', 20000, 'debit', 0, 'credit', 20000, 'fee', 0, 'tax', 0, 'currency', 'INR',
    'settlement_id', 'setl_S6B', 'settlement_utr', 'UTR_S6B', 'order_id', 'order_S6A4'),
  -- an inconsistent row: credit 9000 but amount 10000, no fee
  jsonb_build_object('type', 'payment', 'entity_id', 'pay_S6A6', 'amount', 10000, 'debit', 0, 'credit', 9000, 'fee', 0, 'tax', 0, 'currency', 'INR',
    'settlement_id', 'setl_S6B', 'settlement_utr', 'UTR_S6B', 'order_id', 'order_S6A6'),
  jsonb_build_object('type', 'transfer', 'entity_id', 'trf_S6T1', 'amount', 5000, 'debit', 0, 'credit', 5000, 'currency', 'INR', 'settlement_id', 'setl_S6B', 'settlement_utr', 'UTR_S6B'),
  jsonb_build_object('type', 'adjustment', 'entity_id', 'adj_S6D1', 'amount', 300, 'debit', 300, 'credit', 0, 'currency', 'INR', 'settlement_id', 'setl_S6B', 'settlement_utr', 'UTR_S6B'),
  -- two payments with no attempt on one order
  jsonb_build_object('type', 'payment', 'entity_id', 'pay_S6X2', 'amount', 3000, 'debit', 0, 'credit', 3000, 'fee', 0, 'tax', 0, 'currency', 'INR',
    'settlement_id', 'setl_S6D', 'settlement_utr', 'UTR_S6D', 'order_id', 'order_S6X2'),
  jsonb_build_object('type', 'payment', 'entity_id', 'pay_S6X3', 'amount', 3000, 'debit', 0, 'credit', 3000, 'fee', 0, 'tax', 0, 'currency', 'INR',
    'settlement_id', 'setl_S6D', 'settlement_utr', 'UTR_S6D', 'order_id', 'order_S6X2'),
  -- malformed: an unknown type
  jsonb_build_object('type', 'bogus', 'entity_id', 'zzz_S6', 'amount', 1)
) as j;

insert into t_ctx select 'ing1', api.recon_ingest_rows((select v::bigint from t_ctx where k = 'run1'), (select j from t_rows))::text;
select is((select v::jsonb ->> 'seen' from t_ctx where k = 'ing1'), '12', 'D. twelve rows seen');
select is((select v::jsonb ->> 'new' from t_ctx where k = 'ing1'), '11', 'D. eleven stored');
select is((select v::jsonb ->> 'rejected' from t_ctx where k = 'ing1'), '1', 'D. one rejected (unknown type)');
select is((select count(*)::int from payments.recon_break where type = 'malformed_row'), 1, 'D. the malformed row is a finding');
select throws_ok($$select api.recon_ingest_rows(999999999, '[]'::jsonb)$$, 'P0001', 'not_found', 'D. an unknown run is not_found');
select throws_ok($$select api.recon_ingest_rows((select v::bigint from t_ctx where k = 'run1'), '{}'::jsonb)$$, 'P0001', 'invalid_input', 'D. rows must be an array');

insert into t_ctx select 'fin1', api.recon_finish_run((select v::bigint from t_ctx where k = 'run1'), 'completed')::text;
select is((select v::jsonb ->> 'status' from t_ctx where k = 'fin1'), 'completed', 'D. the run completed');
select is((select status || '|' || rows_seen || '|' || rows_new || '|' || rows_rejected || '|' || pages from payments.recon_run where id = (select v::bigint from t_ctx where k = 'run1')),
          'completed|12|11|1|1', 'D. counters on the run');

-- ============================================================================
-- E. the findings of run 1 (zero tolerance, one per subject)
-- ============================================================================
select is((select string_agg(type || ':' || subject_id, ',' order by type, subject_id) from payments.recon_break where status = 'open' and type <> 'recon_stale'),
          'adjustment_row:adj_S6D1,amount_mismatch:pay_S6A2,duplicate_payment:pay_S6A4,duplicate_payment:pay_S6X2,duplicate_payment:pay_S6X3,malformed_row:row_' || (select left(md5((select e::text from t_rows, jsonb_array_elements(j) e where e ->> 'type' = 'bogus')), 16))
          || ',refund_mismatch:rfnd_S6A5,row_inconsistent:pay_S6A6,unknown_payment:pay_S6X1,unmatched_transfer:trf_S6T1',
          'E. exactly the expected findings are open');
select is((select (v::jsonb -> 'summary' ->> 'breaks_new') from t_ctx where k = 'fin1'), '9', 'E. nine new findings from the evaluator (the malformed one came with the ingest)');
select is((select amount_paise || '|' || expected_paise || '|' || actual_paise || '|' || severity from payments.recon_break where break_key = 'amount_mismatch:pay_S6A2'), '100|30000|29900|critical',
          'E. the amount mismatch states the difference and both sides');
select is((select detail ->> 'reason' || '|' || severity from payments.recon_break where break_key = 'refund_mismatch:rfnd_S6A5'), 'amount|critical', 'E. the refund mismatch names its reason');
select is((select amount_paise || '|' || expected_paise || '|' || actual_paise from payments.recon_break where break_key = 'refund_mismatch:rfnd_S6A5'), '1000|10000|9000', 'E. and the refund difference');
select is((select severity || '|' || (detail ->> 'reason') from payments.recon_break where break_key = 'duplicate_payment:pay_S6A4'), 'critical|duplicate_capture', 'E. a duplicate capture with no refund is critical');
select is((select detail ->> 'reason' from payments.recon_break where break_key = 'duplicate_payment:pay_S6X2'), 'second_payment_unknown', 'E. two unknown payments on one order are a duplicate payment');
select is((select detail ->> 'order_known' from payments.recon_break where break_key = 'unknown_payment:pay_S6X1'), 'false', 'E. the unknown payment says its order is not known');
select is((select count(*)::int from payments.recon_break where break_key in ('unknown_payment:pay_S6A1', 'amount_mismatch:pay_S6A1', 'row_inconsistent:pay_S6A1', 'unknown_payment:pay_S6A5')), 0,
          'E. a clean matched payment has no finding');
select is((select suggested_fix is not null and owner = 'finance' from payments.recon_break where break_key = 'unknown_payment:pay_S6X1'), true, 'E. every finding has a suggested fix and an owner');
select is((select count(*)::int from platform.outbox_event where event_type = 'payments.recon_break' and payload ->> 'subject_id' = 'pay_S6X1'), 1, 'E. one alert event for the unknown payment');
select is((select count(*)::int from audit.audit_log where action = 'payments.recon_break' and after ->> 'subject_id' = 'pay_S6X1'), 1, 'E. one audit row');
select is((select payload ->> 'severity' from platform.outbox_event where event_type = 'payments.recon_break' and payload ->> 'subject_id' = 'pay_S6X1'), 'critical', 'E. the alert carries the severity');

-- ============================================================================
-- F. books: fee of the clean payment, the clean settlement; nothing from rows with a finding
-- ============================================================================
select is((select string_agg(a.code || ':' || l.direction || ':' || l.amount_paise, ',' order by a.code, l.direction)
             from ledger.journal_key k join ledger.journal_line l on l.entry_id = k.entry_id and l.entry_created_at = k.entry_created_at
             join ledger.account a on a.id = l.account_id where k.idempotency_key = 'pgfee:pay_S6A1'),
          'gateway_fee_expense:D:1000,gst_input_on_fees:D:180,pa_escrow_clearing:C:1180', 'F. the fee entry: fee and the report''s own tax, from escrow');
select is((select e.kind from ledger.journal_key k join ledger.journal_entry e on e.id = k.entry_id and e.created_at = k.entry_created_at where k.idempotency_key = 'pgfee:pay_S6A1'), 'fee', 'F. kind fee');
select is((select string_agg(a.code || ':' || l.direction || ':' || l.amount_paise, ',' order by a.code, l.direction)
             from ledger.journal_key k join ledger.journal_line l on l.entry_id = k.entry_id and l.entry_created_at = k.entry_created_at
             join ledger.account a on a.id = l.account_id where k.idempotency_key = 'pasettle:setl_S6A'),
          'bank_operating:D:48820,pa_escrow_clearing:C:48820', 'F. the settlement entry: the net to the bank, out of escrow');
select is((select status || '|' || posted_net_paise || '|' || posted_key from payments.recon_settlement where settlement_id = 'setl_S6A'), 'posted|48820|pasettle:setl_S6A', 'F. settlement A is posted');
select is((select status || '|' || blocked_reason from payments.recon_settlement where settlement_id = 'setl_S6B'), 'blocked|rows_not_clean', 'F. settlement B is blocked: its rows have findings');
select is((select status from payments.recon_settlement where settlement_id = 'setl_S6D'), 'blocked', 'F. so is D');
select is((select count(*)::int from ledger.journal_key where idempotency_key in ('pgfee:pay_S6A2', 'pgfee:pay_S6X1', 'pasettle:setl_S6B', 'pasettle:setl_S6D', 'pgfee:pay_S6A6')), 0,
          'F. no fee and no settlement entry from a row with a finding');
select is((select count(*)::int from (select e.id from ledger.journal_key k join ledger.journal_entry e on e.id = k.entry_id and e.created_at = k.entry_created_at
             join ledger.journal_line l on l.entry_id = e.id and l.entry_created_at = e.created_at
             where k.idempotency_key like 'pgfee:pay_S6%' or k.idempotency_key like 'pasettle:setl_S6%'
             group by e.id having sum(l.amount_paise) filter (where l.direction = 'D') <> sum(l.amount_paise) filter (where l.direction = 'C')) x), 0, 'F. every entry is balanced');
select is((select net_paise from payments.recon_settlement where settlement_id = 'setl_S6B'), (29310 + 6882 + 40000 - 9000 + 20000 + 9000 + 5000 - 300)::bigint, 'F. the net of a settlement is credit minus debit of its rows');

-- ============================================================================
-- G. a repeated run changes nothing (idempotent), and findings are seen again
-- ============================================================================
insert into t_ctx select 'run2', api.recon_begin_run('razorpay', (select v::date from t_ctx where k = 'd1'), 'daily')::text;
insert into t_ctx select 'ing2', api.recon_ingest_rows((select v::bigint from t_ctx where k = 'run2'), (select j from t_rows))::text;
select is((select v::jsonb ->> 'new' from t_ctx where k = 'ing2'), '0', 'G. a repeated page stores no row twice');
insert into t_ctx select 'fin2', api.recon_finish_run((select v::bigint from t_ctx where k = 'run2'), 'completed')::text;
select is((select (v::jsonb -> 'summary' ->> 'breaks_new') || '|' || (v::jsonb -> 'summary' ->> 'fees_posted') || '|' || (v::jsonb -> 'summary' ->> 'settlements_posted')
             from t_ctx where k = 'fin2'), '0|0|0', 'G. nothing new, no entry posted again');
select is((select count(*)::int from payments.recon_break where type <> 'recon_stale'), 10, 'G. the same ten findings');
select is((select seen_count from payments.recon_break where break_key = 'unknown_payment:pay_S6X1'), 2, 'G. a finding that is seen again counts it');
select is((select count(*)::int from platform.outbox_event where event_type = 'payments.recon_break' and payload ->> 'subject_id' = 'pay_S6X1'), 1, 'G. and does not alert again');
select is((select count(*)::int from ledger.journal_key where idempotency_key in ('pgfee:pay_S6A1', 'pasettle:setl_S6A')), 2, 'G. the books hold each key once');
select is((select count(*)::int from payments.recon_row where first_run_id = (select v::bigint from t_ctx where k = 'run2')), 0, 'G. the second run added no row');

-- ============================================================================
-- H. findings that stop being true clear themselves, and the rows become clean
-- ============================================================================
update payments.payment_attempt set amount_paise = 29900 where id = 'a1870002-0000-7000-8000-000000000001';
update payments.refund set amount_paise = 9000 where id = 'f1870005-0000-7000-8000-000000000001';
insert into payments.refund (id, intent_id, attempt_id, reason, amount_paise, status, pa_refund_id, pa_payment_id, idempotency_key, processed_at)
values ('f1870014-0000-7000-8000-000000000001', 'e1870004-0000-7000-8000-000000000001', 'a1870014-0000-7000-8000-000000000001', 'duplicate', 20000, 'processed', 'rfnd_S6D4', 'pay_S6A4',
        'rf_dup_s6a4', now());
insert into t_ctx select 'run3', api.recon_begin_run('razorpay', (select v::date from t_ctx where k = 'd1'), 'daily')::text;
insert into t_ctx select 'ing3', api.recon_ingest_rows((select v::bigint from t_ctx where k = 'run3'), (select j from t_rows))::text;
insert into t_ctx select 'fin3', api.recon_finish_run((select v::bigint from t_ctx where k = 'run3'), 'completed')::text;
select is((select status from payments.recon_break where break_key = 'amount_mismatch:pay_S6A2'), 'cleared', 'H. the amount mismatch cleared once the books agree');
select is((select (cleared_at is not null)::text || '|' || (cleared_run_id = (select v::bigint from t_ctx where k = 'run3'))::text from payments.recon_break where break_key = 'amount_mismatch:pay_S6A2'),
          'true|true', 'H. it records when and by which run');
select is((select status from payments.recon_break where break_key = 'refund_mismatch:rfnd_S6A5'), 'cleared', 'H. the refund mismatch cleared');
select is((select status from payments.recon_break where break_key = 'duplicate_payment:pay_S6A4'), 'cleared', 'H. a duplicate payment with a processed refund is no finding');
select is((select status from payments.recon_break where break_key = 'duplicate_payment:pay_S6X2'), 'open', 'H. but an unknown second payment stays open');
select is((select count(*)::int from ledger.journal_key where idempotency_key = 'pgfee:pay_S6A2'), 1, 'H. the fixed payment''s fee is booked now');
select is((select count(*)::int from ledger.journal_key where idempotency_key = 'pgfee:pay_S6A4'), 0, 'H. a row with a zero fee needs no entry');
select is((select status from payments.recon_settlement where settlement_id = 'setl_S6B'), 'blocked', 'H. settlement B stays blocked while another row has a finding');
-- a reopened finding alerts again
update payments.refund set amount_paise = 9500 where id = 'f1870005-0000-7000-8000-000000000001';
insert into t_ctx select 'run4', api.recon_begin_run('razorpay', (select v::date from t_ctx where k = 'd1'), 'daily')::text;
insert into t_ctx select 'ing4', api.recon_ingest_rows((select v::bigint from t_ctx where k = 'run4'), (select j from t_rows))::text;
insert into t_ctx select 'fin4', api.recon_finish_run((select v::bigint from t_ctx where k = 'run4'), 'completed')::text;
select is((select status || '|' || seen_count from payments.recon_break where break_key = 'refund_mismatch:rfnd_S6A5'), 'open|3', 'H. a finding that comes back reopens the same row');
select is((select count(*)::int from platform.outbox_event where event_type = 'payments.recon_break' and payload ->> 'subject_id' = 'rfnd_S6A5'), 2, 'H. and alerts again');
update payments.refund set amount_paise = 9000 where id = 'f1870005-0000-7000-8000-000000000001';

-- ============================================================================
-- I. a day with no data is a finding, not a pass
-- ============================================================================
-- three days ago: A7 was captured four days ago, inside the lag window before that day -> warning. Forty days ago: nothing was expected -> info.
insert into t_ctx select 'nd1', api.recon_begin_run('razorpay', (select v::date - 3 from t_ctx where k = 'today'), 'daily')::text;
insert into t_ctx select 'nd1f', api.recon_finish_run((select v::bigint from t_ctx where k = 'nd1'), 'completed')::text;
select is((select v::jsonb ->> 'status' from t_ctx where k = 'nd1f'), 'no_data', 'I. a completed run with no rows is no_data, not completed');
select is((select severity || '|' || status from payments.recon_break where break_key = 'no_data_day:' || (select (v::date - 3)::text from t_ctx where k = 'today')), 'warning|open',
          'I. a day we expected money for is a warning finding');
insert into t_ctx select 'nd2', api.recon_begin_run('razorpay', (select v::date - 40 from t_ctx where k = 'today'), 'daily')::text;
insert into t_ctx select 'nd2f', api.recon_finish_run((select v::bigint from t_ctx where k = 'nd2'), 'completed')::text;
select is((select severity from payments.recon_break where break_key = 'no_data_day:' || (select (v::date - 40)::text from t_ctx where k = 'today')), 'info', 'I. a day with nothing expected is an info finding, still a finding');
select is((select count(*)::int from payments.recon_break where type = 'no_data_day' and status = 'open'), 2, 'I. two open no-data findings');
-- a later fetch of the first day with a row clears it
create temp table t_rows2 as
select jsonb_build_array(jsonb_build_object('type', 'payment', 'entity_id', 'pay_S6A7', 'amount', 15000, 'debit', 0, 'credit', 15000, 'fee', 0, 'tax', 0, 'currency', 'INR',
         'settlement_id', 'setl_S6C', 'settlement_utr', 'UTR_S6C', 'order_id', 'order_S6A7')) as j;
insert into t_ctx select 'nd3', api.recon_begin_run('razorpay', (select v::date - 3 from t_ctx where k = 'today'), 'intraday')::text;
insert into t_ctx select 'nd3i', api.recon_ingest_rows((select v::bigint from t_ctx where k = 'nd3'), (select j from t_rows2))::text;
insert into t_ctx select 'nd3f', api.recon_finish_run((select v::bigint from t_ctx where k = 'nd3'), 'completed')::text;
select is((select status from payments.recon_break where break_key = 'no_data_day:' || (select (v::date - 3)::text from t_ctx where k = 'today')), 'cleared', 'I. a later fetch that returns rows clears the no-data day');
select is((select status from payments.recon_break where break_key = 'no_data_day:' || (select (v::date - 40)::text from t_ctx where k = 'today')), 'open', 'I. the other stays');
select is((select status || '|' || posted_net_paise from payments.recon_settlement where settlement_id = 'setl_S6C'), 'posted|15000', 'I. the clean settlement C is posted');

-- ============================================================================
-- J. captured at our side, never in the report: ask the provider, then missing_settlement or not_at_provider
-- ============================================================================
select is((select count(*)::int from jsonb_array_elements(api.recon_unsettled_candidates('razorpay', 50)) e where e ->> 'provider_payment_id' in ('pay_S6A3', 'pay_S6A8')), 2,
          'J. old captured payments with no report row are candidates');
select is((select count(*)::int from jsonb_array_elements(api.recon_unsettled_candidates('razorpay', 50)) e where e ->> 'provider_payment_id' in ('pay_S6A1', 'pay_S6A7', 'pay_S6A2')), 0,
          'J. a payment the report showed, or a young one, is not');
select is((select e ->> 'provider_order_id' from jsonb_array_elements(api.recon_unsettled_candidates('razorpay', 50)) e where e ->> 'provider_payment_id' = 'pay_S6A3'), 'order_S6A3',
          'J. the candidate carries the provider order id the worker needs');
select throws_ok($$select api.recon_report_provider_check('razorpay', 'a1870003-0000-7000-8000-000000000001', 'maybe')$$, 'P0001', 'invalid_input', 'J. only captured or not_captured');
select throws_ok($$select api.recon_report_provider_check('razorpay', 'a1870014-0000-7000-8000-000000000001', 'captured')$$, 'P0001', 'not_found', 'J. a failed attempt is not a candidate');
select is((select api.recon_report_provider_check('razorpay', 'a1870003-0000-7000-8000-000000000001', 'captured') ->> 'type'), 'missing_settlement', 'J. captured at the provider: missing_settlement');
select is((select api.recon_report_provider_check('razorpay', 'a1870008-0000-7000-8000-000000000001', 'not_captured', null) ->> 'type'), 'not_at_provider', 'J. not captured at the provider: not_at_provider');
select is((select severity from payments.recon_break where break_key = 'missing_settlement:pay_S6A3'), 'critical', 'J. 20 days is far past the lag: critical');
select is((select severity from payments.recon_break where break_key = 'not_at_provider:pay_S6A8'), 'critical', 'J. our books say captured and the provider disagrees: critical');
select is((select count(*)::int from jsonb_array_elements(api.recon_unsettled_candidates('razorpay', 50)) e where e ->> 'provider_payment_id' in ('pay_S6A3', 'pay_S6A8')), 0,
          'J. a payment with an open check finding is not asked about again');
-- the report finally shows A3
create temp table t_rows3 as
select jsonb_build_array(jsonb_build_object('type', 'payment', 'entity_id', 'pay_S6A3', 'amount', 12000, 'debit', 0, 'credit', 12000, 'fee', 0, 'tax', 0, 'currency', 'INR',
         'settlement_id', 'setl_S6E', 'settlement_utr', 'UTR_S6E', 'order_id', 'order_S6A3')) as j;
insert into t_ctx select 'late', api.recon_begin_run('razorpay', (select v::date from t_ctx where k = 'today'), 'intraday')::text;
insert into t_ctx select 'latei', api.recon_ingest_rows((select v::bigint from t_ctx where k = 'late'), (select j from t_rows3))::text;
insert into t_ctx select 'latef', api.recon_finish_run((select v::bigint from t_ctx where k = 'late'), 'completed')::text;
select is((select status from payments.recon_break where break_key = 'missing_settlement:pay_S6A3'), 'cleared', 'J. the late row clears missing_settlement');
select is((select status from payments.recon_break where break_key = 'not_at_provider:pay_S6A8'), 'open', 'J. and not the other');

-- ============================================================================
-- K. freshness after runs, evidence guards
-- ============================================================================
select is(parties.check_recon_freshness(), 0, 'K. fresh runs: no new stale finding');
select is((select status from payments.recon_break where type = 'recon_stale'), 'cleared', 'K. the stale finding cleared');
select throws_ok($$update payments.recon_row set amount_paise = 1$$, 'P0001', null, 'K. a report row never changes');
select throws_ok($$delete from payments.recon_row$$, 'P0001', null, 'K. nor is it deleted');
select throws_ok($$update payments.recon_break set severity = 'info' where break_key = 'unknown_payment:pay_S6X1'$$, 'P0001', null, 'K. a finding''s severity never changes');
select throws_ok($$delete from payments.recon_break$$, 'P0001', null, 'K. a finding is never deleted');
select throws_ok($$update payments.recon_run set recon_date = recon_date + 1$$, 'P0001', null, 'K. a run''s identity never changes');
select throws_ok(format($$update payments.recon_run set status = 'failed' where id = %L$$, (select v from t_ctx where k = 'run1')), 'P0001', null, 'K. a finished run is final');
select throws_ok($$delete from payments.recon_run$$, 'P0001', null, 'K. runs are not deleted');
select throws_ok(format($$select api.recon_ingest_rows(%L::bigint, '[]'::jsonb)$$, (select v from t_ctx where k = 'run1')), 'P0001', 'invalid_state', 'K. no page can be added to a finished run');
select throws_ok(format($$select api.recon_finish_run(%L::bigint, 'completed')$$, (select v from t_ctx where k = 'run1')), 'P0001', 'invalid_state', 'K. nor can it finish twice');

-- ============================================================================
-- L. the schedule
-- ============================================================================
select is((select count(*)::int from jsonb_array_elements(api.recon_schedule_due('other_pa'))), 0, 'L. a provider with no payments and not in force has nothing due');
select is((select count(*)::int from jsonb_array_elements(api.recon_schedule_due('razorpay')) e where e ->> 'kind' = 'daily' and e ->> 'date' = (select (v::date - 2)::text from t_ctx where k = 'today')), 1,
          'L. a missed day is made up');
select is((select count(*)::int from jsonb_array_elements(api.recon_schedule_due('razorpay')) e where e ->> 'kind' = 'daily' and e ->> 'date' = (select v from t_ctx where k = 'd1')), 0,
          'L. a day that was reconciled is not due again');
select is((select count(*)::int from jsonb_array_elements(api.recon_schedule_due('razorpay')) e where e ->> 'kind' = 'intraday'), 0, 'L. an intraday run finished inside the gap is not due');
insert into t_ctx select 'run5', api.recon_begin_run('razorpay', (select v::date - 2 from t_ctx where k = 'today'), 'daily')::text;
select is((select count(*)::int from jsonb_array_elements(api.recon_schedule_due('razorpay')) e where e ->> 'kind' = 'daily' and e ->> 'date' = (select (v::date - 2)::text from t_ctx where k = 'today')), 0,
          'L. a run in progress is not started twice');
insert into t_ctx select 'fin5', api.recon_finish_run((select v::bigint from t_ctx where k = 'run5'), 'failed', 'network_error')::text;
select is((select v::jsonb -> 'summary' from t_ctx where k = 'fin5'), '{}'::jsonb, 'L. a failed run is not evaluated');
select is((select status || '|' || error_code from payments.recon_run where id = (select v::bigint from t_ctx where k = 'run5')), 'failed|network_error', 'L. it records why');
select is((select count(*)::int from jsonb_array_elements(api.recon_schedule_due('razorpay')) e where e ->> 'kind' = 'daily' and e ->> 'date' = (select (v::date - 2)::text from t_ctx where k = 'today')), 1,
          'L. and the day is due again');
select throws_ok($$select api.recon_finish_run(0, 'bogus')$$, 'P0001', 'invalid_input', 'L. a bad end status is refused');

-- ============================================================================
-- M. the poller lease and backoff
-- ============================================================================
select is(api.poller_acquire('sx_test', 'worker-a', 60), true, 'M. the first holder gets the lease');
select is(api.poller_acquire('sx_test', 'worker-b', 60), false, 'M. a second holder does not');
select is(api.poller_acquire('sx_test', 'worker-a', 60), true, 'M. the same holder may take it again');
select is(api.poller_complete('sx_test', 'worker-b', true, null, 0), false, 'M. a holder that does not hold it cannot complete');
select is(api.poller_complete('sx_test', 'worker-a', false, 'RazorpayApiError', 3600), true, 'M. a failure releases the lease and sets the next due time');
select is((select consecutive_failures || '|' || last_error_class || '|' || (next_due_at > now() + interval '59 minutes')::text from payments.poller_state where name = 'sx_test'),
          '1|RazorpayApiError|true', 'M. one failure, backed off for an hour');
select is(api.poller_acquire('sx_test', 'worker-b', 60), false, 'M. nobody runs it before it is due');
select is(api.poller_complete('sx_test', 'worker-a', true, null, 0), false, 'M. the lease was already released');
update payments.poller_state set next_due_at = now() - interval '1 second' where name = 'sx_test';
select is(api.poller_acquire('sx_test', 'worker-b', 60), true, 'M. once due another holder runs it');
select is(api.poller_complete('sx_test', 'worker-b', true, null, 5), true, 'M. success');
select is((select consecutive_failures || '|' || (last_ok_at is not null)::text from payments.poller_state where name = 'sx_test'), '0|true', 'M. the failure count resets');
select throws_ok($$select api.poller_acquire('Bad Name', 'x', 60)$$, 'P0001', 'invalid_input', 'M. a bad lease name is refused');
select throws_ok($$select api.poller_acquire('sx_test', 'x', 1)$$, 'P0001', 'invalid_input', 'M. a lease must be 5 seconds or more');
select throws_ok($$select api.poller_complete('sx_test', 'x', true, null, 90000)$$, 'P0001', 'invalid_input', 'M. a delay is bounded to a day');

-- ============================================================================
-- N. the admin reads: a finance key and AAL2, read only, no personal data
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select api.admin_recon_overview()$$, 'P0001', 'not_authenticated', 'N. no user, no read');
select set_config('request.jwt.claims', '{"sub":"c1870000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_recon_breaks()$$, 'P0001', 'forbidden', 'N. a customer is refused');
select set_config('request.jwt.claims', '{"sub":"f1870000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select api.admin_recon_runs()$$, 'P0001', 'forbidden', 'N. a maker without an AAL2 token is refused');
select set_config('request.jwt.claims', '{"sub":"f1870000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
insert into t_ctx select 'ov', api.admin_recon_overview()::text;
insert into t_ctx select 'bl', api.admin_recon_breaks('open', null, 'critical', 3, null)::text;
insert into t_ctx select 'bl2', api.admin_recon_breaks('open', 'duplicate_payment', null, 25, null)::text;
insert into t_ctx select 'rn', api.admin_recon_runs(3)::text;
select set_config('request.jwt.claims', '{"sub":"f1870000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select lives_ok($$select api.admin_recon_breaks()$$, 'N. the checker can read too');
select throws_ok($$select api.admin_recon_breaks('weird')$$, 'P0001', 'invalid_input', 'N. a bad status filter is refused');
reset role;
select is((select string_agg(k, ',' order by k) from (select distinct jsonb_object_keys(v::jsonb) k from t_ctx where k = 'ov') s), 'awaiting_settlement,last_runs,open_by_severity,open_by_type,pollers',
          'N. the overview has a fixed key set');
select is((select v::jsonb -> 'open_by_type' ->> 'unknown_payment' from t_ctx where k = 'ov'), '1', 'N. counts by type');
select is((select jsonb_array_length(v::jsonb -> 'items')::text || '|' || ((v::jsonb ->> 'next_after') is not null)::text from t_ctx where k = 'bl'), '3|true', 'N. a page of three critical findings with a cursor');
select is((select count(*)::int from jsonb_array_elements((select v::jsonb -> 'items' from t_ctx where k = 'bl2')) e), 2, 'N. the filter by type: two open duplicate payments');
select is((select string_agg(k, ',' order by k) from (select distinct jsonb_object_keys(e) k from jsonb_array_elements((select v::jsonb -> 'items' from t_ctx where k = 'bl')) e) s),
          'actual_paise,amount_paise,cleared_at,detail,expected_paise,first_seen_at,id,last_seen_at,owner,seen_count,severity,status,subject_id,subject_type,suggested_fix,type',
          'N. the break key set: ids, codes and amounts only');
select is((select jsonb_array_length(v::jsonb) from t_ctx where k = 'rn'), 3, 'N. the run list honours its limit');
select is((select (v::jsonb -> 0 ->> 'id')::bigint > (v::jsonb -> 1 ->> 'id')::bigint from t_ctx where k = 'rn'), true, 'N. newest run first');

select * from finish();
rollback;
