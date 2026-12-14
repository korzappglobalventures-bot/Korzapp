-- pgTAP: guest cart (migration 0054): api.guest_add_item, guest_update_item_qty, guest_remove_item, guest_cart_count,
-- guest_cart_preview, merge_guest_cart, cart.purge_guest_carts; checkout_preview refactor (cart.preview_for).
-- docs/DBSCHEMA.md section 10 and C-54, C-55, C-59; docs/03-PRD.md 4.1.
-- Everything runs in one rolled-back transaction. Counts are scoped to this file's fixture ids and tokens (the dev
-- database is shared). Tokens are fake low-entropy strings.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure and privileges ----------
select has_function('api'::name, f.n::name, f.a::name[], 'api.' || f.n || ' exists')
  from (values ('guest_add_item', array['text','uuid','integer','jsonb']), ('guest_update_item_qty', array['text','uuid','integer']),
               ('guest_remove_item', array['text','uuid']), ('guest_cart_count', array['text']),
               ('guest_cart_preview', array['text']), ('merge_guest_cart', array['text'])) f(n, a);
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false),
          'api.' || p.proname || ' is SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace
   and p.proname in ('guest_add_item','guest_update_item_qty','guest_remove_item','guest_cart_count','guest_cart_preview','merge_guest_cart');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', true), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join (values ('api.guest_add_item(text, uuid, int, jsonb)'), ('api.guest_update_item_qty(text, uuid, int)'),
                    ('api.guest_remove_item(text, uuid)'), ('api.guest_cart_count(text)'),
                    ('api.guest_cart_preview(text)')) f(fn);
select is(has_function_privilege(r.rname, 'api.merge_guest_cart(text)', 'EXECUTE'), r.expected, r.rname || ' EXECUTE on merge_guest_cart')
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'api'::regnamespace and a.grantee = 0
              and p.proname in ('guest_add_item','guest_update_item_qty','guest_remove_item','guest_cart_count','guest_cart_preview','merge_guest_cart')),
          0, 'no guest cart RPC is executable by PUBLIC');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), false, r.rname || ' cannot execute ' || f.fn)
  from (values ('anon'), ('authenticated'), ('service_role')) r(rname)
 cross join (values ('cart.purge_guest_carts()'), ('cart.preview_for(uuid)'), ('cart.token_hash(text)'),
                    ('cart.config_int(text, int, int, int)')) f(fn);
select is((select count(*)::int from cron.job where jobname = 'purge-guest-carts' and schedule = '*/10 * * * *'), 1,
          'pg_cron job purge-guest-carts runs every 10 minutes (0058)');

-- ---------- fixtures ----------
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('5e530000-0000-7000-8000-000000000001', '0a530000-0000-7000-8000-000000000001', 'Guest Shop', 'c53-shop', 'B', '29', 'approved', now(), '0a530000-0000-7000-8000-0000000000ff');
insert into catalog.category (id, slug, name) values ('ca530000-0000-7000-8000-000000000001', 'c53-category', 'C53 category');
-- products P1..P7, one SKU each: K1 stock 10, K2 stock 2, K3 made to order, K4 inactive, K5 stock 0 (no stock), K6 paused listing, K7 stock 50
insert into catalog.product (id, seller_id, category_id, title, hsn_code)
select ('d5300000-0000-7000-8000-00000000000' || n)::uuid, '5e530000-0000-7000-8000-000000000001', 'ca530000-0000-7000-8000-000000000001', 'Guest product ' || n, '6109'
  from generate_series(1, 7) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, lead_time_days, mrp_paise, active)
select ('c5300000-0000-7000-8000-00000000000' || n)::uuid, ('d5300000-0000-7000-8000-00000000000' || n)::uuid, 'K' || n,
       case when n = 3 then 'made_to_order' else 'ready' end, case when n = 3 then 5 end, 100000, n <> 4
  from generate_series(1, 7) n;
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('e5300000-0000-7000-8000-00000000000' || n)::uuid, ('d5300000-0000-7000-8000-00000000000' || n)::uuid,
       '5e530000-0000-7000-8000-000000000001', 'c53-l' || n, case when n = 6 then 'paused' else 'live' end
  from generate_series(1, 7) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('c5300000-0000-7000-8000-00000000000' || n)::uuid, 10000 * n, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'
  from generate_series(1, 7) n;
select inventory.receive_stock('c5300000-0000-7000-8000-000000000001', 'f5300000-0000-7000-8000-0000000000f1', '5e530000-0000-7000-8000-000000000001', 10, '00000000-0000-7000-8000-000000000001');
select inventory.receive_stock('c5300000-0000-7000-8000-000000000002', 'f5300000-0000-7000-8000-0000000000f1', '5e530000-0000-7000-8000-000000000001', 2,  '00000000-0000-7000-8000-000000000001');
select inventory.receive_stock('c5300000-0000-7000-8000-000000000007', 'f5300000-0000-7000-8000-0000000000f1', '5e530000-0000-7000-8000-000000000001', 50, '00000000-0000-7000-8000-000000000001');

-- fake tokens: TA main guest, TB merged into nobody, TC line cap, TD rate limit, TE unknown
select set_config('t.ta', repeat('a1', 20), true), set_config('t.tb', repeat('b2', 20), true),
       set_config('t.tc', repeat('c3', 20), true), set_config('t.td', repeat('d4', 20), true),
       set_config('t.te', repeat('e5', 20), true);
-- temp table under set local role needs a grant
-- (no temp tables used: tokens are read with current_setting)

-- ---------- anon: no table access, validation ----------
set local role anon;
select throws_ok($$select count(*) from cart.cart$$, '42501', null, 'anon cannot read cart.cart');
select throws_ok($$select count(*) from cart.cart_item$$, '42501', null, 'anon cannot read cart.cart_item');
select throws_ok($$select api.guest_add_item('short', 'c5300000-0000-7000-8000-000000000001', 1)$$, 'P0001', 'invalid_input', 'a short token is invalid_input');
select throws_ok($$select api.guest_add_item(null, 'c5300000-0000-7000-8000-000000000001', 1)$$, 'P0001', 'invalid_input', 'a null token is invalid_input');
select throws_ok($$select api.guest_add_item(current_setting('t.ta') || ' !', 'c5300000-0000-7000-8000-000000000001', 1)$$, 'P0001', 'invalid_input', 'a token with illegal characters is invalid_input');
select throws_ok($$select api.guest_add_item(current_setting('t.ta'), null, 1)$$, 'P0001', 'invalid_input', 'null sku is invalid_input');
select throws_ok($$select api.guest_add_item(current_setting('t.ta'), 'c5300000-0000-7000-8000-000000000001', 0)$$, 'P0001', 'invalid_input', 'qty 0 is invalid_input');
select throws_ok($$select api.guest_add_item(current_setting('t.ta'), 'c5300000-0000-7000-8000-000000000001', 21)$$, 'P0001', 'qty_limit', 'qty above the line maximum is qty_limit');
select throws_ok($$select api.guest_add_item(current_setting('t.ta'), 'c5300000-0000-7000-8000-0000000000aa', 1)$$, 'P0001', 'not_found', 'unknown sku is not_found');
select throws_ok($$select api.guest_add_item(current_setting('t.ta'), 'c5300000-0000-7000-8000-000000000004', 1)$$, 'P0001', 'unavailable', 'an inactive sku is unavailable');
select throws_ok($$select api.guest_add_item(current_setting('t.ta'), 'c5300000-0000-7000-8000-000000000006', 1)$$, 'P0001', 'unavailable', 'a paused listing is unavailable');
reset role;
select is((select count(*)::int from cart.cart where guest_token_hash = encode(sha256(convert_to(current_setting('t.ta'), 'UTF8')), 'hex')), 0,
          'rejected adds create no guest cart');

-- ---------- guest add / idempotent add / count / preview ----------
set local role anon;
select is((select api.guest_add_item(current_setting('t.ta'), 'c5300000-0000-7000-8000-000000000001', 2)->>'qty'), '2', 'guest add creates the line');
select is((select api.guest_add_item(current_setting('t.ta'), 'c5300000-0000-7000-8000-000000000001', 3)->>'qty'), '5', 'adding the same sku raises the qty');
select lives_ok($$select api.guest_add_item(current_setting('t.ta'), 'c5300000-0000-7000-8000-000000000002', 3)$$, 'qty above stock can still be carted (checked at preview and merge)');
select lives_ok($$select api.guest_add_item(current_setting('t.ta'), 'c5300000-0000-7000-8000-000000000003', 1)$$, 'made-to-order sku can be carted');
select is((select api.guest_cart_count(current_setting('t.ta'))), 9, 'count is the number of units (5 + 3 + 1)');
select is((select api.guest_cart_count(current_setting('t.te'))), 0, 'an unknown token has an empty cart');
select is((select jsonb_array_length(api.guest_cart_preview(current_setting('t.ta'))->'lines')), 3, 'preview lists three lines');
select is((select api.guest_cart_preview(current_setting('t.ta'))->>'ok'), 'false', 'preview is not ok: K2 qty 3 exceeds stock 2');
select ok((select (l->'problems') ? 'out_of_stock' from jsonb_array_elements(api.guest_cart_preview(current_setting('t.ta'))->'lines') l
            where l->>'sku_id' = 'c5300000-0000-7000-8000-000000000002'), 'preview flags out_of_stock from live stock');
select is((select l->>'unit_price_paise' from jsonb_array_elements(api.guest_cart_preview(current_setting('t.ta'))->'lines') l
            where l->>'sku_id' = 'c5300000-0000-7000-8000-000000000001'), '10000', 'preview uses the live price');
select is((select api.guest_cart_preview(current_setting('t.te'))->'problems'), '["cart_empty"]'::jsonb, 'an empty guest cart previews cart_empty');
reset role;
select is((select count(*)::int from cart.cart where guest_token_hash = encode(sha256(convert_to(current_setting('t.ta'), 'UTF8')), 'hex') and user_id is null and status = 'active'), 1,
          'one active guest cart for token A');
select is((select count(*)::int from cart.cart where guest_token_hash = current_setting('t.ta')), 0, 'the raw token is never stored');
select set_config('t.k1', (select ci.id::text from cart.cart_item ci join cart.cart c on c.id = ci.cart_id
                            where c.guest_token_hash = encode(sha256(convert_to(current_setting('t.ta'), 'UTF8')), 'hex')
                              and ci.sku_id = 'c5300000-0000-7000-8000-000000000001'), true);

-- ---------- update / remove ----------
set local role anon;
select is((select api.guest_update_item_qty(current_setting('t.ta'), current_setting('t.k1')::uuid, 4)->>'qty'), '4', 'update sets the qty');
select throws_ok($$select api.guest_update_item_qty(current_setting('t.ta'), current_setting('t.k1')::uuid, 21)$$, 'P0001', 'qty_limit', 'update above the maximum is qty_limit');
select throws_ok($$select api.guest_update_item_qty(current_setting('t.tb'), current_setting('t.k1')::uuid, 2)$$, 'P0001', 'not_found', 'another token cannot update this line');
select is((select api.guest_remove_item(current_setting('t.tb'), current_setting('t.k1')::uuid)), false, 'another token cannot remove this line (false, no error)');
select is((select api.guest_cart_count(current_setting('t.ta'))), 8, 'the line is still there (4 + 3 + 1)');
select is((select api.guest_update_item_qty(current_setting('t.ta'), current_setting('t.k1')::uuid, 5)->>'qty'), '5', 'restore qty 5');
reset role;

-- ---------- merge: needs a signed-in user ----------
set local role anon;
select throws_ok($$select api.merge_guest_cart(current_setting('t.ta'))$$, '42501', null, 'anon cannot call merge_guest_cart');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.merge_guest_cart(current_setting('t.ta'))$$, 'P0001', 'forbidden', 'merge without a subject is forbidden');
reset role;

-- user U1 already has K1 x3 and K7 x15
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select api.add_item('c5300000-0000-7000-8000-000000000001', 3);
select api.add_item('c5300000-0000-7000-8000-000000000007', 15);
reset role;

-- more guest lines: K7 x10 (15 + 10 = 25 > 20), K5 (no stock), K3 already there; K4 turns inactive after carting
set local role anon;
select api.guest_add_item(current_setting('t.ta'), 'c5300000-0000-7000-8000-000000000007', 10);
select api.guest_add_item(current_setting('t.ta'), 'c5300000-0000-7000-8000-000000000005', 2);
reset role;
-- a SKU that was purchasable when carted and is not any more: insert the line as the migrating role, then deactivate it
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, added_price_paise)
select gen_random_uuid(), c.id, 'c5300000-0000-7000-8000-000000000004', '5e530000-0000-7000-8000-000000000001', 1, 40000
  from cart.cart c where c.guest_token_hash = encode(sha256(convert_to(current_setting('t.ta'), 'UTF8')), 'hex');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select set_config('t.m1', api.merge_guest_cart(current_setting('t.ta'))::text, true);
reset role;
select is((current_setting('t.m1')::jsonb->>'already_merged'), 'false', 'first merge reports already_merged false');
select is((select m->>'qty' from jsonb_array_elements(current_setting('t.m1')::jsonb->'merged') m where m->>'sku_id' = 'c5300000-0000-7000-8000-000000000001'),
          '8', 'same SKU: quantities add (3 + 5)');
select is((select m->>'added' from jsonb_array_elements(current_setting('t.m1')::jsonb->'merged') m where m->>'sku_id' = 'c5300000-0000-7000-8000-000000000001'),
          '5', 'merged line reports the quantity added');
select is((select m->>'qty' from jsonb_array_elements(current_setting('t.m1')::jsonb->'capped') m where m->>'sku_id' = 'c5300000-0000-7000-8000-000000000002'),
          '2', 'stock cap: K2 x3 becomes 2');
select is((select m->>'reason' from jsonb_array_elements(current_setting('t.m1')::jsonb->'capped') m where m->>'sku_id' = 'c5300000-0000-7000-8000-000000000002'),
          'stock', 'stock cap reason is stock');
select is((select m->>'qty' from jsonb_array_elements(current_setting('t.m1')::jsonb->'capped') m where m->>'sku_id' = 'c5300000-0000-7000-8000-000000000007'),
          '20', 'line cap: 15 + 10 becomes 20');
select is((select m->>'reason' from jsonb_array_elements(current_setting('t.m1')::jsonb->'capped') m where m->>'sku_id' = 'c5300000-0000-7000-8000-000000000007'),
          'line_limit', 'line cap reason is line_limit');
select ok(exists (select 1 from jsonb_array_elements(current_setting('t.m1')::jsonb->'merged') m where m->>'sku_id' = 'c5300000-0000-7000-8000-000000000003'),
          'a made-to-order line is merged without a stock check');
select is((select m->>'reason' from jsonb_array_elements(current_setting('t.m1')::jsonb->'dropped') m where m->>'sku_id' = 'c5300000-0000-7000-8000-000000000005'),
          'out_of_stock', 'a SKU with no stock and no existing line is dropped as out_of_stock');
update catalog.sku set active = false where id = 'c5300000-0000-7000-8000-000000000004';
-- (K4 was already inactive before the merge: it is dropped as unavailable)
select is((select m->>'reason' from jsonb_array_elements(current_setting('t.m1')::jsonb->'dropped') m where m->>'sku_id' = 'c5300000-0000-7000-8000-000000000004'),
          'unavailable', 'an unpurchasable line is dropped as unavailable');
select is((select count(*)::int from cart.cart_item ci join cart.cart c on c.id = ci.cart_id
            where c.user_id = 'b5300000-0000-7000-8000-0000000000a1' and c.status = 'active'), 4,
          'U1 cart now holds K1, K2, K3, K7 (K4 and K5 were dropped)');
select is((select ci.qty from cart.cart_item ci join cart.cart c on c.id = ci.cart_id
            where c.user_id = 'b5300000-0000-7000-8000-0000000000a1' and c.status = 'active' and ci.sku_id = 'c5300000-0000-7000-8000-000000000001'),
          8, 'U1 line K1 stored as 8');
select is((select count(*)::int from cart.cart_item ci join cart.cart c on c.id = ci.cart_id
            where c.guest_token_hash = encode(sha256(convert_to(current_setting('t.ta'), 'UTF8')), 'hex')), 0, 'the guest cart is emptied');
select is((select status from cart.cart where guest_token_hash = encode(sha256(convert_to(current_setting('t.ta'), 'UTF8')), 'hex')), 'merged', 'the guest cart is marked merged');
select is((select count(*)::int from cart.cart where user_id = 'b5300000-0000-7000-8000-0000000000a1' and status = 'active'), 1, 'U1 still has exactly one active cart');

-- idempotent: a second merge changes nothing and reports already_merged
select set_config('t.units1', (select sum(ci.qty)::text from cart.cart_item ci join cart.cart c on c.id = ci.cart_id
                                where c.user_id = 'b5300000-0000-7000-8000-0000000000a1' and c.status = 'active'), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select set_config('t.m2', api.merge_guest_cart(current_setting('t.ta'))::text, true);
select set_config('t.m3', api.merge_guest_cart(current_setting('t.te'))::text, true);
reset role;
select is((current_setting('t.m2')::jsonb->>'already_merged'), 'true', 'second merge reports already_merged');
select is(jsonb_array_length(current_setting('t.m2')::jsonb->'merged') + jsonb_array_length(current_setting('t.m2')::jsonb->'capped')
          + jsonb_array_length(current_setting('t.m2')::jsonb->'dropped'), 0, 'second merge reports nothing');
select is((select sum(ci.qty)::text from cart.cart_item ci join cart.cart c on c.id = ci.cart_id
            where c.user_id = 'b5300000-0000-7000-8000-0000000000a1' and c.status = 'active'), current_setting('t.units1'), 'second merge does not change the cart');
select is((current_setting('t.m3')::jsonb->>'already_merged'), 'false', 'an unknown token merges nothing (already_merged false)');

-- the cart of another user is untouched by the merge
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-0000000000a2","role":"authenticated"}', true);
select is((select jsonb_array_length(api.get_cart()->'items')), 0, 'another user has no lines');
select is((select jsonb_array_length(api.checkout_preview()->'lines')), 0, 'checkout_preview (refactored) works for an empty cart');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is((select jsonb_array_length(api.checkout_preview()->'lines')), 4, 'checkout_preview (refactored) lists the merged lines');
select is((select l->>'unit_price_paise' from jsonb_array_elements(api.checkout_preview()->'lines') l where l->>'sku_id' = 'c5300000-0000-7000-8000-000000000001'),
          '10000', 'checkout_preview still prices at the live price');
reset role;

-- a cookie that survived the merge: the same token starts a fresh guest cart on the same row
set local role anon;
select is((select api.guest_add_item(current_setting('t.ta'), 'c5300000-0000-7000-8000-000000000001', 1)->>'qty'), '1', 'the old token can start over after a merge');
reset role;
select is((select status from cart.cart where guest_token_hash = encode(sha256(convert_to(current_setting('t.ta'), 'UTF8')), 'hex')), 'active', 'the guest cart is active again');

-- ---------- max lines per guest cart (config) ----------
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('cart.guest_max_lines', 'global', '2'::jsonb, 'int', tstzrange('2026-01-01+00', null),
        '5ea10000-0000-7000-8000-0000000000c1', '5ea10000-0000-7000-8000-0000000000c2', 'pgTAP: line cap');
set local role anon;
select api.guest_add_item(current_setting('t.tc'), 'c5300000-0000-7000-8000-000000000001', 1);
select api.guest_add_item(current_setting('t.tc'), 'c5300000-0000-7000-8000-000000000002', 1);
select throws_ok($$select api.guest_add_item(current_setting('t.tc'), 'c5300000-0000-7000-8000-000000000003', 1)$$, 'P0001', 'cart_full', 'a third distinct line is cart_full');
select lives_ok($$select api.guest_add_item(current_setting('t.tc'), 'c5300000-0000-7000-8000-000000000001', 1)$$, 'adding to an existing line still works at the cap');
reset role;
delete from platform.config_value where key = 'cart.guest_max_lines';

-- ---------- rate limit on new guest carts (config) ----------
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
select 'cart.guest_create_per_minute', 'global', to_jsonb(count(*) + 1), 'int', tstzrange('2026-01-01+00', null),
       '5ea10000-0000-7000-8000-0000000000c1', '5ea10000-0000-7000-8000-0000000000c2', 'pgTAP: create cap'
  from cart.cart where user_id is null and created_at >= now() - interval '1 minute';
set local role anon;
select lives_ok($$select api.guest_add_item(current_setting('t.td'), 'c5300000-0000-7000-8000-000000000001', 1)$$, 'one more new guest cart fits in the minute');
select throws_ok($$select api.guest_add_item(repeat('f6', 20), 'c5300000-0000-7000-8000-000000000001', 1)$$, 'P0001', 'rate_limited', 'the next new guest cart is rate_limited');
select lives_ok($$select api.guest_add_item(current_setting('t.td'), 'c5300000-0000-7000-8000-000000000002', 1)$$, 'an existing guest cart is not affected by the cap');
reset role;
select is((select count(*)::int from cart.cart where guest_token_hash = encode(sha256(convert_to(repeat('f6', 20), 'UTF8')), 'hex')), 0, 'the rate-limited call created no cart');
delete from platform.config_value where key = 'cart.guest_create_per_minute';
-- an unapproved row is ignored (two-person rule): its cap of 1 would block TE if it counted
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('cart.guest_create_per_minute', 'global', '1'::jsonb, 'int', tstzrange('2026-01-01+00', null),
        '5ea10000-0000-7000-8000-0000000000c1', 'pgTAP: unapproved');
set local role anon;
select lives_ok($$select api.guest_add_item(current_setting('t.te'), 'c5300000-0000-7000-8000-000000000001', 1)$$, 'an unapproved config row is ignored');
reset role;
delete from platform.config_value where key = 'cart.guest_create_per_minute';

-- ---------- expiry ----------
insert into cart.cart (id, guest_token_hash, updated_at, created_at)
values ('ca5a0000-0000-7000-8000-000000000001', 'old-' || repeat('0', 40), now() - interval '8 days', now() - interval '9 days'),
       ('ca5a0000-0000-7000-8000-000000000002', 'fresh-' || repeat('0', 40), now() - interval '6 days', now() - interval '6 days');
insert into cart.cart (id, user_id, updated_at, created_at)
values ('ca5a0000-0000-7000-8000-000000000003', 'b5300000-0000-7000-8000-0000000000a9', now() - interval '60 days', now() - interval '60 days');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, added_price_paise)
values (gen_random_uuid(), 'ca5a0000-0000-7000-8000-000000000001', 'c5300000-0000-7000-8000-000000000001', '5e530000-0000-7000-8000-000000000001', 1, 10000);
select cmp_ok((select cart.purge_guest_carts()), '>=', 1, 'purge returns the number of guest carts removed');
select is((select count(*)::int from cart.cart where id = 'ca5a0000-0000-7000-8000-000000000001'), 0, 'a guest cart older than 7 days is purged');
select is((select count(*)::int from cart.cart_item where cart_id = 'ca5a0000-0000-7000-8000-000000000001'), 0, 'its lines go with it');
select is((select count(*)::int from cart.cart where id = 'ca5a0000-0000-7000-8000-000000000002'), 1, 'a guest cart touched 6 days ago stays');
select is((select count(*)::int from cart.cart where id = 'ca5a0000-0000-7000-8000-000000000003'), 1, 'a signed-in user cart is never purged here');
-- retention comes from config
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('cart.guest_retention_days', 'global', '5'::jsonb, 'int', tstzrange('2026-01-01+00', null),
        '5ea10000-0000-7000-8000-0000000000c1', '5ea10000-0000-7000-8000-0000000000c2', 'pgTAP: retention');
select cart.purge_guest_carts();
select is((select count(*)::int from cart.cart where id = 'ca5a0000-0000-7000-8000-000000000002'), 0, 'retention 5 days: the 6-day-old guest cart is purged');

-- ---------- bounded batches (0058): one call deletes at most 1000 carts, oldest first ----------
insert into cart.cart (id, guest_token_hash, updated_at, created_at)
select gen_random_uuid(), 'bulk-' || lpad(n::text, 6, '0') || repeat('0', 30),
       now() - interval '400 days' + make_interval(secs => n), now() - interval '401 days'
  from generate_series(1, 1100) n;
select is((select cart.purge_guest_carts()), 1000, 'a purge call deletes at most 1000 carts');
select is((select count(*)::int from cart.cart where guest_token_hash like 'bulk-%'), 100, 'the remaining 100 wait for the next run');
select cmp_ok((select cart.purge_guest_carts()), '>=', 100, 'the next call drains the rest');
select is((select count(*)::int from cart.cart where guest_token_hash like 'bulk-%'), 0, 'all bulk fixtures are gone');

select * from finish();
rollback;
