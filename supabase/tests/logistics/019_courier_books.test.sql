-- pgTAP: COURIER books and the seller's view (migration 0213, DBSCHEMA C-213). One prepaid order, item 10000 + courier fee 4000 (400 g), commission 1 percent = 100.
-- Delivered: the seller is owed 9900 (not the fee), the platform earns the fee 4000, the courier charge 3200 is booked once. Everything rolls back.
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
select 'env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a740000-0000-7000-8000-0000000000a2', 'test dev marker'
 where not exists (select 1 from platform.config_value c where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now());
-- approved test rows, only where hosted dev has none yet
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
select v.k, 'global', v.v::jsonb, v.t, tstzrange(now() - interval '1 day', null, '[)'), '0a740000-0000-7000-8000-0000000000a2', '0a740000-0000-7000-8000-0000000000a1', 'test'
  from (values ('courier.enabled', 'true', 'bool'),
               ('courier.weight_bands', '[{"code":"w500","max_g":500,"fee_paise":4000},{"code":"w1000","max_g":1000,"fee_paise":6000}]', 'json'),
               ('courier.ndr_max_attempts', '3', 'int'),
               ('courier.ndr_reply_hours', '48', 'int')) v(k, v, t)
 where not exists (select 1 from platform.config_value c where c.key = v.k and c.scope = 'global' and c.valid @> now());
update platform.config_value set value = '[{"code":"w500","max_g":500,"fee_paise":4000},{"code":"w1000","max_g":1000,"fee_paise":6000}]'::jsonb
 where key = 'courier.weight_bands' and scope = 'global' and valid @> now();
update platform.config_value set value = '3'::jsonb where key = 'courier.ndr_max_attempts' and scope = 'global' and valid @> now();
update platform.config_value set value = '48'::jsonb where key = 'courier.ndr_reply_hours' and scope = 'global' and valid @> now();
insert into logistics.courier_account (id, provider, status, api_version, credentials_ref)
select 'a1740000-0000-7000-8000-0000000000c1', 'mock', 'sandbox', 'mock-1', 'MOCK_COURIER_SECRET'
 where not exists (select 1 from logistics.courier_account where provider = 'mock' and status in ('active', 'sandbox'));

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('57740000-0000-7000-8000-000000000001', '0a740000-0000-7000-8000-0000000000a1', 'Courier Shop', 'Courier Shop Pvt Ltd', 'pgt-courier', 'A', '08AAAAA7401A1Z5', '08', 'approved', 'enabled', now(),
        '0a740000-0000-7000-8000-0000000000a2');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select '0a740000-0000-7000-8000-0000000000a1'::uuid, r.id, '57740000-0000-7000-8000-000000000001'::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role r where r.code = 'seller_owner';
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
values ('66740000-0000-7000-8000-000000000001', '57740000-0000-7000-8000-000000000001', 'Shop', '{"line1":"1 Road"}'::jsonb, '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('57740000-0000-7000-8000-000000000001', '{COURIER}');
insert into catalog.category (id, slug, name, path) values ('71740000-0000-7000-8000-000000000001', 'pgt-cou2-cat', 'PGT COU2', 'pgt-cou2-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values ('d1740000-0000-7000-8000-000000000001', '57740000-0000-7000-8000-000000000001', '71740000-0000-7000-8000-000000000001', 'Cou item', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise, weight_g) values ('a1740000-0000-7000-8000-0000000000a1', 'd1740000-0000-7000-8000-000000000001', 'C1', 'ready', 10000, 400);
insert into catalog.listing (id, product_id, seller_id, slug, status)
values ('e1740000-0000-7000-8000-000000000001', 'd1740000-0000-7000-8000-000000000001', '57740000-0000-7000-8000-000000000001', 'pgt-cou2-l', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
values ('a1740000-0000-7000-8000-0000000000a1', 10000, 10000, tstzrange(now() - interval '1 day', null, '[)'), '0a740000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a1740000-0000-7000-8000-0000000000a1', '66740000-0000-7000-8000-000000000001', '57740000-0000-7000-8000-000000000001', 100, '0a740000-0000-7000-8000-0000000000a2');

insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
values ('ad740000-0000-7000-8000-000000000001', 'c1740000-0000-7000-8000-000000000001', 'U1', '+919999900001', '1 Main Road', 'Jaipur', '08', '302000');
insert into cart.cart (id, user_id, pincode) values ('ca740000-0000-7000-8000-000000000001', 'c1740000-0000-7000-8000-000000000001', '302000');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values (gen_random_uuid(), 'ca740000-0000-7000-8000-000000000001', 'a1740000-0000-7000-8000-0000000000a1', '57740000-0000-7000-8000-000000000001', 1, '{}', 10000);
create or replace function pg_temp.legs(p_key text, p_code text, p_dir text) returns bigint language sql stable as $$
  select coalesce(sum(l.amount_paise), 0)::bigint from ledger.journal_line l
    join ledger.journal_key k on k.entry_id = l.entry_id and k.entry_created_at = l.entry_created_at
    join ledger.account a on a.id = l.account_id
   where k.idempotency_key = p_key and a.code = p_code and l.direction = p_dir $$;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1740000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'o1', api.place_order('k-cou-b1', 'prepaid', 'ad740000-0000-7000-8000-000000000001', 14000);
insert into res select 'i1', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'o1'), 'k-cou-bpi-1');
insert into res select 'c1', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'o1'), 'captured');
reset role;
create temp table fx as select s.id as sid from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o1');
grant all on fx to authenticated;
update oms.shipment set status = 'packed' where id = (select sid from fx);
select is(logistics.courier_book((select sid from fx), 'rpc') ->> 'result', 'booked', 'A. booked');
create temp table w as select id as awb from logistics.awb where shipment_id = (select sid from fx);
select is((select fare_paise from logistics.awb where id = (select awb from w)), 3200::bigint, 'A. the mock charge is 3200');
select ok(not exists (select 1 from ledger.journal_key where idempotency_key = 'courier_cost:' || (select awb::text from w)), 'A. nothing is booked before delivery');
do $$
declare v_awb uuid := (select awb from w); i int := 0; v_r jsonb;
begin
  while i < 10 loop
    v_r := logistics.courier_mock_advance(v_awb);
    exit when v_r ->> 'result' in ('finished', 'script_done');
    i := i + 1;
  end loop;
end $$;
select is((select status from logistics.awb where id = (select awb from w)), 'delivered', 'B. delivered');
select is(pg_temp.legs('delivered:' || (select sid::text from fx), 'customer_order_liability', 'D'), 14000::bigint, 'C. the customer liability is released for items + fee');
select is(pg_temp.legs('delivered:' || (select sid::text from fx), 'seller_payable', 'C'), 9900::bigint, 'C. the seller is owed the items less commission, NOT the fee');
select is(pg_temp.legs('delivered:' || (select sid::text from fx), 'commission_revenue', 'C'), 100::bigint, 'C. commission 1 percent');
select is(pg_temp.legs('delivered:' || (select sid::text from fx), 'delivery_fee_revenue', 'C'), 4000::bigint, 'C. the fee is the platform revenue');
select is(pg_temp.legs('courier_cost:' || (select awb::text from w), 'delivery_cost_expense', 'D'), 3200::bigint, 'D. the courier charge is an expense');
select is(pg_temp.legs('courier_cost:' || (select awb::text from w), 'provider_payable', 'C'), 3200::bigint, 'D. and a liability to the courier');
update logistics.awb set tracking_url = 'https://example.test/t' where id = (select awb from w);
select is((select count(*)::int from ledger.journal_key where idempotency_key = 'courier_cost:' || (select awb::text from w)), 1, 'D. posted once, however often the row changes');
select is(pg_temp.legs('delivered:' || (select sid::text from fx), 'delivery_fee_revenue', 'C') - pg_temp.legs('courier_cost:' || (select awb::text from w), 'provider_payable', 'C'), 800::bigint, 'D. the margin on the fee is 800');
select is((select p.fee_seller_paise from parties.shipment_net_parts((select sid from fx)) p), 0::bigint, 'E. the one net function gives the seller none of the fee');
select is((select p.seller_net_paise from parties.shipment_net_parts((select sid from fx)) p), 9900::bigint, 'E. and a seller net of 9900');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a740000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
insert into res select 'ord', api.get_seller_order((select sid from fx));
select is((select r ->> 'delivery_fee_paise' from res where tag = 'ord'), '0', 'F. the seller order shows no courier fee');
reset role;
select * from finish();
rollback;
