-- pgTAP: cart warnings before checkout (migration 0224, C-227): api.checkout_preview marks a line whose category is switched off
-- ('category_off', blocking, ok = false) and lists shops whose home delivery is paused (switches.self_delivery_paused_sellers).
-- Fixtures roll back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('5e227000-0000-7000-8000-000000000001', '0a227000-0000-7000-8000-000000000001', 'Warn Shop One', 'c227-shop-one', 'B', '29', 'approved', now(), '0a227000-0000-7000-8000-0000000000ff'),
       ('5e227000-0000-7000-8000-000000000002', '0a227000-0000-7000-8000-000000000002', 'Warn Shop Two', 'c227-shop-two', 'B', '29', 'approved', now(), '0a227000-0000-7000-8000-0000000000ff');
insert into catalog.category (id, slug, name, active) values
  ('ca227000-0000-7000-8000-000000000001', 'c227-on', 'C227 on', true),
  ('ca227000-0000-7000-8000-000000000002', 'c227-off', 'C227 off', true);
insert into catalog.product (id, seller_id, category_id, title, hsn_code) values
  ('d2270000-0000-7000-8000-000000000001', '5e227000-0000-7000-8000-000000000001', 'ca227000-0000-7000-8000-000000000001', 'Warn product on', '6109'),
  ('d2270000-0000-7000-8000-000000000002', '5e227000-0000-7000-8000-000000000002', 'ca227000-0000-7000-8000-000000000002', 'Warn product off', '6109');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise, active) values
  ('c2270000-0000-7000-8000-000000000001', 'd2270000-0000-7000-8000-000000000001', 'W1', 'ready', 100000, true),
  ('c2270000-0000-7000-8000-000000000002', 'd2270000-0000-7000-8000-000000000002', 'W2', 'ready', 100000, true);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e2270000-0000-7000-8000-000000000001', 'd2270000-0000-7000-8000-000000000001', '5e227000-0000-7000-8000-000000000001', 'c227-l1', 'live'),
  ('e2270000-0000-7000-8000-000000000002', 'd2270000-0000-7000-8000-000000000002', '5e227000-0000-7000-8000-000000000002', 'c227-l2', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('c2270000-0000-7000-8000-000000000001', 20000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c2270000-0000-7000-8000-000000000002', 30000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001');
select inventory.receive_stock('c2270000-0000-7000-8000-000000000001', 'f2270000-0000-7000-8000-0000000000f1', '5e227000-0000-7000-8000-000000000001', 10, '00000000-0000-7000-8000-000000000001');
select inventory.receive_stock('c2270000-0000-7000-8000-000000000002', 'f2270000-0000-7000-8000-0000000000f2', '5e227000-0000-7000-8000-000000000002', 10, '00000000-0000-7000-8000-000000000001');

-- the customer puts both lines in the cart while both categories are on
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2270000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select api.add_item('c2270000-0000-7000-8000-000000000001', 1);
select api.add_item('c2270000-0000-7000-8000-000000000002', 2);
select is((api.checkout_preview() ->> 'ok')::boolean, true, 'baseline: both categories on, cart is ok');
select is((select count(*)::int from jsonb_array_elements(api.checkout_preview() -> 'lines') l where l -> 'problems' @> '"category_off"'), 0, 'baseline: no line has category_off');
select is(api.checkout_preview() -> 'switches' -> 'self_delivery_paused_sellers', '[]'::jsonb, 'baseline: no shop has paused home delivery');
select ok((api.checkout_preview() -> 'switches') ?& array['checkout_open','cod_available','prepaid_open','prepaid_blocked_sellers','cod_blocked_sellers','self_delivery_paused_sellers'],
          'the switches object keeps every old key and adds self_delivery_paused_sellers');
reset role;

-- staff switch one category off and pause one shop's home delivery
update catalog.category set active = false where id = 'ca227000-0000-7000-8000-000000000002';
insert into platform.seller_switch (switch, seller_id, reason, created_by)
values ('self_delivery', '5e227000-0000-7000-8000-000000000001', 'test pause', '00000000-0000-7000-8000-000000000001');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2270000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is((api.checkout_preview() ->> 'ok')::boolean, false, 'a switched-off category makes the cart not ok');
select is((select count(*)::int from jsonb_array_elements(api.checkout_preview() -> 'lines') l where l -> 'problems' @> '"category_off"'), 1, 'exactly one line is marked category_off');
select is((select l ->> 'sku_id' from jsonb_array_elements(api.checkout_preview() -> 'lines') l where l -> 'problems' @> '"category_off"'),
          'c2270000-0000-7000-8000-000000000002', 'it is the line of the switched-off category');
select is((select (l ->> 'blocking')::boolean from jsonb_array_elements(api.checkout_preview() -> 'lines') l where l ->> 'sku_id' = 'c2270000-0000-7000-8000-000000000002'), true, 'that line is blocking');
select is((select (l ->> 'blocking')::boolean from jsonb_array_elements(api.checkout_preview() -> 'lines') l where l ->> 'sku_id' = 'c2270000-0000-7000-8000-000000000001'), false, 'the other line is untouched');
select is((select count(*)::int from jsonb_array_elements(api.checkout_preview() -> 'lines')), 2, 'both lines are still listed (the customer can remove it)');
select is((api.checkout_preview() -> 'switches' -> 'self_delivery_paused_sellers'),
          '[{"seller_id":"5e227000-0000-7000-8000-000000000001","seller_name":"Warn Shop One"}]'::jsonb, 'the paused shop is listed with id and name only');
select is((select string_agg(k, ',' order by k) from jsonb_object_keys((api.checkout_preview() -> 'switches' -> 'self_delivery_paused_sellers') -> 0) k), 'seller_id,seller_name', 'paused shop key set is pinned');
-- the line stays removable
select lives_ok($$select api.remove_item((select (l ->> 'item_id')::uuid from jsonb_array_elements(api.checkout_preview() -> 'lines') l where l -> 'problems' @> '"category_off"'))$$, 'the switched-off line can be removed');
select is((api.checkout_preview() ->> 'ok')::boolean, true, 'after removing it the cart is ok again');
reset role;
select set_config('request.jwt.claims', '', true);
set local role authenticated;
select throws_ok($$select api.checkout_preview()$$, 'P0001', 'forbidden', 'no subject: still forbidden');
reset role;
set local role anon;
select throws_ok($$select api.checkout_preview()$$, '42501', null, 'anon still cannot call checkout_preview');
reset role;
select * from finish();
rollback;
