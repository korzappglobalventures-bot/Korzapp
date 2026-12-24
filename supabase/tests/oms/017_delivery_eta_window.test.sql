-- pgTAP: expected delivery window for a SELF drop (migration 0236, DBSCHEMA C-239). Rolled back. Ids prefixed 88.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('57880000-0000-7000-8000-000000000001', '0a880000-0000-7000-8000-0000000000a1', 'Eta 1', 'Eta 1 Pvt Ltd', 'eta-1', 'A', '08AAAAA8801A1Z5', '08', 'approved', 'enabled', now(), '0a880000-0000-7000-8000-0000000000a9');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select '0a880000-0000-7000-8000-0000000000a1', r.id, '57880000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'seller_owner';

-- one order with two shipments of the same seller: s1 HYPERLOCAL, s2 SELF, each with a 4000 paise fee, both delivered
create function pg_temp.mk(n int, p_mode text, p_status text) returns uuid language plpgsql as $$
declare v_o uuid := ('07880000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid; v_s uuid := ('b5880000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, delivery_fee_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
  values (v_o, 'ETA-T' || n, 'c7880000-0000-7000-8000-000000000001', 'confirmed', 'prepaid', '08', '{"name":"Asha","line1":"1 Road","pincode":"302002"}'::jsonb, 10000, 4000, 14000, '{}'::jsonb, 'place:fee-t' || n, now() + interval '1 hour');
  insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, delivery_fee_paise)
  values (v_s, v_o, '57880000-0000-7000-8000-000000000001', p_mode, p_status, 'prepaid', 4000);
  insert into oms.order_item (id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, seller_legal_name, seller_tax_id, tax_segment, hsn, gst_rate_bps,
                              place_of_supply_state, mrp_paise, unit_price_paise, taxable_value_paise, line_total_paise, commission_rate_bps, commission_rate_id,
                              fee_config_version, stock_type, return_policy, delivery_mode)
  values (('a7880000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, v_o, 1, '57880000-0000-7000-8000-000000000001', gen_random_uuid(), gen_random_uuid(), 1,
          '{"en":"Item","hi":"Item"}'::jsonb, 'Eta 1 Pvt Ltd', 'x', 'B', '6911', 0, '08', 10000, 10000, 10000, 10000, 100, 1, 'v1', 'ready', '{}'::jsonb, p_mode);
  insert into oms.shipment_item (shipment_id, order_item_id, qty) values (v_s, ('a7880000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 1);
  return v_s;
end $$;

select pg_temp.mk(1, 'SELF', 'out_for_delivery'), pg_temp.mk(2, 'SELF', 'packed'), pg_temp.mk(3, 'HYPERLOCAL', 'out_for_delivery');
-- fixtures: customer c7880000-...01 owns the three orders; another customer and another seller exist only as ids

select is(has_function_privilege('anon', 'api.seller_set_delivery_eta(uuid,timestamptz,timestamptz,text)', 'EXECUTE'), false, 'anon cannot set');
select is(has_function_privilege('anon', 'api.my_delivery_etas(uuid)', 'EXECUTE'), false, 'anon cannot read');
select is(has_function_privilege('authenticated', 'oms.tg_clear_shipment_eta()', 'EXECUTE'), false, 'trigger function not callable');
select is((select count(*)::int from oms.shipment_eta), 0, 'nothing seeded');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a880000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select api.seller_set_delivery_eta('b5880000-0000-7000-8000-000000000001', now() + interval '1 hour', now(), 'e1')$$, 'P0001', 'invalid_input', 'to before from');
select throws_ok($$select api.seller_set_delivery_eta('b5880000-0000-7000-8000-000000000001', now(), now() + interval '13 hours', 'e1')$$, 'P0001', 'invalid_input', 'wider than 12 hours');
select throws_ok($$select api.seller_set_delivery_eta('b5880000-0000-7000-8000-000000000001', now() - interval '5 hours', now() - interval '3 hours', 'e1')$$, 'P0001', 'invalid_input', 'already past');
select throws_ok($$select api.seller_set_delivery_eta('b5880000-0000-7000-8000-000000000001', now() + interval '60 hours', now() + interval '62 hours', 'e1')$$, 'P0001', 'invalid_input', 'too far ahead');
select throws_ok($$select api.seller_set_delivery_eta('b5880000-0000-7000-8000-000000000001', now(), now() + interval '2 hours', null)$$, 'P0001', 'invalid_input', 'key required');
select throws_ok($$select api.seller_set_delivery_eta('b5880000-0000-7000-8000-000000000002', now(), now() + interval '2 hours', 'e1')$$, 'P0001', 'invalid_state', 'not out for delivery yet');
select throws_ok($$select api.seller_set_delivery_eta('b5880000-0000-7000-8000-000000000003', now(), now() + interval '2 hours', 'e1')$$, 'P0001', 'mode_not_supported', 'rider shipment: not SELF');
select throws_ok($$select api.seller_set_delivery_eta('b5880000-0000-7000-8000-0000000000ff', now(), now() + interval '2 hours', 'e1')$$, 'P0001', 'not_found', 'unknown shipment');
insert into res select 'set', api.seller_set_delivery_eta('b5880000-0000-7000-8000-000000000001', now() + interval '1 hour', now() + interval '3 hours', 'e2');
insert into res select 'get', api.seller_get_delivery_eta('b5880000-0000-7000-8000-000000000001');
reset role;
select ok((select r -> 'eta' ->> 'from' from res where tag = 'set') is not null, 'window stored');
select is((select count(*)::int from audit.audit_log where action = 'oms.shipment.eta_set' and target_id = 'b5880000-0000-7000-8000-000000000001'), 1, 'audited');

-- the owner of another shop gets not_found
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('57880000-0000-7000-8000-000000000002', '0a880000-0000-7000-8000-0000000000a2', 'Eta 2', 'Eta 2 Pvt Ltd', 'eta-2', 'A', '08AAAAA8802A1Z5', '08', 'approved', 'enabled', now(), '0a880000-0000-7000-8000-0000000000a9');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select '0a880000-0000-7000-8000-0000000000a2', r.id, '57880000-0000-7000-8000-000000000002', '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'seller_owner';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a880000-0000-7000-8000-0000000000a2","role":"authenticated"}', true);
select throws_ok($$select api.seller_set_delivery_eta('b5880000-0000-7000-8000-000000000001', now(), now() + interval '2 hours', 'e3')$$, 'P0001', 'not_found', 'another shop: not_found');
select throws_ok($$select api.seller_get_delivery_eta('b5880000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'another shop cannot read it');
reset role;

-- the customer
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c7880000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'cust', api.my_delivery_etas('07880000-0000-7000-8000-000000000001');
insert into res select 'cust2', api.my_delivery_etas('07880000-0000-7000-8000-000000000002');
reset role;
select is((select jsonb_array_length(r) from res where tag = 'cust'), 1, 'the customer sees the window of their out-for-delivery SELF shipment');
select is((select r -> 0 ->> 'shipment_id' from res where tag = 'cust'), 'b5880000-0000-7000-8000-000000000001', 'for the right shipment');
select is((select r from res where tag = 'cust2'), '[]'::jsonb, 'a packed shipment shows nothing');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c7880000-0000-7000-8000-0000000000ee","role":"authenticated"}', true);
select throws_ok($$select api.my_delivery_etas('07880000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'another customer: not_found');
reset role;

-- clear, then set again, then the shipment is delivered: the row goes by itself
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a880000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
insert into res select 'clr', api.seller_clear_delivery_eta('b5880000-0000-7000-8000-000000000001', 'e4');
reset role;
select is((select count(*)::int from oms.shipment_eta), 0, 'cleared');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a880000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
insert into res select 'set2', api.seller_set_delivery_eta('b5880000-0000-7000-8000-000000000001', now(), now() + interval '2 hours', 'e5');
reset role;
select is((select count(*)::int from oms.shipment_eta), 1, 'set again');
update oms.shipment set status = 'delivered' where id = 'b5880000-0000-7000-8000-000000000001';
select is((select count(*)::int from oms.shipment_eta), 0, 'delivered: the window is cleared by itself');

select * from finish();
rollback;
