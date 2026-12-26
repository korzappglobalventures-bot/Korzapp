-- pgTAP: the seller's rating on the shop page (migration 0223, DBSCHEMA C-226). The order is placed with the real api.place_order, the reviews are fixtures.
-- Rolled back. Ids are hex uuids prefixed 226 (a2260000 ...).
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api', 'get_shop_rating', array['text'], 'A. api.get_shop_rating exists');
select is(has_function_privilege(r.rname, 'api.get_shop_rating(text)', 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE')
  from (values ('anon', true), ('authenticated', true), ('service_role', false)) r(rname, expected);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where p.proname = 'get_shop_rating' and p.pronamespace = 'api'::regnamespace and a.grantee = 0), 0, 'A. not executable by PUBLIC');
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false) and p.provolatile = 's', 'A. SECURITY DEFINER, empty search_path, stable')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = 'get_shop_rating';

-- ---------- fixtures: shop 1 (approved) with two products, shop 2 (approved), shop 3 (warned) ----------
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
select ('a2260000-0000-7000-8000-00000000000' || n)::uuid, '0a226000-0000-7000-8000-0000000000a1', 'Rate Shop ' || n, 'Rate Shop ' || n || ' Pvt Ltd', 'rate-s' || n, 'A', '08AAAAA226' || n || 'A1Z5', '08',
       case when n = 3 then 'warned' else 'approved' end, 'enabled', now(), '0a226000-0000-7000-8000-0000000000a2'
  from generate_series(1, 3) n;
insert into auth.users (id, phone) values ('0a226000-0000-7000-8000-0000000000a1', '919922600099');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('b2260000-0000-7000-8000-00000000000' || n)::uuid, ('a2260000-0000-7000-8000-00000000000' || n)::uuid, 'W' || n, '{"line1":"1 Road"}'::jsonb, '302001' from generate_series(1, 2) n;
insert into parties.seller_delivery_settings (seller_id, modes) select ('a2260000-0000-7000-8000-00000000000' || n)::uuid, '{SELF}' from generate_series(1, 3) n;
insert into catalog.category (id, slug, name, path) values ('c2260000-0000-7000-8000-000000000001', 'rate-cat', 'Rate Category', 'rate-cat');
-- products: P1 and P2 of shop 1, P3 of shop 2
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d2260000-0000-7000-8000-000000000001', 'a2260000-0000-7000-8000-000000000001', 'c2260000-0000-7000-8000-000000000001', 'Rate p1', '6913', 'published'),
  ('d2260000-0000-7000-8000-000000000002', 'a2260000-0000-7000-8000-000000000001', 'c2260000-0000-7000-8000-000000000001', 'Rate p2', '6913', 'published'),
  ('d2260000-0000-7000-8000-000000000003', 'a2260000-0000-7000-8000-000000000002', 'c2260000-0000-7000-8000-000000000001', 'Rate p3', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('e2260000-0000-7000-8000-00000000000' || n)::uuid, ('d2260000-0000-7000-8000-00000000000' || n)::uuid, 'V' || n, 'ready', 50000 from generate_series(1, 3) n;
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('f2260000-0000-7000-8000-00000000000' || n)::uuid, ('d2260000-0000-7000-8000-00000000000' || n)::uuid,
       case when n < 3 then 'a2260000-0000-7000-8000-000000000001' else 'a2260000-0000-7000-8000-000000000002' end::uuid, 'rate-l' || n, 'live' from generate_series(1, 3) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('e2260000-0000-7000-8000-00000000000' || n)::uuid, 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a226000-0000-7000-8000-0000000000a2' from generate_series(1, 3) n;
select inventory.receive_stock(('e2260000-0000-7000-8000-00000000000' || n)::uuid, ('b2260000-0000-7000-8000-00000000000' || case when n < 3 then 1 else 2 end)::uuid,
       (case when n < 3 then 'a2260000-0000-7000-8000-000000000001' else 'a2260000-0000-7000-8000-000000000002' end)::uuid, 50, '0a226000-0000-7000-8000-0000000000a2') from generate_series(1, 3) n;
insert into auth.users (id, phone, email) values ('c2260000-0000-7000-8000-000000000002', '919922600002', 'pgt-n226-2@korza.internal');
insert into identity.user_profile (user_id) values ('c2260000-0000-7000-8000-000000000002'), ('0a226000-0000-7000-8000-0000000000a1') on conflict do nothing;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
values ('ad226000-0000-7000-8000-000000000002', 'c2260000-0000-7000-8000-000000000002', 'C2', '+919922600002', '2 Main Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values ('ca226000-0000-7000-8000-000000000002', 'c2260000-0000-7000-8000-000000000002', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb226000-0000-7000-8000-00000000000' || n)::uuid, 'ca226000-0000-7000-8000-000000000002', ('e2260000-0000-7000-8000-00000000000' || n)::uuid,
       (case when n < 3 then 'a2260000-0000-7000-8000-000000000001' else 'a2260000-0000-7000-8000-000000000002' end)::uuid, 1, '{}', 40000 from generate_series(1, 3) n;
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2260000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-rate-1', 'cod', 'ad226000-0000-7000-8000-000000000002');
reset role;
create temp table oi as select i.id, i.product_id, row_number() over (order by i.product_id) n from oms.order_item i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1');
-- shop 1: P1 rated 5 and P2 rated 4; shop 2: P3 rated 1 (one review per purchased item); all published to start with
insert into reviews.review (id, order_item_id, product_id, seller_id, customer_id, rating, status)
select gen_random_uuid(), oi.id, oi.product_id, (select p.seller_id from catalog.product p where p.id = oi.product_id), 'c2260000-0000-7000-8000-000000000002',
       case oi.product_id when 'd2260000-0000-7000-8000-000000000001' then 5 when 'd2260000-0000-7000-8000-000000000002' then 4 else 1 end, 'published'
  from oi;

-- ---------- B. refusals: unknown, malformed and hidden slugs give the same answer ----------
set local role anon;
select throws_ok($$select api.get_shop_rating('no-such-shop')$$, 'P0001', 'not_found', 'B. an unknown slug: not_found');
select throws_ok($$select api.get_shop_rating('Not A Slug!')$$, 'P0001', 'not_found', 'B. a malformed slug: not_found');
select throws_ok($$select api.get_shop_rating(null)$$, 'P0001', 'not_found', 'B. a null slug: not_found');
select throws_ok($$select api.get_shop_rating('rate-s3')$$, 'P0001', 'not_found', 'B. a shop that is not approved: the same not_found');

-- ---------- C. the numbers ----------
create temp table got1 as select api.get_shop_rating('rate-s1') as j;
create temp table got2 as select api.get_shop_rating('rate-s2') as j;
grant select on got1, got2 to anon;
select is((select array_agg(k order by k) from jsonb_object_keys((select j from got1)) k), array['average', 'count'], 'C. exactly count and average');
select is((select (j ->> 'count')::int from got1), 2, 'C. shop 1 has two published reviews');
select is((select (j ->> 'average')::numeric from got1), 4.50, 'C. shop 1 average is 4.5');
select is((select (j ->> 'count')::int from got2), 1, 'C. shop 2 counts only its own review');
select is((select (j ->> 'average')::numeric from got2), 1.00, 'C. shop 2 average is its own, not shop 1''s');
reset role;

-- ---------- D. only PUBLISHED reviews count, and a change shows at once ----------
update reviews.review set status = 'pending' where product_id = 'd2260000-0000-7000-8000-000000000001';
set local role anon;
select is((api.get_shop_rating('rate-s1') ->> 'count')::int, 1, 'D. a pending review does not count');
select is((api.get_shop_rating('rate-s1') ->> 'average')::numeric, 4.00, 'D. nor does it move the average');
reset role;
update reviews.review set status = 'removed' where seller_id = 'a2260000-0000-7000-8000-000000000001';
set local role anon;
select is(api.get_shop_rating('rate-s1'), jsonb_build_object('count', 0, 'average', null), 'D. no published review: count 0 and a null average (the page then shows no block)');
-- the card rounding: the same two-decimal rounding as api.product_ratings
reset role;
update reviews.review set status = 'published' where seller_id = 'a2260000-0000-7000-8000-000000000001';
select is((select (api.get_shop_rating('rate-s1') ->> 'average')::numeric from (select 1) z), (select round(sum(rating)::numeric / count(*), 2) from reviews.review where seller_id = 'a2260000-0000-7000-8000-000000000001'),
          'D. the average is round(sum / count, 2), the card rounding');

select * from finish();
rollback;
