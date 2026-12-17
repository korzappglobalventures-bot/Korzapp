-- pgTAP: eligibility sweep, payout mode and the double-payout guard (migration 0175, DBSCHEMA C-170, docs/RAZORPAY-PLAN.md slice S5a).
-- NO Razorpay call exists; held money is simulated by rows in payments.shipment_hold, which nothing writes in production yet.
-- Ids use the 'f1750000' prefix. Users: 01 customer c1, 02 owner so1 (seller S1), 03 owner so2 (seller S2), 04 finance_maker, 05 finance_checker,
-- 06 super_admin, 07 ops_admin (holds no payout-mode key). Shipments sh1..sh14 are built below (see the table in section B). Fixtures roll back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- u(base, n): one deterministic uuid per kind (base) and number
create function pg_temp.u(b int, n int) returns uuid language sql as $$ select ('f1750000-0000-7000-8000-' || lpad(to_hex(b + n), 12, '0'))::uuid $$;

insert into auth.users (id, email, phone)
select ('f1750000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-s5a-' || n || '@korza.internal', '+9199917500' || lpad(n::text, 2, '0')
  from generate_series(1, 7) n;
insert into identity.user_profile (user_id, display_name)
select ('f1750000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'S5a User ' || n from generate_series(1, 7) n;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('f1750000-0000-7000-8000-000000000011', 'f1750000-0000-7000-8000-000000000002', 'S5a Seller 1', 'pgt-s5a-s1', 'B', '08', 'approved', now(), '00000000-0000-7000-8000-0000000000ff'),
       ('f1750000-0000-7000-8000-000000000012', 'f1750000-0000-7000-8000-000000000003', 'S5a Seller 2', 'pgt-s5a-s2', 'B', '08', 'approved', now(), '00000000-0000-7000-8000-0000000000ff');
insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, status, is_primary, verified_at)
values ('f1750000-0000-7000-8000-000000000021', 'f1750000-0000-7000-8000-000000000011', 'S5a Seller 1', 'HDFC0001234', '\x00'::bytea, '1111', 'verified', true, now()),
       ('f1750000-0000-7000-8000-000000000022', 'f1750000-0000-7000-8000-000000000012', 'S5a Seller 2', 'HDFC0001234', '\x00'::bytea, '2222', 'verified', true, now());
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('f1750000-0000-7000-8000-000000000002', 'seller_owner', 'f1750000-0000-7000-8000-000000000011'),
               ('f1750000-0000-7000-8000-000000000003', 'seller_owner', 'f1750000-0000-7000-8000-000000000012')) u(uid, code, sid)
  join identity.role r on r.code = u.code;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('f1750000-0000-7000-8000-000000000004', 'finance_maker'), ('f1750000-0000-7000-8000-000000000005', 'finance_checker'),
               ('f1750000-0000-7000-8000-000000000006', 'super_admin'), ('f1750000-0000-7000-8000-000000000007', 'ops_admin')) u(uid, code)
  join identity.role r on r.code = u.code;
insert into catalog.category (id, slug, name, path) values ('f1750000-0000-7000-8000-000000000031', 'pgt-s5a-cat', 'S5a Category', 'pgt-s5a-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values ('f1750000-0000-7000-8000-0000000000d1', 'f1750000-0000-7000-8000-000000000011', 'f1750000-0000-7000-8000-000000000031', 'S5a lamp', '6913', 'published');

-- Shipments (all prepaid and delivered 20 days ago unless said otherwise; item window 7 days unless said otherwise):
--  1 eligible                      2 delivered 2 days ago (inside the window)      3 open return (return_requested)
--  4 return refunded (eligible)    5 refund payments.refund pending (blocked)      6 open grievance on the order (blocked)
--  7 COD (never)                   8 out for delivery (never)                      9 picked_up_by_customer (eligible)
-- 10 return pickup_rejected (eligible, see header)  11 item window null -> default 30 days (not yet)   12 return qc_failed_claim (blocked)
-- 13 grievance resolved (eligible) 14 item window 25 days (not yet)
insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
select pg_temp.u(768, n), 'S5ATEST-O' || n, 'f1750000-0000-7000-8000-000000000001'::uuid, 'confirmed', 'cod', '08',
       '{"name":"Test Customer","line1":"1 Main Road","city":"Jaipur","pincode":"302001","phone_e164":"+919917500001"}'::jsonb, 10000, 10000, '{}', 's5atest:o' || n, now() + interval '15 minutes'
  from generate_series(1, 14) n;
insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, cod_amount_paise, delivered_at)
select pg_temp.u(1024, n), pg_temp.u(768, n), 'f1750000-0000-7000-8000-000000000011'::uuid, 'SELF',
       case n when 8 then 'out_for_delivery' when 9 then 'picked_up_by_customer' else 'delivered' end,
       case n when 7 then 'cod' else 'prepaid' end,
       case n when 7 then 10000 else 0 end,
       case n when 8 then null when 2 then now() - interval '2 days' else now() - interval '20 days' end
  from generate_series(1, 14) n;
insert into oms.order_item (id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, customisation_values, seller_legal_name, seller_tax_id,
                            tax_segment, hsn, gst_rate_bps, place_of_supply_state, mrp_paise, unit_price_paise, taxable_value_paise,
                            line_total_paise, commission_rate_bps, commission_rate_id, fee_config_version, stock_type, return_policy, delivery_mode)
select pg_temp.u(1280, n), pg_temp.u(768, n), 1, 'f1750000-0000-7000-8000-000000000011'::uuid, 'f1750000-0000-7000-8000-0000000000d1'::uuid, gen_random_uuid(), 1,
       jsonb_build_object('en', 'Item ' || n, 'hi', 'वस्तु ' || n), '{}'::jsonb, 'x', 'y', 'B', '6911', 0, '08', 1000, 1000, 1000, 1000, 0, 7, 'v1', 'ready',
       case n when 11 then '{"window_days":null,"returnable":true,"reasons":[]}'::jsonb
              when 14 then '{"window_days":25,"returnable":true,"reasons":[]}'::jsonb
              else '{"window_days":7,"returnable":true,"reasons":[]}'::jsonb end, 'SELF'
  from generate_series(1, 14) n;
insert into oms.shipment_item (shipment_id, order_item_id, qty) select pg_temp.u(1024, n), pg_temp.u(1280, n), 1 from generate_series(1, 14) n;
insert into returns.return_request (id, order_id, shipment_id, customer_id, seller_id, status, customer_choice, request_key)
select pg_temp.u(1536, v.n), pg_temp.u(768, v.n), pg_temp.u(1024, v.n), 'f1750000-0000-7000-8000-000000000001'::uuid, 'f1750000-0000-7000-8000-000000000011'::uuid,
       v.st, 'dropoff', 's5a-return-key-' || v.n
  from (values (3, 'return_requested'), (4, 'refunded'), (10, 'pickup_rejected'), (12, 'qc_failed_claim')) v(n, st);
insert into payments.payment_intent (id, order_id, method, amount_paise, status, pa_provider, expires_at, idempotency_key)
values (pg_temp.u(2048, 5), pg_temp.u(768, 5), 'prepaid', 1000, 'captured', 'mock', now() + interval '1 day', 's5a-pi-5');
insert into payments.refund (id, intent_id, shipment_id, reason, amount_paise, status, idempotency_key)
values (pg_temp.u(1792, 5), pg_temp.u(2048, 5), pg_temp.u(1024, 5), 'cancel', 500, 'pending', 's5a-refund-5');
alter table support.grievance disable trigger grievance_rate_guard;   -- two rows with one contact would trip the dedupe guard (as support/003 and 004 do)
insert into support.grievance (id, grievance_no, complainant_name, complainant_contact, against_type, description, status, order_id, acknowledge_due_at, resolve_due_at)
values (pg_temp.u(2304, 6), 'S5A-G6', 'Asha Test', '+919917500001', 'seller', 'open', 'received', pg_temp.u(768, 6), now() + interval '2 days', now() + interval '30 days'),
       (pg_temp.u(2304, 13), 'S5A-G13', 'Asha Test', '+919917500001', 'seller', 'closed', 'resolved', pg_temp.u(768, 13), now() + interval '2 days', now() + interval '30 days');

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_table('payments', t, 'A. payments.' || t || ' exists') from unnest(array['seller_payout_mode', 'shipment_hold', 'invariant_break']) t;
select is((select count(*)::int from pg_class c where c.relnamespace = 'payments'::regnamespace and c.relkind = 'r' and c.relname in ('seller_payout_mode', 'shipment_hold', 'invariant_break')
              and c.relrowsecurity and pg_get_userbyid(c.relowner) = 'r_payments'), 3, 'A. the three tables have RLS on and belong to r_payments');
select is(has_table_privilege('authenticated', 'payments.shipment_hold', 'SELECT'), false, 'A. no client can read the hold marker');
select is(has_table_privilege('authenticated', 'payments.seller_payout_mode', 'INSERT'), false, 'A. no client can write the payout mode');
select is(has_function_privilege(v.r, v.f, 'EXECUTE'), false, 'A. ' || v.r || ' cannot execute ' || v.f)
  from (values ('authenticated', 'parties.sweep_settlement_eligibility(int)'), ('anon', 'parties.sweep_settlement_eligibility(int)'),
               ('authenticated', 'parties.check_payout_invariant()'), ('authenticated', 'parties.release_blockers(uuid)'),
               ('authenticated', 'parties.payout_held_paise(uuid)'), ('anon', 'api.admin_set_payout_mode(uuid,text,text)')) v(r, f);
select is(has_function_privilege('authenticated', 'api.admin_set_payout_mode(uuid,text,text)', 'EXECUTE'), true, 'A. signed-in staff can call the payout-mode switch (the permission decides)');
select is((select count(*)::int from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'payments.payout_mode.manage'), 1, 'A. the new key has exactly one draft holder');
select is((select r.code from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'payments.payout_mode.manage'), 'super_admin', 'A. the holder is super_admin');
select ok(exists (select 1 from cron.job where jobname = 'payments-eligibility-sweep' and schedule = '7 * * * *'), 'A. the sweep is scheduled hourly');
select ok(exists (select 1 from cron.job where jobname = 'payments-payout-invariant' and schedule = '40 2 * * *'), 'A. the invariant check is scheduled daily');

-- ============================================================================
-- B. The eligibility sweep fails closed
-- ============================================================================
select is(parties.sweep_settlement_eligibility(), 0, 'B. no config rows at all: nothing is marked');
select is((select count(*)::int from oms.shipment where id in (select pg_temp.u(1024, n) from generate_series(1, 14) n) and settlement_eligible_at is not null), 0, 'B. no shipment is eligible');
-- the window row alone, flag still off (no row)
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('returns.window_days.default', 'global', '30'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(parties.sweep_settlement_eligibility(), 0, 'B. a window row but no release flag row: the flag defaults to OFF, nothing is marked');
-- an UNAPPROVED flag row is ignored
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('payments.release.enabled', 'global', 'true'::jsonb, 'bool', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', 'pgTAP draft');
select is(parties.payments_release_enabled(), false, 'B. an unapproved flag row does not turn release on');
select is(parties.sweep_settlement_eligibility(), 0, 'B. still nothing marked');
delete from platform.config_value where key = 'payments.release.enabled';
-- a flag row that says false is OFF
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('payments.release.enabled', 'global', 'false'::jsonb, 'bool', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(parties.sweep_settlement_eligibility(), 0, 'B. a flag row that says false is OFF');
delete from platform.config_value where key = 'payments.release.enabled';
-- the flag ON but NO window row: never eligible
delete from platform.config_value where key = 'returns.window_days.default';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('payments.release.enabled', 'global', 'true'::jsonb, 'bool', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(parties.payments_release_enabled(), true, 'B. an approved flag row says ON');
select is(parties.returns_window_default_days(), null, 'B. with no window row the default is null');
select is(parties.sweep_settlement_eligibility(), 0, 'B. NO WINDOW ROW = NEVER ELIGIBLE: flag on, a 20 day old delivery with a 7 day snapshot, nothing is marked');
select is((select count(*)::int from oms.shipment where id in (select pg_temp.u(1024, n) from generate_series(1, 14) n) and settlement_eligible_at is not null), 0, 'B. still no shipment is eligible');
-- an unapproved window row is not a window either
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('returns.window_days.default', 'global', '30'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', 'pgTAP draft');
select is(parties.sweep_settlement_eligibility(), 0, 'B. an unapproved window row does not count');
delete from platform.config_value where key = 'returns.window_days.default';

-- blockers, read per shipment
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('returns.window_days.default', 'global', '30'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(parties.returns_window_default_days(), 30, 'C. the approved window row is read');
select is(parties.release_blockers(pg_temp.u(1024, 1)), '{}'::text[], 'C. sh1: no blocker');
select is(parties.release_blockers(pg_temp.u(1024, 3)), array['open_return']::text[], 'C. sh3: an open return blocks');
select is(parties.release_blockers(pg_temp.u(1024, 4)), '{}'::text[], 'C. sh4: a refunded return does not block');
select is(parties.release_blockers(pg_temp.u(1024, 5)), array['open_refund']::text[], 'C. sh5: a refund that is still pending blocks');
select is(parties.release_blockers(pg_temp.u(1024, 6)), '{}'::text[], 'C. sh6: an open grievance does NOT block by default (0199 policy, owner decision pending)');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('payments.release.block_on_grievance', 'global', 'true'::jsonb, 'bool', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(parties.release_blockers(pg_temp.u(1024, 6)), array['open_grievance']::text[], 'C. sh6: an open grievance blocks once the approved row says true');
delete from platform.config_value where key = 'payments.release.block_on_grievance';
select is(parties.release_blockers(pg_temp.u(1024, 6)), '{}'::text[], 'C. sh6: and no longer blocks when the row is gone');
select is(parties.release_blockers(pg_temp.u(1024, 8)), array['not_delivered']::text[], 'C. sh8: not delivered');
select is(parties.release_blockers(pg_temp.u(1024, 10)), array['rejected_return']::text[], 'C. sh10: a pickup_rejected return blocks until it closes (0199; staff can still overrule it)');
select is(parties.release_blockers(pg_temp.u(1024, 12)), array['open_return']::text[], 'C. sh12: a return waiting for a claim decision blocks');
select is(parties.release_blockers(pg_temp.u(1024, 13)), '{}'::text[], 'C. sh13: a resolved grievance does not block');
select is(parties.release_blockers(gen_random_uuid()), array['no_shipment']::text[], 'C. an unknown shipment is blocked');
-- every other refund state clears the refund blocker; a manual refund blocks
update payments.refund set status = 'manual' where id = pg_temp.u(1792, 5);
select is(parties.release_blockers(pg_temp.u(1024, 5)), array['open_refund']::text[], 'C. a refund in the manual state still blocks (finance has not decided)');
update payments.refund set status = 'processed', processed_at = now() where id = pg_temp.u(1792, 5);
select is(parties.release_blockers(pg_temp.u(1024, 5)), '{}'::text[], 'C. a processed refund does not block');
update payments.refund set status = 'pending', processed_at = null where id = pg_temp.u(1792, 5);

-- the sweep with flag on and window 30: sh1, 4, 6, 9, 13 (snapshot 7, 20 days) are eligible; 2 (2 d), 3, 5, 7 (COD), 8, 10 (rejected return), 11 (default 30), 12, 14 (25) are not
select is(parties.sweep_settlement_eligibility(), 5, 'D. five shipments are marked');
select is((select array_agg(n order by n) from generate_series(1, 14) n where (select settlement_eligible_at from oms.shipment where id = pg_temp.u(1024, n)) is not null),
          array[1, 4, 6, 9, 13], 'D. exactly shipments 1, 4, 6 (grievance does not block), 9 and 13 (10 is a rejected return)');
select is((select status from oms.shipment where id = pg_temp.u(1024, 1)), 'delivered', 'D. the shipment status is untouched');
select is(parties.sweep_settlement_eligibility(), 0, 'D. a second run marks nothing (already marked, rest blocked or too early)');
select is((select count(*)::int from audit.audit_log where action = 'payments.eligibility_sweep' and (after ->> 'marked')::int = 5), 1, 'D. one audit row for the run that marked');
-- a blocker that closes: the return is cancelled, then the next run marks sh3
update returns.return_request set status = 'return_cancelled' where id = pg_temp.u(1536, 3);
select is(parties.sweep_settlement_eligibility(), 1, 'D. when the return is cancelled the next run marks that shipment');
-- the window lowered to 10 days: sh11 (snapshot null) still waits for its default, which is now 10 days, so it is eligible at 20 days
delete from platform.config_value where key = 'returns.window_days.default';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('returns.window_days.default', 'global', '10'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(parties.sweep_settlement_eligibility(), 1, 'D. with the default at 10 days the shipment with no snapshot is marked; the 25 day snapshot still holds sh14');
select is((select settlement_eligible_at is null from oms.shipment where id = pg_temp.u(1024, 14)), true, 'D. sh14 (25 day snapshot) is still not eligible');
-- the limit parameter bounds one run
update oms.shipment set settlement_eligible_at = null where id in (pg_temp.u(1024, 1), pg_temp.u(1024, 4));
select is(parties.sweep_settlement_eligibility(1), 1, 'D. a batch of one marks one shipment');
select is(parties.sweep_settlement_eligibility(), 1, 'D. the next run marks the other');
-- flag off again: a still-unmarked shipment is not marked
update oms.shipment set settlement_eligible_at = null where id = pg_temp.u(1024, 1);
update platform.config_value set value = 'false'::jsonb where key = 'payments.release.enabled';
select is(parties.sweep_settlement_eligibility(), 0, 'D. with the flag at false the sweep does nothing again');
update platform.config_value set value = 'true'::jsonb where key = 'payments.release.enabled';
select is(parties.sweep_settlement_eligibility(), 1, 'D. and with the flag at true it marks again');

-- ============================================================================
-- E. Payout mode
-- ============================================================================
select is(parties.payout_mode_of('f1750000-0000-7000-8000-000000000011'), 'manual', 'E. no row = manual');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_set_payout_mode('f1750000-0000-7000-8000-000000000012', 'route', 'owner tries it')$$, 'P0001', 'forbidden', 'E. a seller owner cannot switch their own payout mode');
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000007","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_set_payout_mode('f1750000-0000-7000-8000-000000000012', 'route', 'ops tries it')$$, 'P0001', 'forbidden', 'E. ops_admin does not hold the key');
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_set_payout_mode('f1750000-0000-7000-8000-000000000012', 'route', 'maker tries it')$$, 'P0001', 'forbidden', 'E. a finance maker does not hold the key');
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select throws_ok($$select api.admin_set_payout_mode('f1750000-0000-7000-8000-000000000012', 'route', 'no second factor')$$, 'P0001', 'forbidden', 'E. the super admin needs the second factor too');
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_set_payout_mode('f1750000-0000-7000-8000-000000000012', 'both', 'a bad mode')$$, 'P0001', 'invalid_input', 'E. an unknown mode');
select throws_ok($$select api.admin_set_payout_mode('f1750000-0000-7000-8000-000000000012', 'route', 'x')$$, 'P0001', 'invalid_input', 'E. a reason is required (three characters)');
select throws_ok($$select api.admin_set_payout_mode(gen_random_uuid(), 'route', 'no such seller')$$, 'P0001', 'not_found', 'E. an unknown seller');
reset role;

-- S2: payable 50000, a receivable of 20000, held money 40000 (a transfer in flight)
select ledger.ensure_seller_accounts('f1750000-0000-7000-8000-000000000012');
select ledger.post_entry('pgt-s5a-credit-s2', 'sale', 'posted', now(), 'seller', 'f1750000-0000-7000-8000-000000000012',
  '[{"account":"pa_escrow_clearing","d":50000},{"account":"seller_payable","owner_id":"f1750000-0000-7000-8000-000000000012","c":50000}]'::jsonb, '00000000-0000-7000-8000-000000000001');
insert into ledger.seller_receivable (seller_id, shipment_id, commission_paise, outstanding_paise, status, since, journal_key)
values ('f1750000-0000-7000-8000-000000000012', pg_temp.u(1024, 7), 20000, 20000, 'open', now(), 'pgt-s5a-recv');
insert into payments.shipment_hold (shipment_id, seller_id, amount_paise, state) values (pg_temp.u(3072, 1), 'f1750000-0000-7000-8000-000000000012', 40000, 'held');
select is((parties.finance_json('f1750000-0000-7000-8000-000000000012') ->> 'held_paise')::bigint, 40000::bigint, 'E. finance_json reports held money');
select is((parties.finance_json('f1750000-0000-7000-8000-000000000012') ->> 'available_paise')::bigint, 0::bigint, 'E. available = max(0, 50000 - 40000 - 20000) = 0');
select is(parties.finance_json('f1750000-0000-7000-8000-000000000012') ->> 'payout_mode', 'manual', 'E. the mode is reported');
-- netting on a MANUAL seller moves only payable - reserved - held, here 10000, not the 20000 owed
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_net_receivable('f1750000-0000-7000-8000-000000000012', 's5a-net-key-001') ->> 'netted_paise', '10000', 'E. netting never touches held money: 50000 - 40000 held = 10000');
reset role;
select is(ledger.seller_balance('f1750000-0000-7000-8000-000000000012', 'seller_payable'), 40000::bigint, 'E. the payable is now exactly the held amount');
-- the switch: to route is allowed; netting then refuses a route seller outright
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
insert into res select 'mode1', api.admin_set_payout_mode('f1750000-0000-7000-8000-000000000012', 'route', 'Linked account approved by Razorpay');
select is((select r ->> 'mode' from res where tag = 'mode1'), 'route', 'E. the super admin sets route');
select is((select r ->> 'changed' from res where tag = 'mode1'), 'true', 'E. and it changed');
select is(api.admin_set_payout_mode('f1750000-0000-7000-8000-000000000012', 'route', 'Linked account approved by Razorpay') ->> 'changed', 'false', 'E. the same call again is a no-op');
select throws_ok($$select api.admin_set_payout_mode('f1750000-0000-7000-8000-000000000012', 'manual', 'try to go back while money is held')$$, 'P0001', 'route_managed', 'E. back to manual is refused while money is held');
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_net_receivable('f1750000-0000-7000-8000-000000000012', 's5a-net-key-002')$$, 'P0001', 'route_managed', 'E. NETTING IS REFUSED for a route seller');
select is(api.admin_net_receivable('f1750000-0000-7000-8000-000000000012', 's5a-net-key-001') ->> 'replayed', 'true', 'E. a replay of an earlier netting key still answers');
reset role;
select is(parties.finance_json('f1750000-0000-7000-8000-000000000012') ->> 'payout_mode', 'route', 'E. finance_json shows route');
select is((select count(*)::int from audit.audit_log where action = 'payments.payout_mode.set' and target_id = 'f1750000-0000-7000-8000-000000000012'), 1, 'E. one audit row for the one change');
select is((select (after ->> 'mode') || '/' || (before ->> 'mode') from audit.audit_log where action = 'payments.payout_mode.set' and target_id = 'f1750000-0000-7000-8000-000000000012'), 'route/manual', 'E. the audit row has before and after');
-- once the money is settled the seller can go back
update payments.shipment_hold set state = 'settled' where shipment_id = pg_temp.u(3072, 1);
select is(parties.payout_held_paise('f1750000-0000-7000-8000-000000000012'), 0::bigint, 'E. a settled transfer no longer counts as held');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_set_payout_mode('f1750000-0000-7000-8000-000000000012', 'manual', 'Route finished, back to manual') ->> 'mode', 'manual', 'E. back to manual with nothing held');
reset role;
select is((select version from payments.seller_payout_mode where seller_id = 'f1750000-0000-7000-8000-000000000012'), 2, 'E. the row carries a version');

-- every state except settled and reversed counts as held (fail closed)
insert into payments.shipment_hold (shipment_id, seller_id, amount_paise, state)
select pg_temp.u(3072, 10 + s.i::int), 'f1750000-0000-7000-8000-000000000012', 100, s.st
  from (select row_number() over () as i, st from unnest(array['held', 'release_intended', 'released', 'reversing', 'partially_reversed', 'unknown', 'failed', 'settled', 'reversed']) st) s;
select is(parties.payout_held_paise('f1750000-0000-7000-8000-000000000012'), 700::bigint, 'E. seven of nine states count as held (not settled, not reversed)');
delete from payments.shipment_hold where shipment_id in (select pg_temp.u(3072, 10 + i) from generate_series(1, 9) i);

-- ============================================================================
-- F. The double-payout guard on the manual rail (S1: payable 100000, held 60000)
-- ============================================================================
select ledger.ensure_seller_accounts('f1750000-0000-7000-8000-000000000011');
select ledger.post_entry('pgt-s5a-credit-s1', 'sale', 'posted', now(), 'seller', 'f1750000-0000-7000-8000-000000000011',
  '[{"account":"pa_escrow_clearing","d":100000},{"account":"seller_payable","owner_id":"f1750000-0000-7000-8000-000000000011","c":100000}]'::jsonb, '00000000-0000-7000-8000-000000000001');
-- manual-rail behaviour for a manual seller with nothing held is exactly what it was
select is((parties.finance_json('f1750000-0000-7000-8000-000000000011') ->> 'available_paise')::bigint, 100000::bigint, 'F. nothing held: available = payable');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is(api.seller_finance_summary() ->> 'held_paise', '0', 'F. the seller screen read carries held_paise');
select throws_ok($$select api.seller_request_settlement(100001, 's5a-req-key-0001')$$, 'P0001', 'exceeds_available', 'F. more than the payable is still exceeds_available');
reset role;
insert into payments.shipment_hold (shipment_id, seller_id, amount_paise, state) values (pg_temp.u(3072, 20), 'f1750000-0000-7000-8000-000000000011', 60000, 'held');
select is((parties.finance_json('f1750000-0000-7000-8000-000000000011') ->> 'available_paise')::bigint, 40000::bigint, 'F. with 60000 held the seller can ask for 40000');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.seller_request_settlement(100000, 's5a-req-key-0002')$$, 'P0001', 'route_managed', 'F. DOUBLE PAYOUT: asking for the whole payable, which includes the held 60000, is refused as route_managed');
select throws_ok($$select api.seller_request_settlement(40001, 's5a-req-key-0003')$$, 'P0001', 'route_managed', 'F. one paisa into the held amount is refused');
insert into res select 'req1', api.seller_request_settlement(40000, 's5a-req-key-0004');
select is((select r ->> 'status' from res where tag = 'req1'), 'pending', 'F. 40000 (the non-held part) is accepted');
reset role;
-- the switch to route is refused while a request is open
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_set_payout_mode('f1750000-0000-7000-8000-000000000011', 'route', 'a request is still open')$$, 'P0001', 'request_open', 'F. switching to route is refused while a settlement request is open');
-- the checker approves while nothing else is held
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_settlement_decide((select (r ->> 'id')::uuid from res where tag = 'req1'), 'approve', null, 1) ->> 'status', 'approved', 'F. the checker approves the 40000');
reset role;
-- a second transfer for the same seller appears AFTER the approval (the order of events that causes a double payout)
insert into payments.shipment_hold (shipment_id, seller_id, amount_paise, state) values (pg_temp.u(3072, 21), 'f1750000-0000-7000-8000-000000000011', 30000, 'released');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_record_payout(%L, 'neft', 'UTR175001', current_date, null)$$, (select r ->> 'id' from res where tag = 'req1')),
  'P0001', 'route_managed', 'F. DOUBLE PAYOUT: recording the manual payout is refused while a released-but-unsettled transfer holds 30000 of the same payable');
reset role;
select is((select count(*)::int from ledger.payout where seller_id = 'f1750000-0000-7000-8000-000000000011'), 0, 'F. no payout row was written');
select is(ledger.seller_balance('f1750000-0000-7000-8000-000000000011', 'seller_payable'), 100000::bigint, 'F. the payable is untouched');
-- the transfer settles at Razorpay (slice S5 will post this entry and close the marker); the payable falls to 70000 but 60000 is still held
select ledger.post_entry('pgt-s5a-release-s1', 'payout', 'posted', now(), 'seller', 'f1750000-0000-7000-8000-000000000011',
  '[{"account":"seller_payable","owner_id":"f1750000-0000-7000-8000-000000000011","d":30000},{"account":"pa_escrow_clearing","c":30000}]'::jsonb, '00000000-0000-7000-8000-000000000001');
update payments.shipment_hold set state = 'settled' where shipment_id = pg_temp.u(3072, 21);
select is(parties.payout_held_paise('f1750000-0000-7000-8000-000000000011'), 60000::bigint, 'F. only the first transfer is still held');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_record_payout(%L, 'neft', 'UTR175001', current_date, null)$$, (select r ->> 'id' from res where tag = 'req1')),
  'P0001', 'route_managed', 'F. the old 40000 still does not fit (payable 70000 - held 60000 = 10000): refused again');
select is(api.admin_settlement_fail((select (r ->> 'id')::uuid from res where tag = 'req1'), 'amount no longer available') ->> 'status', 'failed', 'F. finance fails the stale request');
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.seller_request_settlement(10001, 's5a-req-key-0005')$$, 'P0001', 'route_managed', 'F. 10001 is one paisa into held money');
insert into res select 'req2', api.seller_request_settlement(10000, 's5a-req-key-0006');
select is((select r ->> 'status' from res where tag = 'req2'), 'pending', 'F. 10000 is accepted');
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_settlement_decide((select (r ->> 'id')::uuid from res where tag = 'req2'), 'approve', null, 1) ->> 'status', 'approved', 'F. approved');
select set_config('request.jwt.claims', '{"sub":"f1750000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_record_payout((select (r ->> 'id')::uuid from res where tag = 'req2'), 'neft', 'UTR175002', current_date, null) ->> 'status', 'completed', 'F. the payout of the non-held 10000 is recorded');
reset role;
select is(ledger.seller_balance('f1750000-0000-7000-8000-000000000011', 'seller_payable'), 60000::bigint, 'F. the payable is now exactly the held 60000: no held money was paid out');

-- ============================================================================
-- G. The daily invariant
-- ============================================================================
select is(parties.check_payout_invariant(), 0, 'G. S1 (payable 60000, held 60000) and every other seller are in order: no break');
insert into payments.shipment_hold (shipment_id, seller_id, amount_paise, state) values (pg_temp.u(3072, 30), 'f1750000-0000-7000-8000-000000000011', 5000, 'held');
select is(parties.check_payout_invariant(), 1, 'G. held 65000 against a payable of 60000: one break');
select is((select kind from payments.invariant_break where seller_id = 'f1750000-0000-7000-8000-000000000011'), 'held_exceeds_payable', 'G. the kind is held_exceeds_payable');
select is(parties.check_payout_invariant(), 0, 'G. the same break on the same day is recorded once');
select is((select count(*)::int from platform.outbox_event where event_type = 'payments.invariant_broken' and aggregate_id = 'f1750000-0000-7000-8000-000000000011'), 1, 'G. one outbox event');
select is((select payload ->> 'severity' from platform.outbox_event where event_type = 'payments.invariant_broken' and aggregate_id = 'f1750000-0000-7000-8000-000000000011'), 'critical', 'G. and it is critical');
select is((select count(*)::int from audit.audit_log where action = 'payments.invariant_break' and target_id = 'f1750000-0000-7000-8000-000000000011'), 1, 'G. one audit row');
-- S2: payable 40000, held 30000 is fine on its own; an open request of 20000 on top is the manual rail promising held money
insert into payments.shipment_hold (shipment_id, seller_id, amount_paise, state) values (pg_temp.u(3072, 31), 'f1750000-0000-7000-8000-000000000012', 30000, 'held');
select is(parties.check_payout_invariant(), 0, 'G. S2: held 30000 inside a payable of 40000 is in order');
insert into ledger.settlement_request (seller_id, amount_paise, status, bank_account_id, requested_by, idempotency_key)
values ('f1750000-0000-7000-8000-000000000012', 20000, 'pending', 'f1750000-0000-7000-8000-000000000022', 'f1750000-0000-7000-8000-000000000003', 's5a-direct-req');
select is(parties.check_payout_invariant(), 1, 'G. S2: a request of 20000 on top of 30000 held (50000 > 40000): one break');
select is((select kind from payments.invariant_break where seller_id = 'f1750000-0000-7000-8000-000000000012'), 'reserved_overlaps_held', 'G. the kind is reserved_overlaps_held');

-- generated data: 40 sellers with a payable p, held money h and an open request r; a break exactly when the rule says so
create temp table gen as
  select n, ((n * 7919) % 50) * 1000 as p, ((n * 104729) % 40) * 1000 as h, ((n * 31) % 25) * 1000 as r from generate_series(1, 40) n;
select ledger.ensure_seller_accounts(pg_temp.u(4096, n)) from gen;
select ledger.post_entry('pgt-s5a-gen-' || n, 'sale', 'posted', now(), 'seller', pg_temp.u(4096, n)::text,
  jsonb_build_array(jsonb_build_object('account', 'pa_escrow_clearing', 'd', p),
                    jsonb_build_object('account', 'seller_payable', 'owner_id', pg_temp.u(4096, n), 'c', p)), '00000000-0000-7000-8000-000000000001') from gen where p > 0;
insert into payments.shipment_hold (shipment_id, seller_id, amount_paise, state) select pg_temp.u(5120, n), pg_temp.u(4096, n), h, 'held' from gen where h > 0;
insert into ledger.settlement_request (seller_id, amount_paise, status, bank_account_id, requested_by, idempotency_key)
select pg_temp.u(4096, n), r, 'pending', 'f1750000-0000-7000-8000-000000000022', 'f1750000-0000-7000-8000-000000000003', 's5a-gen-req-' || n from gen where r > 0;
select ok((select count(*) from gen where h > 0 and (h > p or h + r > p)) between 4 and 35, 'G. the generated data has both broken and healthy sellers');
select is(parties.check_payout_invariant(), (select count(*)::int from gen where h > 0 and (h > p or h + r > p)), 'G. the check finds exactly the generated sellers that break the rule');
select is((select array_agg(g.n || ':' || b.kind order by g.n) from gen g join payments.invariant_break b on b.seller_id = pg_temp.u(4096, g.n)),
          (select array_agg(n || ':' || case when h > p then 'held_exceeds_payable' else 'reserved_overlaps_held' end order by n)
             from gen where h > 0 and (h > p or h + r > p)),
          'G. each generated break has the right kind');
select is((select count(*)::int from payments.invariant_break b join gen g on pg_temp.u(4096, g.n) = b.seller_id where g.h = 0), 0, 'G. a seller with nothing held is never scanned');

select * from finish();
rollback;
