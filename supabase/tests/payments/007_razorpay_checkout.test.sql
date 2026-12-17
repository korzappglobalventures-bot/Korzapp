-- pgTAP: Razorpay slice S2 (migration 0184, DBSCHEMA C-184): provider branch of create_payment_intent, prepaid.disabled, the database MODEL GUARD,
-- the Edge Function support functions, the success-callback fast path with its four checks, and the 05 s37 replay set on a razorpay intent.
-- No Razorpay call is made: provider order ids are fake strings the Edge Function would have stored.
-- Orders are placed through the real api.place_order (prepaid) like 003. Fixtures roll back. Ids are hex uuids prefixed 6e / c6e / ade / cae / cbe.
-- Run: supabase test db  (or the CI job); never against hosted dev.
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
  ('5e000000-0000-7000-8000-000000000001', '0c6e0000-0000-7000-8000-0000000000a1', 'Rz One', 'Rz One Pvt Ltd', 'rz-s1', 'A', '08AAAAA0061A1Z5', '08', 'approved', 'enabled', now(), '0c6e0000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('6e000000-0000-7000-8000-000000000001', '5e000000-0000-7000-8000-000000000001', 'W1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('5e000000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('7e000000-0000-7000-8000-000000000001', 'rz-cat', 'Rz Category', 'rz-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('de000000-0000-7000-8000-000000000001', '5e000000-0000-7000-8000-000000000001', '7e000000-0000-7000-8000-000000000001', 'Rz vase', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('ae000000-0000-7000-8000-000000000001', 'de000000-0000-7000-8000-000000000001', 'RZ', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('ee000000-0000-7000-8000-000000000001', 'de000000-0000-7000-8000-000000000001', '5e000000-0000-7000-8000-000000000001', 'rz-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('ae000000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0c6e0000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('ae000000-0000-7000-8000-000000000001', '6e000000-0000-7000-8000-000000000001', '5e000000-0000-7000-8000-000000000001', 100, '0c6e0000-0000-7000-8000-0000000000a2');

insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ade' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, ('c6e' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid,
       'U' || n || ' Home', '+91999961000' || n, n || ' Main Road', 'Jaipur', '08', '302001'
  from generate_series(1, 5) n;
insert into cart.cart (id, user_id, pincode)
select ('cae' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, ('c6e' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, '302001'
  from generate_series(1, 5) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cbe00000-0000-7000-8000-00000000000' || n)::uuid, ('cae' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid,
       'ae000000-0000-7000-8000-000000000001', '5e000000-0000-7000-8000-000000000001', 1, '{}', 50000
  from generate_series(1, 5) n;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6e00001-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-rz-1', 'prepaid', 'ade00001-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6e00002-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-rz-2', 'prepaid', 'ade00002-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6e00003-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-rz-3', 'prepaid', 'ade00003-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6e00004-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p4', api.place_order('k-rz-4', 'prepaid', 'ade00004-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6e00005-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p5', api.place_order('k-rz-5', 'prepaid', 'ade00005-0000-7000-8000-000000000001');
reset role;
select is((select count(*)::int from res where tag like 'p%'), 5, 'A. five prepaid orders were placed');

-- ============================================================================
-- B. Structure and privileges
-- ============================================================================
select has_column('payments', 'payment_intent', 'pa_attempt_no', 'B. payment_intent.pa_attempt_no exists');
select has_column('payments', 'payment_intent', 'pa_key_mode', 'B. payment_intent.pa_key_mode exists');
select has_table('payments', 'fastpath_attempt', 'B. fastpath_attempt exists');
select ok((select relrowsecurity from pg_class where oid = 'payments.fastpath_attempt'::regclass), 'B. fastpath_attempt has RLS on (deny-all)');
select is((select enabled::text || '|' || kind from platform.feature_flag where key = 'prepaid.disabled'), 'false|kill_switch', 'B. prepaid.disabled is a kill switch seeded OFF');
select is((select array_agg(f order by f) from unnest(array['api.payment_order_begin(uuid,text,text)', 'api.payment_order_attach(uuid,int,text,text)',
            'api.payment_order_bump(uuid,int)', 'api.payment_order_resolve(uuid,int,text,text)',
            'api.payment_fastpath_apply(uuid,uuid,text,text,bigint,text,text)']) f
           where has_function_privilege('service_role', f, 'execute') and not has_function_privilege('authenticated', f, 'execute')
             and not has_function_privilege('anon', f, 'execute')),
          array['api.payment_fastpath_apply(uuid,uuid,text,text,bigint,text,text)', 'api.payment_order_attach(uuid,int,text,text)',
                'api.payment_order_begin(uuid,text,text)', 'api.payment_order_bump(uuid,int)', 'api.payment_order_resolve(uuid,int,text,text)'],
          'B. the five Edge Function writers are service-role only');
select ok((select bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute')
                           and not has_function_privilege('service_role', f, 'execute'))
             from unnest(array['api.payment_options()', 'api.get_payment_state(uuid)', 'api.payment_order_context(uuid)', 'api.payment_fastpath_begin(uuid)']) f),
          'B. the four caller-side functions are authenticated only');
select ok((select bool_and(prosecdef and exists (select 1 from unnest(proconfig) c where c = 'search_path=""')) from pg_proc
            where oid in ('api.payment_options()'::regprocedure, 'api.get_payment_state(uuid)'::regprocedure, 'api.payment_order_context(uuid)'::regprocedure,
                          'api.payment_fastpath_begin(uuid)'::regprocedure, 'api.payment_order_begin(uuid,text,text)'::regprocedure,
                          'api.payment_order_attach(uuid,int,text,text)'::regprocedure, 'api.payment_order_bump(uuid,int)'::regprocedure,
                          'api.payment_order_resolve(uuid,int,text,text)'::regprocedure, 'api.payment_fastpath_apply(uuid,uuid,text,text,bigint,text,text)'::regprocedure)),
          'B. every new api function is SECURITY DEFINER with search_path pinned');

-- ============================================================================
-- C. The mock path is unchanged; prepaid.disabled stops NEW intents only (U4)
-- ============================================================================
select is(payments.provider_in_force(), 'mock', 'C. no config row: the provider is mock');
update platform.feature_flag set enabled = true where key = 'prepaid.disabled';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6e00004-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.create_payment_intent(%L, 'k-dis')$$, (select r ->> 'order_id' from res where tag = 'p4')), 'P0001', 'prepaid_disabled',
                 'C. with the switch ON a new intent is refused');
select is((select (api.payment_options() ->> 'prepaid_open')), 'false', 'C. payment_options says prepaid is closed');
reset role;
select is((select count(*)::int from payments.payment_intent where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p4')), 0, 'C. the refusal created no intent');
update platform.feature_flag set enabled = false where key = 'prepaid.disabled';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6e00004-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i4', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p4'), 'k-mock-4');
reset role;
select is((select r ->> 'provider' from res where tag = 'i4'), 'mock', 'C. default provider mock');
select ok((select r ->> 'provider_order_id' from res where tag = 'i4') ~ '^mock_order_[0-9a-f]{32}$', 'C. the mock still generates its order id');
select is((select r ->> 'attempt_no' from res where tag = 'i4'), '1', 'C. attempt_no 1');
-- a switch turned ON later does not touch an intent that is already open
update platform.feature_flag set enabled = true where key = 'prepaid.disabled';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6e00004-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p4'), 'k-mock-4b') ->> 'payment_intent_id'),
          (select r ->> 'payment_intent_id' from res where tag = 'i4'), 'C. an already open intent is returned even with the switch on');
reset role;
update platform.feature_flag set enabled = false where key = 'prepaid.disabled';

-- ============================================================================
-- D. Razorpay provider: intent without a provider order, then the Edge Function steps (U1)
-- ============================================================================
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('payments.pa_provider', 'global', '"razorpay"'::jsonb, 'text', tstzrange('2026-01-01+00', null),
        '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(payments.provider_in_force(), 'razorpay', 'D. the approved row switches the provider');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6e00001-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i1', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p1'), 'k-rz-pi-1');
insert into res select 'st1', api.get_payment_state((select (r ->> 'order_id')::uuid from res where tag = 'p1'));
insert into res select 'opt1', api.payment_options();
insert into res select 'ctx1', api.payment_order_context((select (r ->> 'order_id')::uuid from res where tag = 'p1'));
reset role;
select is((select r ->> 'provider' from res where tag = 'i1'), 'razorpay', 'D. the intent carries provider razorpay');
select is((select r -> 'provider_order_id' from res where tag = 'i1'), 'null'::jsonb, 'D. no provider order yet (the Edge Function creates it)');
select is((select r ->> 'amount_paise' from res where tag = 'i1'), '50000', 'D. the amount is the order grand total');
select is((select r ->> 'state' from res where tag = 'st1'), 'awaiting', 'D. get_payment_state: awaiting');
select ok(not ((select r from res where tag = 'st1') ? 'pa_order_id') and not ((select r from res where tag = 'st1') ? 'provider_order_id'), 'D. the customer state carries no provider order id');
select ok((select (r ->> 'seconds_left')::int between 1 and 3600 from res where tag = 'st1'), 'D. seconds_left is the hold that remains');
select is((select r ->> 'timeout_margin_seconds' from res where tag = 'st1'), '60', 'D. the margin defaults to 60 seconds');
select is((select r ->> 'provider' || '|' || (r ->> 'prepaid_open') from res where tag = 'opt1'), 'razorpay|true', 'D. payment_options: razorpay, open');
select is((select r ->> 'user_id' from res where tag = 'ctx1'), 'c6e00001-0000-7000-8000-000000000001', 'D. the context names the caller');
select is((select r ->> 'intent_id' from res where tag = 'ctx1'), (select r ->> 'payment_intent_id' from res where tag = 'i1'), 'D. the context names the intent');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6e00004-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.payment_order_context(%L)$$, (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'not_found', 'D. another customer: not_found (context)');
select throws_ok(format($$select api.get_payment_state(%L)$$, (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'not_found', 'D. another customer: not_found (state)');
reset role;
set local role anon;
select throws_ok(format($$select api.get_payment_state(%L)$$, (select r ->> 'order_id' from res where tag = 'p1')), '42501', null, 'D. anon cannot read the state');
reset role;

-- the model guard, live mode without the row
set local role service_role;
select throws_ok(format($$select api.payment_order_begin(%L, 'live', null)$$, (select r ->> 'payment_intent_id' from res where tag = 'i1')),
                 'P0001', 'payment_model_not_approved', 'D. NO ROW, NO LIVE PAYMENT: begin refuses mode live');
select throws_ok(format($$select api.payment_order_attach(%L, 1, 'order_RZTEST000000000001', 'live')$$, (select r ->> 'payment_intent_id' from res where tag = 'i1')),
                 'P0001', 'payment_model_not_approved', 'D. attach refuses mode live');
select throws_ok(format($$select api.payment_order_begin(%L, 'staging', null)$$, (select r ->> 'payment_intent_id' from res where tag = 'i1')),
                 'P0001', 'invalid_input', 'D. an unknown key mode is invalid_input');
reset role;
select throws_ok(format($$update payments.payment_intent set pa_key_mode = 'live' where id = %L$$, (select r ->> 'payment_intent_id' from res where tag = 'i1')),
                 'P0001', 'payment_model_not_approved', 'D. not even a hand-written UPDATE can store mode live without the row');
-- an unapproved or unknown-valued row is not an approval
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('payments.model', 'global', '"route"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', 'pgTAP draft');
select is(payments.model_approved(), false, 'D. a draft payments.model row does not approve');
delete from platform.config_value where key = 'payments.model';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('payments.model', 'global', '"single_step"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(payments.model_approved(), false, 'D. an approved row with an unknown model does not approve');
delete from platform.config_value where key = 'payments.model';

-- test mode: begin, attach
set local role service_role;
insert into res select 'b1', api.payment_order_begin((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1'), 'test', repeat('a', 64));
insert into res select 'b1b', api.payment_order_begin((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1'), 'test', repeat('a', 64));
select throws_ok(format($$select api.payment_order_begin(%L, 'test', %L)$$, (select r ->> 'payment_intent_id' from res where tag = 'i1'), repeat('b', 64)),
                 'P0001', 'idempotency_conflict', 'D. a retry with a different request body is refused (idempotency_conflict)');
reset role;
select is((select r ->> 'attempt_no' || '|' || (r ->> 'action_status') from res where tag = 'b1'), '1|intended', 'D. begin writes the action row (intended)');
select is((select r ->> 'action_status' from res where tag = 'b1b'), 'intended', 'D. a repeated begin is the same row');
select is((select a.kind || '|' || a.provider || '|' || a.status from payments.provider_action a
            where a.key = 'pi_' || (select r ->> 'payment_intent_id' from res where tag = 'i1') || '_1'), 'pi|razorpay|intended', 'D. action key pi_{intent}_{attempt}');
set local role service_role;
select lives_ok(format($$select api.payment_order_attach(%L, 1, 'order_RZTEST000000000001', 'test')$$, (select r ->> 'payment_intent_id' from res where tag = 'i1')), 'D. attach stores the provider order');
select lives_ok(format($$select api.payment_order_attach(%L, 1, 'order_RZTEST000000000001', 'test')$$, (select r ->> 'payment_intent_id' from res where tag = 'i1')), 'D. a repeated attach of the same id is a no-op');
select throws_ok(format($$select api.payment_order_attach(%L, 1, 'order_RZOTHER00000000009', 'test')$$, (select r ->> 'payment_intent_id' from res where tag = 'i1')),
                 'P0001', 'invalid_state', 'D. a different provider order cannot replace the stored one without a bump');
select throws_ok(format($$select api.payment_order_attach(%L, 2, 'order_RZOTHER00000000009', 'test')$$, (select r ->> 'payment_intent_id' from res where tag = 'i1')),
                 'P0001', 'invalid_state', 'D. a wrong attempt number is refused');
reset role;
select is((select pa_order_id || '|' || pa_key_mode || '|' || pa_attempt_no from payments.payment_intent where id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1')),
          'order_RZTEST000000000001|test|1', 'D. the intent holds the provider order, mode test, attempt 1');
select is((select a.status || '|' || a.provider_id from payments.provider_action a where a.key = 'pi_' || (select r ->> 'payment_intent_id' from res where tag = 'i1') || '_1'),
          'done|order_RZTEST000000000001', 'D. the action row is done with the provider id');
-- live is allowed ONLY with the approved row
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('payments.model', 'global', '"route"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(payments.model_approved(), true, 'D. an approved payments.model row says route');
set local role service_role;
select lives_ok(format($$select api.payment_order_begin(%L, 'live', %L)$$, (select r ->> 'payment_intent_id' from res where tag = 'i1'), repeat('a', 64)), 'D. with the approved row begin accepts mode live');
reset role;
delete from platform.config_value where key = 'payments.model';

-- ============================================================================
-- E. The success-callback fast path (U1): four checks, rate limit, then the EXISTING apply
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6e00001-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'fp1', api.payment_fastpath_begin((select (r ->> 'order_id')::uuid from res where tag = 'p1'));
reset role;
select is((select r ->> 'pa_order_id' || '|' || (r ->> 'amount_paise') from res where tag = 'fp1'), 'order_RZTEST000000000001|50000', 'E. fastpath_begin returns what the provider payment must match');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6e00004-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.payment_fastpath_begin(%L)$$, (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'not_found', 'E. another customer cannot start the fast path');
reset role;

set local role service_role;
select throws_ok(format($$select api.payment_fastpath_apply('c6e00004-0000-7000-8000-000000000001', %L, 'order_RZTEST000000000001', 'pay_RZ1', 50000, 'captured', 'upi')$$,
                        (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'fastpath_not_owner', 'E. CHECK 4: the caller must own the order');
select throws_ok(format($$select api.payment_fastpath_apply('c6e00001-0000-7000-8000-000000000001', %L, 'order_SOMEONEELSE000001', 'pay_RZ1', 50000, 'captured', 'upi')$$,
                        (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'fastpath_order_mismatch', 'E. CHECK 1: the payment belongs to a different provider order');
select throws_ok(format($$select api.payment_fastpath_apply('c6e00001-0000-7000-8000-000000000001', %L, 'order_RZTEST000000000001', 'pay_RZ1', 49999, 'captured', 'upi')$$,
                        (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'fastpath_amount_mismatch', 'E. CHECK 2: the amount differs from the intent');
select throws_ok(format($$select api.payment_fastpath_apply('c6e00001-0000-7000-8000-000000000001', %L, 'order_RZTEST000000000001', 'pay_RZ1', 50000, 'authorized', 'upi')$$,
                        (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'fastpath_not_captured', 'E. CHECK 3: the provider does not say captured');
select throws_ok(format($$select api.payment_fastpath_apply('c6e00001-0000-7000-8000-000000000001', %L, 'order_RZTEST000000000001', 'pay_RZ1', 50000, 'failed', 'upi')$$,
                        (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'fastpath_not_captured', 'E. a failed payment is not captured either');
reset role;
select is((select status from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 'pending_payment', 'E. every refused check changed nothing');
select is((select count(*)::int from payments.payment_attempt where intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1')), 0, 'E. and wrote no attempt');

set local role service_role;
insert into res select 'fa1', api.payment_fastpath_apply('c6e00001-0000-7000-8000-000000000001', (select (r ->> 'order_id')::uuid from res where tag = 'p1'),
                                                          'order_RZTEST000000000001', 'pay_RZ1', 50000, 'captured', 'upi');
insert into res select 'fa1b', api.payment_fastpath_apply('c6e00001-0000-7000-8000-000000000001', (select (r ->> 'order_id')::uuid from res where tag = 'p1'),
                                                           'order_RZTEST000000000001', 'pay_RZ1', 50000, 'captured', 'upi');
reset role;
select is((select r ->> 'result' || '|' || (r ->> 'order_status') from res where tag = 'fa1'), 'captured|confirmed', 'E. all four checks pass: captured and confirmed through the existing apply');
select is((select r ->> 'result' from res where tag = 'fa1b'), 'captured', 'E. a repeat is the same answer');
select is((select count(*)::int from ledger.journal_entry e where e.idempotency_key = 'capture:' || (select r ->> 'payment_id' from res where tag = 'fa1')), 1, 'E. one capture ledger entry');
select is((select count(*)::int from payments.payment_attempt where intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1')), 1, 'E. one attempt');
-- the webhook arrives afterwards for the same payment: the same idempotent apply, nothing doubles
select is((api.apply_payment_captured('razorpay', 'order_RZTEST000000000001', 'pay_RZ1', 50000, 'upi') ->> 'result'), 'captured', 'E. the later webhook for the same payment is the same result');
select is((select count(*)::int from ledger.journal_entry e where e.idempotency_key = 'capture:' || (select r ->> 'payment_id' from res where tag = 'fa1')), 1, 'E. still one ledger entry');
-- a second, different payment on the same order
set local role service_role;
select is((api.payment_fastpath_apply('c6e00001-0000-7000-8000-000000000001', (select (r ->> 'order_id')::uuid from res where tag = 'p1'),
                                       'order_RZTEST000000000001', 'pay_RZ1_second', 50000, 'captured', 'card') ->> 'result'), 'duplicate_capture',
          'E. TWO PAYMENTS ON ONE ORDER: the second is a duplicate_capture');
reset role;
select is((select count(*)::int from ledger.journal_entry e where e.source_id = (select r ->> 'payment_id' from res where tag = 'fa1')), 1, 'E. the duplicate posted nothing');
-- fast path on a mock intent
set local role service_role;
select throws_ok(format($$select api.payment_fastpath_apply('c6e00004-0000-7000-8000-000000000001', %L, 'mock_order_x', 'pay_x', 50000, 'captured', 'upi')$$,
                        (select r ->> 'order_id' from res where tag = 'p4')), 'P0001', 'no_payment_intent', 'E. a mock intent has no fast path');
reset role;
-- rate limit per order (default 5 a minute): U1 already made one call above
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6e00001-0000-7000-8000-000000000001","role":"authenticated"}', true);
select lives_ok(format($$select api.payment_fastpath_begin(%L)$$, (select r ->> 'order_id' from res where tag = 'p1')), 'E. second call in the minute');
select lives_ok(format($$select api.payment_fastpath_begin(%L)$$, (select r ->> 'order_id' from res where tag = 'p1')), 'E. third');
select lives_ok(format($$select api.payment_fastpath_begin(%L)$$, (select r ->> 'order_id' from res where tag = 'p1')), 'E. fourth');
select lives_ok(format($$select api.payment_fastpath_begin(%L)$$, (select r ->> 'order_id' from res where tag = 'p1')), 'E. fifth');
select throws_ok(format($$select api.payment_fastpath_begin(%L)$$, (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'rate_limited', 'E. the sixth call in a minute is rate_limited (per order)');
reset role;

-- ============================================================================
-- F. U2: failed payment reuses the provider order; replace after 404; mismatch; duplicate
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6e00002-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i2', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p2'), 'k-rz-pi-2');
reset role;
set local role service_role;
select lives_ok(format($$select api.payment_order_begin(%L, 'test', null)$$, (select r ->> 'payment_intent_id' from res where tag = 'i2')), 'F. begin');
select lives_ok(format($$select api.payment_order_attach(%L, 1, 'order_RZTEST000000000002', 'test')$$, (select r ->> 'payment_intent_id' from res where tag = 'i2')), 'F. attach');
reset role;
select is((api.apply_payment_failed('razorpay', 'order_RZTEST000000000002', 'pay_RZ2_f', 'BAD_REQUEST_ERROR') ->> 'result'), 'failed', 'F. a failed payment webhook marks the intent failed');
select is((select status from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'p2')), 'pending_payment', 'F. the order stays pending_payment');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6e00002-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'st2', api.get_payment_state((select (r ->> 'order_id')::uuid from res where tag = 'p2'));
insert into res select 'i2b', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p2'), 'k-rz-pi-2b');
reset role;
select is((select r ->> 'state' from res where tag = 'st2'), 'failed', 'F. get_payment_state: failed (the customer may try again)');
select is((select r ->> 'status' || '|' || (r ->> 'provider_order_id') || '|' || (r ->> 'attempt_no') from res where tag = 'i2b'), 'created|order_RZTEST000000000002|1',
          'F. the retry reopens the SAME provider order, same attempt number');
-- Razorpay says 404 for that order: the Edge Function asks for a new attempt
set local role service_role;
select is((api.payment_order_bump((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i2'), 1) ->> 'attempt_no'), '2', 'F. bump: attempt 2');
select throws_ok(format($$select api.payment_order_bump(%L, 1)$$, (select r ->> 'payment_intent_id' from res where tag = 'i2')), 'P0001', 'invalid_state', 'F. a stale attempt number cannot bump again');
select lives_ok(format($$select api.payment_order_begin(%L, 'test', null)$$, (select r ->> 'payment_intent_id' from res where tag = 'i2')), 'F. begin for attempt 2 (a new action row)');
select lives_ok(format($$select api.payment_order_attach(%L, 2, 'order_RZTEST000000000022', 'test')$$, (select r ->> 'payment_intent_id' from res where tag = 'i2')), 'F. attach the new provider order');
reset role;
select is((select a.status || '|' || coalesce(a.result_code, '') from payments.provider_action a where a.key = 'pi_' || (select r ->> 'payment_intent_id' from res where tag = 'i2') || '_1'),
          'done|', 'F. attempt 1 stays done (a done action is final; only the attempt counter moved)');
select is((select count(*)::int from payments.provider_action where key like 'pi\_' || (select r ->> 'payment_intent_id' from res where tag = 'i2') || '\_%'), 2, 'F. two action rows (one per attempt)');
select is((api.apply_payment_captured('razorpay', 'order_RZTEST000000000022', 'pay_RZ2_bad', 49999, 'card') ->> 'result'), 'amount_mismatch', 'F. AMOUNT TAMPERING: a payment of another amount is a mismatch, nothing confirmed');
select is((select status from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'p2')), 'pending_payment', 'F. the order did not change');
select is((api.apply_payment_captured('razorpay', 'order_RZTEST000000000022', 'pay_RZ2_ok', 50000, 'upi') ->> 'result'), 'captured', 'F. the right amount captures');
select is((api.apply_payment_captured('razorpay', 'order_RZTEST000000000022', 'pay_RZ2_dup', 50000, 'upi') ->> 'result'), 'duplicate_capture', 'F. a second payment is duplicate_capture');
select is((api.apply_payment_failed('razorpay', 'order_RZTEST000000000022', 'pay_RZ2_late_fail', 'x') ->> 'result'), 'ignored', 'F. a failure after the capture is ignored');
-- a bump while paid is refused
select is((select status from payments.payment_intent where id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i2')), 'captured', 'F. the intent is captured');
set local role service_role;
select throws_ok(format($$select api.payment_order_bump(%L, 2)$$, (select r ->> 'payment_intent_id' from res where tag = 'i2')), 'P0001', 'invalid_state', 'F. a captured intent cannot be bumped');
select throws_ok(format($$select api.payment_order_begin(%L, 'test', null)$$, (select r ->> 'payment_intent_id' from res where tag = 'i2')), 'P0001', 'invalid_state', 'F. nor begun again');
reset role;

-- ============================================================================
-- G. U3: reservation expiry versus a late payment
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6e00003-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i3', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p3'), 'k-rz-pi-3');
reset role;
set local role service_role;
select lives_ok(format($$select api.payment_order_begin(%L, 'test', null)$$, (select r ->> 'payment_intent_id' from res where tag = 'i3')), 'G. begin');
select lives_ok(format($$select api.payment_order_attach(%L, 1, 'order_RZTEST000000000003', 'test')$$, (select r ->> 'payment_intent_id' from res where tag = 'i3')), 'G. attach');
reset role;
-- the hold ran out and the sweeper gave the stock back
update oms."order" set status = 'payment_expired' where id = (select (r ->> 'order_id')::uuid from res where tag = 'p3');
update inventory.reservation set status = 'expired', expires_at = now() - interval '1 minute' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p3');
update inventory.stock set reserved = reserved - 1 where sku_id = 'ae000000-0000-7000-8000-000000000001' and location_id = '6e000000-0000-7000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6e00003-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'st3', api.get_payment_state((select (r ->> 'order_id')::uuid from res where tag = 'p3'));
select throws_ok(format($$select api.payment_order_context(%L)$$, (select r ->> 'order_id' from res where tag = 'p3')), 'P0001', 'invalid_state', 'G. an expired order cannot start a payment (context)');
reset role;
select is((select r ->> 'state' from res where tag = 'st3'), 'expired', 'G. get_payment_state: expired');
set local role service_role;
select throws_ok(format($$select api.payment_order_begin(%L, 'test', null)$$, (select r ->> 'payment_intent_id' from res where tag = 'i3')), 'P0001', 'invalid_state', 'G. begin refuses an expired order');
reset role;
select is((api.apply_payment_captured('razorpay', 'order_RZTEST000000000003', 'pay_RZ3', 50000, 'wallet') ->> 'result'), 'captured',
          'G. a payment that lands after the hold re-reserves and confirms (stock was available)');
select is((select status from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'p3')), 'confirmed', 'G. payment_expired -> confirmed');

-- ============================================================================
-- H. U5: per-user rate limit, switch ON blocks a first provider order, the paid state
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6e00005-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i5', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p5'), 'k-rz-pi-5');
reset role;
update platform.feature_flag set enabled = true where key = 'prepaid.disabled';
set local role service_role;
select throws_ok(format($$select api.payment_order_begin(%L, 'test', null)$$, (select r ->> 'payment_intent_id' from res where tag = 'i5')), 'P0001', 'prepaid_disabled',
                 'H. with the switch ON an intent with no provider order yet cannot get one');
reset role;
update platform.feature_flag set enabled = false where key = 'prepaid.disabled';
set local role service_role;
select lives_ok(format($$select api.payment_order_begin(%L, 'test', null)$$, (select r ->> 'payment_intent_id' from res where tag = 'i5')), 'H. switch off again: begin works');
select lives_ok(format($$select api.payment_order_attach(%L, 1, 'order_RZTEST000000000005', 'test')$$, (select r ->> 'payment_intent_id' from res where tag = 'i5')), 'H. attach');
reset role;
update platform.feature_flag set enabled = true where key = 'prepaid.disabled';
set local role service_role;
select lives_ok(format($$select api.payment_order_begin(%L, 'test', null)$$, (select r ->> 'payment_intent_id' from res where tag = 'i5')),
                'H. switch ON: a provider order that already exists is not cut off (a retry on it works)');
reset role;
update platform.feature_flag set enabled = false where key = 'prepaid.disabled';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('payments.fastpath.max_per_minute', 'global', '1'::jsonb, 'int', tstzrange('2026-01-01+00', null),
        '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6e00005-0000-7000-8000-000000000001","role":"authenticated"}', true);
select lives_ok(format($$select api.payment_fastpath_begin(%L)$$, (select r ->> 'order_id' from res where tag = 'p5')), 'H. first call of the user in the minute');
select throws_ok(format($$select api.payment_fastpath_begin(%L)$$, (select r ->> 'order_id' from res where tag = 'p5')), 'P0001', 'rate_limited', 'H. the approved per-user limit (1) is honoured');
insert into res select 'st1p', api.get_payment_state((select (r ->> 'order_id')::uuid from res where tag = 'p5'));
reset role;
delete from platform.config_value where key = 'payments.fastpath.max_per_minute';
select is((select r ->> 'state' from res where tag = 'st1p'), 'awaiting', 'H. an unpaid, open order is awaiting');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6e00001-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.get_payment_state((select (r ->> 'order_id')::uuid from res where tag = 'p1')) ->> 'state'), 'paid', 'H. U1 order: paid');
reset role;

select * from finish();
rollback;
