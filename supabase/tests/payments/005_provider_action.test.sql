-- pgTAP: payments.provider_action, the explicit provider, and api.enqueue_payment_webhook (migration 0170, DBSCHEMA C-169).
-- docs/RAZORPAY-PLAN.md D1 and J "S1". No provider is called; this proves the action table and the enqueue gate only.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- the provider is explicit ----------
select is((select column_default from information_schema.columns
            where table_schema = 'payments' and table_name = 'payment_intent' and column_name = 'pa_provider'),
          null, 'pa_provider has no default any more');
select throws_ok(
  $$insert into payments.payment_intent (id, order_id, method, amount_paise, expires_at, idempotency_key)
    values (gen_random_uuid(), gen_random_uuid(), 'prepaid', 100, now(), 'pi:no-provider')$$,
  '23502', null, 'an intent without a provider is refused');

-- ---------- structure, ownership, privileges ----------
select has_table('payments', 'provider_action', 'payments.provider_action exists');
select ok((select relrowsecurity from pg_class where oid = 'payments.provider_action'::regclass), 'RLS is on');
select policies_are('payments', 'provider_action', array[]::name[], 'no client policy (deny-all)');
select is(pg_get_userbyid((select relowner from pg_class where oid = 'payments.provider_action'::regclass)), 'r_payments'::name,
          'owned by r_payments');
select is((select count(*)::int from pg_constraint k
            where k.contype = 'f' and k.conrelid = 'payments.provider_action'::regclass), 0, 'no foreign key');
select ok(not has_table_privilege('anon', 'payments.provider_action', 'select')
      and not has_table_privilege('authenticated', 'payments.provider_action', 'select')
      and not has_table_privilege('service_role', 'payments.provider_action', 'select'), 'no client privilege on the table');
select ok(not has_function_privilege('anon', 'payments.provider_action_intend(text,text,text,text)', 'execute')
      and not has_function_privilege('authenticated', 'payments.provider_action_intend(text,text,text,text)', 'execute')
      and not has_function_privilege('service_role', 'payments.provider_action_intend(text,text,text,text)', 'execute')
      and has_function_privilege('r_worker', 'payments.provider_action_intend(text,text,text,text)', 'execute'),
      'intend: worker only');
select ok(not has_function_privilege('authenticated', 'payments.provider_action_resolve(text,text,text,text)', 'execute')
      and has_function_privilege('r_worker', 'payments.provider_action_resolve(text,text,text,text)', 'execute'),
      'resolve: worker only');
select ok(not has_function_privilege('anon', 'api.enqueue_payment_webhook(text,text,jsonb)', 'execute')
      and not has_function_privilege('authenticated', 'api.enqueue_payment_webhook(text,text,jsonb)', 'execute')
      and has_function_privilege('service_role', 'api.enqueue_payment_webhook(text,text,jsonb)', 'execute'),
      'enqueue: service role only, no browser role');

-- ---------- intend ----------
select is(payments.provider_action_intend('rf_return_aaaaaaaa-0000-7000-8000-000000000001', 'rf', 'razorpay')->>'created', 'true',
          'first intend creates the row');
select is(length(payments.provider_action_intend('rf_return_aaaaaaaa-0000-7000-8000-000000000001', 'rf', 'razorpay')->>'wire_key'), 34,
          'the wire key is 34 characters');
select is(payments.provider_action_intend('rf_return_aaaaaaaa-0000-7000-8000-000000000001', 'rf', 'razorpay')->>'created', 'false',
          'a repeat returns the same row');
select is((select wire_key from payments.provider_action where key = 'rf_return_aaaaaaaa-0000-7000-8000-000000000001'),
          'rf' || left(encode(sha256(convert_to('rf_return_aaaaaaaa-0000-7000-8000-000000000001', 'UTF8')), 'hex'), 32),
          'wire key = kind + first 32 hex of sha256(key)');
select throws_ok($$select payments.provider_action_intend('rf_return_aaaaaaaa-0000-7000-8000-000000000001', 'rc', 'razorpay')$$,
                 'P0001', 'idempotency_conflict', 'same key, different kind: conflict');
select throws_ok($$select payments.provider_action_intend('rf_return_aaaaaaaa-0000-7000-8000-000000000001', 'rf', 'razorpay', repeat('a', 64))$$,
                 'P0001', 'idempotency_conflict', 'same key, a request hash that was not recorded: conflict');
select throws_ok($$select payments.provider_action_intend('x', 'zz', 'razorpay')$$, 'P0001', 'invalid_input', 'unknown kind');
select throws_ok($$select payments.provider_action_intend('x', 'rf', 'Razor Pay')$$, 'P0001', 'invalid_input', 'bad provider name');
select throws_ok($$select payments.provider_action_intend('x', 'rf', 'razorpay', 'nothex')$$, 'P0001', 'invalid_input', 'bad request hash');
select ok((select count(distinct wire_key) = 3 from (
            select (payments.provider_action_intend(k, 'rf', 'razorpay')->>'wire_key') as wire_key
              from unnest(array['rf_cancel_1','rf_reject_1','refund:1:late']) k) s), 'different business keys give different wire keys');
select throws_ok(
  $$insert into payments.provider_action (key, kind, provider, wire_key) values ('k1', 'rf', 'razorpay', 'rf' || repeat('0', 32))$$,
  '23514', null, 'a wire key that does not match the key is refused by the database');

-- ---------- resolve and immutability ----------
select is(payments.provider_action_resolve('rf_return_aaaaaaaa-0000-7000-8000-000000000001', 'unknown')->>'changed', 'true', 'intended -> unknown');
select is(payments.provider_action_resolve('rf_return_aaaaaaaa-0000-7000-8000-000000000001', 'done', 'rfnd_123', 'processed')->>'changed', 'true',
          'unknown -> done with the provider id');
select is((select provider_id from payments.provider_action where key = 'rf_return_aaaaaaaa-0000-7000-8000-000000000001'), 'rfnd_123', 'provider id stored');
select is(payments.provider_action_resolve('rf_return_aaaaaaaa-0000-7000-8000-000000000001', 'done', 'rfnd_123')->>'changed', 'false',
          'a repeated resolve is a no-op');
select throws_ok($$select payments.provider_action_resolve('rf_return_aaaaaaaa-0000-7000-8000-000000000001', 'failed')$$,
                 'P0001', null, 'done is final');
select throws_ok($$select payments.provider_action_resolve('nope', 'done')$$, 'P0001', 'not_found', 'unknown key');
select throws_ok($$update payments.provider_action set key = 'other' where key = 'rf_cancel_1'$$, 'P0001', null, 'the key cannot change');
select throws_ok($$update payments.provider_action set wire_key = 'rf' || repeat('1', 32) where key = 'rf_cancel_1'$$, 'P0001', null, 'the wire key cannot change');
select throws_ok($$delete from payments.provider_action where key = 'rf_cancel_1'$$, 'P0001', null, 'rows are never deleted');
select throws_ok($$truncate payments.provider_action$$, 'P0001', null, 'truncate is refused');
select lives_ok($$select payments.provider_action_resolve('rf_cancel_1', 'done', 'rfnd_a')$$, 'resolve sets the provider id once');
select throws_ok($$update payments.provider_action set provider_id = 'rfnd_b' where key = 'rf_cancel_1'$$, 'P0001', null, 'provider id is set once');

-- ---------- api.enqueue_payment_webhook ----------
create temp table enq (id bigint);
insert into enq select api.enqueue_payment_webhook('razorpay', '{"event":"payment.captured"}',
  '{"X-Razorpay-Signature":"abc","x-razorpay-event-id":"evt_1","content-type":"application/json","authorization":"secret","x-other":"y"}');
select ok((select id from enq) is not null, 'a message id is returned');
select is((select message->>'kind' from pgmq.q_payments where msg_id = (select id from enq)), 'webhook', 'message kind');
select is((select message->>'provider' from pgmq.q_payments where msg_id = (select id from enq)), 'razorpay', 'message provider');
select is((select message->>'raw_body' from pgmq.q_payments where msg_id = (select id from enq)), '{"event":"payment.captured"}', 'raw body unchanged');
select is((select message->'headers' from pgmq.q_payments where msg_id = (select id from enq)),
          '{"x-razorpay-signature":"abc","x-razorpay-event-id":"evt_1","content-type":"application/json"}'::jsonb,
          'only the three whitelisted headers, lower-case');
select throws_ok($$select api.enqueue_payment_webhook('razorpay', repeat('a', 262145), '{}')$$, 'P0001', 'payload_too_large', 'over 256 KB is refused');
select lives_ok($$select api.enqueue_payment_webhook('razorpay', repeat('a', 262144), '{}')$$, 'exactly 256 KB is accepted');
select throws_ok($$select api.enqueue_payment_webhook('razorpay', '', '{}')$$, 'P0001', 'invalid_input', 'empty body');
select throws_ok($$select api.enqueue_payment_webhook('Razor', 'x', '{}')$$, 'P0001', 'invalid_input', 'bad provider');
select throws_ok($$select api.enqueue_payment_webhook('razorpay', 'x', '[]')$$, 'P0001', 'invalid_input', 'headers must be an object');

select * from finish();
rollback;
