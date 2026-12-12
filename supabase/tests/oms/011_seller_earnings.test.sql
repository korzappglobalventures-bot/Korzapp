-- pgTAP: the seller's earnings view (migration 0063, DBSCHEMA C-64; p_seller_id disambiguation added in 0067, C-68):
-- api.seller_earnings. Read only; nothing here pays anyone.
-- Orders are placed with api.place_order and confirmed with api.confirm_cod_order; statuses are then set directly (delivery is not built).
-- Fixtures are rolled back. Ids are hex uuids prefixed 63.
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api', 'seller_earnings', array['integer', 'jsonb', 'uuid']::name[], 'api.seller_earnings exists');
select is(has_function_privilege(r, 'api.seller_earnings(integer,jsonb,uuid)', 'EXECUTE'), e, r || ' EXECUTE = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);

create temp table res (tag text primary key, r jsonb);
create temp table kv (k text primary key, v bigint);
grant all on res, kv to anon, authenticated, r_worker;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('56300000-0000-7000-8000-000000000001', '0a630000-0000-7000-8000-0000000000a1', 'Earn One', 'Earn One Pvt Ltd', 'earn-s1', 'A', '08AAAAA6301A1Z5', '08', 'approved', 'enabled', now(), '0a630000-0000-7000-8000-0000000000a2'),
  ('56300000-0000-7000-8000-000000000002', '0a630000-0000-7000-8000-0000000000a1', 'Earn Two', 'Earn Two Pvt Ltd', 'earn-s2', 'A', '08AAAAA6302A1Z5', '08', 'approved', 'enabled', now(), '0a630000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('66300000-0000-7000-8000-00000000000' || n)::uuid, ('56300000-0000-7000-8000-00000000000' || n)::uuid, 'W' || n, '{}', '302001' from generate_series(1, 2) n;
insert into parties.seller_delivery_settings (seller_id, modes) values ('56300000-0000-7000-8000-000000000001', '{SELF}'), ('56300000-0000-7000-8000-000000000002', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('76300000-0000-7000-8000-000000000001', 'earn-cat', 'Earn Category', 'earn-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d6300000-0000-7000-8000-000000000001', '56300000-0000-7000-8000-000000000001', '76300000-0000-7000-8000-000000000001', 'Earn product 1', '6913', 'published'),
  ('d6300000-0000-7000-8000-000000000002', '56300000-0000-7000-8000-000000000002', '76300000-0000-7000-8000-000000000001', 'Earn product 2', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('a6300000-0000-7000-8000-000000000001', 'd6300000-0000-7000-8000-000000000001', 'E1', 'ready', 50000),
  ('a6300000-0000-7000-8000-000000000002', 'd6300000-0000-7000-8000-000000000002', 'E2', 'ready', 50000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e6300000-0000-7000-8000-000000000001', 'd6300000-0000-7000-8000-000000000001', '56300000-0000-7000-8000-000000000001', 'earn-l1', 'live'),
  ('e6300000-0000-7000-8000-000000000002', 'd6300000-0000-7000-8000-000000000002', '56300000-0000-7000-8000-000000000002', 'earn-l2', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('a6300000-0000-7000-8000-00000000000' || n)::uuid, 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a630000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;
select inventory.receive_stock(('a6300000-0000-7000-8000-00000000000' || n)::uuid, ('66300000-0000-7000-8000-00000000000' || n)::uuid,
       ('56300000-0000-7000-8000-00000000000' || n)::uuid, 50, '0a630000-0000-7000-8000-0000000000a2') from generate_series(1, 2) n;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad630000-0000-7000-8000-00000000000' || n)::uuid, ('c6300000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91993630000' || n, n || ' Main Road', 'Jaipur', '08', '302001' from generate_series(1, 4) n;
insert into cart.cart (id, user_id, pincode)
select ('ca630000-0000-7000-8000-00000000000' || n)::uuid, ('c6300000-0000-7000-8000-00000000000' || n)::uuid, '302001' from generate_series(1, 4) n;
-- customers 1 to 3 buy 1, 2 and 1 units from S1; customer 4 buys from S2
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise) values
  ('cb630000-0000-7000-8000-000000000001', 'ca630000-0000-7000-8000-000000000001', 'a6300000-0000-7000-8000-000000000001', '56300000-0000-7000-8000-000000000001', 1, '{}', 40000),
  ('cb630000-0000-7000-8000-000000000002', 'ca630000-0000-7000-8000-000000000002', 'a6300000-0000-7000-8000-000000000001', '56300000-0000-7000-8000-000000000001', 2, '{}', 40000),
  ('cb630000-0000-7000-8000-000000000003', 'ca630000-0000-7000-8000-000000000003', 'a6300000-0000-7000-8000-000000000001', '56300000-0000-7000-8000-000000000001', 1, '{}', 40000),
  ('cb630000-0000-7000-8000-000000000004', 'ca630000-0000-7000-8000-000000000004', 'a6300000-0000-7000-8000-000000000002', '56300000-0000-7000-8000-000000000002', 1, '{}', 40000);
insert into identity.role (id, code, scope) values ('ae630000-0000-7000-8000-000000000001', 'pgt_earn_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by)
select ('5f630000-0000-7000-8000-00000000000' || n)::uuid, ('c6300000-0000-7000-8000-0000000000e' || n)::uuid, 'seller', ('56300000-0000-7000-8000-00000000000' || n)::uuid,
       'ae630000-0000-7000-8000-000000000001', 'active', '0a630000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;
-- e3 is staff of BOTH S1 and S2 (the multi-seller case, C-68): current_seller_ids() array_aggs both.
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by)
select ('5f630000-0000-7000-8000-00000000001' || n)::uuid, 'c6300000-0000-7000-8000-0000000000e3', 'seller', ('56300000-0000-7000-8000-00000000000' || n)::uuid,
       'ae630000-0000-7000-8000-000000000001', 'active', '0a630000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-earn-1', 'cod', 'ad630000-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6300000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-earn-2', 'cod', 'ad630000-0000-7000-8000-000000000002');
select set_config('request.jwt.claims', '{"sub":"c6300000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-earn-3', 'cod', 'ad630000-0000-7000-8000-000000000003');
select set_config('request.jwt.claims', '{"sub":"c6300000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'p4', api.place_order('k-earn-4', 'cod', 'ad630000-0000-7000-8000-000000000004');
select set_config('request.jwt.claims', '{"sub":"c6300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p1')) is not null as c1;
select set_config('request.jwt.claims', '{"sub":"c6300000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p2')) is not null as c2;
select set_config('request.jwt.claims', '{"sub":"c6300000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p3')) is not null as c3;
select set_config('request.jwt.claims', '{"sub":"c6300000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p4')) is not null as c4;
reset role;
-- order 2 is delivered and order 3 cancelled (delivery and cancellation flows are separate features, so the status is set here)
update oms.shipment set status = 'delivered' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p2');
update oms.shipment set status = 'cancelled' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p3');
-- the expected figures are read as the migrating role (the seller role cannot read oms or ledger tables)
insert into kv select 'commission_p2', sum((i.line_total_paise * i.commission_rate_bps::bigint) / 10000)::bigint from oms.order_item i
 where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p2') and i.seller_id = '56300000-0000-7000-8000-000000000001';
insert into kv select 'receivable_pending', coalesce(sum(b.pending_paise), 0) from ledger.account a join ledger.account_balance b on b.account_id = a.id
 where a.code = 'seller_receivable' and a.owner_type = 'seller' and a.owner_id = '56300000-0000-7000-8000-000000000001';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6300000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select is(api.seller_earnings() ->> 'seller_id', '56300000-0000-7000-8000-000000000001', 'the caller''s own seller');
select is(jsonb_array_length(api.seller_earnings() -> 'items'), 3, 'three shipments listed for S1 (the other seller''s is not)');
select ok(api.seller_earnings()::text !~ 'Earn Two|56300000-0000-7000-8000-000000000002', 'nothing of S2 appears');
select is((api.seller_earnings() -> 'totals' -> 'in_progress' ->> 'shipments')::int, 1, 'one shipment in progress');
select is((api.seller_earnings() -> 'totals' -> 'delivered' ->> 'shipments')::int, 1, 'one delivered');
select is((api.seller_earnings() -> 'totals' ->> 'not_counted')::int, 1, 'the cancelled one is left out and counted');
select is((api.seller_earnings() -> 'totals' -> 'in_progress' ->> 'sales_paise')::int, 40000, 'in progress sales: 1 x 400');
select is((api.seller_earnings() -> 'totals' -> 'delivered' ->> 'sales_paise')::int, 80000, 'delivered sales: 2 x 400');
select is((api.seller_earnings() -> 'totals' -> 'delivered' ->> 'net_paise')::bigint,
          (api.seller_earnings() -> 'totals' -> 'delivered' ->> 'sales_paise')::bigint - (api.seller_earnings() -> 'totals' -> 'delivered' ->> 'commission_paise')::bigint,
          'net = sales - commission estimate');
select is((api.seller_earnings() -> 'totals' -> 'delivered' ->> 'commission_paise')::bigint,
          (select v from kv where k = 'commission_p2'),
          'the commission estimate is the 0035 placeholder: floor(line total x bps / 10000)');
select is((select x ->> 'counted' from jsonb_array_elements(api.seller_earnings() -> 'items') x where x ->> 'status' = 'cancelled'), 'false', 'a cancelled shipment is listed but not counted');
select ok(api.seller_earnings() -> 'balances' ? 'seller_receivable', 'the receivable account is in the balances');
select is((api.seller_earnings() -> 'balances' -> 'seller_receivable' ->> 'pending_paise')::bigint,
          (select v from kv where k = 'receivable_pending'),
          'balances come straight from the ledger');
select ok(api.seller_earnings()::text !~ '(customer|phone|address|Main Road)', 'no customer data in the payload');

-- paging
select set_config('t.p1', api.seller_earnings(2)::text, true);
select is(jsonb_array_length(current_setting('t.p1')::jsonb -> 'items'), 2, 'page of 2');
select isnt(current_setting('t.p1')::jsonb -> 'next', 'null'::jsonb, 'a cursor');
select is(jsonb_array_length(api.seller_earnings(2, current_setting('t.p1')::jsonb -> 'next') -> 'items'), 1, 'the next page has the rest');
select is(api.seller_earnings(2, current_setting('t.p1')::jsonb -> 'next') -> 'next', 'null'::jsonb, 'and no further cursor');
select throws_ok($$select api.seller_earnings(0)$$, 'P0001', 'invalid_input', 'bad limit');
select throws_ok($$select api.seller_earnings(5, '{"id":"x"}')$$, 'P0001', 'invalid_input', 'bad cursor');

-- who sees what
select set_config('request.jwt.claims', '{"sub":"c6300000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select is(jsonb_array_length(api.seller_earnings() -> 'items'), 1, 'S2 sees only its own shipment');
select set_config('request.jwt.claims', '{"sub":"c6300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.seller_earnings()$$, 'P0001', 'not_found', 'a customer has no seller: not_found');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select api.seller_earnings()$$, 'P0001', 'not_authenticated', 'no user: not_authenticated');

-- multi-seller staff (C-68): e3 is staff of both S1 and S2.
select set_config('request.jwt.claims', '{"sub":"c6300000-0000-7000-8000-0000000000e3","role":"authenticated"}', true);
select throws_ok($$select api.seller_earnings()$$, 'P0001', 'seller_selection_required', 'no p_seller_id, more than one seller: seller_selection_required, not invalid_input');
select is(api.seller_earnings(25, null, '56300000-0000-7000-8000-000000000001') ->> 'seller_id', '56300000-0000-7000-8000-000000000001', 'p_seller_id disambiguates to S1');
select is(api.seller_earnings(25, null, '56300000-0000-7000-8000-000000000002') ->> 'seller_id', '56300000-0000-7000-8000-000000000002', 'p_seller_id disambiguates to S2');
select set_config('request.jwt.claims', '{"sub":"c6300000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select is(api.seller_earnings(25, null, '56300000-0000-7000-8000-000000000001') ->> 'seller_id', '56300000-0000-7000-8000-000000000001', 'a single-seller caller may also pass their own id');
select throws_ok($$select api.seller_earnings(25, null, '56300000-0000-7000-8000-000000000002')$$, 'P0001', 'invalid_input', 'p_seller_id not one of the caller''s own sellers: invalid_input');

select * from finish();
rollback;
