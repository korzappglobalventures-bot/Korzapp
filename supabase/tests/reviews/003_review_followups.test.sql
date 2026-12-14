-- pgTAP: review follow-ups (migration 0105, DBSCHEMA C-109): card ratings, edit and delete of one's own review, report abuse, the staff
-- reported queue, the review_new seller notification, the privacy hooks. Fixtures follow 001_reviews (real api.place_order, delivered
-- shipment events), ids prefixed b77. Every caller is real (`set local role authenticated` + request.jwt.claims). Rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_table('reviews', 'review_report', 'A. reviews.review_report exists');
select is((select relrowsecurity from pg_class where oid = 'reviews.review_report'::regclass), true, 'A. RLS is on for review_report');
select is(pg_get_userbyid((select relowner from pg_class where oid = 'reviews.review_report'::regclass))::text, 'r_reviews', 'A. review_report is owned by r_reviews');
select is(has_table_privilege(r, 'reviews.review_report', p), false, 'A. ' || r || ' has no ' || p || ' on review_report')
  from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p;
select has_column('reviews', 'review', 'author_removed_at', 'A. review.author_removed_at');
select has_column('reviews', 'review', 'content_version', 'A. review.content_version');
select col_is_unique('reviews', 'review_report', array['review_id', 'reporter_id', 'review_version'], 'A. one report per person per version of the words');
select has_index('reviews', 'review_report', 'review_report_reporter_id_created_at_idx', 'A. the rate-limit index exists');
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'A. api.' || p.proname || ' is SECURITY DEFINER, empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace
   and p.proname in ('my_reviews', 'edit_my_review', 'delete_my_review', 'report_review', 'product_ratings', 'review_reports_queue', 'review_reports_dismiss');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(rname, expected)
 cross join (values ('api.my_reviews(uuid)'), ('api.edit_my_review(uuid,int,int,text,text,text)'), ('api.delete_my_review(uuid,int)'),
                    ('api.report_review(uuid,text,text)'), ('api.review_reports_queue(int,jsonb)'), ('api.review_reports_dismiss(uuid,text)')) f(fn);
select is(has_function_privilege(r, 'api.product_ratings(uuid[])', 'EXECUTE'), true, 'A. ' || r || ' EXECUTE on api.product_ratings') from unnest(array['anon', 'authenticated']) r;
select is(has_function_privilege('service_role', 'api.product_ratings(uuid[])', 'EXECUTE'), false, 'A. service_role cannot call api.product_ratings');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where a.grantee = 0 and ((p.pronamespace = 'reviews'::regnamespace)
               or (p.pronamespace = 'api'::regnamespace and p.proname in ('my_reviews', 'edit_my_review', 'delete_my_review', 'report_review',
                   'product_ratings', 'review_reports_queue', 'review_reports_dismiss')))), 0, 'A. none is executable by PUBLIC');
select is(reviews.edit_window_days(), null, 'A. no config row: no edit window');
select is(reviews.write_rate_per_hour(), 20, 'A. edit and delete rate: developer default 20');
select is(reviews.report_rate_per_hour(), 20, 'A. report rate: developer default 20');


-- ============================================================================
-- B. Fixtures (as the migrating role)
-- ============================================================================
create temp table res (tag text primary key, r jsonb);
create temp table ids (tag text primary key, id uuid);
grant all on res, ids to anon, authenticated;

-- users: 01..05 customers (04 never buys), a1 / a2 seller owners, e1 a platform moderator (AAL2)
insert into auth.users (id, email, phone)
select ('b7700000-0000-7000-8000-0000000000' || u)::uuid, 'pgt-rf-' || u || '@korza.internal', '91999977' || u
  from unnest(array['01', '02', '03', '04', '05', 'a1', 'a2', 'e1']) u;
insert into identity.user_profile (user_id, display_name)
select ('b7700000-0000-7000-8000-0000000000' || u)::uuid, 'Pgt ' || u || ' Surname'
  from unnest(array['01', '02', '03', '04', '05', 'a1', 'a2', 'e1']) u;
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('b7750000-0000-7000-8000-000000000001', 'b7700000-0000-7000-8000-0000000000a1', 'Rf Shop One', 'Rf Shop One Pvt Ltd', 'pgt-rf-s1', 'A', '08AAAAA7601A1Z5', '08', 'approved', 'enabled', now(), 'b7700000-0000-7000-8000-0000000000e1'),
  ('b7750000-0000-7000-8000-000000000002', 'b7700000-0000-7000-8000-0000000000a2', 'Rf Shop Two', null, 'pgt-rf-s2', 'B', null, '08', 'approved', 'enabled', now(), 'b7700000-0000-7000-8000-0000000000e1');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, 'b7700000-0000-7000-8000-0000000000e1'::uuid
  from (values ('b7700000-0000-7000-8000-0000000000a1', 'b7750000-0000-7000-8000-000000000001'),
               ('b7700000-0000-7000-8000-0000000000a2', 'b7750000-0000-7000-8000-000000000002')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), 'b7700000-0000-7000-8000-0000000000e1'::uuid, 'platform', r.id, 'active', 'b7700000-0000-7000-8000-0000000000a1'::uuid
  from identity.role r where r.code = 'catalog_moderator';
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('b7760000-0000-7000-8000-000000000001', 'b7750000-0000-7000-8000-000000000001', 'W1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('b7750000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('b7770000-0000-7000-8000-000000000001', 'pgt-rf-cat', 'Review Test Category', 'pgt-rf-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('b77d0000-0000-7000-8000-000000000001', 'b7750000-0000-7000-8000-000000000001', 'b7770000-0000-7000-8000-000000000001', 'Rf blue vase', '6913', 'published'),
  ('b77d0000-0000-7000-8000-000000000002', 'b7750000-0000-7000-8000-000000000001', 'b7770000-0000-7000-8000-000000000001', 'Rf draft jug', '6913', 'draft');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('b77a0000-0000-7000-8000-000000000001', 'b77d0000-0000-7000-8000-000000000001', 'RF', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('b77e0000-0000-7000-8000-000000000001', 'b77d0000-0000-7000-8000-000000000001', 'b7750000-0000-7000-8000-000000000001', 'pgt-rf-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('b77a0000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), 'b7700000-0000-7000-8000-0000000000e1');
select inventory.receive_stock('b77a0000-0000-7000-8000-000000000001', 'b7760000-0000-7000-8000-000000000001', 'b7750000-0000-7000-8000-000000000001', 100, 'b7700000-0000-7000-8000-0000000000e1');
-- a card row, so the aggregate consumer has something to update
insert into catalog.listing_card (listing_id, seller_id, slug, title, category_id, price_paise, mrp_paise, stock_type, in_stock, delivery_modes, updated_at)
values ('b77e0000-0000-7000-8000-000000000001', 'b7750000-0000-7000-8000-000000000001', 'pgt-rf-l1', 'Rf blue vase', 'b7770000-0000-7000-8000-000000000001',
        50000, 60000, 'ready', true, '{SELF}', now());

-- customers 01, 02, 03, 05 each buy the vase once (COD)
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('b77ad000-0000-7000-8000-0000000000' || n)::uuid, ('b7700000-0000-7000-8000-0000000000' || n)::uuid,
       'C' || n, '+9199997700' || n, n || ' Main Road', 'Jaipur', '08', '302001'
  from unnest(array['01', '02', '03', '05']) n;
insert into cart.cart (id, user_id, pincode)
select ('b77ca000-0000-7000-8000-0000000000' || n)::uuid, ('b7700000-0000-7000-8000-0000000000' || n)::uuid, '302001'
  from unnest(array['01', '02', '03', '05']) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('b77cb000-0000-7000-8000-0000000000' || n)::uuid, ('b77ca000-0000-7000-8000-0000000000' || n)::uuid,
       'b77a0000-0000-7000-8000-000000000001', 'b7750000-0000-7000-8000-000000000001', 1, '{}', 50000
  from unnest(array['01', '02', '03', '05']) n;

do $$
declare n text; v_res jsonb; v_oid uuid;
begin
  foreach n in array array['01', '02', '03', '05'] loop
    perform set_config('request.jwt.claims', json_build_object('sub', 'b7700000-0000-7000-8000-0000000000' || n, 'role', 'authenticated')::text, true);
    set local role authenticated;
    v_res := api.place_order('k-rf-' || n, 'cod', ('b77ad000-0000-7000-8000-0000000000' || n)::uuid);
    v_oid := (v_res ->> 'order_id')::uuid;
    perform api.confirm_cod_order(v_oid);
    reset role;
    insert into ids values ('o' || n, v_oid);
  end loop;
end $$;
insert into ids select 'i' || substr(tag, 2), (select oi.id from oms.order_item oi where oi.order_id = ids.id) from ids where tag like 'o%';

-- delivered: customers 01, 02, 05 (shipment delivered, plus the event the 0071 writer records). 03 stays undelivered.
update oms.shipment set status = 'delivered', delivered_at = now()
 where order_id in (select id from ids where tag in ('o01', 'o02', 'o05'));
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_role, source)
select s.id, 'out_for_delivery', 'delivered', 'seller', 'rpc'
  from oms.shipment s where s.order_id in (select id from ids where tag in ('o01', 'o02', 'o05'));



-- customer 01 buys the vase a SECOND time (a product bought twice can carry two reviews)
insert into cart.cart (id, user_id, pincode) values ('b77ca000-0000-7000-8000-0000000000b1', 'b7700000-0000-7000-8000-000000000001', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values ('b77cb000-0000-7000-8000-0000000000b1', 'b77ca000-0000-7000-8000-0000000000b1', 'b77a0000-0000-7000-8000-000000000001', 'b7750000-0000-7000-8000-000000000001', 1, '{}', 50000);
do $$
declare v_oid uuid;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'b7700000-0000-7000-8000-000000000001', 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_oid := (api.place_order('k-rf-01b', 'cod', 'b77ad000-0000-7000-8000-000000000001'::uuid) ->> 'order_id')::uuid;
  perform api.confirm_cod_order(v_oid);
  reset role;
  insert into ids values ('o01b', v_oid);
end $$;
insert into ids select 'i01b', (select oi.id from oms.order_item oi where oi.order_id = ids.id) from ids where tag = 'o01b';
update oms.shipment set status = 'delivered', delivered_at = now() where order_id in (select id from ids where tag in ('o01', 'o01b', 'o02', 'o05'));
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_role, source)
select s.id, 'out_for_delivery', 'delivered', 'seller', 'rpc' from oms.shipment s where s.order_id in (select id from ids where tag in ('o01b'));


-- ============================================================================
-- C. Four reviews, moderated; the seller replies to one; the review_new notification
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'r1', api.submit_review((select id from ids where tag = 'i01'), 4, 'Lovely', 'Packed well', 'en');
insert into res select 'r1b', api.submit_review((select id from ids where tag = 'i01b'), 3, 'Second', 'Another go', 'en');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'r2', api.submit_review((select id from ids where tag = 'i02'), 2, null, 'Meh jug', 'en');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'r5', api.submit_review((select id from ids where tag = 'i05'), 5, 'Great', 'Fine work', 'en');
reset role;
insert into ids select tag, (r ->> 'id')::uuid from res where tag in ('r1', 'r1b', 'r2', 'r5');
select is((select count(*)::int from notify.seller_notification where kind = 'review_new' and seller_id = 'b7750000-0000-7000-8000-000000000001'), 0, 'C. no notification while the reviews are pending');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select api.review_moderate('review', (select id from ids where tag = 'r1'), 'publish');
select api.review_moderate('review', (select id from ids where tag = 'r2'), 'publish');
select api.review_moderate('review', (select id from ids where tag = 'r5'), 'publish');
reset role;
select is((select review_count from reviews.rating_summary where product_id = 'b77d0000-0000-7000-8000-000000000001'), 3, 'C. three published ratings');
select is((select rating_sum from reviews.rating_summary where product_id = 'b77d0000-0000-7000-8000-000000000001'), 11, 'C. ... summing to 11');
select is((select count(*)::int from notify.seller_notification where kind = 'review_new' and seller_id = 'b7750000-0000-7000-8000-000000000001'), 3, 'C. one review_new notification per published review');
select is((select params ->> 'rating' from notify.seller_notification where dedupe_key = 'review:' || (select id from ids where tag = 'r1')), '4', 'C. ... carrying the rating');
select is((select entity_type || ':' || (entity_id = 'b77d0000-0000-7000-8000-000000000001')::text from notify.seller_notification where dedupe_key = 'review:' || (select id from ids where tag = 'r1')), 'product:true', 'C. ... about the product');
select is((select count(*)::int from notify.seller_notification where kind = 'review_new' and params::text like '%Packed well%'), 0, 'C. ... and the review text never leaves the review');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select api.seller_reply_review((select id from ids where tag = 'r1'), 'Thank you!');
reset role;
select is((select seller_reply from reviews.review where id = (select id from ids where tag = 'r1')), 'Thank you!', 'C. the seller replied to r1');

-- ============================================================================
-- D. api.product_ratings and api.my_reviews
-- ============================================================================
set local role anon;
select set_config('request.jwt.claims', '', true);
select is(jsonb_array_length(api.product_ratings(array['b77d0000-0000-7000-8000-000000000001']::uuid[])), 1, 'D. anon: one product with ratings');
select is((api.product_ratings(array['b77d0000-0000-7000-8000-000000000001']::uuid[]) -> 0 ->> 'count')::int, 3, 'D. ... count 3 (the pending r1b is not counted)');
select is((api.product_ratings(array['b77d0000-0000-7000-8000-000000000001']::uuid[]) -> 0 ->> 'average')::numeric, 3.67, 'D. ... average 3.67');
select is(api.product_ratings(array['b77d0000-0000-7000-8000-000000000002']::uuid[]), '[]'::jsonb, 'D. a product with no reviews is absent (never "0 stars")');
select is(api.product_ratings('{}'::uuid[]), '[]'::jsonb, 'D. an empty list gives an empty list');
select throws_ok($$select api.product_ratings(null)$$, 'P0001', 'invalid_input', 'D. null ids: invalid_input');
select throws_ok($$select api.product_ratings(array(select gen_random_uuid() from generate_series(1, 101)))$$, 'P0001', 'invalid_input', 'D. more than 100 ids: invalid_input');
select is(api.product_ratings(array['b77d0000-0000-7000-8000-000000000001']::uuid[])::text like '%reviewer%', false, 'D. the read carries nothing about people');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.my_reviews('b77d0000-0000-7000-8000-000000000001')$$, 'P0001', 'forbidden', 'D. my_reviews without a user: forbidden');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(jsonb_array_length(api.my_reviews('b77d0000-0000-7000-8000-000000000001')), 2, 'D. 01 bought twice and sees both reviews');
select is((select count(distinct x ->> 'order_item_id')::int from jsonb_array_elements(api.my_reviews('b77d0000-0000-7000-8000-000000000001')) x), 2, 'D. ... one per order item');
select is((select bool_and((x ->> 'editable')::boolean) from jsonb_array_elements(api.my_reviews('b77d0000-0000-7000-8000-000000000001')) x), true, 'D. ... both editable (no window)');
select is((select x ->> 'body' from jsonb_array_elements(api.my_reviews('b77d0000-0000-7000-8000-000000000001')) x where x ->> 'status' = 'pending'), 'Another go', 'D. ... the pending one with its words');
select is(api.my_review_eligibility('b77d0000-0000-7000-8000-000000000001') -> 'review' ->> 'status' is not null, true, 'D. my_review_eligibility still answers (unchanged)');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is(jsonb_array_length(api.my_reviews('b77d0000-0000-7000-8000-000000000001')), 1, 'D. 02 sees only their own review');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select is(api.my_reviews('b77d0000-0000-7000-8000-000000000001'), '[]'::jsonb, 'D. 04 never reviewed: empty list');
reset role;

-- ============================================================================
-- E. Report this review
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.report_review(gen_random_uuid(), 'offensive')$$, 'P0001', 'forbidden', 'E. report without a user: forbidden');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.report_review((select id from ids where tag = 'r1'), 'offensive')$$, 'P0001', 'own_content', 'E. the author cannot report their own review');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.report_review((select id from ids where tag = 'r1'), 'bogus')$$, 'P0001', 'invalid_input', 'E. a reason outside the list: invalid_input');
select throws_ok($$select api.report_review((select id from ids where tag = 'r1'), 'other', repeat('x', 301))$$, 'P0001', 'invalid_input', 'E. a note over 300: invalid_input');
select throws_ok($$select api.report_review((select id from ids where tag = 'r1b'), 'other')$$, 'P0001', 'not_found', 'E. a pending review cannot be reported (not_found)');
select throws_ok($$select api.report_review(gen_random_uuid(), 'other')$$, 'P0001', 'not_found', 'E. an unknown review: not_found');
insert into res select 'rp1', api.report_review((select id from ids where tag = 'r1'), 'fake_or_paid', '  looks paid  ');
select is((select r ->> 'already_reported' from res where tag = 'rp1'), 'false', 'E. the first report is recorded');
select is(api.report_review((select id from ids where tag = 'r1'), 'offensive') ->> 'already_reported', 'true', 'E. the same person on the same words: already_reported, no second row');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select api.report_review((select id from ids where tag = 'r1'), 'offensive', 'call me');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is(api.report_review((select id from ids where tag = 'r1'), 'other') ->> 'already_reported', 'false', 'E. a shop owner may report a review of their own shop');
reset role;
select is((select count(*)::int from reviews.review_report where review_id = (select id from ids where tag = 'r1')), 3, 'E. three reports on r1, one per person');
select is((select note from reviews.review_report where reporter_id = 'b7700000-0000-7000-8000-000000000002' and review_id = (select id from ids where tag = 'r1')), 'looks paid', 'E. the note is trimmed');
select is((select status from reviews.review where id = (select id from ids where tag = 'r1')), 'published', 'E. a report never hides the review');
select is((select review_count from reviews.rating_summary where product_id = 'b77d0000-0000-7000-8000-000000000001'), 3, 'E. ... and never touches the rating summary');

-- the hourly limit (technical value; a repeat of an already reported review is not counted)
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('reviews.report_rate_per_hour', 'global', '1'::jsonb, 'int', tstzrange(now() - interval '1 minute', null, '[)'),
        'b7700000-0000-7000-8000-0000000000a1', 'b7700000-0000-7000-8000-0000000000e1', 'pgTAP: report rate');
select is(reviews.report_rate_per_hour(), 1, 'E. an approved row sets the report limit');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is(api.report_review((select id from ids where tag = 'r1'), 'other') ->> 'already_reported', 'true', 'E. a repeat is answered, not limited');
select throws_ok($$select api.report_review((select id from ids where tag = 'r5'), 'spam_or_ad')$$, 'P0001', 'rate_limited', 'E. a second NEW report within the hour: rate_limited');
reset role;
delete from platform.config_value where key = 'reviews.report_rate_per_hour';

-- privacy of the reporter
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select count(*) from reviews.review_report$$, '42501', null, 'E. the seller cannot read the report table');
select is(api.seller_reviews(50)::text like '%fake_or_paid%' or api.seller_reviews(50)::text like '%looks paid%', false, 'E. the seller''s review list carries no report data');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.my_reviews('b77d0000-0000-7000-8000-000000000001')::text like '%fake_or_paid%' or api.my_reviews('b77d0000-0000-7000-8000-000000000001')::text like '%looks paid%', false, 'E. the author''s own read carries no report data');
set local role anon;
select set_config('request.jwt.claims', '', true);
select is(api.list_product_reviews('b77d0000-0000-7000-8000-000000000001')::text like '%fake_or_paid%' or api.list_product_reviews('b77d0000-0000-7000-8000-000000000001')::text like '%looks paid%', false, 'E. the public list carries no report data');
reset role;

-- the staff queue
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.review_reports_queue()$$, 'P0001', 'forbidden', 'E. a customer cannot read the reported queue');
select throws_ok($$select api.review_reports_dismiss((select id from ids where tag = 'r1'))$$, 'P0001', 'forbidden', 'E. ... nor dismiss');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select throws_ok($$select api.review_reports_queue()$$, 'P0001', 'forbidden', 'E. a moderator without AAL2 is refused');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select is((api.review_reports_queue() ->> 'total')::int, 1, 'E. one reported review');
select is((api.review_reports_queue() -> 'items' -> 0 ->> 'report_count')::int, 3, 'E. ... with three reports');
select is(api.review_reports_queue() -> 'items' -> 0 -> 'reasons', '{"fake_or_paid": 1, "offensive": 1, "other": 1}'::jsonb, 'E. ... and the reasons histogram');
select is((select array_agg(n order by n) from jsonb_array_elements_text(api.review_reports_queue() -> 'items' -> 0 -> 'notes') n), array['call me', 'looks paid'], 'E. ... and the note text');
select is(api.review_reports_queue()::text like '%b7700000-0000-7000-8000-000000000002%' or api.review_reports_queue()::text like '%b7700000-0000-7000-8000-000000000005%' or api.review_reports_queue()::text like '%b7700000-0000-7000-8000-0000000000a1%'
          or api.review_reports_queue()::text like '%reporter%', false, 'E. the queue never names who reported');
select throws_ok($$select api.review_reports_queue(0)$$, 'P0001', 'invalid_input', 'E. limit 0: invalid_input');
select is(api.review_reports_dismiss((select id from ids where tag = 'r1'), 'Looks genuine') ->> 'dismissed', '3', 'E. keep: three reports resolved');
select is((api.review_reports_queue() ->> 'total')::int, 0, 'E. ... the queue is empty again');
select throws_ok($$select api.review_reports_dismiss((select id from ids where tag = 'r1'))$$, 'P0001', 'invalid_state', 'E. nothing open to dismiss: invalid_state');
reset role;
select is((select status from reviews.review where id = (select id from ids where tag = 'r1')), 'published', 'E. kept: the review stays published');
select is((select count(*)::int from reviews.review_report where review_id = (select id from ids where tag = 'r1') and resolution = 'kept' and resolved_by = 'b7700000-0000-7000-8000-0000000000e1'), 3, 'E. ... reports resolved as kept, by the moderator');
select is((select count(*)::int from audit.audit_log where action = 'reviews.review.reports_dismiss' and target_id = (select id from ids where tag = 'r1')::text), 1, 'E. ... audited');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is(api.report_review((select id from ids where tag = 'r1'), 'fake_or_paid') ->> 'already_reported', 'true', 'E. a dismissed report cannot be repeated on the same words');
select api.report_review((select id from ids where tag = 'r5'), 'personal_info', 'shows a phone number');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select is((api.review_reports_queue() ->> 'total')::int, 1, 'E. r5 is now in the queue');
reset role;

-- ============================================================================
-- F. Edit own review
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.edit_my_review(gen_random_uuid(), 0, 3)$$, 'P0001', 'forbidden', 'F. edit without a user: forbidden');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.edit_my_review((select id from ids where tag = 'r1'), 0, 3)$$, 'P0001', 'not_found', 'F. someone else''s review: not_found');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.edit_my_review((select id from ids where tag = 'r1'), 0, 0)$$, 'P0001', 'invalid_input', 'F. rating 0: invalid_input');
select throws_ok($$select api.edit_my_review((select id from ids where tag = 'r1'), 0, 4, repeat('x', 121))$$, 'P0001', 'invalid_input', 'F. title over 120: invalid_input');
select throws_ok($$select api.edit_my_review((select id from ids where tag = 'r1'), 0, 4, null, null, 'fr')$$, 'P0001', 'invalid_input', 'F. unknown language: invalid_input');
select throws_ok($$select api.edit_my_review((select id from ids where tag = 'r1'), -5, 3)$$, 'P0001', 'stale_version', 'F. an old version: stale_version');
-- a no-op changes nothing
insert into res select 'noop', api.edit_my_review((select id from ids where tag = 'r1'), (select version from reviews.review where id = (select id from ids where tag = 'r1')), 4, 'Lovely', 'Packed well');
select is((select r ->> 'changed' from res where tag = 'noop'), 'false', 'F. same rating, title and body: nothing changed');
reset role;
select is((select status from reviews.review where id = (select id from ids where tag = 'r1')), 'published', 'F. ... still published');
select is((select seller_reply from reviews.review where id = (select id from ids where tag = 'r1')), 'Thank you!', 'F. ... the reply is kept');
select is((select content_version from reviews.review where id = (select id from ids where tag = 'r1')), 0, 'F. ... no new content version');
select is((select count(*)::int from audit.audit_log where action = 'reviews.review.edit' and target_id = (select id from ids where tag = 'r1')::text), 0, 'F. ... and no audit row');
-- a real change: rating only
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'ed1', api.edit_my_review((select id from ids where tag = 'r1'), (select version from reviews.review where id = (select id from ids where tag = 'r1')), 5, 'Lovely', 'Packed well');
reset role;
select is((select r ->> 'status' from res where tag = 'ed1'), 'pending', 'F. a rating-only change goes back to pending');
select is((select status from reviews.review where id = (select id from ids where tag = 'r1')), 'pending', 'F. ... stored as pending');
select is((select seller_reply is null and seller_replied_at is null and moderated_by is null from reviews.review where id = (select id from ids where tag = 'r1')), true, 'F. ... reply, reply time and moderator are cleared');
select is((select content_version from reviews.review where id = (select id from ids where tag = 'r1')), 1, 'F. ... the content version moved');
select is((select review_count from reviews.rating_summary where product_id = 'b77d0000-0000-7000-8000-000000000001'), 2, 'F. ... the review left the summary');
select is((select rating_sum from reviews.rating_summary where product_id = 'b77d0000-0000-7000-8000-000000000001'), 7, 'F. ... (2 + 5)');
select is((select before ->> 'seller_reply' from audit.audit_log where action = 'reviews.review.edit' and target_id = (select id from ids where tag = 'r1')::text), 'Thank you!', 'F. the old reply stays in the audit row');
select is((select (before::text || after::text) like '%Packed well%' or (before::text || after::text) like '%Lovely%' from audit.audit_log where action = 'reviews.review.edit' and target_id = (select id from ids where tag = 'r1')::text), false, 'F. ... the customer''s words do not');
select is((select count(*)::int from jsonb_array_elements(api.list_product_reviews('b77d0000-0000-7000-8000-000000000001') -> 'items') i where i ->> 'id' = (select id::text from ids where tag = 'r1')), 0, 'F. the pending review is not in the public list');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((select x ->> 'status' from jsonb_array_elements(api.my_reviews('b77d0000-0000-7000-8000-000000000001')) x where x ->> 'id' = (select id::text from ids where tag = 'r1')), 'pending', 'F. the author sees it as pending');
select throws_ok($$select api.edit_my_review((select id from ids where tag = 'r1'), 0, 3)$$, 'P0001', 'stale_version', 'F. the version moved: the old one is stale');
reset role;
-- a moderator publishes it again: no second notification
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select api.review_moderate('review', (select id from ids where tag = 'r1'), 'publish');
reset role;
select is((select count(*)::int from notify.seller_notification where dedupe_key = 'review:' || (select id from ids where tag = 'r1')), 1, 'F. re-publication: still ONE notification for the review');
select is((select review_count from reviews.rating_summary where product_id = 'b77d0000-0000-7000-8000-000000000001'), 3, 'F. ... and the summary counts it again');
-- new words can be reported again
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is(api.report_review((select id from ids where tag = 'r1'), 'fake_or_paid') ->> 'already_reported', 'false', 'F. after an edit the new words can be reported again');
reset role;
-- editing a review closes the open reports about the old words
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'ed5', api.edit_my_review((select id from ids where tag = 'r5'), (select version from reviews.review where id = (select id from ids where tag = 'r5')), 5, 'Great', 'Fine work, call off');
reset role;
select is((select count(*)::int from reviews.review_report where review_id = (select id from ids where tag = 'r5') and resolution = 'edited'), 1, 'F. an edit resolves the open reports on the old words');
select is((select resolved_by from reviews.review_report where review_id = (select id from ids where tag = 'r5')), null, 'F. ... closed by the system, not by a person');
-- a pending review can be edited too (it was never published)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'ed1b', api.edit_my_review((select id from ids where tag = 'r1b'), (select version from reviews.review where id = (select id from ids where tag = 'r1b')), 4, 'Second', 'Another go, better');
reset role;
select is((select status from reviews.review where id = (select id from ids where tag = 'r1b')), 'pending', 'F. a pending review stays pending');
select is((select count(*)::int from platform.outbox_event where aggregate_type = 'review' and aggregate_id = (select id from ids where tag = 'r1b')::text and event_type = 'review.unpublished'), 0, 'F. ... and no unpublished event for a review that never was published');

-- ============================================================================
-- G. Delete own review
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.delete_my_review((select id from ids where tag = 'r1'), 0)$$, 'P0001', 'not_found', 'G. someone else''s review: not_found');
select throws_ok($$select api.delete_my_review((select id from ids where tag = 'r2'), -1)$$, 'P0001', 'stale_version', 'G. an old version: stale_version');
insert into res select 'del2', api.delete_my_review((select id from ids where tag = 'r2'), (select version from reviews.review where id = (select id from ids where tag = 'r2')));
select is((select r ->> 'status' from res where tag = 'del2'), 'removed', 'G. deleted');
select is(api.delete_my_review((select id from ids where tag = 'r2'), 0) ->> 'changed', 'false', 'G. a retry after success is harmless');
select is(api.my_review_eligibility('b77d0000-0000-7000-8000-000000000001') ->> 'reason', 'already_reviewed', 'G. the item stays "already reviewed" (developer choice, reversible)');
select throws_ok($$select api.submit_review((select id from ids where tag = 'i02'), 5)$$, 'P0001', 'already_reviewed', 'G. ... so no new review of it');
select throws_ok($$select api.edit_my_review((select id from ids where tag = 'r2'), 0, 3)$$, 'P0001', 'invalid_state', 'G. a deleted review cannot be edited');
reset role;
select is((select title is null and body is null and seller_reply is null and seller_replied_at is null and author_removed_at is not null and status = 'removed'
             from reviews.review where id = (select id from ids where tag = 'r2')), true, 'G. words and reply cleared, author_removed_at set');
select is((select rating from reviews.review where id = (select id from ids where tag = 'r2')), 2::smallint, 'G. the rating is kept on the row (anonymised on erasure)');
select is((select review_count from reviews.rating_summary where product_id = 'b77d0000-0000-7000-8000-000000000001'), 2, 'G. the review left the summary');
select is((select count(*)::int from audit.audit_log where action = 'reviews.review.delete' and target_id = (select id from ids where tag = 'r2')::text), 1, 'G. one audit row');
select is((select (before::text || after::text) like '%Meh jug%' from audit.audit_log where action = 'reviews.review.delete' and target_id = (select id from ids where tag = 'r2')::text), false, 'G. ... without the words');
-- a moderator removal is not an author delete, and it closes the open reports
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select api.review_moderate('review', (select id from ids where tag = 'r1'), 'remove', 'Removed for a test');
reset role;
select is((select count(*)::int from reviews.review_report where review_id = (select id from ids where tag = 'r1') and resolution = 'removed'), 1, 'G. removing a review closes its open reports');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.delete_my_review((select id from ids where tag = 'r1'), (select version from reviews.review where id = (select id from ids where tag = 'r1')))$$, 'P0001', 'invalid_state', 'G. a moderator-removed review cannot be deleted by the author');
select throws_ok($$select api.edit_my_review((select id from ids where tag = 'r1'), (select version from reviews.review where id = (select id from ids where tag = 'r1')), 3)$$, 'P0001', 'invalid_state', 'G. ... nor edited');
reset role;

-- ============================================================================
-- H. Edit window and the write rate limit
-- ============================================================================
-- 03 is delivered three days ago and reviews with no window in force
update oms."order" set placed_at = now() - interval '10 days' where id = (select id from ids where tag = 'o03');
update oms.shipment set status = 'delivered', delivered_at = now() - interval '3 days' where order_id = (select id from ids where tag = 'o03');
insert into oms.shipment_event (shipment_id, occurred_at, from_status, to_status, actor_role, source)
select s.id, now() - interval '3 days', 'out_for_delivery', 'delivered', 'seller', 'rpc' from oms.shipment s where s.order_id = (select id from ids where tag = 'o03');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'r3', api.submit_review((select id from ids where tag = 'i03'), 3, 'Okay', 'Fine enough', 'en');
reset role;
insert into ids select 'r3', (r ->> 'id')::uuid from res where tag = 'r3';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('reviews.edit_window_days', 'global', '1'::jsonb, 'int', tstzrange(now() - interval '1 minute', null, '[)'), 'b7700000-0000-7000-8000-0000000000a1', 'b7700000-0000-7000-8000-0000000000e1', 'pgTAP: edit window');
select is(reviews.edit_window_days(), 1, 'H. an approved row sets the edit window');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is((api.my_reviews('b77d0000-0000-7000-8000-000000000001') -> 0 ->> 'editable')::boolean, false, 'H. delivered 3 days ago with a 1-day window: not editable');
select throws_ok($$select api.edit_my_review((select id from ids where tag = 'r3'), (select version from reviews.review where id = (select id from ids where tag = 'r3')), 5)$$, 'P0001', 'window_closed', 'H. edit refused: window_closed');
select is(api.edit_my_review((select id from ids where tag = 'r3'), (select version from reviews.review where id = (select id from ids where tag = 'r3')), 3, 'Okay', 'Fine enough') ->> 'changed', 'false', 'H. a no-op is answered even after the window');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((select bool_and((x ->> 'editable')::boolean) from jsonb_array_elements(api.my_reviews('b77d0000-0000-7000-8000-000000000001')) x where x ->> 'status' <> 'removed'), true, 'H. a review delivered just now is still editable');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is(api.delete_my_review((select id from ids where tag = 'r3'), (select version from reviews.review where id = (select id from ids where tag = 'r3'))) ->> 'status', 'removed', 'H. delete is not bound by the edit window');
reset role;
delete from platform.config_value where key = 'reviews.edit_window_days';
select is(reviews.edit_window_days(), null, 'H. no row: no window again');

-- write rate: 01 has made two real edits (r1, r1b); a limit of 2 refuses the third
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('reviews.write_rate_per_hour', 'global', '2'::jsonb, 'int', tstzrange(now() - interval '1 minute', null, '[)'), 'b7700000-0000-7000-8000-0000000000a1', 'b7700000-0000-7000-8000-0000000000e1', 'pgTAP: write rate');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.edit_my_review((select id from ids where tag = 'r1b'), (select version from reviews.review where id = (select id from ids where tag = 'r1b')), 2, 'Second', 'Another go, worse')$$, 'P0001', 'rate_limited', 'H. a real edit over the hourly limit: rate_limited');
select is(api.edit_my_review((select id from ids where tag = 'r1b'), (select version from reviews.review where id = (select id from ids where tag = 'r1b')), 4, 'Second', 'Another go, better') ->> 'changed', 'false', 'H. ... a no-op is not counted');
reset role;
delete from platform.config_value where key = 'reviews.write_rate_per_hour';

-- ============================================================================
-- I. Privacy centre hooks
-- ============================================================================
insert into compliance.data_export_request (id, user_id, status) values ('b7700000-0000-7000-8000-0000000004e1', 'b7700000-0000-7000-8000-000000000005', 'building');
select is(jsonb_array_length(compliance.build_export('b7700000-0000-7000-8000-0000000004e1') -> 'review_reports'), 1, 'I. the export lists the reports the person made');
select is(compliance.build_export('b7700000-0000-7000-8000-0000000004e1') -> 'review_reports' -> 0 ->> 'note', 'call me', 'I. ... with their note');
select is(compliance.build_export('b7700000-0000-7000-8000-0000000004e1') ? 'recently_viewed', true, 'I. the 0078 section is still there');
select is(compliance.build_export('b7700000-0000-7000-8000-0000000004e1') -> 'addresses' -> 0 ? 'delivery_pin', true, 'I. the 0091 delivery pin is still there');
select is(compliance.build_export('b7700000-0000-7000-8000-0000000004e1') ? 'reviews', true, 'I. the 0077 reviews section is still there');
insert into compliance.erasure_request (id, user_id, status, requested_at, due_at)
values ('b7700000-0000-7000-8000-0000000004f1', 'b7700000-0000-7000-8000-000000000005', 'pending', now() - interval '30 days', now() - interval '1 day');
select is(compliance.erase_user('b7700000-0000-7000-8000-0000000004f1'), true, 'I. the erasure runs with reports in the mix');
select is((select note is null from reviews.review_report where reporter_id = 'b7700000-0000-7000-8000-000000000005' and review_id = (select id from ids where tag = 'r1')), true, 'I. the reporter''s note is blanked');
select is((select count(*)::int from reviews.review_report where reporter_id = 'b7700000-0000-7000-8000-000000000005'), 1, 'I. ... the report row stays, with the tombstone profile as reporter');
select is((select status from identity.user_profile where user_id = 'b7700000-0000-7000-8000-000000000005'), 'erased', 'I. ... and that profile holds no identity');
select is((select count(*)::int from reviews.review_report where reporter_id = 'b7700000-0000-7000-8000-000000000002' and note is not null), 2, 'I. another person''s report notes are untouched');

select * from finish();
rollback;
