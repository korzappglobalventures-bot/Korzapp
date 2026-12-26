-- pgTAP: made-to-order ready-by date and daily capacity (migration 0230, DBSCHEMA C-233). Rolled back. Ids prefixed 23.
-- S1 owner o1 (approved), S2 owner o2. P1 published made-to-order (lead 3 and 5 days), P2 published ready stock, P3 draft made-to-order, P4 S2's.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated, anon;

select has_table('catalog', 'product_capacity', 'the table exists');
select has_function('api', 'seller_set_product_capacity', array['uuid', 'integer', 'text'], 'set exists');
select has_function('api', 'seller_get_product_capacity', array['uuid'], 'get exists');
select has_function('api', 'product_ready_by', array['uuid'], 'ready-by exists');
select is(has_function_privilege('anon', 'api.seller_set_product_capacity(uuid,int,text)', 'EXECUTE'), false, 'anon cannot set');
select is(has_function_privilege('anon', 'api.seller_get_product_capacity(uuid)', 'EXECUTE'), false, 'anon cannot read the seller view');
select is(has_function_privilege('anon', 'api.product_ready_by(uuid)', 'EXECUTE'), true, 'anon can read ready-by');
select is(has_function_privilege('authenticated', 'oms.tg_order_item_capacity()', 'EXECUTE'), false, 'the trigger function is not callable');
select is((select relrowsecurity from pg_class where oid = 'catalog.product_capacity'::regclass), true, 'RLS is on');
select is((select count(*)::int from catalog.product_capacity), 0, 'nothing is seeded');

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('52300000-0000-7000-8000-000000000001', '0a230000-0000-7000-8000-0000000000a1', 'Cap 1', 'Cap 1 Pvt Ltd', 'cap-s1', 'A', '08AAAAA2301A1Z5', '08', 'approved', 'enabled', now(), '0a230000-0000-7000-8000-0000000000a9'),
  ('52300000-0000-7000-8000-000000000002', '0a230000-0000-7000-8000-0000000000a2', 'Cap 2', 'Cap 2 Pvt Ltd', 'cap-s2', 'A', '08AAAAA2302A1Z5', '08', 'approved', 'enabled', now(), '0a230000-0000-7000-8000-0000000000a9');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a230000-0000-7000-8000-0000000000a1', '52300000-0000-7000-8000-000000000001'), ('0a230000-0000-7000-8000-0000000000a2', '52300000-0000-7000-8000-000000000002')) u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into catalog.category (id, slug, name, path) values ('72300000-0000-7000-8000-000000000001', 'cap-cat', 'Cap Category', 'cap-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d2300000-0000-7000-8000-000000000001', '52300000-0000-7000-8000-000000000001', '72300000-0000-7000-8000-000000000001', 'Made to order', '6913', 'published'),
  ('d2300000-0000-7000-8000-000000000002', '52300000-0000-7000-8000-000000000001', '72300000-0000-7000-8000-000000000001', 'Ready stock', '6913', 'published'),
  ('d2300000-0000-7000-8000-000000000003', '52300000-0000-7000-8000-000000000001', '72300000-0000-7000-8000-000000000001', 'Draft mto', '6913', 'draft'),
  ('d2300000-0000-7000-8000-000000000004', '52300000-0000-7000-8000-000000000002', '72300000-0000-7000-8000-000000000001', 'Other seller', '6913', 'published');
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('c2300000-0000-7000-8000-00000000000' || n)::uuid, ('d2300000-0000-7000-8000-00000000000' || n)::uuid, s::uuid, 'cap-l' || n, st
  from (values (1, '52300000-0000-7000-8000-000000000001', 'live'), (2, '52300000-0000-7000-8000-000000000001', 'live'),
               (3, '52300000-0000-7000-8000-000000000001', 'draft'), (4, '52300000-0000-7000-8000-000000000002', 'live')) v(n, s, st);
insert into catalog.sku (id, product_id, seller_sku, stock_type, lead_time_days, mrp_paise) values
  ('e2300000-0000-7000-8000-000000000001', 'd2300000-0000-7000-8000-000000000001', 'A', 'made_to_order', 3, 10000),
  ('e2300000-0000-7000-8000-000000000011', 'd2300000-0000-7000-8000-000000000001', 'B', 'made_to_order', 5, 10000),
  ('e2300000-0000-7000-8000-000000000002', 'd2300000-0000-7000-8000-000000000002', 'A', 'ready', null, 10000),
  ('e2300000-0000-7000-8000-000000000003', 'd2300000-0000-7000-8000-000000000003', 'A', 'made_to_order', 2, 10000),
  ('e2300000-0000-7000-8000-000000000004', 'd2300000-0000-7000-8000-000000000004', 'A', 'made_to_order', 2, 10000);

-- ---------- ready-by (public) ----------
set local role anon;
insert into res select 'rb1', api.product_ready_by('d2300000-0000-7000-8000-000000000001');
insert into res select 'rb2', coalesce(api.product_ready_by('d2300000-0000-7000-8000-000000000002'), '"null"'::jsonb);
insert into res select 'rb3', coalesce(api.product_ready_by('d2300000-0000-7000-8000-000000000003'), '"null"'::jsonb);
reset role;
select is((select array_agg(k order by k) from res, jsonb_object_keys(r) k where tag = 'rb1'),
          array['capacity_full_today', 'lead_days_max', 'lead_days_min', 'ready_by_from', 'ready_by_to'], 'ready-by key set');
select is((select r ->> 'lead_days_min' from res where tag = 'rb1'), '3', 'earliest lead');
select is((select r ->> 'lead_days_max' from res where tag = 'rb1'), '5', 'latest lead');
select is((select (r ->> 'ready_by_from')::date from res where tag = 'rb1'), parties.ist_date(now()) + 3, 'ready-by from = IST today + 3');
select is((select (r ->> 'ready_by_to')::date from res where tag = 'rb1'), parties.ist_date(now()) + 5, 'ready-by to = IST today + 5');
select is((select r ->> 'capacity_full_today' from res where tag = 'rb1'), 'false', 'no cap, never full');
select is((select r from res where tag = 'rb2'), '"null"'::jsonb, 'ready stock: no ready-by');
select is((select r from res where tag = 'rb3'), '"null"'::jsonb, 'an unpublished product: no ready-by');

-- ---------- set / get ----------
set local role anon;
select throws_ok($$select api.seller_set_product_capacity('d2300000-0000-7000-8000-000000000001', 2, 'c1')$$, '42501', null, 'anon is refused');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a230000-0000-7000-8000-0000000000a2","role":"authenticated"}', true);
select throws_ok($$select api.seller_set_product_capacity('d2300000-0000-7000-8000-000000000001', 2, 'c1')$$, 'P0001', 'not_found', 'another seller: not_found');
select throws_ok($$select api.seller_get_product_capacity('d2300000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'another seller cannot read it');
select set_config('request.jwt.claims', '{"sub":"0a230000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select api.seller_set_product_capacity('d2300000-0000-7000-8000-000000000001', 0, 'c1')$$, 'P0001', 'invalid_input', 'zero is refused');
select throws_ok($$select api.seller_set_product_capacity('d2300000-0000-7000-8000-000000000001', 100001, 'c1')$$, 'P0001', 'invalid_input', 'too big is refused');
select throws_ok($$select api.seller_set_product_capacity('d2300000-0000-7000-8000-000000000001', 2, null)$$, 'P0001', 'invalid_input', 'a key is required');
insert into res select 'set', api.seller_set_product_capacity('d2300000-0000-7000-8000-000000000001', 3, 'c2');
insert into res select 'get', api.seller_get_product_capacity('d2300000-0000-7000-8000-000000000001');
reset role;
select is((select array_agg(k order by k) from res, jsonb_object_keys(r) k where tag = 'set'), array['daily_capacity', 'product_id'], 'set key set');
select is((select array_agg(k order by k) from res, jsonb_object_keys(r) k where tag = 'get'), array['daily_capacity', 'ordered_today', 'product_id'], 'get key set');
select is((select r ->> 'daily_capacity' from res where tag = 'get'), '3', 'the cap is stored');
select is((select r ->> 'ordered_today' from res where tag = 'get'), '0', 'nothing ordered yet');
select is((select count(*)::int from audit.audit_log where action = 'catalog.product.capacity' and target_id = 'd2300000-0000-7000-8000-000000000001'), 1, 'one audit row');

-- ---------- the checkout guard ----------
create function pg_temp.mk(n int, p_qty int, p_status text, p_sku text default 'e2300000-0000-7000-8000-000000000001', p_type text default 'made_to_order', p_placed timestamptz default now()) returns void language plpgsql as $$
declare v_o uuid := ('07230000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at, placed_at)
  values (v_o, 'CAP-T' || n, 'c7230000-0000-7000-8000-000000000001', p_status, 'prepaid', '08', '{"name":"Asha","pincode":"302002"}'::jsonb, 10000, 10000, '{}'::jsonb, 'place:cap-t' || n, now() + interval '1 hour', p_placed);
  insert into oms.order_item (id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, seller_legal_name, seller_tax_id, tax_segment, hsn, gst_rate_bps,
                              place_of_supply_state, mrp_paise, unit_price_paise, taxable_value_paise, line_total_paise, commission_rate_bps, commission_rate_id,
                              fee_config_version, stock_type, lead_time_days, return_policy, delivery_mode)
  values (('a7230000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, v_o, 1, '52300000-0000-7000-8000-000000000001',
          case p_sku when 'e2300000-0000-7000-8000-000000000002' then 'd2300000-0000-7000-8000-000000000002'::uuid else 'd2300000-0000-7000-8000-000000000001'::uuid end,
          p_sku::uuid, p_qty, '{"en":"Item","hi":"Item"}'::jsonb, 'Cap 1 Pvt Ltd', 'x', 'B', '6913', 0, '08', 10000, 10000, 10000, 10000, 100, 1, 'v1', p_type,
          case p_type when 'made_to_order' then 3 end, '{}'::jsonb, 'SELF');
end $$;
select lives_ok($$select pg_temp.mk(1, 2, 'confirmed')$$, '2 of 3 units: allowed');
select throws_ok($$select pg_temp.mk(2, 2, 'pending_payment')$$, 'P0001', 'capacity_exceeded', '2 more would make 4 of 3: refused');
select lives_ok($$select pg_temp.mk(3, 1, 'pending_payment')$$, 'the last unit: allowed');
select throws_ok($$select pg_temp.mk(4, 1, 'pending_payment')$$, 'P0001', 'capacity_exceeded', 'a fourth unit: refused');
select is(catalog.units_ordered_today('d2300000-0000-7000-8000-000000000001'), 3::bigint, 'three units counted');
select is(((select api.product_ready_by('d2300000-0000-7000-8000-000000000001') ->> 'capacity_full_today')), 'true', 'ready-by says today is full');
update oms."order" set status = 'cancelled' where id = '07230000-0000-7000-8000-000000000001';
select is(catalog.units_ordered_today('d2300000-0000-7000-8000-000000000001'), 1::bigint, 'a cancelled order frees its units');
select lives_ok($$select pg_temp.mk(5, 2, 'pending_payment')$$, 'after the cancel, 2 fit again');
update oms."order" set placed_at = now() - interval '2 days' where id = '07230000-0000-7000-8000-000000000005';
select is(catalog.units_ordered_today('d2300000-0000-7000-8000-000000000001'), 1::bigint, 'the cap is per IST day: an order of an earlier day does not count');
select lives_ok($$select pg_temp.mk(6, 2, 'confirmed')$$, 'so 2 more fit today');
select lives_ok($$select pg_temp.mk(7, 9, 'confirmed', 'e2300000-0000-7000-8000-000000000002', 'ready')$$, 'ready stock is never capped');

-- a product with no cap is never refused
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a230000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is(api.seller_set_product_capacity('d2300000-0000-7000-8000-000000000001', null, 'c3') ->> 'daily_capacity', null, 'clearing answers null');
reset role;
select is((select count(*)::int from catalog.product_capacity), 0, 'the row is gone');
select lives_ok($$select pg_temp.mk(8, 50, 'confirmed')$$, 'no cap: any quantity');

select * from finish();
rollback;
