-- pgTAP: order tracking (migration 0059): api.get_my_order_timeline, api.change_my_order_address, api.get_my_order_invoices.
-- Orders are placed with the real api.place_order and confirmed with api.confirm_cod_order; sellers act through the real 0038 RPCs.
-- States that no RPC can reach yet (packed) are set by a fixture update. Customers are real callers (`set local role authenticated`
-- + request.jwt.claims). Fixtures are rolled back. Ids are hex uuids prefixed 43; every count is scoped to fixture ids.
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_function('api', 'get_my_order_timeline', array['uuid']::name[], 'A. api.get_my_order_timeline(uuid) exists');
select has_function('api', 'change_my_order_address', array['uuid', 'uuid']::name[], 'A. api.change_my_order_address(uuid, uuid) exists');
select has_function('api', 'get_my_order_invoices', array['uuid']::name[], 'A. api.get_my_order_invoices(uuid) exists');
select is(count(*)::int, 3, 'A. all three are SECURITY DEFINER, empty search_path, owned by the migrating role')
  from pg_proc p
 where p.oid in ('api.get_my_order_timeline(uuid)'::regprocedure, 'api.change_my_order_address(uuid,uuid)'::regprocedure,
                 'api.get_my_order_invoices(uuid)'::regprocedure)
   and p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false) and pg_get_userbyid(p.proowner) = 'postgres';
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join (values ('api.get_my_order_timeline(uuid)'), ('api.change_my_order_address(uuid,uuid)'), ('api.get_my_order_invoices(uuid)')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'api'::regnamespace and a.grantee = 0
              and p.proname in ('get_my_order_timeline', 'change_my_order_address', 'get_my_order_invoices')), 0,
          'A. none is executable by PUBLIC');
select is(oms.address_change_states(), array['confirmed', 'seller_accepted', 'in_production']::text[], 'A. the allowed states are exactly confirmed, seller_accepted and in_production (0292)');
select has_column('oms', 'order', 'address_changed_at', 'A. oms.order.address_changed_at exists');

-- ============================================================================
-- B. Fixtures (as the migrating role)
-- ============================================================================
create temp table res (tag text primary key, r jsonb);
create temp table ord (tag text primary key, id uuid);
create temp table sh  (tag text primary key, id uuid);
grant all on res, ord, sh to anon, authenticated, r_worker;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('54300000-0000-7000-8000-000000000001', '0a430000-0000-7000-8000-0000000000a1', 'Shop One', 'Shop One Pvt Ltd', 'ot-s1', 'A', '08AAAAA4301A1Z5', '08', 'approved', 'enabled', now(), '0a430000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('64300000-0000-7000-8000-000000000001', '54300000-0000-7000-8000-000000000001', 'W1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('54300000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('74300000-0000-7000-8000-000000000001', 'ot-cat', 'Tracking Test Category', 'ot-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d4300000-0000-7000-8000-000000000001', '54300000-0000-7000-8000-000000000001', '74300000-0000-7000-8000-000000000001', 'Blue vase', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('a4300000-0000-7000-8000-000000000001', 'd4300000-0000-7000-8000-000000000001', 'OT', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e4300000-0000-7000-8000-000000000001', 'd4300000-0000-7000-8000-000000000001', '54300000-0000-7000-8000-000000000001', 'ot-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('a4300000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a430000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a4300000-0000-7000-8000-000000000001', '64300000-0000-7000-8000-000000000001', '54300000-0000-7000-8000-000000000001', 100, '0a430000-0000-7000-8000-0000000000a2');

-- customers c1..c7, one order each (all COD, state 08). Addresses: n1 home (08, Jaipur), n2 office (08, Kota), n3 other-state (09, Agra), n9 deleted (08)
--   p1 confirmed -> changes address (also timeline + invoice); p2 confirmed then seller-accepted (change allowed, timeline);
--   p3 confirmed, shipment forced to packed (refused); p4 unconfirmed pending_payment (refused); p5 confirmed with an open refund (refused);
--   p6 confirmed then cancelled by the customer (refused); p7 confirmed, state-change and invalid-address cases
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad43000' || n || '-0000-7000-8000-000000000001')::uuid, ('c4300000-0000-7000-8000-00000000000' || n)::uuid,
       'C' || n || ' Home', '+91994300000' || n, n || ' Main Road', 'Jaipur', '08', '302001'
  from generate_series(1, 7) n;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad43000' || n || '-0000-7000-8000-000000000002')::uuid, ('c4300000-0000-7000-8000-00000000000' || n)::uuid,
       'C' || n || ' Office', '+91994300000' || n, n || ' Office Lane', 'Kota', '08', '324001'
  from generate_series(1, 7) n;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('ad430007-0000-7000-8000-000000000003', 'c4300000-0000-7000-8000-000000000007', 'C7 Agra', '+919943000007', '7 Agra Road', 'Agra', '09', '282001');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode, deleted_at) values
  ('ad430007-0000-7000-8000-000000000009', 'c4300000-0000-7000-8000-000000000007', 'C7 Gone', '+919943000007', '7 Gone Road', 'Jaipur', '08', '302001', now());
insert into cart.cart (id, user_id, pincode)
select ('ca43000' || n || '-0000-7000-8000-000000000001')::uuid, ('c4300000-0000-7000-8000-00000000000' || n)::uuid, '302001'
  from generate_series(1, 7) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb43000' || n || '-0000-7000-8000-000000000001')::uuid, ('ca43000' || n || '-0000-7000-8000-000000000001')::uuid,
       'a4300000-0000-7000-8000-000000000001', '54300000-0000-7000-8000-000000000001', 1, '{}', 50000
  from generate_series(1, 7) n;
insert into identity.role (id, code, scope) values ('ae430000-0000-7000-8000-000000000001', 'pgt_ot_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  ('5f430000-0000-7000-8000-000000000001', 'c4300000-0000-7000-8000-0000000000e1', 'seller', '54300000-0000-7000-8000-000000000001', 'ae430000-0000-7000-8000-000000000001', 'active', '0a430000-0000-7000-8000-0000000000a2');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-ot-1', 'cod', 'ad430001-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-ot-2', 'cod', 'ad430002-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-ot-3', 'cod', 'ad430003-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'p4', api.place_order('k-ot-4', 'cod', 'ad430004-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'p5', api.place_order('k-ot-5', 'cod', 'ad430005-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000006","role":"authenticated"}', true);
insert into res select 'p6', api.place_order('k-ot-6', 'cod', 'ad430006-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000007","role":"authenticated"}', true);
insert into res select 'p7', api.place_order('k-ot-7', 'cod', 'ad430007-0000-7000-8000-000000000001');
reset role;

insert into ord select tag, (r ->> 'order_id')::uuid from res where tag in ('p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7');
insert into sh select 'p' || n || 's1', s.id
  from generate_series(1, 7) n join oms.shipment s on s.order_id = (select id from ord where tag = 'p' || n);

-- confirm p1, p2, p3, p5, p6, p7 (p4 stays pending_payment)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'c1', api.confirm_cod_order((select id from ord where tag = 'p1'));
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'c2', api.confirm_cod_order((select id from ord where tag = 'p2'));
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'c3', api.confirm_cod_order((select id from ord where tag = 'p3'));
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'c5', api.confirm_cod_order((select id from ord where tag = 'p5'));
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000006","role":"authenticated"}', true);
insert into res select 'c6', api.confirm_cod_order((select id from ord where tag = 'p6'));
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000007","role":"authenticated"}', true);
insert into res select 'c7', api.confirm_cod_order((select id from ord where tag = 'p7'));
-- p2: the seller accepts; p6: the customer cancels
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
insert into res select 'acc2', api.seller_accept_shipment((select id from sh where tag = 'p2s1'));
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000006","role":"authenticated"}', true);
insert into res select 'can6', api.cancel_my_order((select id from ord where tag = 'p6'), 'changed my mind');
reset role;

-- p3: no RPC reaches `packed` yet (the shipment machine rows are [TBD]): a fixture update plus the event a writer would record
update oms.shipment set status = 'packed' where id = (select id from sh where tag = 'p3s1');
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_role, source)
values ((select id from sh where tag = 'p3s1'), 'seller_accepted', 'packed', 'seller', 'rpc');

-- p5: an open refund on the order (fixture rows)
insert into payments.payment_intent (id, order_id, method, pa_provider, amount_paise, expires_at, idempotency_key)
values ('e4300000-0000-7000-8000-0000000000f5', (select id from ord where tag = 'p5'), 'prepaid', 'mock', 50000, now() + interval '1 hour', 'pi:ot-5');
insert into payments.refund (id, intent_id, reason, amount_paise, status, idempotency_key)
values ('f4300000-0000-7000-8000-0000000000f5', 'e4300000-0000-7000-8000-0000000000f5', 'goodwill', 1000, 'initiated', 'rf:ot-5');

select is((select count(*)::int from oms.shipment s where s.id in (select id from sh) and s.status = 'confirmed'), 3, 'B. p1, p5, p7 are confirmed');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p2s1')), 'seller_accepted', 'B. p2 is seller_accepted');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p6s1')), 'cancelled', 'B. p6 is cancelled');

-- ============================================================================
-- C. Timeline
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.get_my_order_timeline('00000000-0000-7000-8000-000000000001')$$, 'P0001', 'not_authenticated', 'C. timeline: no subject');
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.get_my_order_timeline(null)$$, 'P0001', 'invalid_input', 'C. timeline: null id');
select throws_ok($$select api.get_my_order_timeline('00000000-0000-7000-8000-0000000000ff')$$, 'P0001', 'not_found', 'C. timeline: unknown order');
select throws_ok(format($q$select api.get_my_order_timeline(%L)$q$, (select id from ord where tag = 'p2')), 'P0001', 'not_found',
                 'C. timeline: another customer''s order looks the same as unknown');
insert into res select 't1', api.get_my_order_timeline((select id from ord where tag = 'p1'));
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 't2', api.get_my_order_timeline((select id from ord where tag = 'p2'));
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 't3', api.get_my_order_timeline((select id from ord where tag = 'p3'));
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 't4', api.get_my_order_timeline((select id from ord where tag = 'p4'));
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000006","role":"authenticated"}', true);
insert into res select 't6', api.get_my_order_timeline((select id from ord where tag = 'p6'));
reset role;

-- steps as "key:state" strings, in order
create temp table tl (tag text, ord int, key text, state text, at timestamptz);
insert into tl
select r.tag, s.n::int, s.v ->> 'key', s.v ->> 'state', (s.v ->> 'at')::timestamptz
  from res r, jsonb_array_elements(r.r -> 'shipments' -> 0 -> 'steps') with ordinality s(v, n)
 where r.tag in ('t1', 't2', 't3', 't4', 't6');

select is((select string_agg(key, ',' order by ord) from tl where tag = 't1'),
          'placed,confirmed,seller_accepted,packed,shipped,out_for_delivery,delivered', 'C. seven steps in the fixed order');
select is((select string_agg(state, ',' order by ord) from tl where tag = 't1'),
          'done,done,current,pending,pending,pending,pending', 'C. p1 (confirmed): placed and confirmed done, seller_accepted is current, the rest pending');
select is((select count(*)::int from tl where tag = 't1' and state = 'pending' and at is not null), 0, 'C. a pending step has no timestamp (nothing invented)');
select is((select count(*)::int from tl where tag = 't1' and state = 'done' and at is null), 0, 'C. a done step always has a timestamp');
select ok((select at from tl where tag = 't1' and key = 'confirmed') >= (select at from tl where tag = 't1' and key = 'placed') - interval '1 minute',
          'C. confirmed is not before placed');
select is((select string_agg(state, ',' order by ord) from tl where tag = 't2'),
          'done,done,done,current,pending,pending,pending', 'C. p2 (seller accepted): packed is current');
select is((select string_agg(state, ',' order by ord) from tl where tag = 't3'),
          'done,done,current,done,pending,pending,pending', 'C. p3 (packed event, no accept event in the fixture): a missing step stays current, never invented; shipped / out_for_delivery / delivered pending');
select is((select string_agg(state, ',' order by ord) from tl where tag = 't4'),
          'done,current,pending,pending,pending,pending,pending', 'C. p4 (unconfirmed): only placed is done');
select is((select r -> 'shipments' -> 0 ->> 'terminal' from res where tag = 't6'), 'cancelled', 'C. p6: the shipment ended as cancelled');
select ok((select r -> 'shipments' -> 0 ->> 'terminal_at' from res where tag = 't6') is not null, 'C. p6: terminal_at is the real cancel event time');
select is((select count(*)::int from tl where tag = 't6' and state = 'current'), 0, 'C. p6: a cancelled shipment has no current step');
select is((select r -> 'shipments' -> 0 ->> 'terminal' from res where tag = 't1'), null, 'C. p1: not terminal');
select is((select r ->> 'refund_open' from res where tag = 't1'), 'false', 'C. p1: no open refund');
select is((select r ->> 'can_change_address' from res where tag = 't1'), 'true', 'C. p1 can change the address');
select is((select r ->> 'can_change_address' from res where tag = 't2'), 'true', 'C. p2 (seller_accepted) can change the address');
select is((select r ->> 'can_change_address' from res where tag = 't3'), 'false', 'C. p3 (packed) cannot');
select is((select r ->> 'can_change_address' from res where tag = 't4'), 'false', 'C. p4 (pending_payment) cannot');
select is((select r ->> 'can_change_address' from res where tag = 't6'), 'false', 'C. p6 (cancelled) cannot');
select is((select r -> 'ship_to' ->> 'city' from res where tag = 't1'), 'Jaipur', 'C. the timeline carries the current delivery address');
select ok(not ((select r -> 'ship_to' from res where tag = 't1') ? 'phone_e164'), 'C. and not the phone number');

-- ============================================================================
-- D. Address change
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.change_my_order_address('00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002')$$, 'P0001', 'not_authenticated', 'D. no subject');
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(null, %L)$q$, 'ad430001-0000-7000-8000-000000000002'), 'P0001', 'invalid_input', 'D. null order');
select throws_ok(format($q$select api.change_my_order_address(%L, null)$q$, (select id from ord where tag = 'p1')), 'P0001', 'invalid_input', 'D. null address');
select throws_ok(format($q$select api.change_my_order_address(%L, %L)$q$, (select id from ord where tag = 'p2'), 'ad430001-0000-7000-8000-000000000002'),
                 'P0001', 'not_found', 'D. another customer''s order: not_found');
select throws_ok(format($q$select api.change_my_order_address(%L, %L)$q$, (select id from ord where tag = 'p1'), 'ad430002-0000-7000-8000-000000000002'),
                 'P0001', 'not_found', 'D. another customer''s address: not_found');
select throws_ok(format($q$select api.change_my_order_address(%L, %L)$q$, (select id from ord where tag = 'p1'), 'ad430001-0000-7000-8000-000000000001'),
                 'P0001', 'same_address', 'D. the address already on the order: same_address');
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(%L, %L)$q$, (select id from ord where tag = 'p1'), 'ad430001-0000-7000-8000-000000000002'),
                 'P0001', 'not_found', 'D. seller staff cannot change a customer address');
reset role;
select is((select count(*)::int from oms."order" o where o.id in (select id from ord) and o.address_changed_at is not null), 0, 'D. the refused calls changed nothing');
select is((select count(*)::int from audit.audit_log a where a.action = 'oms.order.change_address' and a.target_id in (select id::text from ord)), 0, 'D. and wrote no audit row');

-- p1: the change succeeds
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'a1', api.change_my_order_address((select id from ord where tag = 'p1'), 'ad430001-0000-7000-8000-000000000002');
reset role;
select is((select r ->> 'address_id' from res where tag = 'a1'), 'ad430001-0000-7000-8000-000000000002', 'D. p1: the change returns the new address id');
select is((select o.ship_to ->> 'city' from oms."order" o where o.id = (select id from ord where tag = 'p1')), 'Kota', 'D. p1: ship_to now holds the new address');
select is((select o.ship_to ->> 'pincode' from oms."order" o where o.id = (select id from ord where tag = 'p1')), '324001', 'D. p1: with its pincode');
select ok((select o.address_changed_at is not null and o.version >= 2 from oms."order" o where o.id = (select id from ord where tag = 'p1')), 'D. p1: address_changed_at set, version bumped');
select is((select count(*)::int from audit.audit_log a where a.action = 'oms.order.change_address' and a.target_id = (select id::text from ord where tag = 'p1')), 1, 'D. p1: one audit row');
select is((select a.before ->> 'city' || '>' || (a.after ->> 'city') from audit.audit_log a
            where a.action = 'oms.order.change_address' and a.target_id = (select id::text from ord where tag = 'p1')), 'Jaipur>Kota', 'D. the audit row has before and after (city)');
select ok(not exists (select 1 from audit.audit_log a where a.action = 'oms.order.change_address' and a.target_id = (select id::text from ord where tag = 'p1')
                         and (a.before ? 'line1' or a.after ? 'line1' or a.before ? 'phone_e164' or a.after ? 'phone_e164')), 'D. the audit row holds no street or phone');
select is((select count(*)::int from platform.outbox_event e where e.event_type = 'order.address_changed' and e.aggregate_id = (select id::text from ord where tag = 'p1')), 1, 'D. p1: one outbox event');
select ok(not exists (select 1 from platform.outbox_event e where e.event_type = 'order.address_changed' and e.aggregate_id = (select id::text from ord where tag = 'p1')
                         and (e.payload::text like '%Kota%' or e.payload::text like '%Office Lane%')), 'D. the outbox payload holds no address text');
select is((select i.customer_snapshot ->> 'city' from tax.invoice i where i.order_id = (select id from ord where tag = 'p1') limit 1), 'Jaipur',
          'D. the issued invoice is untouched (still the address at issue time, C-62)');

-- the double call: a second change (even to a different valid address) is refused and writes nothing more
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(%L, %L)$q$, (select id from ord where tag = 'p1'), 'ad430001-0000-7000-8000-000000000001'),
                 'P0001', 'already_changed', 'D. double call: the second change is already_changed');
select throws_ok(format($q$select api.change_my_order_address(%L, %L)$q$, (select id from ord where tag = 'p1'), 'ad430001-0000-7000-8000-000000000002'),
                 'P0001', 'already_changed', 'D. and so is a repeat of the same one');
insert into res select 't1b', api.get_my_order_timeline((select id from ord where tag = 'p1'));
reset role;
select is((select count(*)::int from audit.audit_log a where a.action = 'oms.order.change_address' and a.target_id = (select id::text from ord where tag = 'p1')), 1, 'D. double call: still exactly one audit row');
select is((select count(*)::int from platform.outbox_event e where e.event_type = 'order.address_changed' and e.aggregate_id = (select id::text from ord where tag = 'p1')), 1, 'D. double call: still exactly one outbox event');
select is((select o.ship_to ->> 'city' from oms."order" o where o.id = (select id from ord where tag = 'p1')), 'Kota', 'D. double call: the address is still the first change');
select is((select r ->> 'can_change_address' from res where tag = 't1b'), 'false', 'D. after the change the timeline says it cannot change again');

-- p2 (seller_accepted) can change
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'a2', api.change_my_order_address((select id from ord where tag = 'p2'), 'ad430002-0000-7000-8000-000000000002');
-- refused states
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(%L, %L)$q$, (select id from ord where tag = 'p3'), 'ad430003-0000-7000-8000-000000000002'),
                 'P0001', 'invalid_state', 'D. packed: invalid_state');
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(%L, %L)$q$, (select id from ord where tag = 'p4'), 'ad430004-0000-7000-8000-000000000002'),
                 'P0001', 'invalid_state', 'D. pending_payment: invalid_state');
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(%L, %L)$q$, (select id from ord where tag = 'p5'), 'ad430005-0000-7000-8000-000000000002'),
                 'P0001', 'refund_in_progress', 'D. an open refund: refund_in_progress');
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(%L, %L)$q$, (select id from ord where tag = 'p6'), 'ad430006-0000-7000-8000-000000000002'),
                 'P0001', 'invalid_state', 'D. cancelled: invalid_state');
-- p7: a different state, a deleted address
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000007","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(%L, %L)$q$, (select id from ord where tag = 'p7'), 'ad430007-0000-7000-8000-000000000003'),
                 'P0001', 'state_change_not_allowed', 'D. a different state: state_change_not_allowed');
select throws_ok(format($q$select api.change_my_order_address(%L, %L)$q$, (select id from ord where tag = 'p7'), 'ad430007-0000-7000-8000-000000000009'),
                 'P0001', 'not_found', 'D. a deleted address: not_found');
reset role;
select is((select o.ship_to ->> 'city' from oms."order" o where o.id = (select id from ord where tag = 'p2')), 'Kota', 'D. p2: changed');
select is((select count(*)::int from oms."order" o where o.id in (select id from ord where tag in ('p3', 'p4', 'p5', 'p6', 'p7')) and o.address_changed_at is not null), 0,
          'D. the five refused orders are unchanged');
select is((select o.ship_to ->> 'city' from oms."order" o where o.id = (select id from ord where tag = 'p7')), 'Jaipur', 'D. p7 kept its address after the refused state change and the refused deleted address');
-- a refused call does not consume the once: p7 can still change to a same-state address
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000007","role":"authenticated"}', true);
insert into res select 'a7', api.change_my_order_address((select id from ord where tag = 'p7'), 'ad430007-0000-7000-8000-000000000002');
reset role;
select is((select o.ship_to ->> 'city' from oms."order" o where o.id = (select id from ord where tag = 'p7')), 'Kota', 'D. p7: a refused call did not use up the one change');

-- ============================================================================
-- D2. A PICKUP shipment: no courier steps, ready_for_pickup instead (events as the 0062 seller RPCs record them)
-- ============================================================================
update oms.shipment set delivery_mode = 'PICKUP' where id = (select id from sh where tag = 'p7s1');
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_role, source) values
  ((select id from sh where tag = 'p7s1'), 'seller_accepted', 'packed', 'seller', 'rpc'),
  ((select id from sh where tag = 'p7s1'), 'packed', 'ready_for_pickup', 'seller', 'rpc');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000007","role":"authenticated"}', true);
insert into res select 't7', api.get_my_order_timeline((select id from ord where tag = 'p7'));
reset role;
select is((select string_agg(s.v ->> 'key' || ':' || (s.v ->> 'state'), ',' order by s.n)
             from res r, jsonb_array_elements(r.r -> 'shipments' -> 0 -> 'steps') with ordinality s(v, n) where r.tag = 't7'),
          'placed:done,confirmed:done,seller_accepted:current,packed:done,ready_for_pickup:done,delivered:pending',
          'D2. PICKUP: six steps, ready_for_pickup replaces shipped and out_for_delivery; a missing step is never invented');
select is((select jsonb_array_length(r.r -> 'shipments' -> 0 -> 'steps') from res r where r.tag = 't1'), 7, 'D2. a SELF shipment still has seven steps');

-- ============================================================================
-- E. Invoices
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.get_my_order_invoices('00000000-0000-7000-8000-000000000001')$$, 'P0001', 'not_authenticated', 'E. no subject');
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.get_my_order_invoices(null)$$, 'P0001', 'invalid_input', 'E. null id');
select throws_ok(format($q$select api.get_my_order_invoices(%L)$q$, (select id from ord where tag = 'p2')), 'P0001', 'not_found', 'E. another customer''s order: not_found');
insert into res select 'v1', api.get_my_order_invoices((select id from ord where tag = 'p1'));
select set_config('request.jwt.claims', '{"sub":"c4300000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'v4', api.get_my_order_invoices((select id from ord where tag = 'p4'));
reset role;
select is((select jsonb_array_length(r -> 'invoices') from res where tag = 'v1'), 1, 'E. p1 (confirmed COD) has one invoice');
select is((select r -> 'invoices' -> 0 ->> 'seller_legal_name' from res where tag = 'v1'), 'Shop One Pvt Ltd', 'E. the seller legal name comes from the order snapshot');
select is((select r -> 'invoices' -> 0 ->> 'seller_tax_id' from res where tag = 'v1'), '08AAAAA4301A1Z5', 'E. the seller GSTIN is the issuer id');
select is((select r -> 'invoices' -> 0 ->> 'doc_type' from res where tag = 'v1'), 'INV', 'E. segment A: tax invoice');
select ok((select r -> 'invoices' -> 0 ->> 'number' from res where tag = 'v1') ~ '^INV/', 'E. the gapless number is carried');
select is((select jsonb_array_length(r -> 'invoices' -> 0 -> 'lines') from res where tag = 'v1'), 1, 'E. one line');
select is((select r ->> 'tax_mode' from res where tag = 'v1'), 'placeholder_no_gst', 'E. tax_mode says the tax values are provisional');
select is((select (r -> 'invoices' -> 0 ->> 'cgst_paise')::int + (r -> 'invoices' -> 0 ->> 'sgst_paise')::int + (r -> 'invoices' -> 0 ->> 'igst_paise')::int
             from res where tag = 'v1'), 0, 'E. the placeholder tax is 0');
select is((select r -> 'invoices' -> 0 -> 'bill_to' ->> 'city' from res where tag = 'v1'), 'Jaipur', 'E. bill_to is the snapshot at issue time');
select is((select jsonb_array_length(r -> 'invoices') from res where tag = 'v4'), 0, 'E. p4 (unconfirmed): no invoice yet, empty list');

-- ============================================================================
-- F. Performance: the timeline's event read uses the shipment_id index (plan check, rolled back)
-- ============================================================================
select ok(exists (select 1 from pg_indexes where schemaname = 'oms' and tablename = 'shipment_event' and indexdef like '%(shipment_id, occurred_at DESC)%'),
          'F. the (shipment_id, occurred_at desc) index exists on oms.shipment_event');
create temp table plan (line text);
do $$
declare
  v_line text;
begin
  set local enable_seqscan = off;
  for v_line in execute
    'explain select e.shipment_id, e.to_status, min(e.occurred_at) from oms.shipment_event e
      where e.shipment_id in (select id from oms.shipment where order_id = ''' || (select id from ord where tag = 'p1') || ''')
        and e.occurred_at >= now() - interval ''1 day'' group by 1, 2'
  loop
    insert into plan values (v_line);
  end loop;
end $$;
select ok(exists (select 1 from plan where line ilike '%shipment_event%' and line ilike '%Index%'), 'F. the plan reads shipment_event through an index');
select ok(not exists (select 1 from plan where line ilike '%Seq Scan on %shipment_event%'), 'F. no sequential scan of shipment_event');

select * from finish();
rollback;
