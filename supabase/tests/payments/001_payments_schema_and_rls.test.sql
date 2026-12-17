-- pgTAP: payments schema, constraints, webhook dedupe, partitioning, ownership, privileges and RLS (migration 0012).
-- docs/DBSCHEMA.md section 12; docs/05-system-design.md D8 (verify, persist with a unique event id, process async).
-- Payments never posts money (no ledger access): asserted below as "no foreign key leaves the schema".
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure ----------
select has_schema('payments', 'schema payments exists');
select has_table('payments', t, 'payments.' || t || ' exists')
  from unnest(array['payment_intent','payment_attempt','refund','webhook_event_key','webhook_event']) as t;

select ok(c.relrowsecurity, c.oid::regclass::text || ' has row level security enabled')
  from pg_class c
 where c.oid in ('payments.payment_intent'::regclass, 'payments.payment_attempt'::regclass, 'payments.refund'::regclass,
                 'payments.webhook_event_key'::regclass, 'payments.webhook_event'::regclass);

-- ownership: schema, tables, partitions and functions belong to r_payments
select is(pg_get_userbyid(n.nspowner)::text, 'r_payments', 'schema payments is owned by r_payments')
  from pg_namespace n where n.nspname = 'payments';
select is(pg_get_userbyid(c.relowner)::text, 'r_payments', c.oid::regclass::text || ' is owned by r_payments')
  from pg_class c
 where c.relnamespace = 'payments'::regnamespace and c.relkind in ('r', 'p');
-- C-184 and C-201: seven helpers read platform.config_value and the model guard, which r_payments cannot read, so they stay owned by postgres
select is((select array_agg(distinct pg_get_userbyid(proowner)::text) from pg_proc where pronamespace = 'payments'::regnamespace
            and proname not in ('approved_cfg', 'cfg_int', 'provider_in_force', 'model_approved', 'assert_key_mode', 'tg_intent_key_mode_guard', 'model_is_route', 'is_dev_database', 'tg_mock_intent_latch', 'golive_gate', 'golive_row')),
          array['r_payments']::text[], 'every payments function is owned by r_payments');
select is((select array_agg(distinct pg_get_userbyid(proowner)::text) from pg_proc where pronamespace = 'payments'::regnamespace
            and proname in ('approved_cfg', 'cfg_int', 'provider_in_force', 'model_approved', 'assert_key_mode', 'tg_intent_key_mode_guard', 'model_is_route', 'is_dev_database', 'tg_mock_intent_latch', 'golive_gate', 'golive_row')),
          array['postgres']::text[], 'the seven config-reading helpers of C-184 and C-201 are owned by postgres');

-- no foreign key leaves the schema (docs/DBSCHEMA.md section 3.2): payments has no path into oms, ledger, returns ...
select is((select count(*)::int from pg_constraint k
            where k.contype = 'f' and k.connamespace = 'payments'::regnamespace
              and k.confrelid::regclass::text not like 'payments.%'),
          0, 'no cross-schema foreign keys in payments');

-- partitioning (monthly, never dropped)
select ok((select relkind = 'p' from pg_class where oid = 'payments.webhook_event'::regclass), 'webhook_event is partitioned');
select is((select count(*)::int from pg_inherits i
            where i.inhparent = 'payments.webhook_event'::regclass
              and (has_table_privilege('anon', i.inhrelid, 'SELECT') or has_table_privilege('authenticated', i.inhrelid, 'SELECT')
                   or has_table_privilege('anon', i.inhrelid, 'INSERT') or has_table_privilege('authenticated', i.inhrelid, 'INSERT')
                   or has_table_privilege('service_role', i.inhrelid, 'SELECT'))),
          0, 'no client privilege on any webhook_event partition');
select is((select count(*)::int from pg_inherits i
            where i.inhparent = 'payments.webhook_event'::regclass
              and not exists (select 1 from pg_trigger t where t.tgrelid = i.inhrelid and t.tgname = 'webhook_event_limited_update')),
          0, 'limited-update trigger is present on every webhook_event partition');
select is((select count(*)::int from pg_inherits i join pg_class c on c.oid = i.inhrelid
            where i.inhparent = 'payments.webhook_event'::regclass
              and pg_get_userbyid(c.relowner) <> 'r_payments'),
          0, 'every webhook_event partition (incl. default) is owned by r_payments');
select ok((select count(*) from pg_inherits where inhparent = 'payments.webhook_event'::regclass) >= 2,
          'pg_partman created the current partition (and a default)');
select is((select retention_keep_table from partman.part_config where parent_table = 'payments.webhook_event'), true,
          'webhook_event partitions are never dropped');
select ok((select partition_interval::interval = interval '1 month' from partman.part_config where parent_table = 'payments.webhook_event'),
          'webhook_event is partitioned monthly');

-- indexes the spec and the checklist (section 24) require
select ok(exists (select 1 from pg_indexes where schemaname = 'payments' and indexname = 'payment_intent_order'), 'payment_intent.order_id is indexed');
select ok(exists (select 1 from pg_indexes where schemaname = 'payments' and indexname = 'payment_intent_open_idx'), 'open-intent expiry index exists');
select ok(exists (select 1 from pg_indexes where schemaname = 'payments' and indexname = 'payment_attempt_intent'), 'payment_attempt.intent_id (FK) is indexed');
select ok(exists (select 1 from pg_indexes where schemaname = 'payments' and indexname = 'one_capture_per_intent'), 'one-capture-per-intent index exists');
select ok(exists (select 1 from pg_indexes where schemaname = 'payments' and indexname = 'refund_intent'), 'refund.intent_id (FK) is indexed');
select ok(exists (select 1 from pg_indexes where schemaname = 'payments' and indexname = 'refund_open_idx'), 'open-refund index exists');
select ok(exists (select 1 from pg_indexes where schemaname = 'payments' and indexname = 'webhook_event_pending_idx'), 'pending-webhook index exists');
select col_is_unique('payments', 'payment_intent', 'idempotency_key', 'payment_intent.idempotency_key is unique');
select col_is_unique('payments', 'payment_intent', 'pa_order_id', 'payment_intent.pa_order_id is unique');
select col_is_unique('payments', 'payment_attempt', 'pa_payment_id', 'payment_attempt.pa_payment_id is unique');
select col_is_unique('payments', 'refund', 'idempotency_key', 'refund.idempotency_key is unique');
select col_is_unique('payments', 'refund', 'pa_refund_id', 'refund.pa_refund_id is unique');
select col_is_pk('payments', 'webhook_event_key', array['provider','event_id']::name[], 'webhook_event_key is keyed by (provider, event_id)');

-- ---------- no client privileges ----------
select is(has_table_privilege(r.rname, t.tbl, p.priv), false, r.rname || ' has no ' || p.priv || ' on ' || t.tbl)
  from (values ('anon'), ('authenticated'), ('service_role')) r(rname)
 cross join (values ('payments.payment_intent'), ('payments.payment_attempt'), ('payments.refund'),
                    ('payments.webhook_event_key'), ('payments.webhook_event')) t(tbl)
 cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) p(priv);
select is(has_schema_privilege(r.rname, 'payments', 'USAGE'), false, r.rname || ' has no USAGE on schema payments')
  from (values ('anon'), ('authenticated'), ('service_role')) r(rname);

-- policy catalogue: finance read on three tables; webhook tables and sellers have none
select policies_are('payments', 'payment_intent',  array['finance_reads']::name[], 'payment_intent has only the finance read policy');
select policies_are('payments', 'payment_attempt', array['finance_reads']::name[], 'payment_attempt has only the finance read policy');
select policies_are('payments', 'refund',          array['finance_reads']::name[], 'refund has only the finance read policy');
select policies_are('payments', 'webhook_event_key', array[]::name[], 'webhook_event_key has no client policy (service path only)');
select policies_are('payments', 'webhook_event',     array[]::name[], 'webhook_event has no client policy (service path only)');

-- ---------- payment_intent ----------
select throws_ok(
  $$insert into payments.payment_intent (id, order_id, method, pa_provider, amount_paise, expires_at, idempotency_key)
    values ('e0000000-0000-7000-8000-000000000001', gen_random_uuid(), 'upi', 'mock', 100, now(), 'pi:bad-method')$$,
  '23514', null, 'method must be prepaid or cod');
select throws_ok(
  $$insert into payments.payment_intent (id, order_id, method, pa_provider, amount_paise, expires_at, idempotency_key)
    values ('e0000000-0000-7000-8000-000000000002', gen_random_uuid(), 'prepaid', 'mock', 0, now(), 'pi:zero')$$,
  '23514', null, 'amount must be positive (zero)');
select throws_ok(
  $$insert into payments.payment_intent (id, order_id, method, pa_provider, amount_paise, expires_at, idempotency_key)
    values ('e0000000-0000-7000-8000-000000000003', gen_random_uuid(), 'prepaid', 'mock', -100, now(), 'pi:neg')$$,
  '23514', null, 'amount must be positive (negative)');
select throws_ok(
  $$insert into payments.payment_intent (id, order_id, method, pa_provider, amount_paise, status, expires_at, idempotency_key)
    values ('e0000000-0000-7000-8000-000000000004', gen_random_uuid(), 'prepaid', 'mock', 100, 'bogus', now(), 'pi:bad-status')$$,
  '23514', null, 'intent status is restricted');
select throws_ok(
  $$insert into payments.payment_intent (id, order_id, method, pa_provider, amount_paise, idempotency_key)
    values ('e0000000-0000-7000-8000-000000000005', gen_random_uuid(), 'prepaid', 'mock', 100, 'pi:no-expiry')$$,
  '23502', null, 'expires_at is required');

insert into payments.payment_intent (id, order_id, method, pa_provider, amount_paise, pa_order_id, expires_at, idempotency_key)
values ('e1000000-0000-7000-8000-000000000001', 'f1000000-0000-7000-8000-000000000001', 'prepaid', 'mock', 125000,
        'pa-order-1', now() + interval '30 minutes', 'pi:f1000000-0000-7000-8000-000000000001');
select is((select status from payments.payment_intent where id = 'e1000000-0000-7000-8000-000000000001'), 'created', 'an intent defaults to created');
select is((select pa_provider from payments.payment_intent where id = 'e1000000-0000-7000-8000-000000000001'), 'mock', 'the PA provider is stored as given');
select is((select version from payments.payment_intent where id = 'e1000000-0000-7000-8000-000000000001'), 0, 'an intent starts at version 0');

select throws_ok(
  $$insert into payments.payment_intent (id, order_id, method, pa_provider, amount_paise, expires_at, idempotency_key)
    values ('e1000000-0000-7000-8000-000000000002', 'f1000000-0000-7000-8000-000000000001', 'prepaid', 'mock', 125000, now(), 'pi:f1000000-0000-7000-8000-000000000001')$$,
  '23505', null, 'the intent idempotency key is unique');
select throws_ok(
  $$insert into payments.payment_intent (id, order_id, method, pa_provider, amount_paise, pa_order_id, expires_at, idempotency_key)
    values ('e1000000-0000-7000-8000-000000000003', 'f1000000-0000-7000-8000-000000000003', 'prepaid', 'mock', 100, 'pa-order-1', now(), 'pi:dup-pa-order')$$,
  '23505', null, 'pa_order_id is unique');
select lives_ok(
  $$insert into payments.payment_intent (id, order_id, method, pa_provider, amount_paise, expires_at, idempotency_key)
    values ('e1000000-0000-7000-8000-000000000004', 'f1000000-0000-7000-8000-000000000004', 'cod', 'mock', 80000, now() + interval '1 day', 'pi:cod-1'),
           ('e1000000-0000-7000-8000-000000000005', 'f1000000-0000-7000-8000-000000000005', 'cod', 'mock', 90000, now() + interval '1 day', 'pi:cod-2')$$,
  'a COD intent is accepted and several intents may have no pa_order_id yet');
select lives_ok(
  $$update payments.payment_intent set status = 'refunded_partial' where id = 'e1000000-0000-7000-8000-000000000005'$$,
  'refunded_partial is a valid status');
select lives_ok(
  $$update payments.payment_intent set status = 'refunded_full' where id = 'e1000000-0000-7000-8000-000000000005'$$,
  'refunded_full is a valid status');

-- ---------- payment_attempt ----------
select throws_ok(
  $$insert into payments.payment_attempt (id, intent_id, status, amount_paise)
    values (gen_random_uuid(), 'e1000000-0000-7000-8000-000000000001', 'bogus', 100)$$,
  '23514', null, 'attempt status is restricted');
select throws_ok(
  $$insert into payments.payment_attempt (id, intent_id, status, amount_paise)
    values (gen_random_uuid(), 'e1000000-0000-7000-8000-000000000001', 'initiated', 0)$$,
  '23514', null, 'attempt amount must be positive');
select throws_ok(
  $$insert into payments.payment_attempt (id, intent_id, status, amount_paise)
    values (gen_random_uuid(), 'e9999999-0000-7000-8000-000000000999', 'initiated', 100)$$,
  '23503', null, 'an attempt must point at an existing intent');

select lives_ok(
  $$insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, instrument, amount_paise, failure_code)
    values ('a1000000-0000-7000-8000-000000000001', 'e1000000-0000-7000-8000-000000000001', 'pay-1', 'failed', 'upi', 125000, 'bank_declined'),
           ('a1000000-0000-7000-8000-000000000002', 'e1000000-0000-7000-8000-000000000001', 'pay-2', 'failed', 'card', 125000, 'timeout'),
           ('a1000000-0000-7000-8000-000000000003', 'e1000000-0000-7000-8000-000000000001', 'pay-3', 'pending', 'upi', 125000, null)$$,
  'several failed or pending attempts per intent are allowed');
select lives_ok(
  $$insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, instrument, amount_paise, captured_at)
    values ('a1000000-0000-7000-8000-000000000004', 'e1000000-0000-7000-8000-000000000001', 'pay-4', 'captured', 'upi', 125000, now())$$,
  'the first captured attempt is accepted');
select throws_ok(
  $$insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, amount_paise, captured_at)
    values ('a1000000-0000-7000-8000-000000000005', 'e1000000-0000-7000-8000-000000000001', 'pay-5', 'captured', 125000, now())$$,
  '23505', null, 'at most one captured attempt per intent');
select lives_ok(
  $$insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, amount_paise, captured_at)
    values ('a1000000-0000-7000-8000-000000000006', 'e1000000-0000-7000-8000-000000000004', 'pay-6', 'captured', 80000, now())$$,
  'a captured attempt on a different intent is accepted');
select lives_ok(
  $$insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, amount_paise)
    values ('a1000000-0000-7000-8000-000000000007', 'e1000000-0000-7000-8000-000000000001', 'pay-7', 'reversed', 125000)$$,
  'a reversed attempt can sit beside the captured one');
select throws_ok(
  $$insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, amount_paise)
    values ('a1000000-0000-7000-8000-000000000008', 'e1000000-0000-7000-8000-000000000004', 'pay-1', 'initiated', 100)$$,
  '23505', null, 'pa_payment_id is unique');
select throws_ok(
  $$delete from payments.payment_intent where id = 'e1000000-0000-7000-8000-000000000001'$$,
  '23503', null, 'an intent with attempts cannot be deleted (ON DELETE RESTRICT)');

-- ---------- refund ----------
select throws_ok(
  $$insert into payments.refund (id, intent_id, reason, amount_paise, idempotency_key)
    values (gen_random_uuid(), 'e1000000-0000-7000-8000-000000000001', 'bogus', 100, 'rf:bad-reason')$$,
  '23514', null, 'refund reason is restricted');
select throws_ok(
  $$insert into payments.refund (id, intent_id, reason, amount_paise, idempotency_key)
    values (gen_random_uuid(), 'e1000000-0000-7000-8000-000000000001', 'return', 0, 'rf:zero')$$,
  '23514', null, 'refund amount must be positive');
select throws_ok(
  $$insert into payments.refund (id, intent_id, reason, amount_paise, status, idempotency_key)
    values (gen_random_uuid(), 'e1000000-0000-7000-8000-000000000001', 'return', 100, 'bogus', 'rf:bad-status')$$,
  '23514', null, 'refund status is restricted');
select throws_ok(
  $$insert into payments.refund (id, intent_id, reason, amount_paise, idempotency_key)
    values (gen_random_uuid(), 'e9999999-0000-7000-8000-000000000999', 'return', 100, 'rf:no-intent')$$,
  '23503', null, 'a refund must point at an existing intent');
select lives_ok(
  $$insert into payments.refund (id, intent_id, shipment_id, return_id, reason, amount_paise, pa_refund_id, idempotency_key)
    values ('b1000000-0000-7000-8000-000000000001', 'e1000000-0000-7000-8000-000000000001', gen_random_uuid(), 'f2000000-0000-7000-8000-000000000001',
            'return', 5000, 'pa-rf-1', 'rf_f2000000-0000-7000-8000-000000000001')$$,
  'a refund is accepted');
select is((select status from payments.refund where id = 'b1000000-0000-7000-8000-000000000001'), 'initiated', 'a refund defaults to initiated');
select throws_ok(
  $$insert into payments.refund (id, intent_id, reason, amount_paise, idempotency_key)
    values (gen_random_uuid(), 'e1000000-0000-7000-8000-000000000001', 'return', 5000, 'rf_f2000000-0000-7000-8000-000000000001')$$,
  '23505', null, 'the refund idempotency key is unique');
select throws_ok(
  $$insert into payments.refund (id, intent_id, reason, amount_paise, pa_refund_id, idempotency_key)
    values (gen_random_uuid(), 'e1000000-0000-7000-8000-000000000001', 'goodwill', 100, 'pa-rf-1', 'rf:other')$$,
  '23505', null, 'pa_refund_id is unique');
select lives_ok(
  $$insert into payments.refund (id, intent_id, reason, amount_paise, idempotency_key)
    values (gen_random_uuid(), 'e1000000-0000-7000-8000-000000000001', 'late_capture', 100, 'refund:pay-4:late'),
           (gen_random_uuid(), 'e1000000-0000-7000-8000-000000000001', 'cancel', 100, 'rf_cancel_f3000000-0000-7000-8000-000000000001')$$,
  'every reason in the spec list is accepted (late_capture, cancel)');
-- ---------- webhook dedupe (D8: persist with a unique event id) ----------
insert into payments.webhook_event_key (provider, event_id, received_at) values ('cashfree', 'evt-1', now());
select throws_ok(
  $$insert into payments.webhook_event_key (provider, event_id, received_at) values ('cashfree', 'evt-1', now())$$,
  '23505', null, 'the same (provider, event_id) cannot be recorded twice');
select lives_ok(
  $$insert into payments.webhook_event_key (provider, event_id, received_at) values ('cashfree', 'evt-2', now()), ('razorpay', 'evt-1', now())$$,
  'a different event id, or the same id from another provider, is a different key');
do $$
declare n int;
begin
  insert into payments.webhook_event_key (provider, event_id, received_at)
    values ('cashfree', 'evt-1', now()) on conflict do nothing;
  get diagnostics n = row_count;
  perform set_config('pgtap.dup_n', n::text, true);
  insert into payments.webhook_event_key (provider, event_id, received_at)
    values ('cashfree', 'evt-3', now()) on conflict do nothing;
  get diagnostics n = row_count;
  perform set_config('pgtap.first_n', n::text, true);
end $$;
select is(current_setting('pgtap.dup_n'), '0', 'INSERT ... ON CONFLICT DO NOTHING on a duplicate delivery inserts zero rows (the duplicate signal)');
select is(current_setting('pgtap.first_n'), '1', 'a first delivery inserts one row');

-- ---------- webhook_event ----------
select throws_ok(
  $$insert into payments.webhook_event (provider, event_id, event_type, signature_ok, payload, status)
    values ('cashfree', 'evt-bad', 'PAYMENT_SUCCESS', true, '{}', 'bogus')$$,
  '23514', null, 'webhook status is restricted');
select throws_ok(
  $$insert into payments.webhook_event (provider, event_id, event_type, signature_ok, payload)
    values ('cashfree', 'evt-bad', 'PAYMENT_SUCCESS', null, '{}')$$,
  '23502', null, 'signature_ok is required');
select throws_ok(
  $$insert into payments.webhook_event (provider, event_id, event_type, signature_ok, payload)
    values ('cashfree', 'evt-bad', 'PAYMENT_SUCCESS', true, null)$$,
  '23502', null, 'payload is required');

insert into payments.webhook_event (provider, event_id, event_type, signature_ok, payload)
values ('cashfree', 'evt-1', 'PAYMENT_SUCCESS', true, '{"data":{"k":"v"}}'),
       ('cashfree', 'evt-9', 'PAYMENT_FAILED', false, '{"tampered":true}');
select is((select status from payments.webhook_event where event_id = 'evt-1'), 'received', 'a webhook event defaults to received');
select is((select attempts from payments.webhook_event where event_id = 'evt-1'), 0, 'attempts default to 0');
select ok((select id is not null from payments.webhook_event where event_id = 'evt-1'), 'the id is generated');
select ok((select signature_ok = false from payments.webhook_event where event_id = 'evt-9'),
          'a bad signature is persisted with signature_ok = false (and is not processed)');
select ok((select tableoid::regclass::text not like '%default%' from payments.webhook_event where event_id = 'evt-1'),
          'a current event lands in a real monthly partition, not the default partition');
select is((select count(*)::int from payments.webhook_event w join pg_class c on c.oid = w.tableoid where c.relname like '%default%'), 0,
          'nothing is in the default partition');

-- only status, processed_at and attempts may change
select lives_ok(
  $$update payments.webhook_event set status = 'processed', processed_at = now(), attempts = attempts + 1 where event_id = 'evt-1'$$,
  'status, processed_at and attempts may be updated');
select is((select status from payments.webhook_event where event_id = 'evt-1'), 'processed', 'the update took effect');
select throws_ok($$update payments.webhook_event set payload = '{"edited":true}' where event_id = 'evt-1'$$,
                 'P0001', null, 'payload is never edited');
select throws_ok($$update payments.webhook_event set event_id = 'evt-1b' where event_id = 'evt-1'$$,
                 'P0001', null, 'event_id is never edited');
select throws_ok($$update payments.webhook_event set signature_ok = true where event_id = 'evt-9'$$,
                 'P0001', null, 'signature_ok is never edited (a tampered event cannot be re-labelled valid)');
select throws_ok($$update payments.webhook_event set received_at = received_at - interval '90 days' where event_id = 'evt-1'$$,
                 'P0001', null, 'received_at is never edited (no partition move)');
select throws_like($$update payments.webhook_event set provider = 'x' where event_id = 'evt-1'$$,
                   'append_only%', 'the refusal message is append_only');
select throws_ok($$delete from payments.webhook_event where event_id = 'evt-1'$$, 'P0001', null, 'webhook events are never deleted');
select throws_ok($$truncate payments.webhook_event$$, 'P0001', null, 'webhook_event cannot be truncated');
select is((select count(*)::int from payments.webhook_event), 2, 'both webhook events are still present');

-- ---------- clients cannot touch the tables or schema ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select 1 from payments.payment_intent$$, '42501', null, 'authenticated cannot read intents directly');
select throws_ok($$select 1 from payments.webhook_event$$, '42501', null, 'authenticated cannot read webhook events');
select throws_ok($$insert into payments.payment_intent (id, order_id, method, pa_provider, amount_paise, expires_at, idempotency_key)
                   values (gen_random_uuid(), gen_random_uuid(), 'prepaid', 'mock', 100, now(), 'pi:hack')$$,
                 '42501', null, 'authenticated cannot create an intent');
reset role;
set local role anon;
select throws_ok($$select 1 from payments.refund$$, '42501', null, 'anon cannot read refunds');
select throws_ok($$select 1 from payments.webhook_event_key$$, '42501', null, 'anon cannot read the webhook dedupe keys');
reset role;

-- ---------- policy behaviour ----------
-- finance.read is not in the 0005 permission seed (see the migration comment); grant it to finance_checker inside this
-- rolled-back transaction so the policy can be exercised.
insert into identity.permission (role_id, code)
select id, 'finance.read' from identity.role where code = 'finance_checker';
insert into identity.user_role (user_id, role_id, granted_by)
select 'f1f1f1f1-0000-7000-8000-0000000000f1'::uuid, id, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'finance_checker';
-- a seller owner: sellers get no payments policy
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select '5e5e5e5e-0000-7000-8000-0000000000e5'::uuid, id, '5e000000-0000-7000-8000-000000000001'::uuid,
       '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'seller_owner';

-- No client grants exist on `payments` (only `api` is exposed), so table privileges block clients first. To exercise the
-- RLS policies themselves, grant SELECT inside this rolled-back transaction only.
grant usage on schema payments to authenticated;
grant select on payments.payment_intent, payments.payment_attempt, payments.refund,
                payments.webhook_event_key, payments.webhook_event to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1f1f1f1-0000-7000-8000-0000000000f1","role":"authenticated","aal":"aal2"}', true);
-- scoped to this file's fixtures (e1...): real intents from other runs may exist in the database
select is((select count(*)::int from payments.payment_intent where id::text like 'e1000000-%'), 3, 'finance staff read every intent');
select is((select count(*)::int from payments.payment_attempt where intent_id::text like 'e1000000-%'), 6, 'finance staff read every attempt');
select is((select count(*)::int from payments.refund where intent_id::text like 'e1000000-%'), 3, 'finance staff read every refund');
select is((select count(*)::int from payments.webhook_event_key), 0, 'finance staff cannot read webhook dedupe keys (no policy)');
select is((select count(*)::int from payments.webhook_event), 0, 'finance staff cannot read webhook events (no policy)');
select throws_ok($$update payments.payment_intent set status = 'captured'$$, '42501', null, 'finance staff cannot write intents');

select set_config('request.jwt.claims', '{"sub":"5e5e5e5e-0000-7000-8000-0000000000e5","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from payments.payment_intent), 0, 'a seller owner sees no intents');
select is((select count(*)::int from payments.payment_attempt), 0, 'a seller owner sees no attempts');
select is((select count(*)::int from payments.refund), 0, 'a seller owner sees no refunds');

select set_config('request.jwt.claims', '{"sub":"c3c3c3c3-0000-7000-8000-0000000000c3","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from payments.payment_intent), 0, 'a customer sees no intents through the table (customer reads are via api.my_payments, not built here)');
reset role;

select * from finish();
rollback;
