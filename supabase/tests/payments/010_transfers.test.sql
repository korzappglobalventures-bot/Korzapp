-- pgTAP: Route transfers, release, reversal, observation, converse guard (migrations 0199 and 0200, DBSCHEMA C-199, C-200, docs/RAZORPAY-PLAN.md slice S5).
-- NO Razorpay call exists: the provider's answers are simulated by calling the observation and result functions the worker calls.
-- Ids use the 'f1960000' prefix. Users: 01 customer, 02 owner S1, 03 owner S2, 04 finance_maker, 05 owner S3 (never linked), 06 seller-less customer.
-- Shipments (all prepaid, delivered 20 days ago, delivered ledger entries posted by the real trigger):
--   sh1 S1 10000 @500 bps -> net 9500   sh2 S2 20000 @1000 -> 18000   (order o1, intent 30000)
--   sh3 S1 150 @0 -> 150  sh4 S2 50 @0 -> dust                        (order o2, intent 200)
--   sh5 S1 1000 @0 -> 1000                                            (order o3, intent 1000)
--   sh6 S3 500 (S3 has no linked account)                             (order o4, intent 500)
--   sh7 S1 1000 against an intent of 100 (sum exceeds captured)       (order o5, intent 100)
--   sh8 S1 unit 1000, coupon 300 platform-funded, paid 700, @1000 -> commission base 1000, net 900, top-up 300, transfer 600  (order o6, intent 700)
-- Roles used: the test session (postgres) for worker-called functions, 'authenticated' with aal2 for the finance desk functions. Everything rolls back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

create function pg_temp.u(b int, n int) returns uuid language sql as $$ select ('f1960000-0000-7000-8000-' || lpad(to_hex(b + n), 12, '0'))::uuid $$;
create function pg_temp.sh(n int) returns uuid language sql as $$ select pg_temp.u(1024, n) $$;
create function pg_temp.tr(n int) returns uuid language sql security definer as $$ select t.id from payments.transfer t where t.shipment_id = pg_temp.u(1024, n) and t.kind = 'order' and t.state <> 'cancelled' $$;
create function pg_temp.st(n int) returns text language sql security definer as $$ select t.state from payments.transfer t where t.shipment_id = pg_temp.u(1024, n) and t.kind = 'order' and t.state <> 'cancelled' $$;
create function pg_temp.obs(n int, j jsonb) returns jsonb language sql as $$ select api.transfer_apply_observation(pg_temp.tr(n), j) $$;
create function pg_temp.entry_status(k text) returns text language sql as $$ select parties.ledger_entry_status(k) $$;
create function pg_temp.bal(s uuid) returns bigint language sql as $$ select ledger.seller_balance(s, 'seller_payable') $$;

insert into auth.users (id, email, phone)
select ('f1960000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-s5-' || n || '@korza.internal', '+9199919600' || lpad(n::text, 2, '0') from generate_series(1, 6) n;
insert into identity.user_profile (user_id, display_name)
select ('f1960000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'S5 User ' || n from generate_series(1, 6) n;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values (pg_temp.u(0, 11), pg_temp.u(0, 2), 'S5 Seller 1', 'pgt-s5-s1', 'B', '08', 'approved', now(), '00000000-0000-7000-8000-0000000000ff'),
       (pg_temp.u(0, 12), pg_temp.u(0, 3), 'S5 Seller 2', 'pgt-s5-s2', 'B', '08', 'approved', now(), '00000000-0000-7000-8000-0000000000ff'),
       (pg_temp.u(0, 13), pg_temp.u(0, 5), 'S5 Seller 3', 'pgt-s5-s3', 'B', '08', 'approved', now(), '00000000-0000-7000-8000-0000000000ff');
insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, status, is_primary, verified_at)
select pg_temp.u(0, 20 + n), pg_temp.u(0, 10 + n), 'S5 Seller ' || n, 'HDFC0001234', '\x00'::bytea, '000' || n, 'verified', true, now() from generate_series(1, 3) n;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), pg_temp.u(0, 4), 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'finance_maker';
insert into catalog.category (id, slug, name, path) values (pg_temp.u(0, 31), 'pgt-s5-cat', 'S5 Category', 'pgt-s5-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values (pg_temp.u(0, 41), pg_temp.u(0, 11), pg_temp.u(0, 31), 'S5 lamp', '6913', 'published');

-- the linked account of S1 and S2 (S4 builds the real table; a stub function stands in so this file does not depend on it)
create or replace function parties.seller_linked_account(p_seller_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case p_seller_id when 'f1960000-0000-7000-8000-00000000000b' then 'acc_PGT000000001' when 'f1960000-0000-7000-8000-00000000000c' then 'acc_PGT000000002' end
$$;

-- one order with one shipment per call (the order row is made on the first call): o order, s shipment, seller, unit price, discount (platform funded), commission bps
create function pg_temp.mk(o int, s int, p_seller uuid, p_unit bigint, p_disc bigint, p_bps int, p_intent bigint) returns void language plpgsql as $$
begin
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
  values (pg_temp.u(768, o), 'S5TEST-O' || o, pg_temp.u(0, 1), 'confirmed', 'prepaid', '08',
          '{"name":"Test Customer","line1":"1 Main Road","city":"Jaipur","pincode":"302001","phone_e164":"+919919600001"}'::jsonb, p_intent, p_intent, '{}', 's5test:o' || o, now() + interval '15 minutes')
  on conflict (id) do nothing;
  insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, cod_amount_paise, delivered_at)
  values (pg_temp.u(1024, s), pg_temp.u(768, o), p_seller, 'SELF', 'delivered', 'prepaid', 0, now() - interval '20 days');
  insert into oms.order_item (id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, customisation_values, seller_legal_name, seller_tax_id,
                              tax_segment, hsn, gst_rate_bps, place_of_supply_state, mrp_paise, unit_price_paise, taxable_value_paise,
                              line_total_paise, commission_rate_bps, commission_rate_id, fee_config_version, stock_type, return_policy, delivery_mode,
                              discount_alloc_paise, discount_platform_paise)
  values (pg_temp.u(1280, s), pg_temp.u(768, o), s, p_seller, pg_temp.u(0, 41), gen_random_uuid(), 1,
          jsonb_build_object('en', 'Item ' || s, 'hi', 'वस्तु ' || s), '{}'::jsonb, 'x', 'y', 'B', '6911', 0, '08', p_unit, p_unit, p_unit,
          p_unit - p_disc, p_bps, 7, 'v1', 'ready', '{"window_days":7,"returnable":true,"reasons":[]}'::jsonb, 'SELF', p_disc, p_disc);
  insert into oms.shipment_item (shipment_id, order_item_id, qty) values (pg_temp.u(1024, s), pg_temp.u(1280, s), 1);
end $$;
select pg_temp.mk(1, 1, pg_temp.u(0, 11), 10000, 0, 500, 30000);
select pg_temp.mk(1, 2, pg_temp.u(0, 12), 20000, 0, 1000, 30000);
select pg_temp.mk(2, 3, pg_temp.u(0, 11), 150, 0, 0, 200);
select pg_temp.mk(2, 4, pg_temp.u(0, 12), 50, 0, 0, 200);
select pg_temp.mk(3, 5, pg_temp.u(0, 11), 1000, 0, 0, 1000);
select pg_temp.mk(4, 6, pg_temp.u(0, 13), 500, 0, 0, 500);
select pg_temp.mk(5, 7, pg_temp.u(0, 11), 1000, 0, 0, 100);
select pg_temp.mk(6, 8, pg_temp.u(0, 11), 1000, 300, 1000, 700);
-- one intent per order, still open (the transfer rows are planned before the payment)
insert into payments.payment_intent (id, order_id, method, amount_paise, status, pa_provider, pa_order_id, expires_at, idempotency_key)
select pg_temp.u(2048, o.n), pg_temp.u(768, o.n), 'prepaid', o.amt, 'pending', 'razorpay', 'order_pgt' || o.n, now() + interval '1 day', 's5-pi-' || o.n
  from (values (1, 30000), (2, 200), (3, 1000), (4, 500), (5, 100), (6, 700)) o(n, amt);
-- the delivered books, through the real trigger
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, source)
select pg_temp.sh(n), 'out_for_delivery', 'delivered', pg_temp.u(0, 4), 'seller', 'rpc' from generate_series(1, 8) n;

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_table('payments', t, 'A. payments.' || t || ' exists') from unnest(array['transfer', 'transfer_event', 'transfer_reversal']) t;
select is((select count(*)::int from pg_class c where c.relnamespace = 'payments'::regnamespace and c.relname in ('transfer', 'transfer_event', 'transfer_reversal')
              and c.relrowsecurity and pg_get_userbyid(c.relowner) = 'r_payments'), 3, 'A. the three tables have RLS on and belong to r_payments');
select is(has_table_privilege(r, 'payments.transfer', 'SELECT'), false, 'A. ' || r || ' cannot read payments.transfer') from unnest(array['authenticated', 'anon', 'service_role']) r;
select is(has_function_privilege(v.r, v.f, 'EXECUTE'), v.want, 'A. ' || v.r || (case when v.want then ' can' else ' cannot' end) || ' execute ' || v.f)
  from (values ('authenticated', 'api.transfer_release_begin(uuid)', false), ('anon', 'api.transfer_release_begin(uuid)', false), ('service_role', 'api.transfer_release_begin(uuid)', false),
               ('r_worker', 'api.transfer_release_begin(uuid)', true), ('r_worker', 'api.transfer_reversal_send(uuid,bigint)', true), ('r_worker', 'api.transfer_apply_event(text,text,text,jsonb)', true),
               ('authenticated', 'api.payment_order_transfers(uuid,int)', false), ('service_role', 'api.payment_order_transfers(uuid,int)', true),
               ('authenticated', 'api.refund_reversal_prepare(uuid)', false), ('authenticated', 'parties.transfer_lock(uuid)', false), ('authenticated', 'parties.shipment_net_parts(uuid)', false),
               ('authenticated', 'api.admin_transfer_cancel(uuid,text)', true), ('anon', 'api.admin_transfer_cancel(uuid,text)', false),
               ('authenticated', 'api.admin_transfer_retry_release(uuid,text)', true), ('anon', 'api.admin_transfer_ack(uuid,text)', false)) v(r, f, want);
select ok(exists (select 1 from cron.job where jobname = 'payments-planned-transfers'), 'A. the planned-transfer sweep is scheduled');
select ok(exists (select 1 from cron.job where jobname = 'payments-transfer-alerts'), 'A. the hold alert sweep is scheduled');
select is((select enabled from platform.feature_flag where key = 'payments.release.disabled'), false, 'A. the release kill switch exists and is seeded OFF');
select is((select count(*)::int from payments.transfer), 0, 'A. no transfer exists before anything plans one');

-- ============================================================================
-- B. The state machine and the append-only evidence
-- ============================================================================
insert into payments.transfer (id, intent_id, order_id, shipment_id, seller_id, destination_account_id, amount_paise, plan_net_paise)
values (pg_temp.u(9000, 1), pg_temp.u(2048, 1), pg_temp.u(768, 90), pg_temp.u(1024, 90), pg_temp.u(0, 11), 'acc_PGTRAW', 1000, 1000);
select throws_like($$update payments.transfer set state = 'released' where id = 'f1960000-0000-7000-8000-000000002329'$$, 'invalid_state%', 'B. planned to released is refused');
select throws_like($$update payments.transfer set state = 'settled' where id = 'f1960000-0000-7000-8000-000000002329'$$, 'invalid_state%', 'B. planned to settled is refused');
select lives_ok($$update payments.transfer set state = 'created_on_hold', pa_transfer_id = 'trf_RAW1' where id = 'f1960000-0000-7000-8000-000000002329'$$, 'B. planned to created_on_hold is legal');
select throws_like($$update payments.transfer set state = 'settled' where id = 'f1960000-0000-7000-8000-000000002329'$$, 'invalid_state%', 'B. a held transfer cannot jump to settled');
select throws_like($$update payments.transfer set state = 'planned' where id = 'f1960000-0000-7000-8000-000000002329'$$, 'invalid_state%', 'B. nothing goes back to planned');
select throws_like($$update payments.transfer set seller_id = gen_random_uuid() where id = 'f1960000-0000-7000-8000-000000002329'$$, 'append_only%', 'B. the seller of a transfer never changes');
select throws_like($$update payments.transfer set amount_paise = 999, plan_net_paise = 999 where id = 'f1960000-0000-7000-8000-000000002329'$$, 'append_only%', 'B. the amount is fixed once the transfer left planned');
select throws_like($$update payments.transfer set destination_account_id = 'acc_OTHER' where id = 'f1960000-0000-7000-8000-000000002329'$$, 'append_only%', 'B. so is the destination');
select throws_like($$update payments.transfer set pa_transfer_id = 'trf_RAW2' where id = 'f1960000-0000-7000-8000-000000002329'$$, 'append_only%', 'B. the provider id is set once');
select throws_like($$delete from payments.transfer where id = 'f1960000-0000-7000-8000-000000002329'$$, 'append_only%', 'B. a transfer is never deleted');
select lives_ok($$update payments.transfer set reversed_paise = 100 where id = 'f1960000-0000-7000-8000-000000002329'$$, 'B. reversed_paise can grow');
select throws_like($$update payments.transfer set reversed_paise = 50 where id = 'f1960000-0000-7000-8000-000000002329'$$, 'append_only%', 'B. and never shrinks');
select throws_ok($$update payments.transfer set reversed_paise = 5000 where id = 'f1960000-0000-7000-8000-000000002329'$$, '23514', null, 'B. it can never exceed the transfer amount');
select throws_ok($$insert into payments.transfer (intent_id, order_id, shipment_id, seller_id, destination_account_id, amount_paise, plan_net_paise)
                    values ('f1960000-0000-7000-8000-000000000801', 'f1960000-0000-7000-8000-00000000035a', 'f1960000-0000-7000-8000-00000000045a', 'f1960000-0000-7000-8000-00000000000b', 'acc_PGTRAW', 1000, 1000)$$,
  '23505', null, 'B. one live order transfer per shipment: a second row for the same shipment is refused');
select ok((select count(*) from payments.transfer_event where transfer_id = pg_temp.u(9000, 1)) >= 0, 'B. the evidence table is readable by the test session');
insert into payments.transfer_event (transfer_id, kind) values (pg_temp.u(9000, 1), 'note');
select throws_like($$update payments.transfer_event set kind = 'x' where transfer_id = 'f1960000-0000-7000-8000-000000002329'$$, 'append_only%', 'B. a transfer event is never updated');
select throws_like($$delete from payments.transfer_event where transfer_id = 'f1960000-0000-7000-8000-000000002329'$$, 'append_only%', 'B. nor deleted');
select is(payments.transfer_state_ok('released', 'created_on_hold'), false, 'B. a released transfer is not held again');
select is(payments.transfer_state_ok('settled', 'created_on_hold'), false, 'B. a settled transfer is not held again');
select is(payments.transfer_state_ok('cancelled', 'planned'), false, 'B. a cancelled transfer stays cancelled');
select is(payments.transfer_state_ok('reversed', 'settled'), false, 'B. reversed is final');
select is(payments.transfer_state_ok('unknown', 'settled'), true, 'B. an unknown outcome can resolve to settled');

-- ============================================================================
-- C. The plan: the same net as the books, to the paisa
-- ============================================================================
select is(api.payment_order_transfers(pg_temp.u(2048, 1), 1) ->> 'model', 'none', 'C. no approved model row: the order carries no transfers');
select is(payments.model_is_route(), false, 'C. model_is_route is false without the row');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('payments.model', 'global', '"route"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(payments.model_is_route(), true, 'C. an approved route row turns the model on');
select is(parties.seller_linked_account(pg_temp.u(0, 11)), 'acc_PGT000000001', 'C. the stub linked account stands in for S4');

-- parity: the transfer plan and the delivery credit are the same number for every shipment (with commission rates 0, 500, 1000 and a coupon)
select is((select count(*)::int from generate_series(1, 8) n
            where parties.shipment_delivery_credit_paise(pg_temp.sh(n)) <> (select p.seller_net_paise from parties.shipment_net_parts(pg_temp.sh(n)) p)), 0,
          'C. PARITY: for all eight shipments the ledger credit at delivery equals shipment_net_parts.seller_net');
select is(parties.shipment_delivery_credit_paise(pg_temp.sh(1)), 9500::bigint, 'C. sh1: 10000 less 5 percent commission = 9500');
select is(parties.shipment_delivery_credit_paise(pg_temp.sh(2)), 18000::bigint, 'C. sh2: 20000 less 10 percent = 18000');
select is(parties.shipment_delivery_credit_paise(pg_temp.sh(8)), 900::bigint, 'C. sh8: commission base 1000 (700 paid + 300 platform coupon) less 100 = 900');

select is((parties.transfer_plan(pg_temp.u(768, 1)) ->> 'ok')::boolean, true, 'C. o1: a plan can be made');
select is((parties.transfer_plan(pg_temp.u(768, 1)) ->> 'total_paise')::bigint, 27500::bigint, 'C. o1: the transfers total 9500 + 18000');
select is(jsonb_array_length(parties.transfer_plan(pg_temp.u(768, 1)) -> 'items'), 2, 'C. o1: one transfer per shipment');
select is((select (i ->> 'amount_paise') || '/' || (i ->> 'topup_paise') || '/' || (i ->> 'plan_net_paise') from jsonb_array_elements(parties.transfer_plan(pg_temp.u(768, 6)) -> 'items') i), '600/300/900',
          'C. o6 (coupon): 600 goes on hold, 300 is the platform-funded top-up, 900 is the seller net');
select is(((parties.transfer_plan(pg_temp.u(768, 1)) ->> 'total_paise')::bigint <= (parties.transfer_plan(pg_temp.u(768, 1)) ->> 'captured_paise')::bigint), true, 'C. the sum of transfers never exceeds the captured amount');
select is(jsonb_array_length(parties.transfer_plan(pg_temp.u(768, 2)) -> 'items') || '/' || jsonb_array_length(parties.transfer_plan(pg_temp.u(768, 2)) -> 'skipped'), '1/1', 'C. o2: the 50 paise shipment is dust, kept in seller_payable, no transfer');
select is(parties.transfer_plan(pg_temp.u(768, 2)) #>> '{skipped,0,reason}', 'dust', 'C. and the reason says so');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('payments.transfer.min_paise', 'global', '200'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(jsonb_array_length(parties.transfer_plan(pg_temp.u(768, 2)) -> 'items'), 0, 'C. a configured minimum of 200 makes the 150 paise shipment dust too');
delete from platform.config_value where key = 'payments.transfer.min_paise';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('payments.max_transfers_per_order', 'global', '1'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(parties.transfer_plan(pg_temp.u(768, 1)) ->> 'reason', 'max_transfers', 'C. more transfers than the approved cap: no plan');
delete from platform.config_value where key = 'payments.max_transfers_per_order';
select is(parties.transfer_plan(pg_temp.u(768, 5)) ->> 'reason', 'sum_exceeds_captured', 'C. o5: net 1000 against 100 captured: no plan');
select is(parties.transfer_plan(pg_temp.u(768, 4)) ->> 'reason', 'seller_not_linked', 'C. o4: a seller without a linked account: no plan, never a silent skip');
select is(parties.transfer_plan(gen_random_uuid()) ->> 'reason', 'no_intent', 'C. an order with no prepaid intent has no plan');

-- registering the planned rows for a provider order
select is(api.payment_order_transfers(pg_temp.u(2048, 4), 1) ->> 'reason', 'seller_not_linked', 'C. the Edge Function is told why a plan is impossible');
select is((select count(*)::int from payments.transfer where order_id = pg_temp.u(768, 4)), 0, 'C. and no row is written for it');
insert into res select 'p1', api.payment_order_transfers(pg_temp.u(2048, 1), 1);
select is((select r ->> 'model' from res where tag = 'p1'), 'route', 'C. model route');
select is(jsonb_array_length((select r -> 'transfers' from res where tag = 'p1')), 2, 'C. two transfers are returned for the order call');
select is((select count(*)::int from payments.transfer where order_id = pg_temp.u(768, 1) and state = 'planned'), 2, 'C. two planned rows exist');
select is((select t.destination_account_id from payments.transfer t where t.id = pg_temp.tr(1)), 'acc_PGT000000001', 'C. the destination account is snapshotted on the row');
select is((select t.plan_net_paise from payments.transfer t where t.id = pg_temp.tr(1)), 9500::bigint, 'C. the planned net is stored for the parity check at release');
insert into res select 'p1b', api.payment_order_transfers(pg_temp.u(2048, 1), 1);
select is((select count(*)::int from payments.transfer where order_id = pg_temp.u(768, 1) and kind = 'order' and state <> 'cancelled'), 2, 'C. asking again changes nothing: still two rows (idempotent)');
select is((select r #>> '{transfers,0,transfer_id}' from res where tag = 'p1'), (select r #>> '{transfers,0,transfer_id}' from res where tag = 'p1b'), 'C. and the same ids come back');
select is((select split_details ->> 'model' from payments.payment_intent where id = pg_temp.u(2048, 1)), 'route', 'C. the plan is snapshotted on the intent');
select api.payment_order_transfers_attached(pg_temp.u(2048, 1), 'order_pgt1');
select is(api.payment_order_transfers(pg_temp.u(2048, 1), 1) ->> 'attached_order', 'order_pgt1', 'C. an unchanged plan keeps the attached provider order (reusable)');
select is(api.payment_order_transfers(pg_temp.u(2048, 1), 2) ->> 'attached_order', null, 'C. a new attempt number is not attached: the order must be created again');
select api.payment_order_transfers(pg_temp.u(2048, 1), 1);
select api.payment_order_transfers(pg_temp.u(2048, 2), 1);
select api.payment_order_transfers(pg_temp.u(2048, 3), 1);
select api.payment_order_transfers(pg_temp.u(2048, 6), 1);
select is((select count(*)::int from payments.transfer where state = 'planned' and shipment_id in (select pg_temp.sh(n) from generate_series(1, 8) n)), 5, 'C. o1 (2), o2 (1, the dust one has none), o3 (1), o6 (1): five planned rows');
select throws_ok($$select api.payment_order_transfers(null, 1)$$, 'P0001', 'invalid_input', 'C. a missing intent id is invalid input');
select throws_ok($$select api.payment_order_transfers(gen_random_uuid(), 1)$$, 'P0001', 'not_found', 'C. an unknown intent');
-- the payment is captured: the intents turn captured and one attempt each carries the provider payment id
update payments.payment_intent set status = 'captured' where id in (select pg_temp.u(2048, n) from generate_series(1, 6) n);
insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, amount_paise, captured_at)
select pg_temp.u(2560, n), pg_temp.u(2048, n), 'pay_pgt' || n, 'captured', (select amount_paise from payments.payment_intent where id = pg_temp.u(2048, n)), now() from generate_series(1, 6) n;

-- ============================================================================
-- D. Observation, the hold marker, and the destination / amount checks
-- ============================================================================
select ok((select count(*) from jsonb_array_elements(api.transfer_poll_list(100)) e where e ->> 'state' = 'planned' and e ->> 'pa_payment_id' like 'pay_pgt%') >= 5, 'D. the poller list asks about planned transfers whose payment is captured');
select is(pg_temp.obs(1, '{"pa_transfer_id":"trf_PGT1","on_hold":true,"settlement_status":"on_hold","amount":"9500","recipient":"acc_PGT000000001","status":"created"}') ->> 'result', 'held', 'D. T1 is seen on hold at the provider');
select is(pg_temp.st(1), 'created_on_hold', 'D. state created_on_hold');
select is((select pa_transfer_id from payments.transfer where id = pg_temp.tr(1)), 'trf_PGT1', 'D. the provider id is stored');
select is((select h.state || '/' || h.amount_paise from payments.shipment_hold h where h.shipment_id = pg_temp.sh(1)), 'held/9500', 'D. the hold marker follows (the shipment is delivered)');
select is(parties.payout_held_paise(pg_temp.u(0, 11)), 9500::bigint, 'D. S1 has 9500 held');
select is(pg_temp.obs(1, '{"pa_transfer_id":"trf_PGT1","on_hold":true,"settlement_status":"on_hold","amount":"9500"}') ->> 'result', 'ok', 'D. the same observation again changes nothing');
select is(pg_temp.st(1), 'created_on_hold', 'D. still held');
select is(pg_temp.obs(2, '{"pa_transfer_id":"trf_PGT2","on_hold":true,"amount":"17999","settlement_status":"on_hold"}') ->> 'result', 'amount_mismatch', 'D. an amount at the provider that differs from the plan is flagged');
select is((select attention from payments.transfer where id = pg_temp.tr(2)), 'amount_mismatch', 'D. attention amount_mismatch');
select is(pg_temp.st(2), 'planned', 'D. and the state does not move');
update payments.transfer set attention = null, attention_at = null where id = pg_temp.tr(2);
select is(pg_temp.obs(2, '{"pa_transfer_id":"trf_PGT2","on_hold":true,"amount":"18000","recipient":"acc_ELSEWHERE"}') ->> 'result', 'destination_mismatch', 'D. a transfer that goes to another account is flagged');
update payments.transfer set attention = null, attention_at = null where id = pg_temp.tr(2);
select is(pg_temp.obs(2, '{"pa_transfer_id":"trf_PGT2","on_hold":true,"amount":"18000","recipient":"acc_PGT000000002","settlement_status":"on_hold"}') ->> 'result', 'held', 'D. T2 is held once the facts match');
select is(api.transfer_apply_event('razorpay', 'trf_NOBODY', null, '{}') ->> 'result', 'ignored', 'D. an event for a transfer we do not know is ignored (reconciliation flags it)');
select throws_ok($$select api.transfer_apply_event('mock', 'trf_X1', null, '{}')$$, 'P0001', 'invalid_input', 'D. only razorpay events are accepted');
select is(api.transfer_apply_event('razorpay', 'trf_PGT1', null, '{"on_hold":true,"settlement_status":"on_hold","amount":"9500"}') ->> 'result', 'ok', 'D. a webhook for a known transfer goes through the same observation');

-- ============================================================================
-- E. Release: every gate, then the request, then the crash-resume
-- ============================================================================
update oms.shipment set settlement_eligible_at = now() - interval '1 hour' where id in (select pg_temp.sh(n) from generate_series(1, 8) n);
create temp table bal0 as select pg_temp.bal(pg_temp.u(0, 11)) as v;
select is(api.transfer_release_begin(pg_temp.tr(1)) ->> 'reason', 'release_disabled', 'E. no approved payments.release.enabled row: nothing is released');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('payments.release.enabled', 'global', 'true'::jsonb, 'bool', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(api.transfer_release_begin(pg_temp.tr(1)) ->> 'reason', 'not_route', 'E. a seller on the manual payout mode is not released through Route');
insert into payments.seller_payout_mode (seller_id, mode, reason, changed_by) values (pg_temp.u(0, 11), 'route', 'pgTAP', pg_temp.u(0, 4)), (pg_temp.u(0, 12), 'route', 'pgTAP', pg_temp.u(0, 4));
update platform.feature_flag set enabled = true where key = 'payments.release.disabled';
select is(api.transfer_release_begin(pg_temp.tr(1)) ->> 'reason', 'kill_switch', 'E. the kill switch stops the release');
update platform.feature_flag set enabled = false where key = 'payments.release.disabled';
update parties.seller set status = 'suspended' where id = pg_temp.u(0, 11);
select is(api.transfer_release_begin(pg_temp.tr(1)) ->> 'reason', 'seller_not_active', 'E. a suspended seller is not paid');
update parties.seller set status = 'closed' where id = pg_temp.u(0, 11);
select is(api.transfer_release_begin(pg_temp.tr(1)) ->> 'reason', 'seller_not_active', 'E. nor a closed one');
update parties.seller set status = 'approved' where id = pg_temp.u(0, 11);
insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, status, is_primary)
values (pg_temp.u(0, 29), pg_temp.u(0, 11), 'S5 Seller 1', 'HDFC0001234', '\x00'::bytea, '9999', 'pending', false);
select is(api.transfer_release_begin(pg_temp.tr(1)) ->> 'reason', 'bank_change_pending', 'E. a bank account change waiting for verification blocks the release');
delete from parties.seller_bank_account where id = pg_temp.u(0, 29);
update oms.shipment set settlement_eligible_at = null where id = pg_temp.sh(1);
select is(api.transfer_release_begin(pg_temp.tr(1)) ->> 'reason', 'not_eligible', 'E. no eligibility mark: not released');
update oms.shipment set settlement_eligible_at = now() + interval '1 day' where id = pg_temp.sh(1);
select is(api.transfer_release_begin(pg_temp.tr(1)) ->> 'reason', 'not_eligible', 'E. an eligibility time in the future: not released');
update oms.shipment set settlement_eligible_at = now() - interval '1 hour' where id = pg_temp.sh(1);
insert into returns.return_request (id, order_id, shipment_id, customer_id, seller_id, status, customer_choice, request_key)
values (pg_temp.u(1536, 1), pg_temp.u(768, 1), pg_temp.sh(1), pg_temp.u(0, 1), pg_temp.u(0, 11), 'return_requested', 'dropoff', 's5-return-1');
select is(api.transfer_release_begin(pg_temp.tr(1)) ->> 'reason', 'blocked', 'E. an open return blocks the release');
select is(api.transfer_release_begin(pg_temp.tr(1)) #>> '{blockers,0}', 'open_return', 'E. and names it');
update returns.return_request set status = 'pickup_rejected' where id = pg_temp.u(1536, 1);
select is(api.transfer_release_begin(pg_temp.tr(1)) #>> '{blockers,0}', 'rejected_return', 'E. a rejected return that staff can still overrule blocks until it closes');
update returns.return_request set status = 'refund_denied' where id = pg_temp.u(1536, 1);
-- the destination changed since the order: the transfer is not released, and a person is told
create or replace function parties.seller_linked_account(p_seller_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case p_seller_id when 'f1960000-0000-7000-8000-00000000000b' then 'acc_PGT_CHANGED' when 'f1960000-0000-7000-8000-00000000000c' then 'acc_PGT000000002' end
$$;
select is(api.transfer_release_begin(pg_temp.tr(1)) ->> 'reason', 'destination_changed', 'E. a linked account that is not the one snapshotted stops the release');
select is((select attention from payments.transfer where id = pg_temp.tr(1)), 'destination_changed', 'E. and is flagged');
update payments.transfer set attention = null, attention_at = null where id = pg_temp.tr(1);
create or replace function parties.seller_linked_account(p_seller_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case p_seller_id when 'f1960000-0000-7000-8000-00000000000b' then 'acc_PGT000000001' when 'f1960000-0000-7000-8000-00000000000c' then 'acc_PGT000000002' end
$$;
-- an open refund of the order blocks too
insert into payments.refund (id, intent_id, shipment_id, reason, amount_paise, status, idempotency_key)
values (pg_temp.u(1792, 1), pg_temp.u(2048, 1), pg_temp.sh(1), 'goodwill', 100, 'pending', 's5-refund-gw');
select is(api.transfer_release_begin(pg_temp.tr(1)) #>> '{blockers,0}', 'open_refund', 'E. an open refund of the shipment blocks the release');
update payments.refund set status = 'processed', processed_at = now() where id = pg_temp.u(1792, 1);
-- all gates pass
insert into res select 'rb1', api.transfer_release_begin(pg_temp.tr(1));
select is((select r ->> 'action' from res where tag = 'rb1'), 'patch', 'E. every gate passes: the worker is told to lift the hold');
select is((select r ->> 'resume' from res where tag = 'rb1'), 'false', 'E. a first request, not a resume');
select is(pg_temp.st(1), 'release_requested', 'E. the state moved to release_requested BEFORE the provider call');
select is((select status from payments.provider_action where key = 'rel_' || pg_temp.tr(1)::text), 'intended', 'E. the action row was written before the call');
select is((select kind from payments.provider_action where key = 'rel_' || pg_temp.tr(1)::text), 'rs', 'E. kind rs');
select is(pg_temp.entry_status('rel:' || pg_temp.tr(1)::text), 'pending', 'E. the ledger entry rel:{id} is PENDING at request time');
select is((select h.state from payments.shipment_hold h where h.shipment_id = pg_temp.sh(1)), 'release_intended', 'E. the marker says a release is intended');
select is((select bank_account_id from payments.transfer where id = pg_temp.tr(1)), pg_temp.u(0, 21), 'E. the verified bank account in force is recorded');
select is((select count(*)::int from audit.audit_log where action = 'payments.transfer.release_requested' and target_id = pg_temp.tr(1)::text), 1, 'E. one audit row');
-- a crash after the PATCH: the next pass resumes, it does not request twice
select is(api.transfer_release_begin(pg_temp.tr(1)) ->> 'resume', 'true', 'E. begin again (a crash) says RESUME');
select is((select count(*)::int from payments.provider_action where key = 'rel_' || pg_temp.tr(1)::text), 1, 'E. still one action row');
select is((select count(*)::int from ledger.journal_key where idempotency_key = 'rel:' || pg_temp.tr(1)::text), 1, 'E. still one ledger entry');
select ok(exists (select 1 from jsonb_array_elements(api.transfer_release_candidates(50)) e where e ->> 'transfer_id' = pg_temp.tr(1)::text), 'E. the pass lists it again');
select is(api.transfer_release_result(pg_temp.tr(1), 'failed', 'HTTP_400') ->> 'attempts', '1', 'E. a refused PATCH is counted');
select is(api.transfer_release_result(pg_temp.tr(1), 'unknown', 'NETWORK_ERROR') ->> 'changed', 'false', 'E. an unknown outcome changes nothing');
select api.transfer_release_result(pg_temp.tr(1), 'failed', 'HTTP_400');
select api.transfer_release_result(pg_temp.tr(1), 'failed', 'HTTP_400');
select is((select attention from payments.transfer where id = pg_temp.tr(1)), 'release_failed', 'E. three hard failures flag the transfer for a person');
select ok(not exists (select 1 from jsonb_array_elements(api.transfer_release_candidates(50)) e where e ->> 'transfer_id' = pg_temp.tr(1)::text), 'E. a flagged transfer is not retried by the job');
select throws_ok($$select api.transfer_release_result(gen_random_uuid(), 'done', null)$$, 'P0001', 'not_found', 'E. an unknown transfer');
select throws_ok($$select api.transfer_release_result('f1960000-0000-7000-8000-000000000001', 'maybe', null)$$, 'P0001', 'invalid_input', 'E. an unknown outcome word');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1960000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_transfer_retry_release(pg_temp.tr(1), 'partner dashboard shows it is fine') ->> 'state', 'release_requested', 'E. finance clears the flag with a reason');
select throws_ok(format($$select api.admin_transfer_retry_release(%L, 'x')$$, pg_temp.tr(1)), 'P0001', 'invalid_input', 'E. a reason of three characters is required');
reset role;
select is((select attention from payments.transfer where id = pg_temp.tr(1)), null, 'E. the flag is cleared');
select is((select release_attempts from payments.transfer where id = pg_temp.tr(1)), 0, 'E. and the attempts reset');
select is((select count(*)::int from audit.audit_log where action = 'payments.transfer.retry_release' and target_id = pg_temp.tr(1)::text), 1, 'E. with an audit row that carries the reason');
select is(api.transfer_release_result(pg_temp.tr(1), 'done', null) ->> 'state', 'released', 'E. the PATCH worked: released');
select is(api.transfer_release_result(pg_temp.tr(1), 'done', null) ->> 'changed', 'false', 'E. a repeat is a no-op');
select is(pg_temp.entry_status('rel:' || pg_temp.tr(1)::text), 'pending', 'E. the entry stays pending until the money is settled');
select is(parties.payout_held_paise(pg_temp.u(0, 11)), 9500::bigint, 'E. released but unsettled money still counts as held (no double payout)');
select is(pg_temp.obs(1, '{"pa_transfer_id":"trf_PGT1","on_hold":false,"settlement_status":"settled","amount":"9500","recipient_settlement_id":"setl_PGT1","status":"processed"}') ->> 'result', 'settled', 'E. the provider shows the recipient settlement settled');
select is(pg_temp.st(1), 'settled', 'E. settled');
select is(pg_temp.entry_status('rel:' || pg_temp.tr(1)::text), 'posted', 'E. the entry is POSTED');
select is((select v from bal0) - pg_temp.bal(pg_temp.u(0, 11)), 9500::bigint, 'E. the seller payable fell by exactly the transfer (9500)');
select is(parties.payout_held_paise(pg_temp.u(0, 11)), 0::bigint, 'E. nothing is held any more');
select is((select h.state from payments.shipment_hold h where h.shipment_id = pg_temp.sh(1)), 'settled', 'E. the marker is settled');
select is(pg_temp.obs(1, '{"pa_transfer_id":"trf_PGT1","on_hold":false,"settlement_status":"settled","amount":"9500"}') ->> 'result', 'ok', 'E. a second settled observation is harmless');
select is((select count(*)::int from ledger.journal_key where idempotency_key = 'rel:' || pg_temp.tr(1)::text), 1, 'E. and posts nothing twice');
select is(api.transfer_release_begin(pg_temp.tr(1)) ->> 'reason', 'invalid_state', 'E. a settled transfer cannot be released again');

-- ============================================================================
-- F. Reversal before the release (cancel): confirmed from the OBSERVED amount
-- ============================================================================
insert into payments.refund (id, intent_id, shipment_id, reason, amount_paise, status, idempotency_key)
values (pg_temp.u(1792, 2), pg_temp.u(2048, 1), pg_temp.sh(2), 'cancel', 18000, 'initiated', 's5-refund-2');
insert into res select 'rp2', api.refund_reversal_prepare(pg_temp.u(1792, 2));
select is(jsonb_array_length((select r -> 'reversals' from res where tag = 'rp2')), 1, 'F. one reversal for the one transfer');
select is((select r #>> '{reversals,0,amount_paise}' from res where tag = 'rp2'), '18000', 'F. a cancel reverses what remains');
select is((select r #>> '{reversals,0,status}' from res where tag = 'rp2'), 'planned', 'F. planned');
select is(jsonb_array_length(api.refund_reversal_prepare(pg_temp.u(1792, 2)) -> 'reversals'), 1, 'F. asking again does not add a second reversal');
create temp table rv2 as select (r #>> '{reversals,0,reversal_id}')::uuid as id from res where tag = 'rp2';
select is(api.transfer_reversal_send((select id from rv2), 5) ->> 'reason', 'reversal_drift', 'F. the provider already shows a reversal we do not know of: stop, do not send');
select is((select attention from payments.transfer where id = pg_temp.tr(2)), 'reversal_drift', 'F. flagged');
update payments.transfer set attention = null, attention_at = null where id = pg_temp.tr(2);
insert into res select 'rs2', api.transfer_reversal_send((select id from rv2), 0);
select is((select r ->> 'send' from res where tag = 'rs2'), 'true', 'F. with the amounts agreeing the worker may send');
select is((select status from payments.transfer_reversal where id = (select id from rv2)), 'sent', 'F. the row is SENT before the provider call');
select is((select amount_before_paise from payments.transfer_reversal where id = (select id from rv2)), 0::bigint, 'F. amount_reversed before the call is recorded');
select is(pg_temp.st(2), 'reversal_requested', 'F. the transfer says a reversal is under way');
select is((select status from payments.provider_action where key = 'trfrev:' || (select id from rv2)::text), 'intended', 'F. the action row exists');
select is((select h.state from payments.shipment_hold h where h.shipment_id = pg_temp.sh(2)), 'reversing', 'F. the marker says reversing');
select is(api.transfer_reversal_send((select id from rv2), 0) ->> 'reason', 'recent', 'F. a second send within two minutes waits (the first call may still be running)');
select is(api.transfer_reversal_result((select id from rv2), 'unknown', null, null, 'NETWORK_ERROR') ->> 'changed', 'false', 'F. an unknown outcome leaves it sent');
select is(api.transfer_reversal_result((select id from rv2), 'applied', 0, null, null) ->> 'reason', 'not_yet_visible', 'F. a fetch that does not show the reversal yet does not confirm it');
select is((select status from payments.transfer_reversal where id = (select id from rv2)), 'sent', 'F. still sent');
select is(api.transfer_reversal_send((select id from rv2), 18000) ->> 'confirm', 'true', 'F. a lost confirmation: the observed amount proves the call landed, no second POST');
insert into res select 'rr2', api.transfer_reversal_result((select id from rv2), 'applied', 18000, 'rvrs_PGT2', null);
select is((select r ->> 'status' from res where tag = 'rr2'), 'confirmed', 'F. confirmed from the observed amount');
select is((select reversed_paise from payments.transfer where id = pg_temp.tr(2)) || '/' || (select state from payments.transfer where id = (select id from payments.transfer where shipment_id = pg_temp.sh(2) and kind = 'order')), '18000/reversed', 'F. the whole transfer is reversed');
select is((select count(*)::int from ledger.journal_key where idempotency_key like 'trfrev:%' and idempotency_key = 'trfrev:' || (select id from rv2)::text), 0, 'F. before a release a reversal posts NOTHING to the ledger (custody stayed inside the provider)');
select is(api.transfer_reversal_result((select id from rv2), 'applied', 18000, 'rvrs_PGT2', null) ->> 'changed', 'false', 'F. a repeat is a no-op');
select is((select h.state from payments.shipment_hold h where h.shipment_id = pg_temp.sh(2)), 'reversed', 'F. the marker is reversed');
select is(jsonb_array_length(api.refund_reversal_prepare(pg_temp.u(1792, 2)) -> 'reversals'), 1, 'F. the refund finds its reversal confirmed and plans nothing new');
select is(api.transfer_reversal_send((select id from rv2), 18000) ->> 'final', 'confirmed', 'F. send on a confirmed reversal answers final');
-- not seller funded
insert into payments.refund (id, intent_id, shipment_id, reason, amount_paise, status, idempotency_key)
values (pg_temp.u(1792, 3), pg_temp.u(2048, 1), pg_temp.sh(1), 'goodwill', 100, 'initiated', 's5-refund-3');
select is(api.refund_reversal_prepare(pg_temp.u(1792, 3)) ->> 'note', 'not_seller_funded', 'F. a goodwill refund reverses nothing of the seller''s');
select throws_ok($$select api.refund_reversal_prepare(null)$$, 'P0001', 'invalid_input', 'F. a missing refund id');
select throws_ok($$select api.refund_reversal_prepare(gen_random_uuid())$$, 'P0001', 'not_found', 'F. an unknown refund');

-- ============================================================================
-- G. Reversal refused (not enough balance), the converse guard, and a refund that waits
-- ============================================================================
select is(pg_temp.obs(3, '{"pa_transfer_id":"trf_PGT3","on_hold":true,"settlement_status":"on_hold","amount":"150","recipient":"acc_PGT000000001"}') ->> 'result', 'held', 'G. T3 (150) is held');
insert into payments.refund (id, intent_id, shipment_id, reason, amount_paise, status, idempotency_key)
values (pg_temp.u(1792, 4), pg_temp.u(2048, 2), pg_temp.sh(3), 'cancel', 150, 'initiated', 's5-refund-4');
insert into res select 'rp4', api.refund_reversal_prepare(pg_temp.u(1792, 4));
create temp table rv4 as select (r #>> '{reversals,0,reversal_id}')::uuid as id from res where tag = 'rp4';
select is(api.transfer_reversal_send((select id from rv4), 0) ->> 'send', 'true', 'G. send');
select is(api.transfer_reversal_result((select id from rv4), 'refused', null, null, 'BAD_REQUEST_ERROR') ->> 'status', 'impossible', 'G. the provider refused: the reversal is IMPOSSIBLE, not silently dropped');
select is(pg_temp.st(3), 'created_on_hold', 'G. the transfer is back to held');
select is((select attention from payments.transfer where id = pg_temp.tr(3)), 'reversal_impossible', 'G. flagged for the finance desk');
select ok(exists (select 1 from platform.outbox_event where event_type = 'payments.transfer_attention' and aggregate_id = pg_temp.tr(3)::text and payload ->> 'code' = 'reversal_impossible' and payload ->> 'severity' = 'critical'), 'G. and a critical event was raised');
select is((select status from payments.provider_action where key = 'trfrev:' || (select id from rv4)::text), 'failed', 'G. the action row is failed');
-- the converse guard: the provider shows money moved on a transfer we hold
select is(pg_temp.obs(3, '{"pa_transfer_id":"trf_PGT3","on_hold":false,"settlement_status":"pending","amount":"150"}') ->> 'result', 'converse_guard', 'G. CONVERSE GUARD: the provider shows the held transfer as moved');
select is(pg_temp.st(3), 'unknown', 'G. the state is unknown, NOT reversed or cancelled');
select is((select attention from payments.transfer where id = pg_temp.tr(3)), 'converse_guard', 'G. the converse guard flag wins over the earlier flag');
select ok(exists (select 1 from platform.outbox_event where event_type = 'payments.transfer_attention' and aggregate_id = pg_temp.tr(3)::text and payload ->> 'code' = 'converse_guard'), 'G. a critical event');
select is(parties.payout_held_paise(pg_temp.u(0, 11)), 150::bigint, 'G. an unknown transfer still counts as held (fail closed)');
insert into payments.refund (id, intent_id, shipment_id, reason, amount_paise, status, idempotency_key)
values (pg_temp.u(1792, 5), pg_temp.u(2048, 2), pg_temp.sh(3), 'cancel', 150, 'initiated', 's5-refund-5');
select is(api.refund_reversal_prepare(pg_temp.u(1792, 5)) ->> 'blocked', 'transfer_busy', 'G. a refund waits while the transfer outcome is unknown: never a reversal on a guess');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1960000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_transfer_ack(%L, 'looked at it')$$, pg_temp.tr(3)), 'P0001', 'invalid_state', 'G. an unknown outcome cannot be acknowledged away');
select throws_ok(format($$select api.admin_transfer_retry_release(%L, 'try again')$$, pg_temp.tr(3)), 'P0001', 'invalid_state', 'G. nor retried from the desk');
reset role;
select is(pg_temp.obs(3, '{"pa_transfer_id":"trf_PGT3","on_hold":false,"settlement_status":"settled","amount":"150","recipient_settlement_id":"setl_3"}') ->> 'result', 'settled', 'G. once the provider shows it settled the books follow');
select is(pg_temp.entry_status('rel:' || pg_temp.tr(3)::text), 'posted', 'G. the release entry is posted (created and posted in one step)');
-- a transfer created without a hold at all
insert into payments.transfer (id, intent_id, order_id, shipment_id, seller_id, destination_account_id, amount_paise, plan_net_paise)
values (pg_temp.u(9000, 2), pg_temp.u(2048, 3), pg_temp.u(768, 91), pg_temp.u(1024, 91), pg_temp.u(0, 11), 'acc_PGT000000001', 1000, 1000);
select is(api.transfer_apply_observation(pg_temp.u(9000, 2), '{"pa_transfer_id":"trf_RAW9","on_hold":false,"settlement_status":"pending","amount":"1000"}') ->> 'result', 'converse_guard', 'G. a planned transfer first seen already moved is the converse guard too');
select is((select state from payments.transfer where id = pg_temp.u(9000, 2)), 'unknown', 'G. unknown');
select is(api.transfer_apply_observation(pg_temp.u(9000, 2), '{"status":"failed"}') ->> 'state', 'failed', 'G. a provider failure moves it to failed');
select is((select attention from payments.transfer where id = pg_temp.u(9000, 2)), 'converse_guard', 'G. the converse guard flag is not overwritten by a failure');

-- ============================================================================
-- H. After a release: the reversal posts the recovery; money is conserved
-- ============================================================================
select is(pg_temp.obs(5, '{"pa_transfer_id":"trf_PGT4","on_hold":true,"settlement_status":"on_hold","amount":"1000","recipient":"acc_PGT000000001"}') ->> 'result', 'held', 'H. T4 (1000) is held');
create temp table bal4 as select pg_temp.bal(pg_temp.u(0, 11)) as v;
select is(api.transfer_release_begin(pg_temp.tr(5)) ->> 'action', 'patch', 'H. released through the same gates');
select is(api.transfer_release_result(pg_temp.tr(5), 'done', null) ->> 'state', 'released', 'H. released at the provider, not yet settled');
insert into payments.refund (id, intent_id, shipment_id, reason, amount_paise, status, idempotency_key)
values (pg_temp.u(1792, 6), pg_temp.u(2048, 3), pg_temp.sh(5), 'rto', 1000, 'initiated', 's5-refund-6');
insert into res select 'rp6', api.refund_reversal_prepare(pg_temp.u(1792, 6));
create temp table rv6 as select (r #>> '{reversals,0,reversal_id}')::uuid as id from res where tag = 'rp6';
select is((select r #>> '{reversals,0,amount_paise}' from res where tag = 'rp6'), '1000', 'H. an RTO reverses what remains');
select is(api.transfer_reversal_send((select id from rv6), 0) ->> 'send', 'true', 'H. send');
select is(api.transfer_reversal_result((select id from rv6), 'applied', 1000, 'rvrs_PGT4', null) ->> 'status', 'confirmed', 'H. confirmed');
select is(pg_temp.st(5), 'reversed', 'H. a released transfer that is fully reversed is reversed');
select is(pg_temp.entry_status('rel:' || pg_temp.tr(5)::text), 'posted', 'H. the release entry was posted first');
select is(pg_temp.entry_status('trfrev:' || (select id from rv6)::text), 'posted', 'H. the recovery entry trfrev:{id} is posted');
select is(pg_temp.bal(pg_temp.u(0, 11)), (select v from bal4), 'H. CONSERVATION: after release and reversal the seller payable is where it started');
select is((select count(*)::int from ledger.journal_key where idempotency_key = 'trfrev:' || (select id from rv6)::text), 1, 'H. one recovery entry');
select is(api.transfer_reversal_result((select id from rv6), 'applied', 1000, 'rvrs_PGT4', null) ->> 'changed', 'false', 'H. a repeat posts nothing');

-- ============================================================================
-- I. The coupon top-up (a direct transfer first), then the release
-- ============================================================================
select is(pg_temp.obs(8, '{"pa_transfer_id":"trf_PGT8","on_hold":true,"settlement_status":"on_hold","amount":"600","recipient":"acc_PGT000000001"}') ->> 'result', 'held', 'I. T8 (600) is held');
insert into res select 'rb8', api.transfer_release_begin(pg_temp.tr(8));
select is((select r ->> 'action' from res where tag = 'rb8'), 'topup', 'I. the platform-funded 300 is paid first, as a direct transfer');
select is((select r ->> 'amount_paise' from res where tag = 'rb8'), '300', 'I. amount 300');
select ok((select r ->> 'wire_key' from res where tag = 'rb8') ~ '^tr[0-9a-f]{32}$', 'I. with a kind-tr wire key for the provider idempotency header');
select is(api.transfer_release_begin(pg_temp.tr(8)) ->> 'wire_key', (select r ->> 'wire_key' from res where tag = 'rb8'), 'I. asking again gives the SAME wire key (never a second top-up)');
select is(api.transfer_topup_result(pg_temp.tr(8), 'done', 'trf_TOP8', null) ->> 'changed', 'true', 'I. top-up done');
select is(pg_temp.entry_status('reltop:' || pg_temp.tr(8)::text), 'posted', 'I. the top-up is booked');
select is(api.transfer_topup_result(pg_temp.tr(8), 'done', 'trf_TOP8', null) ->> 'changed', 'false', 'I. a repeat does nothing');
select is(api.transfer_release_begin(pg_temp.tr(8)) ->> 'action', 'patch', 'I. then the held part is released');

-- ============================================================================
-- J. Finance desk reads, cancel, the sweeps, and the hold marker lag
-- ============================================================================
insert into payments.payment_intent (id, order_id, method, amount_paise, status, pa_provider, pa_order_id, expires_at, idempotency_key)
values (pg_temp.u(2048, 7), pg_temp.u(768, 5), 'prepaid', 1000, 'pending', 'razorpay', 'order_pgt7', now() + interval '1 day', 's5-pi-7');
insert into payments.transfer (id, intent_id, order_id, shipment_id, seller_id, destination_account_id, amount_paise, plan_net_paise)
values (pg_temp.u(9000, 3), pg_temp.u(2048, 7), pg_temp.u(768, 5), pg_temp.u(1024, 92), pg_temp.u(0, 11), 'acc_PGT000000001', 1000, 1000),
       (pg_temp.u(9000, 4), pg_temp.u(2048, 1), pg_temp.u(768, 1), pg_temp.u(1024, 93), pg_temp.u(0, 11), 'acc_PGT000000001', 1000, 1000);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1960000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok(format($$select api.admin_transfer_cancel(%L, 'a seller owner cannot')$$, pg_temp.u(9000, 3)), 'P0001', 'forbidden', 'J. a seller owner cannot cancel a transfer');
select throws_ok($$select api.admin_payments_overview()$$, 'P0001', 'forbidden', 'J. nor read the desk');
select set_config('request.jwt.claims', '{"sub":"f1960000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_transfer_cancel(%L, 'ab')$$, pg_temp.u(9000, 3)), 'P0001', 'invalid_input', 'J. a reason is required');
select throws_ok(format($$select api.admin_transfer_cancel(%L, 'the payment was already captured')$$, pg_temp.u(9000, 4)), 'P0001', 'invalid_state', 'J. a planned transfer on a CAPTURED payment cannot be cancelled: the provider may hold it');
select is(api.admin_transfer_cancel(pg_temp.u(9000, 3), 'order dropped before payment') ->> 'state', 'cancelled', 'J. a planned transfer on an unpaid intent can be cancelled');
select is(api.admin_transfer_cancel(pg_temp.u(9000, 3), 'order dropped before payment') ->> 'changed', 'false', 'J. cancelling twice is a no-op');
select throws_ok(format($$select api.admin_transfer_cancel(%L, 'it is already held at the partner')$$, pg_temp.tr(2)), 'P0001', 'invalid_state', 'J. a created transfer is never cancelled: it is reversed through a refund');
insert into res select 'ov', api.admin_payments_overview();
reset role;
select is(((select r from res where tag = 'ov') -> 'transfers' ->> 'available')::boolean, true, 'J. the desk lists transfers');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'transfers' -> 'items' -> 0 from res where tag = 'ov')) k),
          array['age_days', 'amount_paise', 'attention', 'attention_detail', 'blockers', 'can_cancel', 'can_retry', 'eligible_at', 'hold_alert', 'id', 'kind', 'order_no',
                'release_attempts', 'reversed_paise', 'seller_id', 'seller_name', 'shipment_id', 'state', 'topup_paise']::text[], 'J. the exact key set of a transfer row: no phone, no account id, no bank detail');
select is(position('acc_PGT' in (select r::text from res where tag = 'ov')), 0, 'J. no linked account id leaves through the desk');
select is(((select r from res where tag = 'ov') -> 'transfers' -> 'items' -> 0 ->> 'attention'), 'converse_guard', 'J. transfers that need a person come first');
-- the sweeps
insert into payments.transfer (id, intent_id, order_id, shipment_id, seller_id, destination_account_id, amount_paise, plan_net_paise, state, created_at)
values (pg_temp.u(9000, 5), pg_temp.u(2048, 4), pg_temp.u(768, 4), pg_temp.u(1024, 94), pg_temp.u(0, 12), 'acc_PGT000000002', 500, 500, 'created_on_hold', now() - interval '30 days');
select is(parties.sweep_transfer_alerts(), 1, 'J. one transfer held longer than the alert days (default 20) raises one alert');
select is(parties.sweep_transfer_alerts(), 0, 'J. and only once');
select is((select count(*)::int from platform.outbox_event where event_type = 'payments.transfer_hold_aged' and aggregate_id = pg_temp.u(9000, 5)::text), 1, 'J. one outbox event');
insert into payments.transfer (id, intent_id, order_id, shipment_id, seller_id, destination_account_id, amount_paise, plan_net_paise)
values (pg_temp.u(9000, 6), pg_temp.u(2048, 7), pg_temp.u(768, 5), pg_temp.u(1024, 95), pg_temp.u(0, 11), 'acc_PGT000000001', 1000, 1000);
update payments.payment_intent set status = 'expired', created_at = now() - interval '10 days' where id = pg_temp.u(2048, 7);
select is(parties.sweep_planned_transfers(), 1, 'J. a planned transfer whose payment never came is cancelled after the configured days');
select is((select state from payments.transfer where id = pg_temp.u(9000, 6)), 'cancelled', 'J. cancelled');
-- a delivered shipment's transfer without a marker still counts as held (fail closed)
delete from payments.shipment_hold where shipment_id = pg_temp.sh(8);
select ok(parties.payout_held_paise(pg_temp.u(0, 11)) >= 600, 'J. a missing hold marker never opens the manual rail: the transfer itself is counted');

select * from finish();
rollback;
