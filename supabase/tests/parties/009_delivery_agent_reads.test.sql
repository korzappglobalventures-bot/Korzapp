-- pgTAP: a delivery-agent-only user cannot read money or write the catalog (migration 0089, DBSCHEMA C-90): parties.seller_ids_full, api.seller_earnings,
-- api.seller_products, api.seller_get_product, api.seller_get_invoice, api.get_delivery_settings, catalog.guard_seller, api.seller_orders, api.get_seller_order.
-- Migration 0090 (C-91) adds the fulfilment-write checks at the end. Ids are hex uuids prefixed 89. One seller S1: owner o1 (also a seller_owner role), staff st1 (seller_staff), agent ag1 (seller_delivery_agent, user_role),
-- agent ag2 (seller_delivery_agent as staff_membership). Customer c1 placed one COD order. Fixtures roll back.
begin;
set local search_path to extensions, public;
select no_plan();

create temp table res (tag text primary key, r jsonb);
create temp table sh  (tag text primary key, id uuid);
grant all on res, sh to anon, authenticated, r_worker;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('56890000-0000-7000-8000-000000000001', '0a890000-0000-7000-8000-0000000000a1', 'Agt 1', 'Agt 1 Pvt Ltd', 'agt-s1', 'A', '08AAAAA8901A1Z5', '08', 'approved', 'enabled', now(), '0a890000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values ('66890000-0000-7000-8000-000000000001', '56890000-0000-7000-8000-000000000001', 'W1', '{"line1":"1 Road"}'::jsonb, '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('56890000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('76890000-0000-7000-8000-000000000001', 'agt-cat', 'Agt Category', 'agt-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values ('d6890000-0000-7000-8000-000000000001', '56890000-0000-7000-8000-000000000001', '76890000-0000-7000-8000-000000000001', 'Agt product', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('a6890000-0000-7000-8000-000000000001', 'd6890000-0000-7000-8000-000000000001', 'A1', 'ready', 50000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values ('e6890000-0000-7000-8000-000000000001', 'd6890000-0000-7000-8000-000000000001', '56890000-0000-7000-8000-000000000001', 'agt-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values ('a6890000-0000-7000-8000-000000000001', 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a890000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a6890000-0000-7000-8000-000000000001', '66890000-0000-7000-8000-000000000001', '56890000-0000-7000-8000-000000000001', 50, '0a890000-0000-7000-8000-0000000000a2');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values ('ad890000-0000-7000-8000-000000000001', 'c6890000-0000-7000-8000-000000000001', 'C1', '+919938900001', '1 Main Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values ('ca890000-0000-7000-8000-000000000001', 'c6890000-0000-7000-8000-000000000001', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise) values ('cb890000-0000-7000-8000-000000000001', 'ca890000-0000-7000-8000-000000000001', 'a6890000-0000-7000-8000-000000000001', '56890000-0000-7000-8000-000000000001', 1, '{}', 40000);
-- owner and staff by user_role; agent 1 by user_role; agent 2 by staff_membership; staff st1 by staff_membership with a custom seller role
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, '56890000-0000-7000-8000-000000000001'::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a890000-0000-7000-8000-0000000000a1', 'seller_owner'), ('0a890000-0000-7000-8000-0000000000e1', 'seller_staff'), ('0a890000-0000-7000-8000-0000000000d1', 'seller_delivery_agent')) as u(uid, code)
  join identity.role r on r.code = u.code;
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by)
select '5f890000-0000-7000-8000-000000000002'::uuid, '0a890000-0000-7000-8000-0000000000d2'::uuid, 'seller', '56890000-0000-7000-8000-000000000001'::uuid, r.id, 'active', '0a890000-0000-7000-8000-0000000000a2'::uuid
  from identity.role r where r.code = 'seller_delivery_agent';

-- the order, accepted and packed by the owner
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6890000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-agt-1', 'cod', 'ad890000-0000-7000-8000-000000000001');
reset role;
insert into sh select 's1', s.id from res r join oms.shipment s on s.order_id = (r.r ->> 'order_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6890000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p1')) is not null as c1;
reset role;
insert into storage.objects (bucket_id, name) select 'pack-proof', 'sellers/56890000-0000-7000-8000-000000000001/shipments/' || id || '/b6890000-0000-7000-8000-0000000000f1.webp' from sh where tag = 's1';

-- ---------- the helper ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a890000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is(cardinality(api.current_seller_ids()), 1, 'owner: one seller');
reset role;
select is((select has_function_privilege('authenticated', 'parties.seller_ids_full()', 'EXECUTE')), false, 'the helper is not callable by clients');

-- ---------- owner and staff: unchanged ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a890000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is((api.seller_products() -> 'items') is not null and jsonb_array_length(api.seller_products() -> 'items') = 1, true, 'owner sees the product list');
select is(api.get_delivery_settings() ->> 'seller_id', '56890000-0000-7000-8000-000000000001', 'owner reads delivery settings');
select is(api.seller_get_product('d6890000-0000-7000-8000-000000000001') ->> 'title', 'Agt product', 'owner reads a product');
select is(api.seller_accept_shipment((select id from sh where tag = 's1')) is not null, true, 'owner accepts the shipment');
select is(api.seller_add_pack_proof((select id from sh where tag = 's1'), 'sellers/56890000-0000-7000-8000-000000000001/shipments/' || (select id from sh where tag = 's1') || '/b6890000-0000-7000-8000-0000000000f1.webp') is not null, true, 'pack proof');
select is(api.seller_mark_packed((select id from sh where tag = 's1')) ->> 'status', 'packed', 'packed');
select is(api.get_seller_order((select id from sh where tag = 's1')) ->> 'total_paise', '40000', 'owner sees the order total');
select is(api.get_seller_order((select id from sh where tag = 's1')) -> 'items' -> 0 ->> 'unit_price_paise', '40000', 'and the unit price');
select is((api.seller_orders() -> 'items' -> 0 ->> 'total_paise'), '40000', 'and the total in the list');
select set_config('request.jwt.claims', '{"sub":"0a890000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select is(jsonb_array_length(api.seller_products() -> 'items'), 1, 'staff sees the product list');
select is(api.get_seller_order((select id from sh where tag = 's1')) ->> 'total_paise', '40000', 'staff sees the order total');

-- ---------- agents (user_role and staff_membership) ----------
select set_config('request.jwt.claims', '{"sub":"0a890000-0000-7000-8000-0000000000d1","role":"authenticated"}', true);
select is(jsonb_array_length(api.seller_products() -> 'items'), 0, 'agent (role): the product list is empty');
select throws_ok($$select api.seller_get_product('d6890000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'agent: a product is not found');
select throws_ok($$select api.get_delivery_settings()$$, 'P0001', null, 'agent: no delivery settings');
select throws_ok(format($q$select api.seller_get_invoice(%L)$q$, (select id from sh where tag = 's1')), 'P0001', null, 'agent: no invoice');
select throws_ok($$select api.seller_earnings()$$, 'P0001', null, 'agent: no earnings');
select throws_ok($$select api.seller_update_product('d6890000-0000-7000-8000-000000000001', 1, '{"title":"Hacked"}', 'k-agt-upd-0001')$$, 'P0001', 'not_found', 'agent: cannot edit a product');
select throws_ok($$select api.seller_set_price('a6890000-0000-7000-8000-000000000001', 100, 200, 'k-agt-prc-0001')$$, 'P0001', 'not_found', 'agent: cannot set a price');
select throws_ok($$select api.set_delivery_settings('56890000-0000-7000-8000-000000000001', 0, '{"self_enabled":false}', 'k-agt-dlv-0001')$$, 'P0001', 'not_found', 'agent: cannot change delivery settings');
select is(api.get_seller_order((select id from sh where tag = 's1')) ->> 'status', 'packed', 'agent: still sees a packed shipment');
select is(api.get_seller_order((select id from sh where tag = 's1')) ->> 'cod_amount_paise', '40000', 'agent: sees the COD cash to collect');
select is(api.get_seller_order((select id from sh where tag = 's1')) -> 'total_paise', 'null'::jsonb, 'agent: no order total');
select is(api.get_seller_order((select id from sh where tag = 's1')) -> 'items' -> 0 -> 'unit_price_paise', 'null'::jsonb, 'agent: no unit price');
select is(api.get_seller_order((select id from sh where tag = 's1')) -> 'items' -> 0 -> 'line_total_paise', 'null'::jsonb, 'agent: no line total');
select is(api.seller_orders() -> 'items' -> 0 -> 'total_paise', 'null'::jsonb, 'agent: no total in the list');
select is((api.seller_orders() ->> 'total')::int, 1, 'agent: the packed shipment is listed');
select set_config('request.jwt.claims', '{"sub":"0a890000-0000-7000-8000-0000000000d2","role":"authenticated"}', true);
select is(jsonb_array_length(api.seller_products() -> 'items'), 0, 'agent (staff membership): the product list is empty');
select throws_ok($$select api.seller_earnings()$$, 'P0001', null, 'agent (staff membership): no earnings');
select is(api.get_seller_order((select id from sh where tag = 's1')) -> 'total_paise', 'null'::jsonb, 'agent (staff membership): no order total');

-- an order not yet packed is not the agent's business
reset role;
update oms.shipment set status = 'seller_accepted' where id = (select id from sh where tag = 's1');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a890000-0000-7000-8000-0000000000d1","role":"authenticated"}', true);
select throws_ok(format($q$select api.get_seller_order(%L)$q$, (select id from sh where tag = 's1')), 'P0001', 'not_found', 'agent: an order before packing is not found');
select is((api.seller_orders() ->> 'total')::int, 0, 'agent: and not listed');
reset role;

-- ---------- fulfilment writes (migration 0090, C-91): the delivery steps stay, the seller steps go ----------
reset role;
update oms.shipment set status = 'seller_accepted' where id = (select id from sh where tag = 's1');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a890000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is(api.seller_shipment_actions((select id from sh where tag = 's1')) -> 'next' @> '["mark_packed", "add_pack_proof"]'::jsonb, true, 'owner is offered pack steps');
select set_config('request.jwt.claims', '{"sub":"0a890000-0000-7000-8000-0000000000d1","role":"authenticated"}', true);
select is(api.seller_shipment_actions((select id from sh where tag = 's1')) -> 'next', '[]'::jsonb, 'agent is offered no seller steps');
select throws_ok(format($q$select api.seller_accept_shipment(%L)$q$, (select id from sh where tag = 's1')), 'P0001', 'not_found', 'agent cannot accept');
select throws_ok(format($q$select api.seller_reject_shipment(%L, 'no stock')$q$, (select id from sh where tag = 's1')), 'P0001', 'not_found', 'agent cannot reject');
select throws_ok(format($q$select api.seller_start_production(%L)$q$, (select id from sh where tag = 's1')), 'P0001', 'not_found', 'agent cannot start production');
select throws_ok(format($q$select api.seller_mark_ready(%L)$q$, (select id from sh where tag = 's1')), 'P0001', 'not_found', 'agent cannot mark ready');
select throws_ok(format($q$select api.seller_add_pack_proof(%L, sellers/x/shipments/y/z.webp)$q$, (select id from sh where tag = 's1')), 'P0001', 'invalid_input', 'agent: a bad path is refused first');
select throws_ok(format($q$select api.seller_add_pack_proof(%L, %L)$q$, (select id from sh where tag = 's1'), 'sellers/56890000-0000-7000-8000-000000000001/shipments/' || (select id from sh where tag = 's1') || '/b6890000-0000-7000-8000-0000000000f1.webp'), 'P0001', 'not_found', 'agent cannot add a pack photo');
select throws_ok(format($q$select api.seller_mark_packed(%L)$q$, (select id from sh where tag = 's1')), 'P0001', 'not_found', 'agent cannot mark packed');
reset role;
update oms.shipment set status = 'packed' where id = (select id from sh where tag = 's1');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a890000-0000-7000-8000-0000000000d1","role":"authenticated"}', true);
select is(api.seller_shipment_actions((select id from sh where tag = 's1')) -> 'next', '["dispatch"]'::jsonb, 'agent is offered dispatch on a packed shipment');
select is(api.seller_dispatch((select id from sh where tag = 's1')) ->> 'status', 'out_for_delivery', 'agent can dispatch');
reset role;

select * from finish();
rollback;
