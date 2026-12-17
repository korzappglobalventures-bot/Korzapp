-- pgTAP: a rider (HYPERLOCAL) delivery fee is hidden from the seller's own views (migration 0187, DBSCHEMA C-187).
-- api.seller_earnings and api.get_seller_order report 0 for a HYPERLOCAL shipment; SELF keeps its fee; a delivery agent still sees no money. Rolled back. Ids prefixed 87.
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('57870000-0000-7000-8000-000000000001', '0a870000-0000-7000-8000-0000000000a1', 'Fee 1', 'Fee 1 Pvt Ltd', 'fee-1', 'A', '08AAAAA8701A1Z5', '08', 'approved', 'enabled', now(), '0a870000-0000-7000-8000-0000000000a9');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select '0a870000-0000-7000-8000-0000000000a1', r.id, '57870000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'seller_owner';

-- one order with two shipments of the same seller: s1 HYPERLOCAL, s2 SELF, each with a 4000 paise fee, both delivered
create function pg_temp.mk(n int, p_mode text, p_status text) returns uuid language plpgsql as $$
declare v_o uuid := ('07870000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid; v_s uuid := ('b5870000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, delivery_fee_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
  values (v_o, 'FEE-T' || n, 'c7870000-0000-7000-8000-000000000001', 'confirmed', 'prepaid', '08', '{"name":"Asha","line1":"1 Road","pincode":"302002"}'::jsonb, 10000, 4000, 14000, '{}'::jsonb, 'place:fee-t' || n, now() + interval '1 hour');
  insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, delivery_fee_paise)
  values (v_s, v_o, '57870000-0000-7000-8000-000000000001', p_mode, p_status, 'prepaid', 4000);
  insert into oms.order_item (id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, seller_legal_name, seller_tax_id, tax_segment, hsn, gst_rate_bps,
                              place_of_supply_state, mrp_paise, unit_price_paise, taxable_value_paise, line_total_paise, commission_rate_bps, commission_rate_id,
                              fee_config_version, stock_type, return_policy, delivery_mode)
  values (('a7870000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, v_o, 1, '57870000-0000-7000-8000-000000000001', gen_random_uuid(), gen_random_uuid(), 1,
          '{"en":"Item","hi":"Item"}'::jsonb, 'Fee 1 Pvt Ltd', 'x', 'B', '6911', 0, '08', 10000, 10000, 10000, 10000, 100, 1, 'v1', 'ready', '{}'::jsonb, p_mode);
  insert into oms.shipment_item (shipment_id, order_item_id, qty) values (v_s, ('a7870000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 1);
  return v_s;
end $$;
select pg_temp.mk(1, 'HYPERLOCAL', 'delivered'), pg_temp.mk(2, 'SELF', 'delivered'), pg_temp.mk(3, 'HYPERLOCAL', 'packed');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a870000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
insert into res select 'earn', api.seller_earnings(25, null, null);
insert into res select 'o1', api.get_seller_order('b5870000-0000-7000-8000-000000000001');
insert into res select 'o2', api.get_seller_order('b5870000-0000-7000-8000-000000000002');
reset role;

select is((select r #>> '{totals,delivered,delivery_fee_paise}' from res where tag = 'earn'), '4000', 'earnings: delivered total counts only the SELF fee');
select is((select r #>> '{totals,in_progress,delivery_fee_paise}' from res where tag = 'earn'), '0', 'earnings: an in-progress rider shipment adds no fee');
select is((select e ->> 'delivery_fee_paise' from res, jsonb_array_elements(r -> 'items') e where tag = 'earn' and e ->> 'order_no' = 'FEE-T1'), '0', 'earnings row: rider shipment shows 0');
select is((select e ->> 'delivery_fee_paise' from res, jsonb_array_elements(r -> 'items') e where tag = 'earn' and e ->> 'order_no' = 'FEE-T2'), '4000', 'earnings row: SELF keeps its fee');
select is((select e ->> 'delivery_fee_paise' from res, jsonb_array_elements(r -> 'items') e where tag = 'earn' and e ->> 'order_no' = 'FEE-T3'), '0', 'earnings row: a packed rider shipment shows 0');
select is((select r ->> 'delivery_fee_paise' from res where tag = 'o1'), '0', 'seller order: rider shipment shows 0');
select is((select r ->> 'delivery_fee_paise' from res where tag = 'o2'), '4000', 'seller order: SELF keeps its fee');
select is((select r #>> '{totals,delivered,net_paise}' from res where tag = 'earn'), '19800', 'earnings: net is sales less commission, never touched by the fee');
select is((select r #>> '{totals,delivered,sales_paise}' from res where tag = 'earn'), '20000', 'earnings: sales are unchanged');

-- the customer's own figure is not touched
select is((select delivery_fee_paise from oms.shipment where id = 'b5870000-0000-7000-8000-000000000001'), 4000::bigint, 'the stored shipment fee is unchanged');
select is((select delivery_fee_paise from oms."order" where id = '07870000-0000-7000-8000-000000000001'), 4000::bigint, 'the order fee the customer paid is unchanged');

-- a delivery agent still gets no money field at all
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select '0a870000-0000-7000-8000-0000000000b1', r.id, '57870000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'seller_delivery_agent';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a870000-0000-7000-8000-0000000000b1","role":"authenticated"}', true);
insert into res select 'agent', api.get_seller_order('b5870000-0000-7000-8000-000000000002');
reset role;
select is((select r -> 'delivery_fee_paise' from res where tag = 'agent'), 'null'::jsonb, 'delivery agent: the fee stays null (no prices)');

select * from finish();
rollback;
