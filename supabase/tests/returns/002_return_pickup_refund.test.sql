-- pgTAP: handover code, quality check, refund with ledger reversal, credit note, sweeper (migration 0132, DBSCHEMA C-136, docs/RETURNS-PLAN.md slice R2).
-- The order is placed through the real api.place_order (prepaid), paid through the dev mock and delivered by inserting the shipment event that the
-- finance trigger listens to, so the sale posting the refund reverses is the real one. Callers are real (`set local role authenticated` + jwt claims).
-- Ids use the prefix 'f1320000'. c1 customer, so1 and so2 seller owners, ag1 delivery agent of S1, st1 ops_admin.
-- Order: item A = sku A x3 at 10050 (line 30150, commission 1% = 301), item B = sku B x2 at 20000 (line 40000, commission 400).
-- Returns: RA 1 x A (refund after the check), RB 1 x A (refund at pickup, wrong codes, lock, staff override), RC the last unit of A (refund at pickup,
-- remainder rule), RD 1 x B (failed check, claim decided in section H: refund, the platform bears it), RE 1 x B (failed check, claim denied). Fixtures roll back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into auth.users (id, email, phone)
select ('f1320000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-ret2-' || n || '@korza.internal', '+9199913200' || lpad(n::text, 2, '0')
  from generate_series(1, 6) n;
-- 01 c1, 02 c2 (a stranger), 03 so1, 04 so2, 05 ag1, 06 st1
insert into identity.user_profile (user_id, display_name)
select ('f1320000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'Ret2 User ' || n from generate_series(1, 6) n;
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('f1320000-0000-7000-8000-000000000011', 'f1320000-0000-7000-8000-000000000003', 'Ret2 Seller 1', 'Ret2 Seller One', 'pgt-ret2-s1', 'A', '08AAAAA0132A1Z5', '08', 'approved', 'enabled', now(), '00000000-0000-7000-8000-0000000000ff'),
       ('f1320000-0000-7000-8000-000000000012', 'f1320000-0000-7000-8000-000000000004', 'Ret2 Seller 2', 'Ret2 Seller Two', 'pgt-ret2-s2', 'B', null, '08', 'approved', 'enabled', now(), '00000000-0000-7000-8000-0000000000ff');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('f1320000-0000-7000-8000-000000000003', 'seller_owner', 'f1320000-0000-7000-8000-000000000011'),
               ('f1320000-0000-7000-8000-000000000004', 'seller_owner', 'f1320000-0000-7000-8000-000000000012'),
               ('f1320000-0000-7000-8000-000000000005', 'seller_delivery_agent', 'f1320000-0000-7000-8000-000000000011')) u(uid, code, sid)
  join identity.role r on r.code = u.code;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), 'f1320000-0000-7000-8000-000000000006'::uuid, 'platform', r.id, 'active', 'f1320000-0000-7000-8000-000000000003'::uuid
  from identity.role r where r.code = 'ops_admin';
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values ('f1320000-0000-7000-8000-000000000051', 'f1320000-0000-7000-8000-000000000011', 'W1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('f1320000-0000-7000-8000-000000000011', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('f1320000-0000-7000-8000-000000000021', 'pgt-ret2-cat', 'Ret2 Category', 'pgt-ret2-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values ('f1320000-0000-7000-8000-0000000000d1', 'f1320000-0000-7000-8000-000000000011', 'f1320000-0000-7000-8000-000000000021', 'Ret2 lamp', '6913', 'published'),
       ('f1320000-0000-7000-8000-0000000000d2', 'f1320000-0000-7000-8000-000000000011', 'f1320000-0000-7000-8000-000000000021', 'Ret2 pot', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
values ('f1320000-0000-7000-8000-0000000000a1', 'f1320000-0000-7000-8000-0000000000d1', 'RA', 'ready', 10050),
       ('f1320000-0000-7000-8000-0000000000b1', 'f1320000-0000-7000-8000-0000000000d2', 'RB', 'ready', 20000);
insert into catalog.listing (id, product_id, seller_id, slug, status)
values ('f1320000-0000-7000-8000-0000000000e1', 'f1320000-0000-7000-8000-0000000000d1', 'f1320000-0000-7000-8000-000000000011', 'pgt-ret2-l1', 'live'),
       ('f1320000-0000-7000-8000-0000000000e2', 'f1320000-0000-7000-8000-0000000000d2', 'f1320000-0000-7000-8000-000000000011', 'pgt-ret2-l2', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
values ('f1320000-0000-7000-8000-0000000000a1', 10050, 10050, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-0000000000ff'),
       ('f1320000-0000-7000-8000-0000000000b1', 20000, 20000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-0000000000ff');
select inventory.receive_stock('f1320000-0000-7000-8000-0000000000a1', 'f1320000-0000-7000-8000-000000000051', 'f1320000-0000-7000-8000-000000000011', 50, '00000000-0000-7000-8000-0000000000ff');
select inventory.receive_stock('f1320000-0000-7000-8000-0000000000b1', 'f1320000-0000-7000-8000-000000000051', 'f1320000-0000-7000-8000-000000000011', 50, '00000000-0000-7000-8000-0000000000ff');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
values ('f1320000-0000-7000-8000-0000000000ad', 'f1320000-0000-7000-8000-000000000001', 'C1 Home', '+919913200001', '1 Main Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values ('f1320000-0000-7000-8000-0000000000ca', 'f1320000-0000-7000-8000-000000000001', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values ('f1320000-0000-7000-8000-0000000000c1', 'f1320000-0000-7000-8000-0000000000ca', 'f1320000-0000-7000-8000-0000000000a1', 'f1320000-0000-7000-8000-000000000011', 3, '{}', 10050),
       ('f1320000-0000-7000-8000-0000000000c2', 'f1320000-0000-7000-8000-0000000000ca', 'f1320000-0000-7000-8000-0000000000b1', 'f1320000-0000-7000-8000-000000000011', 2, '{}', 20000);
-- the dev marker (dev_simulate_payment), the return window of 7 days on new orders, and the switch with its reasons
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP dev marker'),
       ('returns.window_days.default', 'global', '7'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP'),
       ('returns.photos_required', 'global', '"never"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP'),
       ('returns.enabled', 'global', 'true'::jsonb, 'bool', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP'),
       ('returns.reason_codes', 'global', '[{"code":"changed_mind","kind":"change_of_mind","en":"I changed my mind"},{"code":"broken","kind":"fault","en":"It arrived broken"}]'::jsonb, 'json',
        tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP')
on conflict do nothing;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-ret2-01', 'prepaid', 'f1320000-0000-7000-8000-0000000000ad');
insert into res select 'i1', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p1'), 'k-ret2-pi-1');
insert into res select 'c1', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p1'), 'captured');
reset role;
-- delivered one day ago: the shipment row, then the event the finance trigger reads
update oms.shipment set status = 'delivered', delivered_at = now() - interval '1 day' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1');
insert into oms.shipment_event (shipment_id, from_status, to_status, source)
select s.id, 'out_for_delivery', 'delivered', 'rpc' from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1');
create temp table fx as
select (select (r ->> 'order_id')::uuid from res where tag = 'p1') as order_id,
       (select s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')) as shipment_id,
       (select i.id from oms.order_item i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1') and i.qty = 3) as item_a,
       (select i.id from oms.order_item i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1') and i.qty = 2) as item_b;
grant select on fx to authenticated;
create temp table codes (return_id uuid, code text, wrong text);
grant select on codes to authenticated;

-- ============================================================================
-- A. Structure and the sale being reversed
-- ============================================================================
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'returns' and c.relkind = 'r' and c.relrowsecurity), 9, 'A. RLS is on for all nine returns tables');
select is(has_table_privilege('authenticated', 'returns.pickup_code', 'SELECT'), false, 'A. no client can read the code table');
select is(has_function_privilege('authenticated', 'returns.issue_refund(uuid,text,text)', 'EXECUTE'), false, 'A. the refund core is not callable by clients');
select is(has_function_privilege('anon', 'api.seller_confirm_return_pickup(uuid,text,jsonb,text,text[])', 'EXECUTE'), false, 'A. anon cannot confirm a pickup');
select is((select r ->> 'result' from res where tag = 'c1'), 'captured', 'A. the order is paid');
select is((select (select count(*)::int from ledger.journal_key where idempotency_key = 'delivered:' || fx.shipment_id::text) from fx), 1, 'A. the sale is posted at delivery');
select is((select line_total_paise::int from oms.order_item where id = (select item_a from fx)), 30150, 'A. item A is 3 x 10050');
select is(returns.refund_trigger(), 'qc', 'A. with no config row the refund waits for the check');

-- ============================================================================
-- B. RA: ask, accept, wrong code, right code, check, refund
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'ra', api.request_return((select shipment_id from fx), jsonb_build_array(jsonb_build_object('order_item_id', (select item_a from fx), 'qty', 1, 'reason_code', 'changed_mind')), 'pickup', null, null, 'key-ra-00001');
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'ra_acc', api.seller_accept_return((select (r ->> 'return_id')::uuid from res where tag = 'ra'));
select is((select r ->> 'status' from res where tag = 'ra_acc'), 'pickup_scheduled', 'B. the seller accepts');
select isnt(api.seller_return_detail((select (r ->> 'return_id')::uuid from res where tag = 'ra')) -> 'code', null, 'B. the seller sees the attempts left');
select is(api.seller_return_detail((select (r ->> 'return_id')::uuid from res where tag = 'ra')) #> '{code,code}', null, 'B. the seller never sees the code itself');
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select matches(api.get_my_return((select (r ->> 'return_id')::uuid from res where tag = 'ra')) #>> '{pickup_code,code}', '^[0-9]{6}$', 'B. the customer sees a six digit code');
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select throws_ok($$select api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'ra'), '123456')$$, 'P0001', 'not_found', 'B. a delivery agent cannot confirm');
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select throws_ok($$select api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'ra'), '123456')$$, 'P0001', 'not_found', 'B. another seller cannot confirm');
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok($$select api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'ra'), '12ab56')$$, 'P0001', 'invalid_input', 'B. a malformed code is invalid input');
reset role;
insert into codes select c.return_id, c.code, lpad(((c.code::int + 1) % 1000000)::text, 6, '0') from returns.pickup_code c where c.return_id = (select (r ->> 'return_id')::uuid from res where tag = 'ra');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'ra_bad', api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'ra'), (select wrong from codes where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'ra')));
select is((select r ->> 'error' from res where tag = 'ra_bad'), 'code_invalid', 'B. a wrong code is an answer, not an error');
select is((select (r ->> 'attempts_left')::int from res where tag = 'ra_bad'), 4, 'B. four attempts left');
select throws_ok($$select api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'ra'), (select code from codes where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'ra')), null, null, array['sellers/f1320000-0000-7000-8000-000000000011/returns/f1320000-0000-7000-8000-0000000000f9.webp'])$$, 'P0001', 'photo_invalid', 'B. a photo that is not in storage is refused');
reset role;
insert into storage.objects (bucket_id, name)
values ('return-evidence', 'sellers/f1320000-0000-7000-8000-000000000011/returns/f1320000-0000-7000-8000-0000000000f1.webp'),
       ('return-evidence', 'sellers/f1320000-0000-7000-8000-000000000011/returns/f1320000-0000-7000-8000-0000000000f2.webp'),
       ('return-evidence', 'sellers/f1320000-0000-7000-8000-000000000011/returns/f1320000-0000-7000-8000-0000000000f4.webp'),
       ('return-evidence', 'sellers/f1320000-0000-7000-8000-000000000012/returns/f1320000-0000-7000-8000-0000000000f3.webp');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok($$select api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'ra'), (select code from codes where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'ra')), null, null, array['sellers/f1320000-0000-7000-8000-000000000012/returns/f1320000-0000-7000-8000-0000000000f3.webp'])$$, 'P0001', 'photo_invalid', 'B. another seller''s photo is refused');
insert into res select 'ra_ok', api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'ra'), (select code from codes where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'ra')),
  '{"lat":26.9124,"lng":75.7873,"accuracy_m":12}'::jsonb, 'Customer', array['sellers/f1320000-0000-7000-8000-000000000011/returns/f1320000-0000-7000-8000-0000000000f1.webp']);
select is((select r ->> 'ok' from res where tag = 'ra_ok'), 'true', 'B. the right code confirms the pickup');
select is((select r ->> 'status' from res where tag = 'ra_ok'), 'return_picked_up', 'B. the return is picked up');
insert into res select 'ra_dup', api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'ra'), '000000');
select is((select r ->> 'duplicate' from res where tag = 'ra_dup'), 'true', 'B. confirming again replays and writes nothing');
select throws_ok($$select api.seller_record_return_qc((select (r ->> 'return_id')::uuid from res where tag = 'ra'), 'fail', null)$$, 'P0001', 'invalid_input', 'B. a failed check needs notes and a photo');
select throws_ok($$select api.seller_record_return_qc((select (r ->> 'return_id')::uuid from res where tag = 'ra'), 'pass', null, jsonb_build_array(jsonb_build_object('order_item_id', (select item_b from fx), 'qty', 1)))$$, 'P0001', 'invalid_input', 'B. restocking an item that is not on the return is refused');
select throws_ok($$select api.seller_record_return_qc((select (r ->> 'return_id')::uuid from res where tag = 'ra'), 'pass', null, jsonb_build_array(jsonb_build_object('order_item_id', (select item_a from fx), 'qty', 2)))$$, 'P0001', 'invalid_input', 'B. restocking more than was returned is refused');
reset role;
select is((select count(*)::int from returns.return_request where id = (select (r ->> 'return_id')::uuid from res where tag = 'ra') and refund_id is null), 1, 'B. no refund before the check');
create temp table stock0 as select on_hand from inventory.stock where sku_id = 'f1320000-0000-7000-8000-0000000000a1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'ra_qc', api.seller_record_return_qc((select (r ->> 'return_id')::uuid from res where tag = 'ra'), 'pass', 'Looks fine', jsonb_build_array(jsonb_build_object('order_item_id', (select item_a from fx), 'qty', 1)));
reset role;
select is((select r ->> 'status' from res where tag = 'ra_qc'), 'refunded', 'B. a passed check refunds');
select is((select on_hand - (select on_hand from stock0) from inventory.stock where sku_id = 'f1320000-0000-7000-8000-0000000000a1'), 1, 'B. the unit went back on the shelf');
select is((select f.amount_paise::int from payments.refund f where f.id = (select refund_id from returns.return_request where id = (select (r ->> 'return_id')::uuid from res where tag = 'ra'))), 10050, 'B. the refund is 10050');
select is((select line_refund_paise::int from returns.return_line where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'ra')), 10050, 'B. the line records 10050');
select is((select commission_reversed_paise::int from returns.return_line where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'ra')), 100, 'B. commission reversed is floor(301 / 3) = 100');
select is((select count(*)::int from ledger.journal_key where idempotency_key = 'return_reversal:' || (select r ->> 'return_id' from res where tag = 'ra')), 1, 'B. one reversal entry');
select is((select sum(l.amount_paise)::int from ledger.journal_line l join ledger.journal_key k on k.entry_id = l.entry_id and k.entry_created_at = l.entry_created_at where l.direction = 'D' and k.idempotency_key = 'return_reversal:' || (select r ->> 'return_id' from res where tag = 'ra')), 10050, 'B. the reversal debits 10050');
select is((select sum(l.amount_paise)::int from ledger.journal_line l join ledger.journal_key k on k.entry_id = l.entry_id and k.entry_created_at = l.entry_created_at where l.direction = 'C' and k.idempotency_key = 'return_reversal:' || (select r ->> 'return_id' from res where tag = 'ra')), 10050, 'B. and credits 10050: balanced');
select is((returns.issue_refund((select (r ->> 'return_id')::uuid from res where tag = 'ra')) ->> 'duplicate'), 'true', 'B. a second call replays the refund');
select is((select count(*)::int from payments.refund where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'ra')), 1, 'B. still one refund row');
select is((select count(*)::int from tax.credit_note where refund_id = (select refund_id from returns.return_request where id = (select (r ->> 'return_id')::uuid from res where tag = 'ra'))),
          (select count(*)::int from tax.invoice where shipment_id = (select shipment_id from fx) and doc_type in ('INV', 'BOS', 'SIM')), 'B. a credit note exists exactly when the sale has an invoice');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.get_my_return((select (r ->> 'return_id')::uuid from res where tag = 'ra')) #>> '{refund,amount_paise}', '10050', 'B. the customer sees the refund amount');
select is(jsonb_typeof(api.get_my_return((select (r ->> 'return_id')::uuid from res where tag = 'ra')) -> 'pickup_code'), 'null', 'B. and no code once it is used');
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is(api.seller_return_detail((select (r ->> 'return_id')::uuid from res where tag = 'ra')) #> '{refund,amount_paise}', null, 'B. the seller sees the refund state but no amount');
reset role;

-- ============================================================================
-- C. RB: refund at pickup, lock, staff override
-- ============================================================================
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('returns.refund_trigger', 'global', '"pickup"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP'),
       ('returns.refund_sla_hours', 'global', '4'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(returns.refund_trigger(), 'pickup', 'C. the approved row switches the trigger to pickup');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'rb', api.request_return((select shipment_id from fx), jsonb_build_array(jsonb_build_object('order_item_id', (select item_a from fx), 'qty', 1, 'reason_code', 'changed_mind')), 'dropoff', null, null, 'key-rb-00001');
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'rb_acc', api.seller_accept_return((select (r ->> 'return_id')::uuid from res where tag = 'rb'));
select is((select r ->> 'status' from res where tag = 'rb_acc'), 'dropoff_pending', 'C. a drop-off is accepted');
reset role;
insert into codes select c.return_id, c.code, lpad(((c.code::int + 1) % 1000000)::text, 6, '0') from returns.pickup_code c where c.return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rb');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'rb_w1', api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'rb'), (select wrong from codes where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rb')));
insert into res select 'rb_w2', api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'rb'), (select wrong from codes where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rb')));
insert into res select 'rb_w3', api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'rb'), (select wrong from codes where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rb')));
insert into res select 'rb_w4', api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'rb'), (select wrong from codes where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rb')));
insert into res select 'rb_w5', api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'rb'), (select wrong from codes where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rb')));
select is((select r ->> 'error' from res where tag = 'rb_w5'), 'code_locked', 'C. five wrong codes lock the code');
insert into res select 'rb_lk', api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'rb'), (select code from codes where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rb')));
select is((select r ->> 'error' from res where tag = 'rb_lk'), 'code_locked', 'C. even the right code is refused while locked');
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.admin_return_mark_picked_up((select (r ->> 'return_id')::uuid from res where tag = 'rb'), 'Handed over at the shop')$$, 'P0001', 'forbidden', 'C. a customer cannot use the staff override');
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_return_mark_picked_up((select (r ->> 'return_id')::uuid from res where tag = 'rb'), null)$$, 'P0001', 'reason_required', 'C. the override needs a reason');
insert into res select 'rb_ov', api.admin_return_mark_picked_up((select (r ->> 'return_id')::uuid from res where tag = 'rb'), 'Handed over at the shop, code lost');
reset role;
select is((select r ->> 'status' from res where tag = 'rb_ov'), 'refunded', 'C. the override picks up and, with the pickup trigger, refunds');
select is((select f.amount_paise::int from payments.refund f where f.return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rb')), 10050, 'C. the refund is 10050');
select isnt((select refund_due_at from returns.return_request where id = (select (r ->> 'return_id')::uuid from res where tag = 'rb')), null, 'C. the promise clock started (four hours)');
select is((select confirm_kind from returns.pickup_proof where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rb')), 'staff_override', 'C. the proof says it was a staff override');

-- ============================================================================
-- D. RC: the last unit takes the remainder
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'rc', api.request_return((select shipment_id from fx), jsonb_build_array(jsonb_build_object('order_item_id', (select item_a from fx), 'qty', 1, 'reason_code', 'broken')), 'pickup', 'cracked', null, 'key-rc-00001');
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'rc_acc', api.seller_accept_return((select (r ->> 'return_id')::uuid from res where tag = 'rc'));
reset role;
insert into codes select c.return_id, c.code, lpad(((c.code::int + 1) % 1000000)::text, 6, '0') from returns.pickup_code c where c.return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rc');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'rc_ok', api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'rc'), (select code from codes where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rc')));
reset role;
select is((select r ->> 'status' from res where tag = 'rc_ok'), 'refunded', 'D. the pickup refunds at once');
select is((select commission_reversed_paise::int from returns.return_line where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rc')), 101, 'D. the last unit reverses the remainder, 301 - 200 = 101');
select is((select sum(l.line_refund_paise)::int from returns.return_line l where l.order_item_id = (select item_a from fx)), 30150, 'D. the three refunds of item A add up to its line total exactly');
select is((select sum(l.commission_reversed_paise)::int from returns.return_line l where l.order_item_id = (select item_a from fx)), 301, 'D. and the commission reversed adds up to the whole 301');
select is((select sum(f.amount_paise)::int from payments.refund f where f.reason = 'return' and f.return_id in (select return_id from returns.return_line where order_item_id = (select item_a from fx))), 30150, 'D. money refunded equals what was paid for the item');
select is((select count(*)::int from returns.return_request where order_id = (select order_id from fx) and status = 'refunded'), 3, 'D. three returns are refunded');

-- ============================================================================
-- E. RD: a failed check opens nothing for money
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'rd', api.request_return((select shipment_id from fx), jsonb_build_array(jsonb_build_object('order_item_id', (select item_b from fx), 'qty', 1, 'reason_code', 'broken')), 'pickup', null, null, 'key-rd-00001');
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'rd_acc', api.seller_accept_return((select (r ->> 'return_id')::uuid from res where tag = 'rd'));
reset role;
update platform.config_value set valid = tstzrange('2026-01-01+00', now() - interval '1 second') where key = 'returns.refund_trigger';
select is(returns.refund_trigger(), 'qc', 'E. with the row ended the trigger is qc again');
insert into codes select c.return_id, c.code, lpad(((c.code::int + 1) % 1000000)::text, 6, '0') from returns.pickup_code c where c.return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rd');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'rd_ok', api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 'rd'), (select code from codes where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rd')));
select is((select r ->> 'status' from res where tag = 'rd_ok'), 'return_picked_up', 'E. picked up, not refunded');
select throws_ok($$select api.admin_return_retry_refund((select (r ->> 'return_id')::uuid from res where tag = 'rd'))$$, 'P0001', 'forbidden', 'E. a seller cannot retry a refund');
insert into res select 'rd_qc', api.seller_record_return_qc((select (r ->> 'return_id')::uuid from res where tag = 'rd'), 'fail', 'Used and scratched', '[]'::jsonb, array['sellers/f1320000-0000-7000-8000-000000000011/returns/f1320000-0000-7000-8000-0000000000f2.webp']);
reset role;
select is((select r ->> 'status' from res where tag = 'rd_qc'), 'qc_failed_claim', 'E. a failed check moves to qc_failed_claim');
select is((select refund_id from returns.return_request where id = (select (r ->> 'return_id')::uuid from res where tag = 'rd')), null, 'E. and no refund exists');
select is((select count(*)::int from returns.return_evidence where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rd') and kind = 'qc_photo'), 1, 'E. the check photo is recorded');
select throws_ok($$update returns.qc_result set notes = 'x'$$, 'P0001', 'qc_result is insert-only', 'E. a recorded check cannot be edited');

-- ============================================================================
-- F. The promise sweeper
-- ============================================================================
update returns.return_request set refund_due_at = now() - interval '1 minute' where id = (select (r ->> 'return_id')::uuid from res where tag = 'rb');
update returns.return_request set refund_due_at = now() + interval '30 minutes' where id = (select (r ->> 'return_id')::uuid from res where tag = 'rc');
update returns.return_request set refund_due_at = now() + interval '3 hours' where id = (select (r ->> 'return_id')::uuid from res where tag = 'ra');
select ok(returns.sweep_refund_sla() >= 1, 'F. the sweeper acts on an overdue refund');
select is((select count(*)::int from returns.refund_breach where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rb')), 1, 'F. an overdue refund gets a breach row');
select is((select count(*)::int from platform.outbox_event where aggregate_type = 'return' and event_type = 'return.refund_overdue' and aggregate_id = (select r ->> 'return_id' from res where tag = 'rb')), 1, 'F. and one overdue event');
select isnt((select refund_alerted_at from returns.return_request where id = (select (r ->> 'return_id')::uuid from res where tag = 'rc')), null, 'F. a refund past three quarters of the time is flagged');
select is((select refund_alerted_at from returns.return_request where id = (select (r ->> 'return_id')::uuid from res where tag = 'ra')), null, 'F. one with time left is not');
select is((select count(*)::int from returns.refund_breach where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rc')), 0, 'F. and has no breach');
select is(returns.sweep_refund_sla(), 0, 'F. a second run does nothing new');
select throws_ok($$update returns.refund_breach set due_at = now()$$, 'P0001', 'refund_breach is insert-only', 'F. a breach row cannot be edited');

-- ============================================================================
-- G. Reads for staff and privacy
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_return_detail((select (r ->> 'return_id')::uuid from res where tag = 'rd')) #>> '{qc,outcome}', 'fail', 'G. staff see the check');
select is(api.admin_return_detail((select (r ->> 'return_id')::uuid from res where tag = 'rb')) #>> '{refund,amount_paise}', '10050', 'G. staff see the refund amount');
select is(api.admin_return_detail((select (r ->> 'return_id')::uuid from res where tag = 'rb')) #>> '{pickup,kind}', 'staff_override', 'G. and how the pickup was confirmed');
reset role;
select is(returns.strip_personal_data('f1320000-0000-7000-8000-000000000001') > 0, true, 'G. erasure strips the new evidence paths too');
select is((select count(*)::int from returns.return_evidence e join returns.return_request r on r.id = e.return_id where r.customer_id = 'f1320000-0000-7000-8000-000000000001' and e.storage_path not like 'erased/%'), 0, 'G. every path is replaced, seller photos included');

-- ============================================================================
-- H. Claims (migration 0134): a failed check is decided by staff with claims.decide
-- ============================================================================
-- RE: the second unit of item B, failed check, to be denied
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 're', api.request_return((select shipment_id from fx), jsonb_build_array(jsonb_build_object('order_item_id', (select item_b from fx), 'qty', 1, 'reason_code', 'changed_mind')), 'pickup', null, null, 'key-re-00001');
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 're_acc', api.seller_accept_return((select (r ->> 'return_id')::uuid from res where tag = 're'));
reset role;
insert into codes select c.return_id, c.code, null from returns.pickup_code c where c.return_id = (select (r ->> 'return_id')::uuid from res where tag = 're');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 're_ok', api.seller_confirm_return_pickup((select (r ->> 'return_id')::uuid from res where tag = 're'), (select code from codes where return_id = (select (r ->> 'return_id')::uuid from res where tag = 're')));
insert into res select 're_qc', api.seller_record_return_qc((select (r ->> 'return_id')::uuid from res where tag = 're'), 'fail', 'Used, not as new', '[]'::jsonb, array['sellers/f1320000-0000-7000-8000-000000000011/returns/f1320000-0000-7000-8000-0000000000f4.webp']);
select is((select r ->> 'status' from res where tag = 're_qc'), 'qc_failed_claim', 'H. RE failed its check');
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.admin_return_decide_claim((select (r ->> 'return_id')::uuid from res where tag = 'rd'), 'refund', 'platform', 'Checked the photos')$$, 'P0001', 'forbidden', 'H. a customer cannot decide a claim');
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok($$select api.admin_return_decide_claim((select (r ->> 'return_id')::uuid from res where tag = 'rd'), 'refund', 'platform', 'Checked the photos')$$, 'P0001', 'forbidden', 'H. nor can the seller');
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_return_decide_claim((select (r ->> 'return_id')::uuid from res where tag = 'rd'), 'refund', 'platform', null)$$, 'P0001', 'reason_required', 'H. a decision needs a reason');
select throws_ok($$select api.admin_return_decide_claim((select (r ->> 'return_id')::uuid from res where tag = 'rd'), 'refund', 'customer', 'Checked the photos')$$, 'P0001', 'invalid_input', 'H. only seller or platform can bear the cost');
select throws_ok($$select api.admin_return_decide_claim((select (r ->> 'return_id')::uuid from res where tag = 'rd'), 'refund', null, 'Checked the photos')$$, 'P0001', 'invalid_input', 'H. a refund must say who bears it');
select throws_ok($$select api.admin_return_decide_claim((select (r ->> 'return_id')::uuid from res where tag = 'rd'), 'deny', 'seller', 'Checked the photos')$$, 'P0001', 'invalid_input', 'H. a denial has no cost bearer');
select is(api.admin_return_detail((select (r ->> 'return_id')::uuid from res where tag = 'rd')) ->> 'can_decide_claim', 'true', 'H. the desk offers the decision');
insert into res select 'rd_cl', api.admin_return_decide_claim((select (r ->> 'return_id')::uuid from res where tag = 'rd'), 'refund', 'platform', 'The photos show it arrived damaged');
reset role;
select is((select r ->> 'status' from res where tag = 'rd_cl'), 'refunded', 'H. a refund decision refunds');
select is((select f.amount_paise::int from payments.refund f where f.return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rd')), 20000, 'H. the refund is 20000 (half of line 40000)');
select is((select commission_reversed_paise::int from returns.return_line where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rd')), 200, 'H. commission reversed is 200');
select is((select sum(l.amount_paise)::int from ledger.journal_line l join ledger.journal_key k on k.entry_id = l.entry_id and k.entry_created_at = l.entry_created_at where l.direction = 'D' and k.idempotency_key = 'return_claim_absorb:' || (select r ->> 'return_id' from res where tag = 'rd')), 19800, 'H. the platform gives the seller back 19800 (20000 minus the 200 commission)');
select is((select sum(l.amount_paise)::int from ledger.journal_line l join ledger.journal_key k on k.entry_id = l.entry_id and k.entry_created_at = l.entry_created_at where l.direction = 'C' and k.idempotency_key = 'return_claim_absorb:' || (select r ->> 'return_id' from res where tag = 'rd')), 19800, 'H. and the entry balances');
select is((select cost_bearer from returns.claim where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'rd')), 'platform', 'H. the decision is recorded');
select throws_ok($$update returns.claim set reason = 'x'$$, 'P0001', 'claim is insert-only', 'H. a decision cannot be edited');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_return_decide_claim((select (r ->> 'return_id')::uuid from res where tag = 'rd'), 'refund', 'platform', 'The photos show it arrived damaged') ->> 'duplicate', 'true', 'H. the same decision again replays');
select throws_ok($$select api.admin_return_decide_claim((select (r ->> 'return_id')::uuid from res where tag = 'rd'), 'deny', null, 'Changed my mind about it')$$, 'P0001', 'invalid_state', 'H. a different decision after the first is refused');
insert into res select 're_cl', api.admin_return_decide_claim((select (r ->> 'return_id')::uuid from res where tag = 're'), 'deny', null, 'The item was used, a refund does not apply');
reset role;
select is((select r ->> 'status' from res where tag = 're_cl'), 'refund_denied', 'H. a denial ends the return');
select is((select refund_id from returns.return_request where id = (select (r ->> 'return_id')::uuid from res where tag = 're')), null, 'H. and nothing was refunded');
select is((select count(*)::int from ledger.journal_key where idempotency_key = 'return_reversal:' || (select r ->> 'return_id' from res where tag = 're')), 0, 'H. nor reversed');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.get_my_return((select (r ->> 'return_id')::uuid from res where tag = 're')) ->> 'decision_reason', 'The item was used, a refund does not apply', 'H. the customer is told why');
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is(api.seller_return_detail((select (r ->> 'return_id')::uuid from res where tag = 'rd')) #>> '{claim,cost_bearer}', 'platform', 'H. the seller sees who bears it');
reset role;
select is((select count(*)::int from notify.seller_notification where entity_type = 'return' and kind = 'return_update' and dedupe_key like 'claim:%' and seller_id = 'f1320000-0000-7000-8000-000000000011'), 2, 'H. the seller was told twice');

-- ============================================================================
-- I. Follow-ups (migration 0135): the overdue flag on the staff queue and the credit notes in the data export
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
insert into res select 'qo', api.admin_returns_queue('all', null, 100, null, null, true);
select ok(exists (select 1 from jsonb_array_elements((select r -> 'items' from res where tag = 'qo')) i where i ->> 'return_id' = (select r ->> 'return_id' from res where tag = 'rb')), 'I. the overdue filter lists the refund past its time');
select ok(not exists (select 1 from jsonb_array_elements((select r -> 'items' from res where tag = 'qo')) i where i ->> 'return_id' = (select r ->> 'return_id' from res where tag = 'ra')), 'I. and not one that still has time');
select is((select i ->> 'refund_overdue' from jsonb_array_elements((select r -> 'items' from res where tag = 'qo')) i where i ->> 'return_id' = (select r ->> 'return_id' from res where tag = 'rb')), 'true', 'I. the row carries the flag');
select ok((select (r ->> 'overdue_count')::int >= 1 from res where tag = 'qo'), 'I. the queue counts them');
select is((select i ->> 'refund_overdue' from jsonb_array_elements(api.admin_returns_queue('all', null, 100, null, null) -> 'items') i where i ->> 'return_id' = (select r ->> 'return_id' from res where tag = 'ra')), 'false', 'I. an unfiltered row shows false when there is time left');
reset role;
-- J. (migration 0189) a refund that waits for float is not overdue; the same refund with the hold lifted is overdue again
update payments.refund set status = 'initiated', awaiting_float_since = now()
 where id = (select refund_id from returns.return_request where id = (select (r ->> 'return_id')::uuid from res where tag = 'rb'));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
select is((select i ->> 'refund_overdue' from jsonb_array_elements(api.admin_returns_queue('all', null, 100, null, null) -> 'items') i where i ->> 'return_id' = (select r ->> 'return_id' from res where tag = 'rb')), 'false', 'J. a refund held for float is not flagged overdue');
select ok(not exists (select 1 from jsonb_array_elements(api.admin_returns_queue('all', null, 100, null, null, true) -> 'items') i where i ->> 'return_id' = (select r ->> 'return_id' from res where tag = 'rb')), 'J. and the overdue filter leaves it out');
reset role;
update payments.refund set awaiting_float_since = null
 where id = (select refund_id from returns.return_request where id = (select (r ->> 'return_id')::uuid from res where tag = 'rb'));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
select is((select i ->> 'refund_overdue' from jsonb_array_elements(api.admin_returns_queue('all', null, 100, null, null) -> 'items') i where i ->> 'return_id' = (select r ->> 'return_id' from res where tag = 'rb')), 'true', 'J. a normal late refund is still overdue');
reset role;
delete from platform.config_value where key = 'returns.refund_sla_hours';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1320000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_returns_queue('all', null, 100, null, null, true) -> 'overdue_count', 'null'::jsonb, 'I. with no timer configured nothing is counted');
select is(jsonb_array_length(api.admin_returns_queue('all', null, 100, null, null, true) -> 'items'), 0, 'I. and nothing is flagged');
reset role;
insert into compliance.data_export_request (id, user_id, status) values ('f1320000-0000-7000-8000-0000000000e1', 'f1320000-0000-7000-8000-000000000001', 'building'),
                                                                       ('f1320000-0000-7000-8000-0000000000e2', 'f1320000-0000-7000-8000-000000000002', 'building');
insert into res select 'ex1', compliance.build_export('f1320000-0000-7000-8000-0000000000e1');
insert into res select 'ex2', compliance.build_export('f1320000-0000-7000-8000-0000000000e2');
select ok(jsonb_array_length((select r -> 'credit_notes' from res where tag = 'ex1')) >= 2, 'I. the export lists the customer''s credit notes');
select matches((select r -> 'credit_notes' -> 0 ->> 'number' from res where tag = 'ex1'), '^CN/', 'I. with their numbers');
select ok(exists (select 1 from jsonb_array_elements((select r -> 'credit_notes' from res where tag = 'ex1')) c where c ->> 'return' is not null and (c #>> '{refund,amount_paise}')::bigint > 0), 'I. each tied to its return and its refund');
select is((select r -> 'credit_notes' from res where tag = 'ex2'), '[]'::jsonb, 'I. a stranger sees none');
select is((select r ->> 'phone_e164' from res where tag = 'ex2') is not null, true, 'I. and the rest of the export still builds');
select ok((select r ? 'returns' and r ? 'consents' and r ? 'staff_access' from res where tag = 'ex1'), 'I. the older keys are all still there');

select * from finish();
rollback;
