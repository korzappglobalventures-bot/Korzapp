-- pgTAP: helpful votes on reviews (migration 0225, DBSCHEMA C-228). Order placed with the real api.place_order, reviews are fixtures.
-- Rolled back. Ids are hex uuids prefixed 227 (a2270000 ...).
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- A. structure and privileges ----------
select has_table('reviews', 'review_helpful', 'A. reviews.review_helpful exists');
select is((select relrowsecurity from pg_class where oid = 'reviews.review_helpful'::regclass), true, 'A. RLS is on');
select is(pg_get_userbyid((select relowner from pg_class where oid = 'reviews.review_helpful'::regclass))::text, 'r_reviews', 'A. owned by r_reviews');
select is(has_table_privilege(r, 'reviews.review_helpful', p), false, 'A. ' || r || ' has no ' || p)
  from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p;
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(rname, expected)
 cross join (values ('api.set_review_helpful(uuid,boolean)'), ('api.my_helpful_votes(uuid[])')) f(fn);
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'A. ' || p.proname || ' is SECURITY DEFINER, empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('set_review_helpful', 'my_helpful_votes');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where a.grantee = 0
            and ((p.pronamespace = 'api'::regnamespace and p.proname in ('set_review_helpful', 'my_helpful_votes'))
              or (p.pronamespace = 'reviews'::regnamespace and p.proname in ('helpful_rate_per_hour', 'tg_helpful_count', 'helpful_votes_export_json', 'strip_helpful_votes')))),
          0, 'A. none is executable by PUBLIC');
select is(reviews.helpful_rate_per_hour(), 60, 'A. no config row: the developer default 60 an hour');


insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
select ('a2270000-0000-7000-8000-00000000000' || n)::uuid, '0a227000-0000-7000-8000-0000000000a1', 'Rate Shop ' || n, 'Rate Shop ' || n || ' Pvt Ltd', 'hv-s' || n, 'A', '08AAAAA226' || n || 'A1Z5', '08',
       case when n = 3 then 'warned' else 'approved' end, 'enabled', now(), '0a227000-0000-7000-8000-0000000000a2'
  from generate_series(1, 3) n;
insert into auth.users (id, phone) values ('0a227000-0000-7000-8000-0000000000a1', '919922700099');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('b2270000-0000-7000-8000-00000000000' || n)::uuid, ('a2270000-0000-7000-8000-00000000000' || n)::uuid, 'W' || n, '{"line1":"1 Road"}'::jsonb, '302001' from generate_series(1, 2) n;
insert into parties.seller_delivery_settings (seller_id, modes) select ('a2270000-0000-7000-8000-00000000000' || n)::uuid, '{SELF}' from generate_series(1, 3) n;
insert into catalog.category (id, slug, name, path) values ('c2270000-0000-7000-8000-000000000001', 'hv-cat', 'Rate Category', 'hv-cat');
-- products: P1 and P2 of shop 1, P3 of shop 2
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d2270000-0000-7000-8000-000000000001', 'a2270000-0000-7000-8000-000000000001', 'c2270000-0000-7000-8000-000000000001', 'Rate p1', '6913', 'published'),
  ('d2270000-0000-7000-8000-000000000002', 'a2270000-0000-7000-8000-000000000001', 'c2270000-0000-7000-8000-000000000001', 'Rate p2', '6913', 'published'),
  ('d2270000-0000-7000-8000-000000000003', 'a2270000-0000-7000-8000-000000000002', 'c2270000-0000-7000-8000-000000000001', 'Rate p3', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('e2270000-0000-7000-8000-00000000000' || n)::uuid, ('d2270000-0000-7000-8000-00000000000' || n)::uuid, 'V' || n, 'ready', 50000 from generate_series(1, 3) n;
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('f2270000-0000-7000-8000-00000000000' || n)::uuid, ('d2270000-0000-7000-8000-00000000000' || n)::uuid,
       case when n < 3 then 'a2270000-0000-7000-8000-000000000001' else 'a2270000-0000-7000-8000-000000000002' end::uuid, 'hv-l' || n, 'live' from generate_series(1, 3) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('e2270000-0000-7000-8000-00000000000' || n)::uuid, 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a227000-0000-7000-8000-0000000000a2' from generate_series(1, 3) n;
select inventory.receive_stock(('e2270000-0000-7000-8000-00000000000' || n)::uuid, ('b2270000-0000-7000-8000-00000000000' || case when n < 3 then 1 else 2 end)::uuid,
       (case when n < 3 then 'a2270000-0000-7000-8000-000000000001' else 'a2270000-0000-7000-8000-000000000002' end)::uuid, 50, '0a227000-0000-7000-8000-0000000000a2') from generate_series(1, 3) n;
insert into auth.users (id, phone, email) values ('c2270000-0000-7000-8000-000000000002', '919922700002', 'pgt-n227-2@korza.internal');
insert into identity.user_profile (user_id) values ('c2270000-0000-7000-8000-000000000002'), ('0a227000-0000-7000-8000-0000000000a1') on conflict do nothing;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
values ('ad227000-0000-7000-8000-000000000002', 'c2270000-0000-7000-8000-000000000002', 'C2', '+919922700002', '2 Main Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values ('ca227000-0000-7000-8000-000000000002', 'c2270000-0000-7000-8000-000000000002', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb227000-0000-7000-8000-00000000000' || n)::uuid, 'ca227000-0000-7000-8000-000000000002', ('e2270000-0000-7000-8000-00000000000' || n)::uuid,
       (case when n < 3 then 'a2270000-0000-7000-8000-000000000001' else 'a2270000-0000-7000-8000-000000000002' end)::uuid, 1, '{}', 40000 from generate_series(1, 3) n;
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2270000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-hv-1', 'cod', 'ad227000-0000-7000-8000-000000000002');
reset role;
create temp table oi as select i.id, i.product_id, row_number() over (order by i.product_id) n from oms.order_item i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1');

-- ---------- B. refusals: unknown, malformed and hidden slugs give the same answer ----------
set local role anon;
select throws_ok($$select api.get_shop_rating('no-such-shop')$$, 'P0001', 'not_found', 'B. an unknown slug: not_found');
select throws_ok($$select api.get_shop_rating('Not A Slug!')$$, 'P0001', 'not_found', 'B. a malformed slug: not_found');
select throws_ok($$select api.get_shop_rating(null)$$, 'P0001', 'not_found', 'B. a null slug: not_found');
reset role;
-- reviews: R1 (P1, 5 stars) published, R2 (P2) pending, R3 (P3) published; the author is c2270000-...02
insert into reviews.review (id, order_item_id, product_id, seller_id, customer_id, rating, status)
select ('77700000-0000-7000-8000-00000000000' || oi.n)::uuid, oi.id, oi.product_id, (select p.seller_id from catalog.product p where p.id = oi.product_id), 'c2270000-0000-7000-8000-000000000002',
       case oi.product_id when 'd2270000-0000-7000-8000-000000000001' then 5 when 'd2270000-0000-7000-8000-000000000002' then 4 else 2 end,
       case oi.product_id when 'd2270000-0000-7000-8000-000000000002' then 'pending' else 'published' end
  from oi;
insert into auth.users (id, phone, email) select ('c2270000-0000-7000-8000-00000000009' || n)::uuid, '91992270009' || n, 'pgt-hv-' || n || '@korza.internal' from generate_series(1, 3) n;
create temp view rv as select r.id, r.product_id from reviews.review r;
create temp table rid as select (select id from reviews.review where product_id = 'd2270000-0000-7000-8000-000000000001') r1,
  (select id from reviews.review where product_id = 'd2270000-0000-7000-8000-000000000002') r2, (select id from reviews.review where product_id = 'd2270000-0000-7000-8000-000000000003') r3;
grant select on rid to authenticated, anon;
create temp table pre as select s.review_count, s.rating_sum, s.histogram from reviews.rating_summary s where s.product_id = 'd2270000-0000-7000-8000-000000000001';

-- ---------- B. refusals ----------
set local role anon;
select throws_ok($$select api.set_review_helpful((select r1 from rid), true)$$, '42501', null, 'B. anon cannot vote');
select throws_ok($$select api.my_helpful_votes(array[(select r1 from rid)])$$, '42501', null, 'B. anon cannot read votes');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.set_review_helpful((select r1 from rid), true)$$, 'P0001', 'forbidden', 'B. no subject: forbidden');
select set_config('request.jwt.claims', '{"sub":"c2270000-0000-7000-8000-000000000091","role":"authenticated"}', true);
select throws_ok($$select api.set_review_helpful(null, true)$$, 'P0001', 'invalid_input', 'B. null review: invalid_input');
select throws_ok($$select api.set_review_helpful((select r1 from rid), null)$$, 'P0001', 'invalid_input', 'B. null flag: invalid_input');
select throws_ok($$select api.set_review_helpful(gen_random_uuid(), true)$$, 'P0001', 'not_found', 'B. unknown review: not_found');
select throws_ok($$select api.set_review_helpful((select r2 from rid), true)$$, 'P0001', 'not_found', 'B. a pending review looks missing');
select throws_ok($$select api.my_helpful_votes(null)$$, 'P0001', 'invalid_input', 'B. null list: invalid_input');
select throws_ok($$select api.my_helpful_votes((select array_agg(gen_random_uuid()) from generate_series(1, 101)))$$, 'P0001', 'invalid_input', 'B. more than 100 ids: invalid_input');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2270000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.set_review_helpful((select r1 from rid), true)$$, 'P0001', 'own_content', 'B. not on your own review');
reset role;

-- ---------- C. voting ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2270000-0000-7000-8000-000000000091","role":"authenticated"}', true);
create temp table out1 as select api.set_review_helpful((select r1 from rid), true) j;
grant select on out1 to authenticated;
select is((select array_agg(k order by k) from jsonb_object_keys((select j from out1)) k), array['changed', 'helpful', 'helpful_count'], 'C. exactly helpful, helpful_count, changed');
select is((select (j ->> 'helpful_count')::int from out1), 1, 'C. the first vote makes the count 1');
select is((select (j ->> 'changed')::boolean from out1), true, 'C. and it changed something');
select is((api.set_review_helpful((select r1 from rid), true) ->> 'helpful_count')::int, 1, 'C. voting again is harmless: still 1');
select is((api.set_review_helpful((select r1 from rid), true) ->> 'changed')::boolean, false, 'C. and changes nothing');
select is(api.my_helpful_votes(array[(select r1 from rid), (select r3 from rid)]), to_jsonb(array[(select r1 from rid)]), 'C. my_helpful_votes lists the voted review only');
select set_config('request.jwt.claims', '{"sub":"c2270000-0000-7000-8000-000000000092","role":"authenticated"}', true);
select is((api.set_review_helpful((select r1 from rid), true) ->> 'helpful_count')::int, 2, 'C. a second person makes it 2');
select is(api.my_helpful_votes(array[(select r1 from rid)]), to_jsonb(array[(select r1 from rid)]), 'C. that person sees their own vote');
select set_config('request.jwt.claims', '{"sub":"c2270000-0000-7000-8000-000000000093","role":"authenticated"}', true);
select is(api.my_helpful_votes(array[(select r1 from rid)]), '[]'::jsonb, 'C. a third person sees none of the others'' votes');
reset role;
select is((select helpful_count from reviews.review where id = (select r1 from rid)), 2, 'C. the stored count equals the number of vote rows');
select is((select count(*)::int from reviews.review_helpful where review_id = (select r1 from rid)), 2, 'C. two vote rows');

-- a vote never touches the rating
select is((select (s.review_count, s.rating_sum, s.histogram) = (p.review_count, p.rating_sum, p.histogram) from reviews.rating_summary s, pre p where s.product_id = 'd2270000-0000-7000-8000-000000000001'),
          true, 'C. the rating summary is untouched by votes');
select is((select rating::int from reviews.review where id = (select r1 from rid)), 5, 'C. the review''s rating is untouched');
select is((select status from reviews.review where id = (select r1 from rid)), 'published', 'C. the review''s status is untouched');
select is((select count(*)::int from reviews.review_helpful where voter_id = 'c2270000-0000-7000-8000-000000000002'), 0, 'C. the author has no vote rows');

-- taking a vote back
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2270000-0000-7000-8000-000000000092","role":"authenticated"}', true);
select is((api.set_review_helpful((select r1 from rid), false) ->> 'helpful_count')::int, 1, 'D. taking the vote back lowers the count');
select is((api.set_review_helpful((select r1 from rid), false) ->> 'changed')::boolean, false, 'D. taking it back twice changes nothing');
reset role;
select is((select helpful_count from reviews.review where id = (select r1 from rid)), 1, 'D. stored count follows');

-- the public list shows the count and keeps its order
set local role anon;
select is((select (i ->> 'helpful_count')::int from jsonb_array_elements(api.list_product_reviews('d2270000-0000-7000-8000-000000000001') -> 'items') i), 1, 'D. list_product_reviews shows helpful_count');
reset role;

-- ---------- E. rate limit (technical default 60 an hour; an approved row overrides) ----------
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('reviews.helpful_rate_per_hour', 'global', '1'::jsonb, 'int', tstzrange('2026-01-01+00', null),
        '5ea22700-0000-7000-8000-0000000000c1', '5ea22700-0000-7000-8000-0000000000c2', 'pgTAP: helpful rate');
select is(reviews.helpful_rate_per_hour(), 1, 'E. an approved row overrides the default');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2270000-0000-7000-8000-000000000093","role":"authenticated"}', true);
select lives_ok($$select api.set_review_helpful((select r1 from rid), true)$$, 'E. the first vote of the hour is allowed');
select throws_ok($$select api.set_review_helpful((select r3 from rid), true)$$, 'P0001', 'rate_limited', 'E. the second is rate_limited');
select lives_ok($$select api.set_review_helpful((select r1 from rid), true)$$, 'E. repeating an existing vote is not counted');
reset role;

-- ---------- F. export and erasure ----------
select is((select array_agg(k order by k) from jsonb_object_keys((reviews.helpful_votes_export_json('c2270000-0000-7000-8000-000000000093') -> 0)) k), array['review_id', 'voted_at'], 'F. export row key set is pinned');
select is(jsonb_array_length(reviews.helpful_votes_export_json('c2270000-0000-7000-8000-000000000093')), 1, 'F. export lists the person''s own vote');
select is(reviews.helpful_votes_export_json('c2270000-0000-7000-8000-000000000092'), '[]'::jsonb, 'F. a person who took the vote back exports nothing');
select is(pg_get_functiondef('compliance.build_export(uuid)'::regprocedure) like '%review_helpful_votes%', true, 'F. build_export carries the new key');
select is(pg_get_functiondef('compliance.build_export(uuid)'::regprocedure) like '%customer_inbox%', true, 'F. build_export still carries the 0220 key');
select is(pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) like '%strip_helpful_votes%', true, 'F. erase_user calls the strip');
select is(pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) like '%strip_customer_inbox%', true, 'F. erase_user still calls the 0220 strip');
select reviews.strip_helpful_votes('c2270000-0000-7000-8000-000000000091');
select is((select count(*)::int from reviews.review_helpful where voter_id = 'c2270000-0000-7000-8000-000000000091'), 0, 'F. the strip removes the person''s votes');
select is((select helpful_count from reviews.review where id = (select r1 from rid)), 1, 'F. and the count drops by one (voter 93 remains)');
select is((select rating::int from reviews.review where id = (select r1 from rid)), 5, 'F. the rating still stands');

select * from finish();
rollback;
