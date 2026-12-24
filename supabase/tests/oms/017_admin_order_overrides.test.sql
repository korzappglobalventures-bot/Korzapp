-- pgTAP: admin order overrides (migration 0240, DBSCHEMA C-243): api.admin_order_override_options, admin_order_force_cancel,
-- admin_order_fix_address, admin_order_change_delivery_mode. Orders are placed with the real api.place_order; the prepaid order is a placed
-- COD order converted by a direct update and captured through api.apply_payment_captured (as oms/008 does).
-- Staff are real callers (`authenticated` + request.jwt.claims with aal2). Ids are hex uuids prefixed e24. Fixtures are rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

-- A. structure, privileges, the key
select has_function('api', f, array_remove(string_to_array(a, ','), '')::name[], 'A. api.' || f || ' exists')
  from (values ('admin_order_override_options', 'uuid'), ('admin_order_force_cancel', 'uuid,text'),
               ('admin_order_fix_address', 'uuid,jsonb,text'), ('admin_order_change_delivery_mode', 'uuid,text,text')) x(f, a);
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'A. ' || p.proname || ' is SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('admin_order_override_options', 'admin_order_force_cancel', 'admin_order_fix_address', 'admin_order_change_delivery_mode');
select is(has_function_privilege(r.rname, p.oid, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || p.proname)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('admin_order_override_options', 'admin_order_force_cancel', 'admin_order_fix_address', 'admin_order_change_delivery_mode');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where p.pronamespace = 'api'::regnamespace and a.grantee = 0
            and p.proname in ('admin_order_override_options', 'admin_order_force_cancel', 'admin_order_fix_address', 'admin_order_change_delivery_mode')), 0, 'A. none is executable by PUBLIC');
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'orders.override'),
          array['ops_admin', 'super_admin'], 'A. orders.override is held by ops_admin and super_admin only');

-- B. fixtures
create temp table res (tag text primary key, r jsonb);
create temp table ord (tag text primary key, id uuid);
create temp table sh  (tag text primary key, id uuid);
grant all on res, ord, sh to anon, authenticated;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('5e240000-0000-7000-8000-000000000001', '0a240000-0000-7000-8000-0000000000a1', 'Shop Ovr', 'Shop Ovr Pvt Ltd', 'ovr-s1', 'A', '08AAAAA2401A1Z5', '08', 'approved', 'enabled', now(), '0a240000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('6e240000-0000-7000-8000-000000000001', '5e240000-0000-7000-8000-000000000001', 'W1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('5e240000-0000-7000-8000-000000000001', '{SELF,PICKUP}');
insert into catalog.category (id, slug, name, path) values ('7e240000-0000-7000-8000-000000000001', 'ovr-cat', 'Override Test Category', 'ovr-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('de240000-0000-7000-8000-000000000001', '5e240000-0000-7000-8000-000000000001', '7e240000-0000-7000-8000-000000000001', 'Blue vase', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('ae240000-0000-7000-8000-000000000001', 'de240000-0000-7000-8000-000000000001', 'OV', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('ee240000-0000-7000-8000-000000000001', 'de240000-0000-7000-8000-000000000001', '5e240000-0000-7000-8000-000000000001', 'ovr-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('ae240000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a240000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('ae240000-0000-7000-8000-000000000001', '6e240000-0000-7000-8000-000000000001', '5e240000-0000-7000-8000-000000000001', 100, '0a240000-0000-7000-8000-0000000000a2');

-- customers 1..7 (one order each). o1 COD confirmed (cancel), o2 COD unconfirmed (cancel), o3 COD confirmed (address + mode),
-- o4 COD confirmed then out for delivery (all refused), o5 prepaid confirmed without a captured intent (manual_required),
-- o6 prepaid captured (cancel with refund), o7 only used for the permission tests
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad24000' || n || '-0000-7000-8000-000000000001')::uuid, ('c2400000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n || ' Home', '+91992400000' || n, n || ' Main Road', 'Jaipur', '08', '302001'
  from generate_series(1, 7) n;
insert into cart.cart (id, user_id, pincode)
select ('ca24000' || n || '-0000-7000-8000-000000000001')::uuid, ('c2400000-0000-7000-8000-00000000000' || n)::uuid, '302001' from generate_series(1, 7) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb24000' || n || '-0000-7000-8000-000000000001')::uuid, ('ca24000' || n || '-0000-7000-8000-000000000001')::uuid,
       'ae240000-0000-7000-8000-000000000001', '5e240000-0000-7000-8000-000000000001', 1, '{}', 50000 from generate_series(1, 7) n;

-- staff: 91 ops_admin, 92 support_agent (no orders.override), customer 93 is c...1 below
insert into auth.users (id, email) select ('b2400000-0000-7000-8000-0000000000' || n)::uuid, 'pgt-0240-' || n || '@korza.internal' from unnest(array[91, 92]) n;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), ('b2400000-0000-7000-8000-0000000000' || x.n)::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values (91, 'ops_admin'), (92, 'support_agent')) x(n, code) join identity.role r on r.code = x.code;

set local role authenticated;
do $$ begin
  for n in 1..7 loop
    perform set_config('request.jwt.claims', '{"sub":"c2400000-0000-7000-8000-00000000000' || n || '","role":"authenticated"}', true);
    insert into res select 'p' || n, api.place_order('k-ovr-' || n, 'cod', ('ad24000' || n || '-0000-7000-8000-000000000001')::uuid);
  end loop;
end $$;
reset role;
insert into ord select tag, (r ->> 'order_id')::uuid from res where tag like 'p_';
insert into sh select 'p' || n || 's1', s.id from generate_series(1, 7) n join oms.shipment s on s.order_id = (select id from ord where tag = 'p' || n);

set local role authenticated;
do $$ declare n int; begin
  foreach n in array array[1, 3, 4, 5, 6, 7] loop
    perform set_config('request.jwt.claims', '{"sub":"c2400000-0000-7000-8000-00000000000' || n || '","role":"authenticated"}', true);
    insert into res select 'c' || n, api.confirm_cod_order((select id from ord where tag = 'p' || n));
  end loop;
end $$;
reset role;

-- o4: out for delivery (fixture, direct update); o5: prepaid, nothing captured; o6: prepaid with a captured intent
update oms.shipment set status = 'out_for_delivery' where id = (select id from sh where tag = 'p4s1');
update oms."order" set payment_method = 'prepaid' where id in ((select id from ord where tag = 'p5'), (select id from ord where tag = 'p6'));
update oms.shipment set payment_method = 'prepaid', cod_amount_paise = 0 where id in ((select id from sh where tag = 'p5s1'), (select id from sh where tag = 'p6s1'));
-- o6 goes back to pending_payment so the real intent and capture can confirm it
update oms."order" set status = 'pending_payment' where id = (select id from ord where tag = 'p6');
update oms.shipment set status = 'pending_payment' where id = (select id from sh where tag = 'p6s1');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2400000-0000-7000-8000-000000000006","role":"authenticated"}', true);
insert into res select 'pi6', api.create_payment_intent((select id from ord where tag = 'p6'), 'k-ovr-pi6');
reset role;
insert into res select 'cap6', api.apply_payment_captured('mock', (select r ->> 'provider_order_id' from res where tag = 'pi6'), 'pay_ovr_fake_6',
                                                          (select (r ->> 'amount_paise')::bigint from res where tag = 'pi6'), 'upi');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p6')), 'confirmed', 'B. the prepaid order is paid and confirmed');

-- C. permission and AAL2
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2400000-0000-7000-8000-000000000092","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($q$select api.admin_order_override_options(%L)$q$, (select id from ord where tag = 'p1')), 'P0001', 'forbidden', 'C. a support agent is refused (options)');
select throws_ok(format($q$select api.admin_order_force_cancel(%L, 'a long enough reason')$q$, (select id from ord where tag = 'p1')), 'P0001', 'forbidden', 'C. a support agent is refused (cancel)');
select throws_ok(format($q$select api.admin_order_fix_address(%L, '{"city":"Kota"}', 'a long enough reason')$q$, (select id from ord where tag = 'p3')), 'P0001', 'forbidden', 'C. a support agent is refused (address)');
select throws_ok(format($q$select api.admin_order_change_delivery_mode(%L, 'PICKUP', 'a long enough reason')$q$, (select id from sh where tag = 'p3s1')), 'P0001', 'forbidden', 'C. a support agent is refused (mode)');
select set_config('request.jwt.claims', '{"sub":"b2400000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal1"}', true);
select throws_ok(format($q$select api.admin_order_override_options(%L)$q$, (select id from ord where tag = 'p1')), 'P0001', 'forbidden', 'C. ops_admin at aal1 is refused (AAL2 rule)');
select set_config('request.jwt.claims', '{"sub":"c2400000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($q$select api.admin_order_force_cancel(%L, 'a long enough reason')$q$, (select id from ord where tag = 'p1')), 'P0001', 'forbidden', 'C. the customer cannot use the admin cancel');
reset role;
set local role anon;
select throws_ok(format($q$select api.admin_order_override_options(%L)$q$, (select id from ord where tag = 'p1')), '42501', null, 'C. anon cannot execute');
reset role;

-- D. options: key sets
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2400000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
insert into res select 'opt1', api.admin_order_override_options((select id from ord where tag = 'p1'));
insert into res select 'opt3', api.admin_order_override_options((select id from ord where tag = 'p3'));
insert into res select 'opt4', api.admin_order_override_options((select id from ord where tag = 'p4'));
insert into res select 'opt5', api.admin_order_override_options((select id from ord where tag = 'p5'));
select throws_ok($$select api.admin_order_override_options('00000000-0000-7000-8000-00000000dead')$$, 'P0001', 'not_found', 'D. an unknown order is not_found');
select throws_ok($$select api.admin_order_override_options(null)$$, 'P0001', 'invalid_input', 'D. a null order is invalid_input');
select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'opt1')) k),
          array['address_block', 'can_fix_address', 'can_force_cancel', 'cancel_block', 'history', 'order_id', 'payment_method', 'shipments', 'status'], 'D. options: fixed key set');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'shipments' -> 0 from res where tag = 'opt1')) k),
          array['allowed_modes', 'can_change_mode', 'delivery_mode', 'mode_block', 'shipment_id', 'status'], 'D. options: fixed key set per shipment');
select is((select r ->> 'can_force_cancel' from res where tag = 'opt1'), 'true', 'D. a confirmed COD order can be cancelled');
select is((select r -> 'shipments' -> 0 -> 'allowed_modes' from res where tag = 'opt3'), '["PICKUP"]'::jsonb, 'D. a SELF shipment may become PICKUP');
select is((select r ->> 'cancel_block' from res where tag = 'opt4'), 'invalid_state', 'D. an out-for-delivery shipment cannot be cancelled');
select is((select r ->> 'address_block' from res where tag = 'opt4'), 'invalid_state', 'D. nor its address changed');
select is((select r -> 'shipments' -> 0 ->> 'mode_block' from res where tag = 'opt4'), 'invalid_state', 'D. nor its mode');
select is((select r ->> 'cancel_block' from res where tag = 'opt5'), 'manual_required', 'D. a paid prepaid order with no captured payment is manual_required');

-- E. force cancel: validation, then COD cancel (o1), unconfirmed (o2), refusals (o4, o5)
select throws_ok(format($q$select api.admin_order_force_cancel(%L, 'short')$q$, (select id from ord where tag = 'p1')), 'P0001', 'invalid_input', 'E. a reason under 10 characters is refused');
select throws_ok(format($q$select api.admin_order_force_cancel(%L, '          ')$q$, (select id from ord where tag = 'p1')), 'P0001', 'invalid_input', 'E. a blank reason is refused');
select throws_ok(format($q$select api.admin_order_force_cancel(%L, %L)$q$, (select id from ord where tag = 'p1'), repeat('x', 501)), 'P0001', 'invalid_input', 'E. a reason over 500 characters is refused');
select throws_ok($$select api.admin_order_force_cancel('00000000-0000-7000-8000-00000000dead', 'a long enough reason')$$, 'P0001', 'not_found', 'E. an unknown order is not_found');
select throws_ok(format($q$select api.admin_order_force_cancel(%L, 'a long enough reason')$q$, (select id from ord where tag = 'p4')), 'P0001', 'invalid_state', 'E. out for delivery: invalid_state');
select throws_ok(format($q$select api.admin_order_force_cancel(%L, 'a long enough reason')$q$, (select id from ord where tag = 'p5')), 'P0001', 'manual_required', 'E. prepaid without a captured payment: manual_required');
reset role;
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p5')), 'confirmed', 'E. a refused cancel wrote nothing (order)');
select is((select count(*)::int from audit.audit_log where action like 'orders.override.%' and target_id in ((select id::text from ord where tag = 'p4'), (select id::text from ord where tag = 'p5'))), 0, 'E. and no audit row');
select is((select st.reserved from inventory.stock st where st.sku_id = 'ae240000-0000-7000-8000-000000000001'), 7, 'E. stock reserved by the seven orders before any cancel');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2400000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
insert into res select 'x1', api.admin_order_force_cancel((select id from ord where tag = 'p1'), 'customer asked by phone');
insert into res select 'x2', api.admin_order_force_cancel((select id from ord where tag = 'p2'), 'duplicate order placed');
insert into res select 'x6', api.admin_order_force_cancel((select id from ord where tag = 'p6'), 'cannot be delivered here');
reset role;
select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'x1')) k), array['order_id', 'refund_requested_paise', 'status'], 'E. cancel: fixed key set');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p1')), 'cancelled', 'E. o1 is cancelled');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p2')), 'cancelled', 'E. o2 (unconfirmed) is cancelled');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p1s1')), 'cancelled', 'E. the shipment is cancelled');
select is((select c.cancelled_by || '|' || c.reason_code || '|' || c.reason_text from oms.cancellation c where c.shipment_id = (select id from sh where tag = 'p1s1')),
          'admin|admin_override|customer asked by phone', 'E. an oms.cancellation row by admin with the reason');
select is((select count(*)::int from inventory.reservation v where v.order_id in ((select id from ord where tag = 'p1'), (select id from ord where tag = 'p2'), (select id from ord where tag = 'p6')) and v.status in ('held', 'committed')), 0, 'E. every reservation of the cancelled orders is released');
select is((select st.reserved from inventory.stock st where st.sku_id = 'ae240000-0000-7000-8000-000000000001'), 4, 'E. reserved 7 -> 4');
select is((select count(*)::int from platform.outbox_event o where o.event_type = 'order.cancelled' and o.aggregate_id = (select id::text from ord where tag = 'p1') and o.payload ->> 'cancelled_by' = 'admin'), 1,
          'E. the existing order.cancelled event is emitted once (the customer is told through it)');
select is((select count(*)::int from audit.audit_log a where a.action = 'orders.override.force_cancel' and a.target_id = (select id::text from ord where tag = 'p1')
            and a.reason = 'customer asked by phone' and a.before ->> 'status' = 'confirmed' and a.after ->> 'status' = 'cancelled' and a.actor_id = 'b2400000-0000-7000-8000-000000000091'), 1,
          'E. one audit row with reason, before and after');
select is((select r ->> 'refund_requested_paise' from res where tag = 'x6'), (select r ->> 'amount_paise' from res where tag = 'pi6'), 'E. prepaid: the whole payment is requested back');
select is((select count(*)::int from payments.refund f join payments.payment_intent i on i.id = f.intent_id where i.order_id = (select id from ord where tag = 'p6') and f.reason = 'cancel' and f.status = 'initiated'), 1, 'E. one cancel refund row');
select is((select r ->> 'refund_requested_paise' from res where tag = 'x1'), '0', 'E. COD: no refund');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2400000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($q$select api.admin_order_force_cancel(%L, 'a long enough reason')$q$, (select id from ord where tag = 'p1')), 'P0001', 'invalid_state', 'E. a second cancel of the same order is invalid_state (no double refund)');

-- F. fix address (o3)
select throws_ok(format($q$select api.admin_order_fix_address(%L, '{"pincode":"12"}', 'a long enough reason')$q$, (select id from ord where tag = 'p3')), 'P0001', 'invalid_input', 'F. a bad pincode is refused');
select throws_ok(format($q$select api.admin_order_fix_address(%L, '{"phone_e164":"+911234567890"}', 'a long enough reason')$q$, (select id from ord where tag = 'p3')), 'P0001', 'invalid_input', 'F. a field outside the list is refused');
select throws_ok(format($q$select api.admin_order_fix_address(%L, '{"state_code":"27"}', 'a long enough reason')$q$, (select id from ord where tag = 'p3')), 'P0001', 'state_change_not_allowed', 'F. a different state is refused');
select throws_ok(format($q$select api.admin_order_fix_address(%L, '{"city":"Jaipur"}', 'a long enough reason')$q$, (select id from ord where tag = 'p3')), 'P0001', 'same_value', 'F. no change is same_value');
select throws_ok(format($q$select api.admin_order_fix_address(%L, '{}', 'a long enough reason')$q$, (select id from ord where tag = 'p3')), 'P0001', 'same_value', 'F. an empty object is same_value');
select throws_ok(format($q$select api.admin_order_fix_address(%L, '{"city":"Kota"}', 'short')$q$, (select id from ord where tag = 'p3')), 'P0001', 'invalid_input', 'F. a short reason is refused');
select throws_ok(format($q$select api.admin_order_fix_address(%L, '{"city":"Kota"}', 'a long enough reason')$q$, (select id from ord where tag = 'p4')), 'P0001', 'invalid_state', 'F. out for delivery: invalid_state');
insert into res select 'a3', api.admin_order_fix_address((select id from ord where tag = 'p3'), '{"line1":"12 New Street","city":"Kota","pincode":"324001"}', 'customer gave the wrong street');
reset role;
select is((select r from res where tag = 'a3'), jsonb_build_object('order_id', (select id from ord where tag = 'p3'), 'changed_fields', '["city", "line1", "pincode"]'::jsonb), 'F. returns the changed field names only');
select is((select o.ship_to ->> 'line1' || '|' || (o.ship_to ->> 'city') || '|' || (o.ship_to ->> 'pincode') || '|' || (o.ship_to ->> 'state_code') from oms."order" o where o.id = (select id from ord where tag = 'p3')),
          '12 New Street|Kota|324001|08', 'F. the order address changed and the state did not');
select is((select a.before ->> 'pincode' || '>' || (a.after ->> 'pincode') from audit.audit_log a where a.action = 'orders.override.fix_address' and a.target_id = (select id::text from ord where tag = 'p3')),
          '302001>324001', 'F. one audit row with before and after pincode');
select is((select count(*)::int from audit.audit_log a where a.action = 'orders.override.fix_address' and (a.before::text like '%Main Road%' or a.after::text like '%New Street%')), 0, 'F. the audit row holds no street');
select is((select count(*)::int from platform.outbox_event o where o.event_type = 'order.address_changed' and o.aggregate_id = (select id::text from ord where tag = 'p3')), 1, 'F. the existing address-changed event is emitted');

-- G. delivery mode (o3 shipment)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2400000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($q$select api.admin_order_change_delivery_mode(%L, 'HYPERLOCAL', 'a long enough reason')$q$, (select id from sh where tag = 'p3s1')), 'P0001', 'invalid_input', 'G. only SELF and PICKUP can be chosen');
select throws_ok(format($q$select api.admin_order_change_delivery_mode(%L, 'SELF', 'a long enough reason')$q$, (select id from sh where tag = 'p3s1')), 'P0001', 'same_value', 'G. the current mode is same_value');
select throws_ok(format($q$select api.admin_order_change_delivery_mode(%L, 'PICKUP', 'x')$q$, (select id from sh where tag = 'p3s1')), 'P0001', 'invalid_input', 'G. a short reason is refused');
select throws_ok($$select api.admin_order_change_delivery_mode('00000000-0000-7000-8000-00000000dead', 'PICKUP', 'a long enough reason')$$, 'P0001', 'not_found', 'G. an unknown shipment is not_found');
select throws_ok(format($q$select api.admin_order_change_delivery_mode(%L, 'PICKUP', 'a long enough reason')$q$, (select id from sh where tag = 'p4s1')), 'P0001', 'invalid_state', 'G. out for delivery: invalid_state');
insert into res select 'm3', api.admin_order_change_delivery_mode((select id from sh where tag = 'p3s1'), 'PICKUP', 'customer will collect it');
reset role;
select is((select r from res where tag = 'm3'), jsonb_build_object('shipment_id', (select id from sh where tag = 'p3s1'), 'delivery_mode', 'PICKUP'), 'G. returns the shipment and the new mode');
select is((select s.delivery_mode || '|' || s.previous_delivery_mode from oms.shipment s where s.id = (select id from sh where tag = 'p3s1')), 'PICKUP|SELF', 'G. the mode changed and the previous one is kept');
select is((select a.before ->> 'delivery_mode' || '>' || (a.after ->> 'delivery_mode') from audit.audit_log a where a.action = 'orders.override.change_delivery_mode' and a.target_id = (select id::text from ord where tag = 'p3')), 'SELF>PICKUP', 'G. one audit row');
-- a SELF switch applied by staff for the seller: PICKUP -> SELF is then unavailable
insert into platform.seller_switch (switch, seller_id, reason, created_by) values ('self_delivery', '5e240000-0000-7000-8000-000000000001', 'fixture', 'b2400000-0000-7000-8000-000000000091');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2400000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($q$select api.admin_order_change_delivery_mode(%L, 'SELF', 'a long enough reason')$q$, (select id from sh where tag = 'p3s1')), 'P0001', 'mode_unavailable', 'G. SELF is refused while it is switched off for the seller');
reset role;
update oms.shipment set delivery_fee_paise = 3000 where id = (select id from sh where tag = 'p3s1');
delete from platform.seller_switch where seller_id = '5e240000-0000-7000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2400000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($q$select api.admin_order_change_delivery_mode(%L, 'SELF', 'a long enough reason')$q$, (select id from sh where tag = 'p3s1')), 'P0001', 'manual_required', 'G. a shipment with a delivery fee is manual_required');

-- H. history
insert into res select 'opt3b', api.admin_order_override_options((select id from ord where tag = 'p3'));
select is(jsonb_array_length((select r -> 'history' from res where tag = 'opt3b')), 2, 'H. the history lists the two changes');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'history' -> 0 from res where tag = 'opt3b')) k), array['action', 'after', 'at', 'before', 'by_me', 'id', 'reason'], 'H. history: fixed key set (no staff id)');
select is((select r -> 'history' -> 0 ->> 'action' from res where tag = 'opt3b'), 'orders.override.change_delivery_mode', 'H. newest first');
select is((select r -> 'history' -> 0 ->> 'by_me' from res where tag = 'opt3b'), 'true', 'H. by_me is true for the caller');
reset role;

select * from finish();
rollback;
