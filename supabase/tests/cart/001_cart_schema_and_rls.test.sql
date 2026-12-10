-- pgTAP: cart schema, constraints, ownership, privileges and RLS (migration 0012).
-- docs/DBSCHEMA.md section 10; RLS patterns section 4.7; test plan T6 (customer isolation).
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure ----------
select has_schema('cart', 'schema cart exists');
select has_table('cart', t, 'cart.' || t || ' exists') from unnest(array['cart','cart_item']) as t;

select ok(c.relrowsecurity, c.oid::regclass::text || ' has row level security enabled')
  from pg_class c where c.oid in ('cart.cart'::regclass, 'cart.cart_item'::regclass);

select is((select count(*)::int from pg_tables where schemaname = 'cart'), 2, 'cart has exactly two tables');

-- ownership
select is(pg_get_userbyid(n.nspowner)::text, 'r_cart', 'schema cart is owned by r_cart')
  from pg_namespace n where n.nspname = 'cart';
select is(pg_get_userbyid(c.relowner)::text, 'r_cart', c.oid::regclass::text || ' is owned by r_cart')
  from pg_class c where c.relnamespace = 'cart'::regnamespace and c.relkind = 'r';

-- no foreign key leaves the schema (docs/DBSCHEMA.md section 3.2)
select is((select count(*)::int from pg_constraint k
            where k.contype = 'f' and k.connamespace = 'cart'::regnamespace
              and k.confrelid::regclass::text not like 'cart.%'),
          0, 'no cross-schema foreign keys in cart');

-- indexes the spec and the checklist (section 24) require
select ok(exists (select 1 from pg_indexes where schemaname = 'cart' and indexname = 'cart_one_active_per_user'), 'one-active-cart index exists');
select ok(exists (select 1 from pg_indexes where schemaname = 'cart' and indexname = 'cart_abandon'), 'abandonment sweeper index exists');
select ok(exists (select 1 from pg_indexes where schemaname = 'cart' and indexname = 'cart_user'), 'RLS column user_id is indexed');
select ok(exists (select 1 from pg_indexes where schemaname = 'cart' and indexname = 'cart_item_cart'), 'cart_item.cart_id (FK) is indexed');
select ok(exists (select 1 from pg_indexes where schemaname = 'cart' and indexname = 'cart_item_sku'), 'cart_item.sku_id is indexed');
select ok(exists (select 1 from pg_indexes where schemaname = 'cart' and indexname = 'cart_item_line_uq'), 'line uniqueness index exists');
select col_is_unique('cart', 'cart', 'guest_token_hash', 'guest_token_hash is unique');

-- ---------- no client privileges ----------
select is(has_table_privilege(r.rname, t.tbl, p.priv), false, r.rname || ' has no ' || p.priv || ' on ' || t.tbl)
  from (values ('anon'), ('authenticated'), ('service_role')) r(rname)
 cross join (values ('cart.cart'), ('cart.cart_item')) t(tbl)
 cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) p(priv);
select is(has_schema_privilege(r.rname, 'cart', 'USAGE'), false, r.rname || ' has no USAGE on schema cart')
  from (values ('anon'), ('authenticated'), ('service_role')) r(rname);

-- policy catalogue: one owner-read policy on cart, none on cart_item
select policies_are('cart', 'cart', array['own_cart']::name[], 'cart has only the own_cart policy');
select policies_are('cart', 'cart_item', array[]::name[], 'cart_item has no client policy (deny-all)');

-- ---------- cart constraints ----------
select throws_ok(
  $$insert into cart.cart (id) values ('c0000000-0000-7000-8000-000000000001')$$,
  '23514', null, 'a cart needs a user_id or a guest_token_hash');
select throws_ok(
  $$insert into cart.cart (id, user_id, status) values ('c0000000-0000-7000-8000-000000000002', 'a0000000-0000-7000-8000-00000000000a', 'bogus')$$,
  '23514', null, 'cart status is restricted');
select throws_ok(
  $$insert into cart.cart (id, user_id, pincode) values ('c0000000-0000-7000-8000-000000000003', 'a0000000-0000-7000-8000-00000000000a', '012345')$$,
  '23514', null, 'pincode cannot start with 0');
select throws_ok(
  $$insert into cart.cart (id, user_id, pincode) values ('c0000000-0000-7000-8000-000000000004', 'a0000000-0000-7000-8000-00000000000a', '12345')$$,
  '23514', null, 'pincode must be 6 digits');
select throws_ok(
  $$insert into cart.cart (id, user_id, pincode) values ('c0000000-0000-7000-8000-000000000005', 'a0000000-0000-7000-8000-00000000000a', '56000a')$$,
  '23514', null, 'pincode must be numeric');

-- defaults and a valid row
insert into cart.cart (id, user_id, pincode) values ('c1000000-0000-7000-8000-00000000000a', 'a1000000-0000-7000-8000-00000000000a', '560001');
select is((select status from cart.cart where id = 'c1000000-0000-7000-8000-00000000000a'), 'active', 'a new cart defaults to active');
select is((select version from cart.cart where id = 'c1000000-0000-7000-8000-00000000000a'), 1, 'a new cart starts at version 1');

-- one active cart per user
select throws_ok(
  $$insert into cart.cart (id, user_id) values ('c1000000-0000-7000-8000-0000000000a2', 'a1000000-0000-7000-8000-00000000000a')$$,
  '23505', null, 'a second active cart for the same user is rejected');
select lives_ok(
  $$insert into cart.cart (id, user_id, status) values ('c1000000-0000-7000-8000-0000000000a3', 'a1000000-0000-7000-8000-00000000000a', 'converted'),
                                                      ('c1000000-0000-7000-8000-0000000000a4', 'a1000000-0000-7000-8000-00000000000a', 'converted'),
                                                      ('c1000000-0000-7000-8000-0000000000a5', 'a1000000-0000-7000-8000-00000000000a', 'merged')$$,
  'any number of non-active carts may coexist with the active one');
select lives_ok(
  $$insert into cart.cart (id, user_id) values ('c1000000-0000-7000-8000-00000000000b', 'b1000000-0000-7000-8000-00000000000b')$$,
  'a different user can have an active cart');

-- guest carts
select lives_ok(
  $$insert into cart.cart (id, guest_token_hash) values ('c1000000-0000-7000-8000-0000000000e1', 'hash-guest-1'),
                                                       ('c1000000-0000-7000-8000-0000000000e2', 'hash-guest-2')$$,
  'many active guest carts are allowed (they are outside the per-user index)');
select throws_ok(
  $$insert into cart.cart (id, guest_token_hash) values ('c1000000-0000-7000-8000-0000000000e3', 'hash-guest-1')$$,
  '23505', null, 'a guest token hash maps to one cart');

-- ---------- cart_item constraints ----------
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values ('d1000000-0000-7000-8000-0000000000d1', 'c1000000-0000-7000-8000-00000000000a',
        '51000000-0000-7000-8000-000000000001', '5e000000-0000-7000-8000-000000000001', 2, '{"a":1,"b":2}', 49900);
select is((select count(*)::int from cart.cart_item where cart_id = 'c1000000-0000-7000-8000-00000000000a'), 1, 'a valid line is accepted');

select throws_ok(
  $$insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, added_price_paise)
    values (gen_random_uuid(), 'c1000000-0000-7000-8000-00000000000a', gen_random_uuid(), gen_random_uuid(), 0, 100)$$,
  '23514', null, 'qty 0 is rejected');
select throws_ok(
  $$insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, added_price_paise)
    values (gen_random_uuid(), 'c1000000-0000-7000-8000-00000000000a', gen_random_uuid(), gen_random_uuid(), 21, 100)$$,
  '23514', null, 'qty above 20 is rejected');
select lives_ok(
  $$insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, added_price_paise)
    values (gen_random_uuid(), 'c1000000-0000-7000-8000-00000000000a', gen_random_uuid(), gen_random_uuid(), 20, 100),
           (gen_random_uuid(), 'c1000000-0000-7000-8000-00000000000a', gen_random_uuid(), gen_random_uuid(), 1, 1)$$,
  'the bounds qty 1 and qty 20 are accepted');
select throws_ok(
  $$insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, added_price_paise)
    values (gen_random_uuid(), 'c1000000-0000-7000-8000-00000000000a', gen_random_uuid(), gen_random_uuid(), 1, 0)$$,
  '23514', null, 'added_price_paise must be positive');
select throws_ok(
  $$insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, added_price_paise)
    values (gen_random_uuid(), 'c1000000-0000-7000-8000-00000000000a', gen_random_uuid(), gen_random_uuid(), 1, -5)$$,
  '23514', null, 'a negative added_price_paise is rejected');
select throws_ok(
  $$insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, added_price_paise)
    values (gen_random_uuid(), 'c9999999-0000-7000-8000-000000000999', gen_random_uuid(), gen_random_uuid(), 1, 100)$$,
  '23503', null, 'a line must belong to an existing cart');

-- same (cart, sku, customisation) is one line, regardless of jsonb key order
select throws_ok(
  $$insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
    values (gen_random_uuid(), 'c1000000-0000-7000-8000-00000000000a', '51000000-0000-7000-8000-000000000001',
            '5e000000-0000-7000-8000-000000000001', 1, '{"b":2,"a":1}', 49900)$$,
  '23505', null, 'the same sku with the same customisation is one line (key order is irrelevant)');
select lives_ok(
  $$insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
    values (gen_random_uuid(), 'c1000000-0000-7000-8000-00000000000a', '51000000-0000-7000-8000-000000000001',
            '5e000000-0000-7000-8000-000000000001', 1, '{"a":1,"b":3}', 49900)$$,
  'the same sku with a different customisation is a separate line');
select lives_ok(
  $$insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, added_price_paise)
    values (gen_random_uuid(), 'c1000000-0000-7000-8000-00000000000b', '51000000-0000-7000-8000-000000000001',
            '5e000000-0000-7000-8000-000000000001', 1, 49900)$$,
  'the same sku in another cart is accepted');
select is((select customisation from cart.cart_item where cart_id = 'c1000000-0000-7000-8000-00000000000b'), '{}'::jsonb,
          'customisation defaults to an empty object');
select throws_ok(
  $$insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, added_price_paise)
    values (gen_random_uuid(), 'c1000000-0000-7000-8000-00000000000b', '51000000-0000-7000-8000-000000000001',
            '5e000000-0000-7000-8000-000000000001', 3, 49900)$$,
  '23505', null, 'a second line with the default (empty) customisation for the same sku is rejected');

-- deleting a cart removes its lines (spec: on delete cascade)
insert into cart.cart (id, guest_token_hash) values ('c1000000-0000-7000-8000-0000000000f1', 'hash-guest-del');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, added_price_paise)
values ('d1000000-0000-7000-8000-0000000000f1', 'c1000000-0000-7000-8000-0000000000f1', gen_random_uuid(), gen_random_uuid(), 1, 100);
delete from cart.cart where id = 'c1000000-0000-7000-8000-0000000000f1';
select is((select count(*)::int from cart.cart_item where cart_id = 'c1000000-0000-7000-8000-0000000000f1'), 0,
          'deleting a cart deletes its lines');

-- ---------- clients cannot touch the tables or schema ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-7000-8000-00000000000a","role":"authenticated"}', true);
select throws_ok($$select 1 from cart.cart$$, '42501', null, 'authenticated cannot read cart directly');
select throws_ok($$select 1 from cart.cart_item$$, '42501', null, 'authenticated cannot read cart_item directly');
select throws_ok($$insert into cart.cart (id, user_id) values (gen_random_uuid(), 'a1000000-0000-7000-8000-00000000000a')$$,
                 '42501', null, 'authenticated cannot insert a cart directly');
reset role;
set local role anon;
select throws_ok($$select 1 from cart.cart$$, '42501', null, 'anon cannot read cart');
select throws_ok($$select 1 from cart.cart_item$$, '42501', null, 'anon cannot read cart_item');
reset role;

-- ---------- policy behaviour ----------
-- No client grants exist on `cart` (only `api` is exposed), so table privileges block clients first. To exercise the
-- RLS policies themselves, grant SELECT inside this rolled-back transaction only.
grant usage on schema cart to authenticated, anon;
grant select on cart.cart, cart.cart_item to authenticated, anon;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-7000-8000-00000000000a","role":"authenticated"}', true);
select is((select array_agg(id order by id) from cart.cart where status = 'active'),
          array['c1000000-0000-7000-8000-00000000000a']::uuid[], 'user A sees their own active cart');
select is((select count(*)::int from cart.cart), 4, 'user A sees only their own four carts (active, 2 converted, merged)');
select is((select count(*)::int from cart.cart where user_id <> 'a1000000-0000-7000-8000-00000000000a'), 0, 'user A sees nobody else''s cart');
select is((select count(*)::int from cart.cart_item), 0, 'cart_item stays deny-all even with a table grant (reads go through api.get_cart)');
select throws_ok($$update cart.cart set coupon_code = 'X' where user_id = 'a1000000-0000-7000-8000-00000000000a'$$,
                 '42501', null, 'user A cannot update their cart directly');

select set_config('request.jwt.claims', '{"sub":"b1000000-0000-7000-8000-00000000000b","role":"authenticated"}', true);
select is((select array_agg(id) from cart.cart), array['c1000000-0000-7000-8000-00000000000b']::uuid[], 'user B sees only their own cart');

select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-0000000000c2","role":"authenticated"}', true);
select is((select count(*)::int from cart.cart), 0, 'an unrelated user sees no carts (guest carts are invisible to every user)');

select set_config('request.jwt.claims', '', true);
select is((select count(*)::int from cart.cart), 0, 'an authenticated session without a subject sees no carts');
reset role;

set local role anon;
select is((select count(*)::int from cart.cart), 0, 'anon sees no carts even with a table grant (no anon policy)');
select is((select count(*)::int from cart.cart_item), 0, 'anon sees no cart lines even with a table grant');
reset role;

select * from finish();
rollback;
