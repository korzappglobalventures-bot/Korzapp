-- pgTAP: seller performance read (migration 0232, DBSCHEMA C-235): api.seller_performance. Rolled back. Ids prefixed 32 (hex).
-- S1 owner o1 (also holds nothing else), S2 owner o2, agent g1 is only a delivery agent at S1.
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

select has_function('api', 'seller_performance', array['integer', 'uuid'], 'it exists');
select is(has_function_privilege('anon', 'api.seller_performance(int,uuid)', 'EXECUTE'), false, 'anon cannot call it');
select is(has_function_privilege('authenticated', 'api.seller_performance(int,uuid)', 'EXECUTE'), true, 'authenticated can');

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('53200000-0000-7000-8000-000000000001', '0a320000-0000-7000-8000-0000000000a1', 'Perf 1', 'Perf 1 Pvt Ltd', 'perf-s1', 'A', '08AAAAA3201A1Z5', '08', 'approved', 'enabled', now(), '0a320000-0000-7000-8000-0000000000a9'),
  ('53200000-0000-7000-8000-000000000002', '0a320000-0000-7000-8000-0000000000a2', 'Perf 2', 'Perf 2 Pvt Ltd', 'perf-s2', 'A', '08AAAAA3202A1Z5', '08', 'approved', 'enabled', now(), '0a320000-0000-7000-8000-0000000000a9');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a320000-0000-7000-8000-0000000000a1', '53200000-0000-7000-8000-000000000001', 'seller_owner'),
               ('0a320000-0000-7000-8000-0000000000a2', '53200000-0000-7000-8000-000000000002', 'seller_owner'),
               ('0a320000-0000-7000-8000-0000000000b1', '53200000-0000-7000-8000-000000000001', 'seller_delivery_agent')) u(uid, sid, code)
  join identity.role r on r.code = u.code;
insert into catalog.category (id, slug, name, path) values ('73200000-0000-7000-8000-000000000001', 'perf-cat', 'Perf Category', 'perf-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d3200000-0000-7000-8000-000000000001', '53200000-0000-7000-8000-000000000001', '73200000-0000-7000-8000-000000000001', 'Perf pot', '6913', 'published');
insert into auth.users (id, email) values ('c3200000-0000-7000-8000-000000000001', 'pgt-0232@korza.internal');
insert into identity.user_profile (user_id, display_name) values ('c3200000-0000-7000-8000-000000000001', 'Zz0232')
  on conflict (user_id) do nothing;

-- n: shipment index; created offset in days; status; delivered offset (days ago) or null; promise offset (days ago) or null; seller
create function pg_temp.mk(n int, p_ago int, p_status text, p_deliv_ago numeric, p_promise_ago numeric, p_seller text default '53200000-0000-7000-8000-000000000001') returns void language plpgsql as $$
declare v_o uuid := ('07320000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid; v_s uuid := ('b5320000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
  values (v_o, 'PERF-T' || n, 'c3200000-0000-7000-8000-000000000001', 'confirmed', 'prepaid', '08', '{"name":"Asha"}'::jsonb, 10000, 10000, '{}'::jsonb, 'place:perf-t' || n, now() + interval '1 hour');
  insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, created_at, delivered_at, promise_at)
  values (v_s, v_o, p_seller::uuid, 'SELF', p_status, 'prepaid', now() - make_interval(days => p_ago),
          case when p_deliv_ago is not null then now() - make_interval(secs => (p_deliv_ago * 86400)::int) end,
          case when p_promise_ago is not null then now() - make_interval(secs => (p_promise_ago * 86400)::int) end);
  insert into oms.order_item (id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, seller_legal_name, seller_tax_id, tax_segment, hsn, gst_rate_bps,
                              place_of_supply_state, mrp_paise, unit_price_paise, taxable_value_paise, line_total_paise, commission_rate_bps, commission_rate_id,
                              fee_config_version, stock_type, return_policy, delivery_mode)
  values (('a5320000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, v_o, 1, p_seller::uuid, 'd3200000-0000-7000-8000-000000000001', gen_random_uuid(), 1,
          '{"en":"Item","hi":"Item"}'::jsonb, 'Perf', 'x', 'B', '6913', 0, '08', 10000, 10000, 10000, 10000, 100, 1, 'v1', 'ready', '{}'::jsonb, 'SELF');
end $$;
-- seller 1: in the last 7 days: 3 delivered (one with a promise it met, one with a promise it missed, one without), 1 cancelled, 1 pending_payment (not counted)
--           8 to 20 days ago: 2 delivered; 40 days ago: 1 delivered; seller 2: 1 delivered 1 day ago
select pg_temp.mk(1, 1, 'delivered', 0.5, 0.2), pg_temp.mk(2, 2, 'delivered', 1, 3), pg_temp.mk(3, 3, 'delivered', 1.5, null), pg_temp.mk(4, 4, 'cancelled', null, null),
       pg_temp.mk(5, 1, 'pending_payment', null, null), pg_temp.mk(6, 10, 'delivered', 9, null), pg_temp.mk(7, 20, 'picked_up_by_customer', 19, null),
       pg_temp.mk(8, 40, 'delivered', 39, null), pg_temp.mk(9, 1, 'delivered', 0.5, null, '53200000-0000-7000-8000-000000000002');
insert into returns.return_request (id, order_id, shipment_id, customer_id, seller_id, status, customer_choice, request_key, created_at) values
  ('e3200000-0000-7000-8000-000000000001', '07320000-0000-7000-8000-000000000001', 'b5320000-0000-7000-8000-000000000001', 'c3200000-0000-7000-8000-000000000001', '53200000-0000-7000-8000-000000000001', 'return_requested', 'pickup', 'perf-ret-key-1', now() - interval '1 day'),
  ('e3200000-0000-7000-8000-000000000002', '07320000-0000-7000-8000-000000000006', 'b5320000-0000-7000-8000-000000000006', 'c3200000-0000-7000-8000-000000000001', '53200000-0000-7000-8000-000000000001', 'refunded', 'pickup', 'perf-ret-key-2', now() - interval '10 days');
insert into reviews.review (id, order_item_id, product_id, seller_id, customer_id, rating, title, body, status, created_at) values
  ('f3200000-0000-7000-8000-000000000001', 'a5320000-0000-7000-8000-000000000001', 'd3200000-0000-7000-8000-000000000001', '53200000-0000-7000-8000-000000000001', 'c3200000-0000-7000-8000-000000000001', 5, 'a', 'b', 'published', now() - interval '1 day'),
  ('f3200000-0000-7000-8000-000000000002', 'a5320000-0000-7000-8000-000000000002', 'd3200000-0000-7000-8000-000000000001', '53200000-0000-7000-8000-000000000001', 'c3200000-0000-7000-8000-000000000001', 4, 'a', 'b', 'published', now() - interval '2 days'),
  ('f3200000-0000-7000-8000-000000000003', 'a5320000-0000-7000-8000-000000000003', 'd3200000-0000-7000-8000-000000000001', '53200000-0000-7000-8000-000000000001', 'c3200000-0000-7000-8000-000000000001', 1, 'a', 'b', 'pending', now() - interval '2 days'),
  ('f3200000-0000-7000-8000-000000000006', 'a5320000-0000-7000-8000-000000000006', 'd3200000-0000-7000-8000-000000000001', '53200000-0000-7000-8000-000000000001', 'c3200000-0000-7000-8000-000000000001', 3, 'a', 'b', 'published', now() - interval '10 days');

set local role anon;
select throws_ok($$select api.seller_performance(7, null)$$, '42501', null, 'anon is refused');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a320000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
insert into res select 'w7', api.seller_performance(7, null);
insert into res select 'w30', api.seller_performance(30, null);
insert into res select 'w90', api.seller_performance(90, null);
select throws_ok($$select api.seller_performance(14, null)$$, 'P0001', 'invalid_input', 'only 7, 30 and 90');
select throws_ok($$select api.seller_performance(null, null)$$, 'P0001', 'invalid_input', 'null window refused');
select throws_ok($$select api.seller_performance(7, '53200000-0000-7000-8000-000000000002')$$, 'P0001', 'invalid_input', 'another seller named: refused');
select set_config('request.jwt.claims', '{"sub":"0a320000-0000-7000-8000-0000000000a2","role":"authenticated"}', true);
insert into res select 's2', api.seller_performance(30, null);
select set_config('request.jwt.claims', '{"sub":"0a320000-0000-7000-8000-0000000000b1","role":"authenticated"}', true);
select throws_ok($$select api.seller_performance(7, null)$$, 'P0001', 'not_found', 'a delivery agent only: not_found');
select set_config('request.jwt.claims', '{"sub":"0a320000-0000-7000-8000-0000000000f1","role":"authenticated"}', true);
select throws_ok($$select api.seller_performance(7, null)$$, 'P0001', 'not_found', 'a stranger: not_found');
reset role;

select is((select array_agg(k order by k) from res, jsonb_object_keys(r) k where tag = 'w7'),
          array['cancelled', 'delivered', 'from_day', 'on_time', 'orders', 'returns', 'reviews', 'to_day', 'window_days'], 'key set');
select is((select array_agg(k order by k) from res, jsonb_object_keys(r -> 'on_time') k where tag = 'w7'), array['available', 'delivered_with_promise', 'on_time'], 'on_time key set');
select is((select array_agg(k order by k) from res, jsonb_object_keys(r -> 'reviews') k where tag = 'w7'), array['average', 'count'], 'reviews key set');
select is((select r ->> 'orders' from res where tag = 'w7'), '4', '7 days: 4 orders (pending payment is not counted)');
select is((select r ->> 'delivered' from res where tag = 'w7'), '3', '7 days: 3 delivered');
select is((select r ->> 'cancelled' from res where tag = 'w7'), '1', '7 days: 1 cancelled');
select is((select r ->> 'returns' from res where tag = 'w7'), '1', '7 days: 1 return request');
select is((select r #>> '{on_time,available}' from res where tag = 'w7'), 'true', 'on-time is available where promises exist');
select is((select r #>> '{on_time,delivered_with_promise}' from res where tag = 'w7'), '2', 'two delivered shipments carried a promise');
select is((select r #>> '{on_time,on_time}' from res where tag = 'w7'), '1', 'one of them was on time');
select is((select r #>> '{reviews,count}' from res where tag = 'w7'), '2', 'two published reviews in 7 days (the pending one is not counted)');
select is((select r #>> '{reviews,average}' from res where tag = 'w7'), '4.5', 'average 4.5');
select is((select r ->> 'orders' from res where tag = 'w30'), '6', '30 days: 6 orders');
select is((select r ->> 'returns' from res where tag = 'w30'), '2', '30 days: 2 returns');
select is((select r #>> '{reviews,average}' from res where tag = 'w30'), '4.0', '30 days: average (5+4+3)/3 = 4.0');
select is((select r ->> 'orders' from res where tag = 'w90'), '7', '90 days: 7 orders');
select is((select (r ->> 'to_day')::date from res where tag = 'w7'), parties.ist_date(now()), 'the window ends on the IST day');
select is((select (r ->> 'from_day')::date from res where tag = 'w7'), parties.ist_date(now()) - 6, 'and starts 6 days earlier');
select is((select r ->> 'orders' from res where tag = 's2'), '1', 'the other seller sees only their own');
select is((select r #>> '{on_time,available}' from res where tag = 's2'), 'false', 'no promise: on-time is not available');
select is((select r #>> '{on_time,on_time}' from res where tag = 's2'), null, 'and gives no number');
select is((select r #>> '{reviews,average}' from res where tag = 's2'), null, 'no reviews: no average');

select * from finish();
rollback;
