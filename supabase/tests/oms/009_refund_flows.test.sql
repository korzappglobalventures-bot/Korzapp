-- pgTAP: refund flows on paid prepaid orders (migration 0045): api.cancel_my_order, api.seller_reject_shipment, api.get_my_order ("refunds",
-- "can_cancel"). Needs api.request_refund of 0044 (the refund engine).
-- Orders are placed with the real api.place_order (prepaid), paid with api.create_payment_intent + api.dev_simulate_payment (MOCK provider,
-- see payments/003), then customers and seller staff act as real callers (`set local role authenticated` + request.jwt.claims). Results go
-- to temp tables so assertions run as the migrating role. Fixtures roll back. Ids are hex uuids prefixed 45. Demo seed rows may exist:
-- every count is scoped to fixture ids.
-- Orders: p1 two sellers (A 50000 + B 20000 = 70000), seller B rejects its shipment, then the customer cancels the rest;
-- p2 one seller, customer cancels; p3 seller accepts (cancel refused); p4 prepaid unpaid (intent created); p5 COD confirmed;
-- p6 one seller, the seller rejects the only shipment.
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_function('api', 'cancel_my_order', array['uuid', 'text']::name[], 'A. api.cancel_my_order(uuid, text) exists');
select has_function('api', 'seller_reject_shipment', array['uuid', 'text']::name[], 'A. api.seller_reject_shipment(uuid, text) exists');
select has_function('api', 'get_my_order', array['uuid']::name[], 'A. api.get_my_order(uuid) exists');
select is(pg_get_userbyid(p.proowner)::text, 'postgres', 'A. ' || p.proname || ' is owned by the migrating role')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('cancel_my_order', 'seller_reject_shipment', 'get_my_order');
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'A. ' || p.proname || ' is SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('cancel_my_order', 'seller_reject_shipment', 'get_my_order');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join (values ('api.cancel_my_order(uuid,text)'), ('api.seller_reject_shipment(uuid,text)'), ('api.get_my_order(uuid)')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'api'::regnamespace and a.grantee = 0
              and p.proname in ('cancel_my_order', 'seller_reject_shipment', 'get_my_order')), 0, 'A. none of the three is executable by PUBLIC');

-- ============================================================================
-- B. Fixtures (as the migrating role)
-- ============================================================================
create temp table res (tag text primary key, r jsonb);
create temp table ord (tag text primary key, id uuid);
create temp table sh  (tag text primary key, id uuid);
grant all on res, ord, sh to anon, authenticated, r_worker;

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange('2026-01-01+00', null),
        '00000000-0000-7000-8000-000000000001', 'pgTAP dev marker')
on conflict do nothing;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('54500000-0000-7000-8000-000000000001', '0a450000-0000-7000-8000-0000000000a1', 'Shop One', 'Shop One Pvt Ltd', 'rff-s1', 'A', '08AAAAA4501A1Z5', '08', 'approved', 'enabled', now(), '0a450000-0000-7000-8000-0000000000a2'),
  ('54500000-0000-7000-8000-000000000002', '0a450000-0000-7000-8000-0000000000a1', 'Shop Two', 'Shop Two Pvt Ltd', 'rff-s2', 'A', '08AAAAA4502A1Z5', '08', 'approved', 'enabled', now(), '0a450000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('64500000-0000-7000-8000-000000000001', '54500000-0000-7000-8000-000000000001', 'W1', '{}', '302001'),
  ('64500000-0000-7000-8000-000000000002', '54500000-0000-7000-8000-000000000002', 'W2', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('54500000-0000-7000-8000-000000000001', '{SELF}'),
  ('54500000-0000-7000-8000-000000000002', '{SELF}');

insert into catalog.category (id, slug, name, path) values ('74500000-0000-7000-8000-000000000001', 'rff-cat', 'Refund Flow Category', 'rff-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d4500000-0000-7000-8000-000000000001', '54500000-0000-7000-8000-000000000001', '74500000-0000-7000-8000-000000000001', 'Blue vase', '6913', 'published'),
  ('d4500000-0000-7000-8000-000000000002', '54500000-0000-7000-8000-000000000002', '74500000-0000-7000-8000-000000000001', 'Clay pot',  '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('a4500000-0000-7000-8000-000000000001', 'd4500000-0000-7000-8000-000000000001', 'RA', 'ready', 60000),
  ('a4500000-0000-7000-8000-000000000002', 'd4500000-0000-7000-8000-000000000002', 'RB', 'ready', 20000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e4500000-0000-7000-8000-000000000001', 'd4500000-0000-7000-8000-000000000001', '54500000-0000-7000-8000-000000000001', 'rff-l1', 'live'),
  ('e4500000-0000-7000-8000-000000000002', 'd4500000-0000-7000-8000-000000000002', '54500000-0000-7000-8000-000000000002', 'rff-l2', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('a4500000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a450000-0000-7000-8000-0000000000a2'),
  ('a4500000-0000-7000-8000-000000000002', 20000, 20000, tstzrange(now() - interval '1 day', null, '[)'), '0a450000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a4500000-0000-7000-8000-000000000001', '64500000-0000-7000-8000-000000000001', '54500000-0000-7000-8000-000000000001', 100, '0a450000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a4500000-0000-7000-8000-000000000002', '64500000-0000-7000-8000-000000000002', '54500000-0000-7000-8000-000000000002', 100, '0a450000-0000-7000-8000-0000000000a2');

-- customers c1..c6 (c1: A + B; the others: A x1)
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad45000' || n || '-0000-7000-8000-000000000001')::uuid, ('c4500000-0000-7000-8000-00000000000' || n)::uuid,
       'C' || n || ' Home', '+91994500000' || n, n || ' Main Road', 'Jaipur', '08', '302001'
  from generate_series(1, 6) n;
insert into cart.cart (id, user_id, pincode)
select ('ca45000' || n || '-0000-7000-8000-000000000001')::uuid, ('c4500000-0000-7000-8000-00000000000' || n)::uuid, '302001'
  from generate_series(1, 6) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb45000' || n || '-0000-7000-8000-000000000001')::uuid, ('ca45000' || n || '-0000-7000-8000-000000000001')::uuid,
       'a4500000-0000-7000-8000-000000000001', '54500000-0000-7000-8000-000000000001', 1, '{}', 50000
  from generate_series(1, 6) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise) values
  ('cb450000-0000-7000-8000-0000000000b1', 'ca450001-0000-7000-8000-000000000001', 'a4500000-0000-7000-8000-000000000002', '54500000-0000-7000-8000-000000000002', 1, '{}', 20000);

-- seller staff: e1 of S1, e2 of S2
insert into identity.role (id, code, scope) values ('ae450000-0000-7000-8000-000000000001', 'pgt_rff_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  ('5f450000-0000-7000-8000-000000000001', 'c4500000-0000-7000-8000-0000000000e1', 'seller', '54500000-0000-7000-8000-000000000001', 'ae450000-0000-7000-8000-000000000001', 'active', '0a450000-0000-7000-8000-0000000000a2'),
  ('5f450000-0000-7000-8000-000000000002', 'c4500000-0000-7000-8000-0000000000e2', 'seller', '54500000-0000-7000-8000-000000000002', 'ae450000-0000-7000-8000-000000000001', 'active', '0a450000-0000-7000-8000-0000000000a2');

-- place the six orders (p5 is COD), as their customers
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-rff-1', 'prepaid', 'ad450001-0000-7000-8000-000000000001', 70000);
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-rff-2', 'prepaid', 'ad450002-0000-7000-8000-000000000001', 50000);
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-rff-3', 'prepaid', 'ad450003-0000-7000-8000-000000000001', 50000);
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'p4', api.place_order('k-rff-4', 'prepaid', 'ad450004-0000-7000-8000-000000000001', 50000);
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'p5', api.place_order('k-rff-5', 'cod', 'ad450005-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000006","role":"authenticated"}', true);
insert into res select 'p6', api.place_order('k-rff-6', 'prepaid', 'ad450006-0000-7000-8000-000000000001', 50000);
reset role;

insert into ord select tag, (r ->> 'order_id')::uuid from res where tag in ('p1', 'p2', 'p3', 'p4', 'p5', 'p6');
insert into sh select 'p1s1', s.id from oms.shipment s where s.order_id = (select id from ord where tag = 'p1') and s.seller_id = '54500000-0000-7000-8000-000000000001';
insert into sh select 'p1s2', s.id from oms.shipment s where s.order_id = (select id from ord where tag = 'p1') and s.seller_id = '54500000-0000-7000-8000-000000000002';
insert into sh select 'p' || n || 's1', s.id from generate_series(2, 6) n join oms.shipment s on s.order_id = (select id from ord where tag = 'p' || n);

-- pay p1, p2, p3, p6 (intent + simulated capture); p4 only gets an intent; p5 COD is confirmed
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i1', api.create_payment_intent((select id from ord where tag = 'p1'), 'k-rff-pi-1');
insert into res select 'c1', api.dev_simulate_payment((select id from ord where tag = 'p1'), 'captured');
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'i2', api.create_payment_intent((select id from ord where tag = 'p2'), 'k-rff-pi-2');
insert into res select 'c2', api.dev_simulate_payment((select id from ord where tag = 'p2'), 'captured');
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'i3', api.create_payment_intent((select id from ord where tag = 'p3'), 'k-rff-pi-3');
insert into res select 'c3', api.dev_simulate_payment((select id from ord where tag = 'p3'), 'captured');
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'i4', api.create_payment_intent((select id from ord where tag = 'p4'), 'k-rff-pi-4');
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'c5', api.confirm_cod_order((select id from ord where tag = 'p5'));
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000006","role":"authenticated"}', true);
insert into res select 'i6', api.create_payment_intent((select id from ord where tag = 'p6'), 'k-rff-pi-6');
insert into res select 'c6', api.dev_simulate_payment((select id from ord where tag = 'p6'), 'captured');
reset role;

select is((select count(*)::int from oms."order" o where o.id in (select id from ord) and o.status = 'confirmed'), 5, 'B. five orders are confirmed (p1, p2, p3, p5, p6)');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p4')), 'pending_payment', 'B. p4 is still pending_payment');
select is((select i.status || '|' || i.amount_paise from payments.payment_intent i where i.order_id = (select id from ord where tag = 'p1')), 'captured|70000', 'B. p1 intent captured for 70000');
select is((select count(*)::int from payments.refund f join payments.payment_intent i on i.id = f.intent_id where i.order_id in (select id from ord)), 0, 'B. no refund exists yet');

-- ============================================================================
-- C. get_my_order before any action: "refunds" is an empty array, can_cancel by case
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'g2a', api.get_my_order((select id from ord where tag = 'p2'));
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'g4a', api.get_my_order((select id from ord where tag = 'p4'));
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'g5a', api.get_my_order((select id from ord where tag = 'p5'));
reset role;
select is((select r -> 'refunds' from res where tag = 'g2a'), '[]'::jsonb, 'C. refunds is [] when none');
select is((select r ->> 'can_cancel' from res where tag = 'g2a'), 'true', 'C. can_cancel true: paid prepaid, no seller accepted (p2)');
select is((select r ->> 'can_cancel' from res where tag = 'g4a'), 'true', 'C. can_cancel true: prepaid pending_payment (p4)');
select is((select r ->> 'can_cancel' from res where tag = 'g5a'), 'true', 'C. can_cancel true: COD confirmed (p5)');
select ok((select r ?& array['order_id', 'order_no', 'status', 'payment_method', 'placed_at', 'tax_mode', 'totals', 'items', 'shipments', 'invoices', 'can_cancel', 'refunds']
             from res where tag = 'g2a'), 'C. every earlier key is still present next to refunds');

-- ============================================================================
-- D. p1: seller B rejects its shipment (proportional refund), then the customer cancels the rest
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
insert into res select 'rej1', api.seller_reject_shipment((select id from sh where tag = 'p1s2'), 'Stock-out');
insert into res select 'rej1b', api.seller_reject_shipment((select id from sh where tag = 'p1s2'), 'Stock-out');
reset role;
select is((select r from res where tag = 'rej1'), jsonb_build_object('shipment_id', (select id from sh where tag = 'p1s2'), 'status', 'cancelled'), 'D. reject returns the shipment as cancelled');
select is((select r from res where tag = 'rej1b'), (select r from res where tag = 'rej1'), 'D. reject replay returns the same body');
select is((select count(*)::int from payments.refund f where f.idempotency_key = 'rf_reject_' || (select id::text from sh where tag = 'p1s2')), 1, 'D. exactly one refund for the rejected shipment (replay adds none)');
select is((select f.amount_paise || '|' || f.reason || '|' || f.shipment_id::text from payments.refund f where f.idempotency_key = 'rf_reject_' || (select id::text from sh where tag = 'p1s2')),
          '20000|cancel|' || (select id::text from sh where tag = 'p1s2'), 'D. the refund is the shipment total (20000), reason cancel, linked to the shipment');
select is((select f.status from payments.refund f where f.idempotency_key = 'rf_reject_' || (select id::text from sh where tag = 'p1s2')), 'initiated', 'D. the refund starts initiated (the worker executes it)');
select is((select c.refund_id from oms.cancellation c where c.shipment_id = (select id from sh where tag = 'p1s2')),
          (select f.id from payments.refund f where f.idempotency_key = 'rf_reject_' || (select id::text from sh where tag = 'p1s2')), 'D. the cancellation row points at the refund');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p1s2')), 'cancelled', 'D. the rejected shipment is cancelled');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p1s1')), 'confirmed', 'D. the other shipment is untouched');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p1')), 'confirmed', 'D. the order stays confirmed (one shipment is still alive)');
select is((select v.status from inventory.reservation v where v.order_id = (select id from ord where tag = 'p1') and v.sku_id = 'a4500000-0000-7000-8000-000000000002'), 'released',
          'D. the rejected shipment''s stock is released');
select is((select v.status from inventory.reservation v where v.order_id = (select id from ord where tag = 'p1') and v.sku_id = 'a4500000-0000-7000-8000-000000000001'), 'committed',
          'D. the other shipment''s stock is still committed');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'g1a', api.get_my_order((select id from ord where tag = 'p1'));
reset role;
select is((select r ->> 'can_cancel' from res where tag = 'g1a'), 'true', 'D. can_cancel still true (the live shipment is confirmed)');
select is((select jsonb_array_length(r -> 'refunds') from res where tag = 'g1a'), 1, 'D. get_my_order lists the one refund');
-- the refunds of one transaction share now(): age the first one so "newest first" is deterministic
update payments.refund set initiated_at = now() - interval '1 hour' where idempotency_key = 'rf_reject_' || (select id::text from sh where tag = 'p1s2');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'can1', api.cancel_my_order((select id from ord where tag = 'p1'), 'Changed my mind');
insert into res select 'can1b', api.cancel_my_order((select id from ord where tag = 'p1'), 'again');
insert into res select 'g1b', api.get_my_order((select id from ord where tag = 'p1'));
reset role;
select is((select r ->> 'status' from res where tag = 'can1'), 'cancelled', 'D. the customer cancel returns cancelled');
select is((select r from res where tag = 'can1b'), (select r from res where tag = 'can1'), 'D. cancel replay returns the same body');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p1')), 'cancelled', 'D. the order is cancelled');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p1s1')), 'cancelled', 'D. the remaining shipment is cancelled');
select is((select count(*)::int from payments.refund f where f.idempotency_key = 'rf_cancel_' || (select id::text from ord where tag = 'p1')), 1,
          'D. one cancel refund (replay adds none)');
select is((select f.amount_paise from payments.refund f where f.idempotency_key = 'rf_cancel_' || (select id::text from ord where tag = 'p1')), 50000::bigint,
          'D. the cancel refund is the remainder (70000 - 20000)');
select is((select sum(f.amount_paise)::text from payments.refund f join payments.payment_intent i on i.id = f.intent_id where i.order_id = (select id from ord where tag = 'p1')),
          '70000', 'D. the two refunds add up to the captured amount');
select is((select count(*)::int from payments.refund f join payments.payment_intent i on i.id = f.intent_id where i.order_id = (select id from ord where tag = 'p1')), 2, 'D. exactly two refund rows');
select is((select c.refund_id from oms.cancellation c where c.shipment_id = (select id from sh where tag = 'p1s1')),
          (select f.id from payments.refund f where f.idempotency_key = 'rf_cancel_' || (select id::text from ord where tag = 'p1')), 'D. the customer cancellation row points at the cancel refund');
select is((select count(*)::int from oms.cancellation c where c.shipment_id in (select id from sh where tag in ('p1s1', 'p1s2'))), 2, 'D. one cancellation row per shipment (replay adds none)');
select is((select v.status from inventory.reservation v where v.order_id = (select id from ord where tag = 'p1') and v.sku_id = 'a4500000-0000-7000-8000-000000000001'), 'released',
          'D. the last committed reservation is released');
select is((select jsonb_array_length(r -> 'refunds') from res where tag = 'g1b'), 2, 'D. get_my_order lists both refunds');
select is((select r -> 'refunds' -> 0 ->> 'amount_paise' from res where tag = 'g1b'), '50000', 'D. newest first: the cancel refund');
select is((select r -> 'refunds' -> 1 ->> 'amount_paise' from res where tag = 'g1b'), '20000', 'D. then the older proportional refund');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'refunds' -> 0 from res where tag = 'g1b')) k),
          array['amount_paise', 'initiated_at', 'processed_at', 'reason', 'refund_id', 'status'], 'D. refund keys are exactly the contract keys');
select is((select r -> 'refunds' -> 0 ->> 'status' || '|' || (r -> 'refunds' -> 0 ->> 'reason') from res where tag = 'g1b'), 'initiated|cancel', 'D. refund status and reason');
select is((select jsonb_typeof(r -> 'refunds' -> 0 -> 'processed_at') from res where tag = 'g1b'), 'null', 'D. processed_at is null until the worker processes it');
select is((select r ->> 'can_cancel' from res where tag = 'g1b'), 'false', 'D. can_cancel is false once cancelled');
select is((select count(*)::int from ledger.journal_entry e where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'p1s1')), 0,
          'D. no COD ledger entry exists or was touched for a prepaid shipment');

-- ============================================================================
-- E. p2: the customer cancels a paid prepaid order -> full refund
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'can2', api.cancel_my_order((select id from ord where tag = 'p2'), '  Ordered twice ');
insert into res select 'can2b', api.cancel_my_order((select id from ord where tag = 'p2'));
insert into res select 'g2b', api.get_my_order((select id from ord where tag = 'p2'));
reset role;
select is((select r ->> 'status' from res where tag = 'can2'), 'cancelled', 'E. returns cancelled');
select is((select r from res where tag = 'can2b'), (select r from res where tag = 'can2'), 'E. replay returns the same body');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p2')), 'cancelled', 'E. the order is cancelled');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p2s1')), 'cancelled', 'E. the shipment is cancelled');
select is((select v.status from inventory.reservation v where v.order_id = (select id from ord where tag = 'p2')), 'released', 'E. the committed reservation is released');
select is((select e.reason || '|' || e.actor_role || '|' || e.from_status from oms.shipment_event e where e.shipment_id = (select id from sh where tag = 'p2s1') and e.to_status = 'cancelled'),
          'Ordered twice|customer|confirmed', 'E. shipment event: trimmed reason, customer, from confirmed');
select is((select count(*)::int from payments.refund f join payments.payment_intent i on i.id = f.intent_id where i.order_id = (select id from ord where tag = 'p2')), 1, 'E. exactly one refund (replay adds none)');
select is((select f.amount_paise || '|' || f.status || '|' || f.reason || '|' || f.idempotency_key from payments.refund f join payments.payment_intent i on i.id = f.intent_id where i.order_id = (select id from ord where tag = 'p2')),
          '50000|initiated|cancel|rf_cancel_' || (select id::text from ord where tag = 'p2'), 'E. the refund is the full captured amount, key rf_cancel_{order}');
select is((select c.refund_id is not null from oms.cancellation c where c.shipment_id = (select id from sh where tag = 'p2s1')), true, 'E. the cancellation row carries the refund id');
select is((select i.status from payments.payment_intent i where i.order_id = (select id from ord where tag = 'p2')), 'captured', 'E. a captured intent is not expired by the cancel (the refund flow settles it)');
select is((select o.payload ->> 'cancelled_by' || '|' || (o.payload ->> 'previous_status') || '|' || (o.payload ->> 'payment_method') from platform.outbox_event o
            where o.event_type = 'order.cancelled' and o.aggregate_id = (select id::text from ord where tag = 'p2')), 'customer|confirmed|prepaid', 'E. outbox order.cancelled payload');
select is((select count(*)::int from platform.outbox_event o where o.event_type = 'order.cancelled' and o.aggregate_id = (select id::text from ord where tag = 'p2')), 1, 'E. one order.cancelled event (replay adds none)');
select is((select jsonb_array_length(r -> 'refunds') from res where tag = 'g2b'), 1, 'E. get_my_order shows the refund');
select is((select r -> 'refunds' -> 0 ->> 'amount_paise' from res where tag = 'g2b'), '50000', 'E. ... for 50000');
select is((select r ->> 'can_cancel' from res where tag = 'g2b'), 'false', 'E. can_cancel is false after the cancel');

-- ============================================================================
-- F. p3: the seller accepts, then the customer cannot cancel
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
insert into res select 'acc3', api.seller_accept_shipment((select id from sh where tag = 'p3s1'));
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'g3', api.get_my_order((select id from ord where tag = 'p3'));
select throws_ok(format($q$select api.cancel_my_order(%L, null)$q$, (select id from ord where tag = 'p3')), 'P0001', 'invalid_state',
                 'F. cancelling a paid prepaid order after the seller accepted: invalid_state');
reset role;
select is((select r ->> 'can_cancel' from res where tag = 'g3'), 'false', 'F. can_cancel is false after the seller accepted');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p3')), 'confirmed', 'F. the order is unchanged');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p3s1')), 'seller_accepted', 'F. the shipment is unchanged');
select is((select count(*)::int from payments.refund f join payments.payment_intent i on i.id = f.intent_id where i.order_id = (select id from ord where tag = 'p3')), 0, 'F. no refund was requested');
select is((select v.status from inventory.reservation v where v.order_id = (select id from ord where tag = 'p3')), 'committed', 'F. the reservation is still committed');

-- ============================================================================
-- G. p4: prepaid, unpaid (pending_payment): cancel works, no refund; the open intent expires
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'can4', api.cancel_my_order((select id from ord where tag = 'p4'), null);
reset role;
select is((select r ->> 'status' from res where tag = 'can4'), 'cancelled', 'G. unpaid prepaid cancel returns cancelled');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p4')), 'cancelled', 'G. the order is cancelled');
select is((select i.status from payments.payment_intent i where i.order_id = (select id from ord where tag = 'p4')), 'expired', 'G. the open intent is expired');
select is((select count(*)::int from payments.refund f join payments.payment_intent i on i.id = f.intent_id where i.order_id = (select id from ord where tag = 'p4')), 0, 'G. nothing was captured: no refund row');
select is((select v.status from inventory.reservation v where v.order_id = (select id from ord where tag = 'p4')), 'released', 'G. the held reservation is released');

-- ============================================================================
-- H. p5: COD cancel is unchanged (pending ledger entry voided, no refund)
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'can5', api.cancel_my_order((select id from ord where tag = 'p5'), 'No longer needed');
reset role;
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p5')), 'cancelled', 'H. the COD order is cancelled');
select is((select e.status from ledger.journal_entry e where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'p5s1')), 'voided', 'H. the pending COD entry is voided');
select is((select count(*)::int from payments.refund f join payments.payment_intent i on i.id = f.intent_id where i.order_id = (select id from ord where tag = 'p5')), 0, 'H. no refund row for COD');
select is((select c.refund_id is null from oms.cancellation c where c.shipment_id = (select id from sh where tag = 'p5s1')), true, 'H. COD cancellation row has no refund id');

-- ============================================================================
-- I. p6: the seller rejects the ONLY shipment of a paid prepaid order -> order cancelled, full refund
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
insert into res select 'rej6', api.seller_reject_shipment((select id from sh where tag = 'p6s1'), 'Capacity');
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000006","role":"authenticated"}', true);
insert into res select 'g6', api.get_my_order((select id from ord where tag = 'p6'));
select throws_ok(format($q$select api.cancel_my_order(%L, null)$q$, (select id from ord where tag = 'p6')), 'P0001', 'invalid_state',
                 'I. the customer cannot cancel an order the seller already cancelled: invalid_state');
reset role;
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p6')), 'cancelled', 'I. the order is cancelled (every shipment cancelled)');
select is((select f.amount_paise || '|' || f.idempotency_key from payments.refund f join payments.payment_intent i on i.id = f.intent_id where i.order_id = (select id from ord where tag = 'p6')),
          '50000|rf_reject_' || (select id::text from sh where tag = 'p6s1'), 'I. one refund for the full amount, key rf_reject_{shipment}');
select is((select count(*)::int from payments.refund f join payments.payment_intent i on i.id = f.intent_id where i.order_id = (select id from ord where tag = 'p6')), 1, 'I. exactly one refund row');
select is((select c.cancelled_by || '|' || c.seller_penalty::text || '|' || (c.refund_id is not null)::text from oms.cancellation c where c.shipment_id = (select id from sh where tag = 'p6s1')),
          'seller|true|true', 'I. seller cancellation row: penalty flagged, refund linked');
select is((select jsonb_array_length(r -> 'refunds') from res where tag = 'g6'), 1, 'I. the customer sees the refund');
select is((select r ->> 'can_cancel' from res where tag = 'g6'), 'false', 'I. can_cancel is false');
select is((select v.status from inventory.reservation v where v.order_id = (select id from ord where tag = 'p6')), 'released', 'I. the committed reservation is released');

-- ============================================================================
-- J. Privileges at run time: anon and a stranger cannot use these paths
-- ============================================================================
set local role anon;
select throws_ok($$select api.cancel_my_order('00000000-0000-7000-8000-000000000001', null)$$, '42501', null, 'J. anon cannot execute cancel_my_order');
select throws_ok($$select api.seller_reject_shipment('00000000-0000-7000-8000-000000000001', 'x')$$, '42501', null, 'J. anon cannot execute seller_reject_shipment');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select throws_ok(format($q$select api.cancel_my_order(%L, null)$q$, (select id from ord where tag = 'p2')), 'P0001', 'not_found', 'J. another customer cannot cancel p2: not_found');
select is((select count(*)::int from jsonb_array_elements(api.get_my_order((select id from ord where tag = 'p4')) -> 'refunds')), 0, 'J. a customer with no refunds sees []');
select throws_ok(format($q$select api.get_my_order(%L)$q$, (select id from ord where tag = 'p2')), 'P0001', 'not_found', 'J. another customer cannot read p2 refunds: not_found');
reset role;

select * from finish();
rollback;
