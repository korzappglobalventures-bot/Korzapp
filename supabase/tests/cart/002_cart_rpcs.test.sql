-- pgTAP: customer cart RPCs (migration 0030): api.add_item, update_item_qty, remove_item, clear_cart, get_cart,
-- checkout_preview. docs/DBSCHEMA.md section 10; docs/05-system-design.md section 28 step 1; C-25 (GST placeholder).
--
-- CONCURRENCY NOTE: one pgTAP session is one connection, so true parallel add_item calls are not exercised here. What IS
-- proven: idempotent add (conditional upsert), cap at the per-line maximum, one active cart per user, isolation between
-- users, live-data revalidation in checkout_preview. Parallel behaviour belongs to the Testcontainers suite.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure and privileges ----------
select has_function('api'::name, f.n::name, f.a::name[], 'api.' || f.n || ' exists')
  from (values ('add_item', array['uuid','integer','jsonb']), ('update_item_qty', array['uuid','integer']),
               ('remove_item', array['uuid']), ('clear_cart', array[]::text[]), ('get_cart', array[]::text[]),
               ('checkout_preview', array['uuid'])) f(n, a);

select is(pg_get_userbyid(p.proowner)::text, 'postgres', 'api.' || p.proname || ' is owned by the migrating role')
  from pg_proc p where p.pronamespace = 'api'::regnamespace
   and p.proname in ('add_item','update_item_qty','remove_item','clear_cart','get_cart','checkout_preview');
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false),
          'api.' || p.proname || ' is SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace
   and p.proname in ('add_item','update_item_qty','remove_item','clear_cart','get_cart','checkout_preview');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(rname, expected)
 cross join (values ('api.add_item(uuid, int, jsonb)'), ('api.update_item_qty(uuid, int)'), ('api.remove_item(uuid)'),
                    ('api.clear_cart()'), ('api.get_cart()'), ('api.checkout_preview(uuid)')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'api'::regnamespace and a.grantee = 0
              and p.proname in ('add_item','update_item_qty','remove_item','clear_cart','get_cart','checkout_preview')),
          0, 'no cart RPC is executable by PUBLIC');

-- ---------- fixtures (as the migrating role; rolled back) ----------
-- sellers: S1, S2 approved (segment B needs no GSTIN)
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('5e300000-0000-7000-8000-000000000001', '0a300000-0000-7000-8000-000000000001', 'Shop One', 'c30-shop-one', 'B', '29', 'approved', now(), '0a300000-0000-7000-8000-0000000000ff'),
       ('5e300000-0000-7000-8000-000000000002', '0a300000-0000-7000-8000-000000000002', 'Shop Two', 'c30-shop-two', 'B', '29', 'approved', now(), '0a300000-0000-7000-8000-0000000000ff');
insert into catalog.category (id, slug, name) values ('ca300000-0000-7000-8000-000000000001', 'c30-category', 'C30 category');
-- products: P1 (S1: K1, K6), P2 (S1: K2, K7 inactive), P3 (S2: K3, K8 made-to-order), P4 (S1: K4, listing paused)
insert into catalog.product (id, seller_id, category_id, title, hsn_code) values
  ('d3000000-0000-7000-8000-000000000001', '5e300000-0000-7000-8000-000000000001', 'ca300000-0000-7000-8000-000000000001', 'Product one', '6109'),
  ('d3000000-0000-7000-8000-000000000002', '5e300000-0000-7000-8000-000000000001', 'ca300000-0000-7000-8000-000000000001', 'Product two', '6109'),
  ('d3000000-0000-7000-8000-000000000003', '5e300000-0000-7000-8000-000000000002', 'ca300000-0000-7000-8000-000000000001', 'Product three', '6109'),
  ('d3000000-0000-7000-8000-000000000004', '5e300000-0000-7000-8000-000000000001', 'ca300000-0000-7000-8000-000000000001', 'Product four', '6109');
insert into catalog.sku (id, product_id, seller_sku, stock_type, lead_time_days, mrp_paise, active) values
  ('c3000000-0000-7000-8000-000000000001', 'd3000000-0000-7000-8000-000000000001', 'K1', 'ready', null, 100000, true),
  ('c3000000-0000-7000-8000-000000000006', 'd3000000-0000-7000-8000-000000000001', 'K6', 'ready', null, 100000, true),
  ('c3000000-0000-7000-8000-000000000002', 'd3000000-0000-7000-8000-000000000002', 'K2', 'ready', null, 100000, true),
  ('c3000000-0000-7000-8000-000000000007', 'd3000000-0000-7000-8000-000000000002', 'K7', 'ready', null, 100000, false),
  ('c3000000-0000-7000-8000-000000000003', 'd3000000-0000-7000-8000-000000000003', 'K3', 'ready', null, 100000, true),
  ('c3000000-0000-7000-8000-000000000008', 'd3000000-0000-7000-8000-000000000003', 'K8', 'made_to_order', 5, 100000, true),
  ('c3000000-0000-7000-8000-000000000004', 'd3000000-0000-7000-8000-000000000004', 'K4', 'ready', null, 100000, true);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e3000000-0000-7000-8000-000000000001', 'd3000000-0000-7000-8000-000000000001', '5e300000-0000-7000-8000-000000000001', 'c30-l1', 'live'),
  ('e3000000-0000-7000-8000-000000000002', 'd3000000-0000-7000-8000-000000000002', '5e300000-0000-7000-8000-000000000001', 'c30-l2', 'live'),
  ('e3000000-0000-7000-8000-000000000003', 'd3000000-0000-7000-8000-000000000003', '5e300000-0000-7000-8000-000000000002', 'c30-l3', 'live'),
  ('e3000000-0000-7000-8000-000000000004', 'd3000000-0000-7000-8000-000000000004', '5e300000-0000-7000-8000-000000000001', 'c30-l4', 'paused');
-- prices (K6 deliberately has none)
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('c3000000-0000-7000-8000-000000000001', 49900, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3000000-0000-7000-8000-000000000002', 25000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3000000-0000-7000-8000-000000000003', 10000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3000000-0000-7000-8000-000000000004', 12000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3000000-0000-7000-8000-000000000007', 12000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3000000-0000-7000-8000-000000000008',  7000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001');
-- stock (K8 is made to order: no stock row on purpose)
select inventory.receive_stock('c3000000-0000-7000-8000-000000000001', 'f3000000-0000-7000-8000-0000000000f1', '5e300000-0000-7000-8000-000000000001', 10, '00000000-0000-7000-8000-000000000001');
select inventory.receive_stock('c3000000-0000-7000-8000-000000000002', 'f3000000-0000-7000-8000-0000000000f1', '5e300000-0000-7000-8000-000000000001', 2,  '00000000-0000-7000-8000-000000000001');
select inventory.receive_stock('c3000000-0000-7000-8000-000000000003', 'f3000000-0000-7000-8000-0000000000f2', '5e300000-0000-7000-8000-000000000002', 50, '00000000-0000-7000-8000-000000000001');
select inventory.receive_stock('c3000000-0000-7000-8000-000000000004', 'f3000000-0000-7000-8000-0000000000f1', '5e300000-0000-7000-8000-000000000001', 5,  '00000000-0000-7000-8000-000000000001');
select inventory.receive_stock('c3000000-0000-7000-8000-000000000006', 'f3000000-0000-7000-8000-0000000000f1', '5e300000-0000-7000-8000-000000000001', 5,  '00000000-0000-7000-8000-000000000001');
select inventory.receive_stock('c3000000-0000-7000-8000-000000000007', 'f3000000-0000-7000-8000-0000000000f1', '5e300000-0000-7000-8000-000000000001', 5,  '00000000-0000-7000-8000-000000000001');

-- ---------- unauthenticated / no subject ----------
set local role anon;
select throws_ok($$select api.get_cart()$$, '42501', null, 'anon cannot call get_cart');
select throws_ok($$select api.add_item('c3000000-0000-7000-8000-000000000001', 1)$$, '42501', null, 'anon cannot call add_item');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.add_item('c3000000-0000-7000-8000-000000000001', 1)$$, 'P0001', 'forbidden', 'add_item without a subject is forbidden');
select throws_ok($$select api.update_item_qty(gen_random_uuid(), 1)$$, 'P0001', 'forbidden', 'update_item_qty without a subject is forbidden');
select throws_ok($$select api.remove_item(gen_random_uuid())$$, 'P0001', 'forbidden', 'remove_item without a subject is forbidden');
select throws_ok($$select api.clear_cart()$$, 'P0001', 'forbidden', 'clear_cart without a subject is forbidden');
select throws_ok($$select api.get_cart()$$, 'P0001', 'forbidden', 'get_cart without a subject is forbidden');
select throws_ok($$select api.checkout_preview()$$, 'P0001', 'forbidden', 'checkout_preview without a subject is forbidden');
reset role;

-- ---------- user U1: add_item validation ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b3000000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);

select throws_ok($$select api.add_item(null, 1)$$, 'P0001', 'invalid_input', 'null sku is invalid_input');
select throws_ok($$select api.add_item('c3000000-0000-7000-8000-000000000001', 0)$$, 'P0001', 'invalid_input', 'qty 0 is invalid_input');
select throws_ok($$select api.add_item('c3000000-0000-7000-8000-000000000001', null)$$, 'P0001', 'invalid_input', 'null qty is invalid_input');
select throws_ok($$select api.add_item('c3000000-0000-7000-8000-000000000001', 21)$$, 'P0001', 'qty_limit', 'qty above the line maximum is qty_limit');
select throws_ok($$select api.add_item('c3000000-0000-7000-8000-0000000000aa', 1)$$, 'P0001', 'not_found', 'unknown sku is not_found');
select throws_ok($$select api.add_item('c3000000-0000-7000-8000-000000000004', 1)$$, 'P0001', 'unavailable', 'a sku whose listing is paused is unavailable');
select throws_ok($$select api.add_item('c3000000-0000-7000-8000-000000000006', 1)$$, 'P0001', 'unavailable', 'a sku with no effective price is unavailable');
select throws_ok($$select api.add_item('c3000000-0000-7000-8000-000000000007', 1)$$, 'P0001', 'unavailable', 'an inactive sku is unavailable');
reset role;
select is((select count(*)::int from cart.cart where user_id = 'b3000000-0000-7000-8000-0000000000a1'), 0,
          'rejected adds do not create a cart');

-- ---------- add_item: create, idempotent, cap ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b3000000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is((select api.add_item('c3000000-0000-7000-8000-000000000001', 2)->>'qty'), '2', 'first add creates the line with qty 2');
select is((select api.add_item('c3000000-0000-7000-8000-000000000001', 3)->>'qty'), '5', 'adding the same sku again raises the qty (no duplicate error)');
select lives_ok($$select api.add_item('c3000000-0000-7000-8000-000000000002', 3)$$, 'second sku (K2, qty 3 > stock 2) can still be carted');
select lives_ok($$select api.add_item('c3000000-0000-7000-8000-000000000003', 1)$$, 'sku of a second seller can be carted (multi-seller cart)');
select lives_ok($$select api.add_item('c3000000-0000-7000-8000-000000000008', 1)$$, 'made-to-order sku can be carted');
reset role;
select is((select count(*)::int from cart.cart where user_id = 'b3000000-0000-7000-8000-0000000000a1' and status = 'active'), 1,
          'exactly one active cart for U1');
select is((select count(*)::int from cart.cart_item ci join cart.cart c on c.id = ci.cart_id
            where c.user_id = 'b3000000-0000-7000-8000-0000000000a1'), 4, 'four distinct lines (no duplicates)');
select is((select ci.added_price_paise from cart.cart_item ci join cart.cart c on c.id = ci.cart_id
            where c.user_id = 'b3000000-0000-7000-8000-0000000000a1' and ci.sku_id = 'c3000000-0000-7000-8000-000000000001'),
          49900::bigint, 'added_price_paise snapshots the live price at first add');
select is((select ci.seller_id from cart.cart_item ci join cart.cart c on c.id = ci.cart_id
            where c.user_id = 'b3000000-0000-7000-8000-0000000000a1' and ci.sku_id = 'c3000000-0000-7000-8000-000000000003'),
          '5e300000-0000-7000-8000-000000000002'::uuid, 'seller_id is taken from the catalog, not from the caller');
select set_config('test.k1', (select ci.id::text from cart.cart_item ci join cart.cart c on c.id = ci.cart_id
                               where c.user_id = 'b3000000-0000-7000-8000-0000000000a1' and ci.sku_id = 'c3000000-0000-7000-8000-000000000001'), true);
select set_config('test.k2', (select ci.id::text from cart.cart_item ci join cart.cart c on c.id = ci.cart_id
                               where c.user_id = 'b3000000-0000-7000-8000-0000000000a1' and ci.sku_id = 'c3000000-0000-7000-8000-000000000002'), true);

-- ---------- get_cart ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b3000000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is((select jsonb_array_length(api.get_cart()->'items')), 4, 'get_cart returns the four lines');
select is((select i->>'qty' from jsonb_array_elements(api.get_cart()->'items') i where i->>'sku_id' = 'c3000000-0000-7000-8000-000000000001'),
          '5', 'get_cart shows the merged qty');
select is((select i->>'current_price_paise' from jsonb_array_elements(api.get_cart()->'items') i where i->>'sku_id' = 'c3000000-0000-7000-8000-000000000001'),
          '49900', 'get_cart shows the live price');
select is((select (i->>'price_changed')::boolean from jsonb_array_elements(api.get_cart()->'items') i where i->>'sku_id' = 'c3000000-0000-7000-8000-000000000001'),
          false, 'price unchanged since added');
select is((select (i->>'available')::boolean from jsonb_array_elements(api.get_cart()->'items') i where i->>'sku_id' = 'c3000000-0000-7000-8000-000000000003'),
          true, 'a purchasable line is available');

-- ---------- checkout_preview: baseline ----------
-- K1 5 x 49900 = 249500 (S1); K2 3 > stock 2 -> out_of_stock, blocked; K3 1 x 10000 + K8 1 x 7000 = 17000 (S2, made to order: no stock check)
select is(api.checkout_preview()->>'tax_mode', 'placeholder_no_gst', 'preview carries tax_mode placeholder_no_gst');
select is(api.checkout_preview()->>'delivery_fee_paise', '0', 'preview carries delivery_fee_paise 0');
select is(api.checkout_preview()->'totals'->>'delivery_fee_paise', '0', 'totals carry delivery_fee_paise 0');
select is((select l->'problems' from jsonb_array_elements(api.checkout_preview()->'lines') l where l->>'sku_id' = 'c3000000-0000-7000-8000-000000000002'),
          '["out_of_stock"]'::jsonb, 'qty above available stock is flagged out_of_stock');
select is((select (l->>'available_qty') from jsonb_array_elements(api.checkout_preview()->'lines') l where l->>'sku_id' = 'c3000000-0000-7000-8000-000000000002'),
          '2', 'available_qty is on_hand - reserved');
select is((select l->'problems' from jsonb_array_elements(api.checkout_preview()->'lines') l where l->>'sku_id' = 'c3000000-0000-7000-8000-000000000008'),
          '[]'::jsonb, 'made-to-order line has no stock check');
select is(api.checkout_preview()->>'ok', 'false', 'a blocking line makes ok false');
select is(api.checkout_preview()->'totals'->>'subtotal_paise', '266500', 'totals exclude the blocked line');
select is(api.checkout_preview()->'totals'->>'total_paise', '266500', 'total = subtotal + 0 delivery (no GST)');
select is((select s->>'subtotal_paise' from jsonb_array_elements(api.checkout_preview()->'sellers') s where s->>'seller_id' = '5e300000-0000-7000-8000-000000000001'),
          '249500', 'seller group S1 subtotal');
select is((select s->>'subtotal_paise' from jsonb_array_elements(api.checkout_preview()->'sellers') s where s->>'seller_id' = '5e300000-0000-7000-8000-000000000002'),
          '17000', 'seller group S2 subtotal');
select is((select s->>'total_paise' from jsonb_array_elements(api.checkout_preview()->'sellers') s where s->>'seller_id' = '5e300000-0000-7000-8000-000000000002'),
          '17000', 'seller group total = subtotal + 0 delivery');
select is((select jsonb_array_length(api.checkout_preview()->'sellers')), 2, 'two seller groups');

-- ---------- update_item_qty ----------
select throws_ok($$select api.update_item_qty(current_setting('test.k2')::uuid, 0)$$, 'P0001', 'invalid_input', 'update to qty 0 is invalid_input');
select throws_ok($$select api.update_item_qty(current_setting('test.k2')::uuid, 21)$$, 'P0001', 'qty_limit', 'update above the maximum is qty_limit');
select throws_ok($$select api.update_item_qty(null, 1)$$, 'P0001', 'invalid_input', 'update with a null item id is invalid_input');
select throws_ok($$select api.update_item_qty(gen_random_uuid(), 1)$$, 'P0001', 'not_found', 'update of an unknown item is not_found');
select is((select api.update_item_qty(current_setting('test.k2')::uuid, 2)->>'qty'), '2', 'update_item_qty sets the qty');
-- now K2 2 <= stock 2: everything purchasable
select is(api.checkout_preview()->>'ok', 'true', 'ok becomes true when no line is blocked');
select is(api.checkout_preview()->'totals'->>'subtotal_paise', '316500', 'totals include K2 (2 x 25000)');
reset role;

-- ---------- live data is revalidated: stock reserved elsewhere ----------
update inventory.stock set reserved = 1 where sku_id = 'c3000000-0000-7000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b3000000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is((select l->'problems' from jsonb_array_elements(api.checkout_preview()->'lines') l where l->>'sku_id' = 'c3000000-0000-7000-8000-000000000002'),
          '["out_of_stock"]'::jsonb, 'reserved stock reduces availability');
select is(api.checkout_preview()->>'ok', 'false', 'ok is false again');
reset role;
update inventory.stock set reserved = 0 where sku_id = 'c3000000-0000-7000-8000-000000000002';

-- ---------- live data is revalidated: price change (never billed from added_price_paise) ----------
update pricing.price set selling_paise = 55000 where sku_id = 'c3000000-0000-7000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b3000000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is((select l->'problems' from jsonb_array_elements(api.checkout_preview()->'lines') l where l->>'sku_id' = 'c3000000-0000-7000-8000-000000000001'),
          '["price_changed"]'::jsonb, 'a changed price is flagged price_changed (informational)');
select is((select l->>'unit_price_paise' from jsonb_array_elements(api.checkout_preview()->'lines') l where l->>'sku_id' = 'c3000000-0000-7000-8000-000000000001'),
          '55000', 'the line is priced at the LIVE price');
select is((select l->>'added_price_paise' from jsonb_array_elements(api.checkout_preview()->'lines') l where l->>'sku_id' = 'c3000000-0000-7000-8000-000000000001'),
          '49900', 'added_price_paise is reported for display only');
select is(api.checkout_preview()->'totals'->>'subtotal_paise', '342000', 'totals use live prices: 5x55000 + 2x25000 + 17000');
select is(api.checkout_preview()->>'ok', 'true', 'price_changed alone does not block');
select is((select (i->>'price_changed')::boolean from jsonb_array_elements(api.get_cart()->'items') i where i->>'sku_id' = 'c3000000-0000-7000-8000-000000000001'),
          true, 'get_cart also flags the price change');
reset role;

-- ---------- live data is revalidated: seller suspended, sku deactivated ----------
update parties.seller set status = 'suspended' where id = '5e300000-0000-7000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b3000000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is((select l->'problems' from jsonb_array_elements(api.checkout_preview()->'lines') l where l->>'sku_id' = 'c3000000-0000-7000-8000-000000000003'),
          '["unavailable"]'::jsonb, 'a suspended seller makes its lines unavailable');
select is((select (i->>'available')::boolean from jsonb_array_elements(api.get_cart()->'items') i where i->>'sku_id' = 'c3000000-0000-7000-8000-000000000003'),
          false, 'get_cart marks it unavailable too');
select is(api.checkout_preview()->>'ok', 'false', 'ok false with unavailable lines');
select is(api.checkout_preview()->'totals'->>'subtotal_paise', '325000', 'unavailable lines are excluded from totals');
select is((select jsonb_array_length(api.checkout_preview()->'sellers')), 1, 'only the purchasable seller group remains');
reset role;
update parties.seller set status = 'approved' where id = '5e300000-0000-7000-8000-000000000002';
update catalog.listing set status = 'paused' where id = 'e3000000-0000-7000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b3000000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is((select l->'problems' from jsonb_array_elements(api.checkout_preview()->'lines') l where l->>'sku_id' = 'c3000000-0000-7000-8000-000000000001'),
          '["unavailable"]'::jsonb, 'a paused listing makes the line unavailable (no price_changed on top)');
reset role;
update catalog.listing set status = 'live' where id = 'e3000000-0000-7000-8000-000000000001';

-- ---------- isolation: U2 ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b3000000-0000-7000-8000-0000000000a2","role":"authenticated"}', true);
select is(api.get_cart()->>'cart_id', null, 'U2 has no cart yet');
select is((select jsonb_array_length(api.get_cart()->'items')), 0, 'U2 sees no lines');
select is(api.checkout_preview()->>'ok', 'false', 'empty cart preview is not ok');
select is(api.checkout_preview()->'problems', '["cart_empty"]'::jsonb, 'empty cart preview reports cart_empty (no exception)');
select is(api.checkout_preview()->'totals'->>'total_paise', '0', 'empty cart total is 0');
select throws_ok($$select api.update_item_qty(current_setting('test.k1')::uuid, 1)$$, 'P0001', 'not_found', 'U2 cannot update U1''s line');
select is(api.remove_item(current_setting('test.k1')::uuid), false, 'U2 cannot remove U1''s line (no-op)');
select is(api.clear_cart(), 0, 'U2 clear_cart on a missing cart is a no-op');
select is((select api.add_item('c3000000-0000-7000-8000-000000000001', 1)->>'qty'), '1', 'U2 gets their own cart and line');
select throws_ok($$select api.update_item_qty(current_setting('test.k1')::uuid, 9)$$, 'P0001', 'not_found', 'U2 still cannot update U1''s line with a cart of their own');
reset role;
select is((select qty from cart.cart_item where id = current_setting('test.k1')::uuid), 5, 'U1''s line is untouched');
select is((select count(*)::int from cart.cart where user_id = 'b3000000-0000-7000-8000-0000000000a2' and status = 'active'), 1,
          'U2 has exactly one active cart');

-- ---------- remove_item / clear_cart / re-add / cap ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b3000000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is(api.remove_item(current_setting('test.k2')::uuid), true, 'remove_item removes the line');
select is(api.remove_item(current_setting('test.k2')::uuid), false, 'remove_item replay is a harmless no-op');
select is((select jsonb_array_length(api.get_cart()->'items')), 3, 'three lines remain');
select is(api.clear_cart(), 3, 'clear_cart returns the number of lines removed');
select is(api.clear_cart(), 0, 'clear_cart replay removes nothing');
select is((select jsonb_array_length(api.get_cart()->'items')), 0, 'cart is empty after clear');
select isnt(api.get_cart()->>'cart_id', null, 'the cart row itself survives clear_cart');
select is(api.checkout_preview()->'problems', '["cart_empty"]'::jsonb, 'cleared cart previews as empty');
select is((select api.add_item('c3000000-0000-7000-8000-000000000001', 20)->>'qty'), '20', 'a full-size line can be added');
select is((select api.add_item('c3000000-0000-7000-8000-000000000001', 5)->>'qty'), '20', 'adding past the maximum caps at 20 without error');
select is((select api.update_item_qty((select (i->>'item_id')::uuid from jsonb_array_elements(api.get_cart()->'items') i limit 1), 7)->>'qty'),
          '7', 'update_item_qty can lower the qty');
reset role;
select is((select count(*)::int from cart.cart where user_id = 'b3000000-0000-7000-8000-0000000000a1' and status = 'active'), 1,
          'U1 still has exactly one active cart after clear and re-add');
select cmp_ok((select version from cart.cart where user_id = 'b3000000-0000-7000-8000-0000000000a1' and status = 'active'), '>', 1,
              'cart.version is bumped by writes');

-- ---------- clients still cannot write the cart tables ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b3000000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$update cart.cart_item set qty = 20$$, '42501', null, 'authenticated cannot write cart_item directly');
reset role;

select * from finish();
rollback;
