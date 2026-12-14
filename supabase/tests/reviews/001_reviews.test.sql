-- pgTAP: reviews, questions, answers (migration 0077, DBSCHEMA 18 and C-78).
-- Orders are placed with the real api.place_order and confirmed with api.confirm_cod_order; "delivered" is a fixture (shipment
-- status plus the delivered event the 0071 writer records). Every caller is real (`set local role authenticated` +
-- request.jwt.claims). Ids are hex uuids prefixed b76; every count is scoped to fixture ids. The whole file is rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_table('reviews', t::name, 'A. reviews.' || t || ' exists') from unnest(array['review', 'question', 'answer', 'rating_summary']) t;
select is((select relrowsecurity from pg_class where oid = ('reviews.' || t)::regclass), true, 'A. RLS is on for reviews.' || t)
  from unnest(array['review', 'question', 'answer', 'rating_summary']) t;
select is(pg_get_userbyid((select relowner from pg_class where oid = ('reviews.' || t)::regclass))::text, 'r_reviews', 'A. reviews.' || t || ' is owned by r_reviews')
  from unnest(array['review', 'question', 'answer', 'rating_summary']) t;
select col_is_unique('reviews', 'review', 'order_item_id', 'A. one review per order item (the final guard)');
select is(has_table_privilege('anon', 'reviews.' || t, 'SELECT'), false, 'A. anon cannot read reviews.' || t || ' directly')
  from unnest(array['review', 'question', 'answer']) t;
select is(has_table_privilege(r, 'reviews.' || t, p), false, 'A. ' || r || ' cannot ' || p || ' reviews.' || t)
  from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['review', 'question', 'answer', 'rating_summary']) t,
       unnest(array['INSERT', 'UPDATE', 'DELETE']) p;
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'A. api.' || p.proname || ' is SECURITY DEFINER, empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace
   and p.proname in ('my_review_eligibility', 'submit_review', 'submit_question', 'answer_question', 'seller_reply_review', 'seller_reviews',
                     'seller_questions', 'review_moderation_queue', 'review_moderate', 'list_product_reviews', 'list_product_questions');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(rname, expected)
 cross join (values ('api.my_review_eligibility(uuid)'), ('api.submit_review(uuid,int,text,text,text,uuid[])'), ('api.submit_question(uuid,text)'),
                    ('api.answer_question(uuid,text,text)'), ('api.seller_reply_review(uuid,text)'), ('api.seller_reviews(int,jsonb,text)'),
                    ('api.seller_questions(int,jsonb,boolean)'), ('api.review_moderation_queue(text,int,jsonb)'),
                    ('api.review_moderate(text,uuid,text,text)')) f(fn);
select is(has_function_privilege(r, f.fn, 'EXECUTE'), true, 'A. ' || r || ' EXECUTE on ' || f.fn)
  from unnest(array['anon', 'authenticated']) r,
       (values ('api.list_product_reviews(uuid,int,timestamptz,uuid,int)'), ('api.list_product_questions(uuid,int,timestamptz,uuid)')) f(fn);
select is(has_function_privilege('service_role', f.fn, 'EXECUTE'), false, 'A. service_role EXECUTE on ' || f.fn)
  from (values ('api.list_product_reviews(uuid,int,timestamptz,uuid,int)'), ('api.list_product_questions(uuid,int,timestamptz,uuid)')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where a.grantee = 0 and ((p.pronamespace = 'reviews'::regnamespace)
               or (p.pronamespace = 'api'::regnamespace and (p.proname like 'list\_product\_%' or p.proname in
                   ('my_review_eligibility', 'submit_review', 'submit_question', 'answer_question', 'seller_reply_review', 'seller_reviews',
                    'seller_questions', 'review_moderation_queue', 'review_moderate')))) ), 0, 'A. none is executable by PUBLIC');
select is(reviews.window_days(), null, 'A. no config row: no review deadline');

-- ============================================================================
-- B. Fixtures (as the migrating role)
-- ============================================================================
create temp table res (tag text primary key, r jsonb);
create temp table ids (tag text primary key, id uuid);
grant all on res, ids to anon, authenticated;

-- users: 01..05 customers (04 never buys), a1 / a2 seller owners, e1 a platform moderator (AAL2)
insert into auth.users (id, email, phone)
select ('b7600000-0000-7000-8000-0000000000' || u)::uuid, 'pgt-rv-' || u || '@korza.internal', '91999976' || u
  from unnest(array['01', '02', '03', '04', '05', 'a1', 'a2', 'e1']) u;
insert into identity.user_profile (user_id, display_name)
select ('b7600000-0000-7000-8000-0000000000' || u)::uuid, 'Pgt ' || u || ' Surname'
  from unnest(array['01', '02', '03', '04', '05', 'a1', 'a2', 'e1']) u;
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('b7650000-0000-7000-8000-000000000001', 'b7600000-0000-7000-8000-0000000000a1', 'Rv Shop One', 'Rv Shop One Pvt Ltd', 'pgt-rv-s1', 'A', '08AAAAA7601A1Z5', '08', 'approved', 'enabled', now(), 'b7600000-0000-7000-8000-0000000000e1'),
  ('b7650000-0000-7000-8000-000000000002', 'b7600000-0000-7000-8000-0000000000a2', 'Rv Shop Two', null, 'pgt-rv-s2', 'B', null, '08', 'approved', 'enabled', now(), 'b7600000-0000-7000-8000-0000000000e1');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, 'b7600000-0000-7000-8000-0000000000e1'::uuid
  from (values ('b7600000-0000-7000-8000-0000000000a1', 'b7650000-0000-7000-8000-000000000001'),
               ('b7600000-0000-7000-8000-0000000000a2', 'b7650000-0000-7000-8000-000000000002')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), 'b7600000-0000-7000-8000-0000000000e1'::uuid, 'platform', r.id, 'active', 'b7600000-0000-7000-8000-0000000000a1'::uuid
  from identity.role r where r.code = 'catalog_moderator';
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('b7660000-0000-7000-8000-000000000001', 'b7650000-0000-7000-8000-000000000001', 'W1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('b7650000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('b7670000-0000-7000-8000-000000000001', 'pgt-rv-cat', 'Review Test Category', 'pgt-rv-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('b76d0000-0000-7000-8000-000000000001', 'b7650000-0000-7000-8000-000000000001', 'b7670000-0000-7000-8000-000000000001', 'Rv blue vase', '6913', 'published'),
  ('b76d0000-0000-7000-8000-000000000002', 'b7650000-0000-7000-8000-000000000001', 'b7670000-0000-7000-8000-000000000001', 'Rv draft jug', '6913', 'draft');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('b76a0000-0000-7000-8000-000000000001', 'b76d0000-0000-7000-8000-000000000001', 'RV', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('b76e0000-0000-7000-8000-000000000001', 'b76d0000-0000-7000-8000-000000000001', 'b7650000-0000-7000-8000-000000000001', 'pgt-rv-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('b76a0000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), 'b7600000-0000-7000-8000-0000000000e1');
select inventory.receive_stock('b76a0000-0000-7000-8000-000000000001', 'b7660000-0000-7000-8000-000000000001', 'b7650000-0000-7000-8000-000000000001', 100, 'b7600000-0000-7000-8000-0000000000e1');
-- a card row, so the aggregate consumer has something to update
insert into catalog.listing_card (listing_id, seller_id, slug, title, category_id, price_paise, mrp_paise, stock_type, in_stock, delivery_modes, updated_at)
values ('b76e0000-0000-7000-8000-000000000001', 'b7650000-0000-7000-8000-000000000001', 'pgt-rv-l1', 'Rv blue vase', 'b7670000-0000-7000-8000-000000000001',
        50000, 60000, 'ready', true, '{SELF}', now());

-- customers 01, 02, 03, 05 each buy the vase once (COD)
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('b76ad000-0000-7000-8000-0000000000' || n)::uuid, ('b7600000-0000-7000-8000-0000000000' || n)::uuid,
       'C' || n, '+9199997600' || n, n || ' Main Road', 'Jaipur', '08', '302001'
  from unnest(array['01', '02', '03', '05']) n;
insert into cart.cart (id, user_id, pincode)
select ('b76ca000-0000-7000-8000-0000000000' || n)::uuid, ('b7600000-0000-7000-8000-0000000000' || n)::uuid, '302001'
  from unnest(array['01', '02', '03', '05']) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('b76cb000-0000-7000-8000-0000000000' || n)::uuid, ('b76ca000-0000-7000-8000-0000000000' || n)::uuid,
       'b76a0000-0000-7000-8000-000000000001', 'b7650000-0000-7000-8000-000000000001', 1, '{}', 50000
  from unnest(array['01', '02', '03', '05']) n;

do $$
declare n text; v_res jsonb; v_oid uuid;
begin
  foreach n in array array['01', '02', '03', '05'] loop
    perform set_config('request.jwt.claims', json_build_object('sub', 'b7600000-0000-7000-8000-0000000000' || n, 'role', 'authenticated')::text, true);
    set local role authenticated;
    v_res := api.place_order('k-rv-' || n, 'cod', ('b76ad000-0000-7000-8000-0000000000' || n)::uuid);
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

-- ============================================================================
-- C. Eligibility
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.my_review_eligibility('b76d0000-0000-7000-8000-000000000001')$$, 'P0001', 'forbidden', 'C. eligibility without a user: forbidden');
select throws_ok($$select api.submit_review('b76d0000-0000-7000-8000-000000000001', 5)$$, 'P0001', 'forbidden', 'C. submit without a user: forbidden');
select throws_ok($$select api.submit_question('b76d0000-0000-7000-8000-000000000001', 'Is it dishwasher safe?')$$, 'P0001', 'forbidden', 'C. ask without a user: forbidden');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.my_review_eligibility('b76d0000-0000-7000-8000-000000000001') ->> 'eligible')::boolean, true, 'C. 01 (delivered) is eligible');
select is(api.my_review_eligibility('b76d0000-0000-7000-8000-000000000001') ->> 'order_item_id', (select id::text from ids where tag = 'i01'), 'C. ... for the item they bought');
select throws_ok($$select api.submit_review((select id from ids where tag = 'i01'), 0)$$, 'P0001', 'invalid_input', 'C. rating 0: invalid_input');
select throws_ok($$select api.submit_review((select id from ids where tag = 'i01'), 6)$$, 'P0001', 'invalid_input', 'C. rating 6: invalid_input');
select throws_ok($$select api.submit_review((select id from ids where tag = 'i01'), 5, null, null, 'fr')$$, 'P0001', 'invalid_input', 'C. unknown language: invalid_input');
select throws_ok($$select api.submit_review((select id from ids where tag = 'i01'), 5, repeat('x', 121))$$, 'P0001', 'invalid_input', 'C. title over 120: invalid_input');
select throws_ok($$select api.submit_review((select id from ids where tag = 'i01'), 5, null, null, 'en', array['b76f0000-0000-7000-8000-000000000001']::uuid[])$$,
                 'P0001', 'media_not_supported', 'C. a photo list is refused until review photos exist (known gap)');
select is((select count(*)::int from reviews.review where order_item_id = (select id from ids where tag = 'i01')), 0, 'C. ... and nothing was written');
-- another customer's item looks like a missing one
select throws_ok($$select api.submit_review((select id from ids where tag = 'i02'), 5)$$, 'P0001', 'not_found', 'C. 01 reviewing 02''s item: not_found');
select throws_ok($$select api.submit_review('b7600000-0000-7000-8000-000000000999', 5)$$, 'P0001', 'not_found', 'C. an unknown item: not_found');
insert into res select 'r1', api.submit_review((select id from ids where tag = 'i01'), 4, '  Lovely  ', 'Arrived well packed.', 'en');
select is((select r ->> 'status' from res where tag = 'r1'), 'pending', 'C. a new review is pending');
select throws_ok($$select api.submit_review((select id from ids where tag = 'i01'), 5)$$, 'P0001', 'already_reviewed', 'C. a second review of the same item: already_reviewed (clean error before the unique constraint)');
select is(api.my_review_eligibility('b76d0000-0000-7000-8000-000000000001') ->> 'reason', 'already_reviewed', 'C. eligibility now says already_reviewed');
select is(api.my_review_eligibility('b76d0000-0000-7000-8000-000000000001') -> 'review' ->> 'status', 'pending', 'C. ... and shows the pending review to its author');

select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is(api.my_review_eligibility('b76d0000-0000-7000-8000-000000000001') ->> 'reason', 'not_delivered', 'C. 03 (not delivered yet): not_delivered');
select is((api.my_review_eligibility('b76d0000-0000-7000-8000-000000000001') ->> 'eligible')::boolean, false, 'C. ... not eligible');
select throws_ok($$select api.submit_review((select id from ids where tag = 'i03'), 5)$$, 'P0001', 'not_delivered', 'C. 03 submitting: not_delivered');

select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select is(api.my_review_eligibility('b76d0000-0000-7000-8000-000000000001') ->> 'reason', 'not_purchased', 'C. 04 (never bought it): not_purchased');
select throws_ok($$select api.submit_review((select id from ids where tag = 'i02'), 5)$$, 'P0001', 'not_found', 'C. 04 using 02''s item: not_found');

select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'r2', api.submit_review((select id from ids where tag = 'i02'), 2, null, null, 'hi');
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'r5', api.submit_review((select id from ids where tag = 'i05'), 5, 'Great', 'Will buy again, call me on 99999 76005.', 'en');
reset role;
select is((select verified_purchase from reviews.review where id = (select (r ->> 'id')::uuid from res where tag = 'r1')), true, 'C. verified_purchase is always true on this path');
select is((select seller_id from reviews.review where id = (select (r ->> 'id')::uuid from res where tag = 'r1')), 'b7650000-0000-7000-8000-000000000001'::uuid, 'C. the seller comes from the order item');
select is((select title from reviews.review where id = (select (r ->> 'id')::uuid from res where tag = 'r1')), 'Lovely', 'C. the title is trimmed');

-- the review window: a row sets a deadline, measured from the delivered event
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('reviews.window_days', 'global', '1'::jsonb, 'int', tstzrange(now() - interval '1 minute', null, '[)'),
        'b7600000-0000-7000-8000-0000000000a1', 'b7600000-0000-7000-8000-0000000000e1', 'pgTAP: review window');
select is(reviews.window_days(), 1, 'C. an approved row sets the window');
-- 03 is delivered three days ago (the order is moved back too, so the event is not before it)
update oms."order" set placed_at = now() - interval '10 days' where id = (select id from ids where tag = 'o03');
update oms.shipment set status = 'delivered', delivered_at = now() - interval '3 days' where order_id = (select id from ids where tag = 'o03');
insert into oms.shipment_event (shipment_id, occurred_at, from_status, to_status, actor_role, source)
select s.id, now() - interval '3 days', 'out_for_delivery', 'delivered', 'seller', 'rpc' from oms.shipment s where s.order_id = (select id from ids where tag = 'o03');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is(api.my_review_eligibility('b76d0000-0000-7000-8000-000000000001') ->> 'reason', 'window_closed', 'C. delivered 3 days ago with a 1-day window: window_closed');
select throws_ok($$select api.submit_review((select id from ids where tag = 'i03'), 5)$$, 'P0001', 'window_closed', 'C. ... submit refused');
reset role;
delete from platform.config_value where key = 'reviews.window_days';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is((api.my_review_eligibility('b76d0000-0000-7000-8000-000000000001') ->> 'eligible')::boolean, true, 'C. with no config row there is no deadline: eligible');
reset role;

-- ============================================================================
-- D. Public reads before moderation, and RLS
-- ============================================================================
set local role anon;
select set_config('request.jwt.claims', '', true);
select is((api.list_product_reviews('b76d0000-0000-7000-8000-000000000001') -> 'summary' ->> 'count')::int, 0, 'D. anon: no published review yet, summary count 0');
select is(jsonb_array_length(api.list_product_reviews('b76d0000-0000-7000-8000-000000000001') -> 'items'), 0, 'D. anon sees no pending review');
select is(api.list_product_reviews('b76d0000-0000-7000-8000-000000000001') -> 'summary' -> 'histogram', '[0,0,0,0,0]'::jsonb, 'D. the empty histogram is five zeros');
select throws_ok($$select count(*) from reviews.review$$, '42501', null, 'D. anon cannot select reviews.review directly');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select is((select count(*)::int from reviews.review where product_id = 'b76d0000-0000-7000-8000-000000000001'), 0, 'D. a stranger (04) sees no pending review (RLS)');
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((select count(*)::int from reviews.review where product_id = 'b76d0000-0000-7000-8000-000000000001'), 1, 'D. the author (01) sees only their own pending review');
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is((select count(*)::int from reviews.review where product_id = 'b76d0000-0000-7000-8000-000000000001'), 3, 'D. the seller owner sees the reviews on their own seller id (pending too)');
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000a2","role":"authenticated"}', true);
select is((select count(*)::int from reviews.review where product_id = 'b76d0000-0000-7000-8000-000000000001'), 0, 'D. another seller sees none');
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select is((select count(*)::int from reviews.review where product_id = 'b76d0000-0000-7000-8000-000000000001'), 0, 'D. a moderator below AAL2 sees none (platform permission needs the token)');
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from reviews.review where product_id = 'b76d0000-0000-7000-8000-000000000001'), 3, 'D. a moderator at AAL2 sees all three pending reviews');
reset role;

-- ============================================================================
-- E. Moderation and the aggregate
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.review_moderate('review', (select (r ->> 'id')::uuid from res where tag = 'r1'), 'publish')$$, 'P0001', 'forbidden', 'E. a seller cannot moderate');
select throws_ok($$select api.review_moderation_queue('review')$$, 'P0001', 'forbidden', 'E. a seller cannot read the queue');
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select throws_ok($$select api.review_moderate('review', (select (r ->> 'id')::uuid from res where tag = 'r1'), 'publish')$$, 'P0001', 'forbidden', 'E. a moderator at AAL1 is refused');
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select is((api.review_moderation_queue('review', 50) ->> 'total')::int >= 3, true, 'E. the queue counts the pending reviews');
select is((select count(*)::int from jsonb_array_elements(api.review_moderation_queue('review', 50) -> 'items') i
            where (i ->> 'id')::uuid in (select (r ->> 'id')::uuid from res where tag in ('r1', 'r2', 'r5'))), 3, 'E. all three fixture reviews are in the queue');
select throws_ok($$select api.review_moderation_queue('banana')$$, 'P0001', 'invalid_input', 'E. an unknown kind: invalid_input');
select throws_ok($$select api.review_moderate('review', (select (r ->> 'id')::uuid from res where tag = 'r2'), 'reject')$$, 'P0001', 'invalid_input', 'E. reject without a reason: invalid_input');
select throws_ok($$select api.review_moderate('review', (select (r ->> 'id')::uuid from res where tag = 'r2'), 'remove', 'spam')$$, 'P0001', 'invalid_state', 'E. remove of a pending review: invalid_state');
select throws_ok($$select api.review_moderate('review', 'b7600000-0000-7000-8000-000000000999', 'publish')$$, 'P0001', 'not_found', 'E. unknown id: not_found');
select throws_ok($$select api.review_moderate('review', (select (r ->> 'id')::uuid from res where tag = 'r2'), 'burn')$$, 'P0001', 'invalid_input', 'E. unknown action: invalid_input');
reset role;

select is((select rating_avg from catalog.listing_card where listing_id = 'b76e0000-0000-7000-8000-000000000001'), null, 'E. before any publish the card has no average');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select is(api.review_moderate('review', (select (r ->> 'id')::uuid from res where tag = 'r1'), 'publish') ->> 'status', 'published', 'E. publish r1 (4 stars)');
reset role;
select is((select review_count from reviews.rating_summary where product_id = 'b76d0000-0000-7000-8000-000000000001'), 1, 'E. summary: one review');
select is((select histogram from reviews.rating_summary where product_id = 'b76d0000-0000-7000-8000-000000000001'), array[0, 0, 0, 1, 0], 'E. histogram: one four-star');
select is((select rating_avg from catalog.listing_card where listing_id = 'b76e0000-0000-7000-8000-000000000001'), 4.00::numeric, 'E. the card average is 4.00');
select is((select rating_count from catalog.listing_card where listing_id = 'b76e0000-0000-7000-8000-000000000001'), 1, 'E. the card count is 1');
select is((select count(*)::int from platform.outbox_event where event_type = 'review.published' and aggregate_id = (select (r ->> 'id') from res where tag = 'r1')), 1, 'E. one review.published event');
select is((select moderated_by from reviews.review where id = (select (r ->> 'id')::uuid from res where tag = 'r1')), 'b7600000-0000-7000-8000-0000000000e1'::uuid, 'E. the moderator is recorded');
select is((select count(*)::int from audit.audit_log where action = 'reviews.review.publish' and target_id = (select (r ->> 'id') from res where tag = 'r1')), 1, 'E. the decision is audited');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.review_moderate('review', (select (r ->> 'id')::uuid from res where tag = 'r1'), 'publish')$$, 'P0001', 'invalid_state', 'E. publishing twice: invalid_state');
select is(api.review_moderate('review', (select (r ->> 'id')::uuid from res where tag = 'r2'), 'publish') ->> 'status', 'published', 'E. publish r2 (2 stars)');
reset role;
select is((select review_count from reviews.rating_summary where product_id = 'b76d0000-0000-7000-8000-000000000001'), 2, 'E. summary: two reviews');
select is((select histogram from reviews.rating_summary where product_id = 'b76d0000-0000-7000-8000-000000000001'), array[0, 1, 0, 1, 0], 'E. histogram: a two-star and a four-star');
select is((select rating_avg from catalog.listing_card where listing_id = 'b76e0000-0000-7000-8000-000000000001'), 3.00::numeric, 'E. the card average is 3.00 (a low rating is not hidden)');

set local role anon;
select set_config('request.jwt.claims', '', true);
select is((api.list_product_reviews('b76d0000-0000-7000-8000-000000000001') -> 'summary' ->> 'count')::int, 2, 'E. anon: the summary counts the two published reviews');
select is((api.list_product_reviews('b76d0000-0000-7000-8000-000000000001') -> 'summary' ->> 'average')::numeric, 3.00::numeric, 'E. anon: average 3.00');
select is(jsonb_array_length(api.list_product_reviews('b76d0000-0000-7000-8000-000000000001') -> 'items'), 2, 'E. anon sees the two published, not the pending r5');
select is((select count(*)::int from jsonb_array_elements(api.list_product_reviews('b76d0000-0000-7000-8000-000000000001') -> 'items') i where i ->> 'reviewer' = 'Pgt'), 2, 'E. only the first name is shown');
select is((select count(*)::int from jsonb_array_elements(api.list_product_reviews('b76d0000-0000-7000-8000-000000000001', 10, null, null, 2) -> 'items')), 1, 'E. the star filter narrows the list ...');
select is((api.list_product_reviews('b76d0000-0000-7000-8000-000000000001', 10, null, null, 2) -> 'summary' ->> 'count')::int, 2, 'E. ... but never the summary');
select is((api.list_product_reviews('b76d0000-0000-7000-8000-000000000001', 1) ->> 'has_more')::boolean, true, 'E. paging: has_more with limit 1');
select is((select count(*)::int from jsonb_array_elements(api.list_product_reviews('b76d0000-0000-7000-8000-000000000001', 1, (api.list_product_reviews('b76d0000-0000-7000-8000-000000000001', 1) -> 'next' ->> 'before_at')::timestamptz, (api.list_product_reviews('b76d0000-0000-7000-8000-000000000001', 1) -> 'next' ->> 'before_id')::uuid) -> 'items')), 1, 'E. paging: the next page has the other review');
select throws_ok($$select api.list_product_reviews('b76d0000-0000-7000-8000-000000000001', 10, now(), null)$$, 'P0001', 'invalid_input', 'E. a half cursor: invalid_input');
reset role;

-- an unpublished review leaves the aggregate (and a removed review's author cannot republish it)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select is(api.review_moderate('review', (select (r ->> 'id')::uuid from res where tag = 'r2'), 'remove', 'abusive language') ->> 'status', 'removed', 'E. remove r2');
reset role;
select is((select review_count from reviews.rating_summary where product_id = 'b76d0000-0000-7000-8000-000000000001'), 1, 'E. summary reverts to one review');
select is((select histogram from reviews.rating_summary where product_id = 'b76d0000-0000-7000-8000-000000000001'), array[0, 0, 0, 1, 0], 'E. histogram reverts');
select is((select rating_avg from catalog.listing_card where listing_id = 'b76e0000-0000-7000-8000-000000000001'), 4.00::numeric, 'E. the card average reverts to 4.00');
select is((select count(*)::int from platform.outbox_event where event_type = 'review.unpublished' and aggregate_id = (select (r ->> 'id') from res where tag = 'r2')), 1, 'E. one review.unpublished event');
select is((select moderation_reason from reviews.review where id = (select (r ->> 'id')::uuid from res where tag = 'r2')), 'abusive language', 'E. the reason is stored');
set local role anon;
select is(jsonb_array_length(api.list_product_reviews('b76d0000-0000-7000-8000-000000000001') -> 'items'), 1, 'E. anon no longer sees the removed review');
reset role;
-- rejecting a pending review never touched the aggregate
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select is(api.review_moderate('review', (select (r ->> 'id')::uuid from res where tag = 'r5'), 'publish') ->> 'status', 'published', 'E. publish r5 (5 stars, for the privacy tests)');
reset role;
select is((select review_count from reviews.rating_summary where product_id = 'b76d0000-0000-7000-8000-000000000001'), 2, 'E. summary: r1 and r5');

-- ============================================================================
-- F. Seller reply
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000a2","role":"authenticated"}', true);
select throws_ok($$select api.seller_reply_review((select (r ->> 'id')::uuid from res where tag = 'r1'), 'Thank you!')$$, 'P0001', 'not_found', 'F. another seller cannot reply (not_found)');
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.seller_reply_review((select (r ->> 'id')::uuid from res where tag = 'r1'), 'Thank you!')$$, 'P0001', 'not_found', 'F. a customer cannot reply (not_found)');
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select api.seller_reply_review((select (r ->> 'id')::uuid from res where tag = 'r2'), 'Sorry to hear that.')$$, 'P0001', 'invalid_state', 'F. no reply to a removed review');
select throws_ok($$select api.seller_reply_review((select (r ->> 'id')::uuid from res where tag = 'r1'), 'x')$$, 'P0001', 'invalid_input', 'F. a one-character reply: invalid_input');
select is(api.seller_reply_review((select (r ->> 'id')::uuid from res where tag = 'r1'), '  Thank you!  ') ->> 'seller_reply', 'Thank you!', 'F. the owner replies to a published review');
select throws_ok($$select api.seller_reply_review((select (r ->> 'id')::uuid from res where tag = 'r1'), 'Again')$$, 'P0001', 'already_replied', 'F. one reply per review');
select is((select count(*)::int from jsonb_array_elements(api.seller_reviews(10) -> 'items') i where i ->> 'seller_reply' = 'Thank you!'), 1, 'F. api.seller_reviews shows the reply');
select is((select count(*)::int from jsonb_array_elements(api.seller_reviews(50, null, 'published') -> 'items') i where (i ->> 'status') <> 'published'), 0, 'F. the status filter works');
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000a2","role":"authenticated"}', true);
select is(jsonb_array_length(api.seller_reviews(50) -> 'items'), 0, 'F. another seller sees none of them');
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.seller_reviews(10)$$, 'P0001', 'forbidden', 'F. a customer cannot list seller reviews');
reset role;
select is((select seller_replied_at is not null from reviews.review where id = (select (r ->> 'id')::uuid from res where tag = 'r1')), true, 'F. replied_at is set');
set local role anon;
select is((select count(*)::int from jsonb_array_elements(api.list_product_reviews('b76d0000-0000-7000-8000-000000000001') -> 'items') i where i ->> 'seller_reply' = 'Thank you!'), 1, 'F. the public list carries the reply inline');
reset role;

-- ============================================================================
-- G. Questions and answers
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select throws_ok($$select api.submit_question('b76d0000-0000-7000-8000-000000000001', 'Hi')$$, 'P0001', 'invalid_input', 'G. a 2-character question: invalid_input');
select throws_ok($$select api.submit_question('b76d0000-0000-7000-8000-000000000002', 'Is it dishwasher safe?')$$, 'P0001', 'not_found', 'G. a question on an unpublished product: not_found');
insert into res select 'q1', api.submit_question('b76d0000-0000-7000-8000-000000000001', 'Is it dishwasher safe?');
insert into res select 'q2', api.submit_question('b76d0000-0000-7000-8000-000000000001', 'Does it come with a lid?');
select is((select r ->> 'status' from res where tag = 'q1'), 'pending', 'G. a question starts pending');
select throws_ok($$select api.answer_question((select (r ->> 'id')::uuid from res where tag = 'q1'), 'Yes, it is.', 'customer')$$, 'P0001', 'not_found', 'G. a pending question cannot be answered');
reset role;
set local role anon;
select is(jsonb_array_length(api.list_product_questions('b76d0000-0000-7000-8000-000000000001') -> 'items'), 0, 'G. anon sees no pending question');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select is((api.review_moderation_queue('question', 50) ->> 'total')::int >= 2, true, 'G. the question queue counts them');
select is(api.review_moderate('question', (select (r ->> 'id')::uuid from res where tag = 'q1'), 'publish') ->> 'status', 'published', 'G. publish q1');
select is(api.review_moderate('question', (select (r ->> 'id')::uuid from res where tag = 'q2'), 'reject', 'off topic') ->> 'status', 'rejected', 'G. reject q2 with a reason');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000a2","role":"authenticated"}', true);
select throws_ok($$select api.answer_question((select (r ->> 'id')::uuid from res where tag = 'q1'), 'It is safe.', 'seller')$$, 'P0001', 'forbidden', 'G. another seller cannot answer as the seller');
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.answer_question((select (r ->> 'id')::uuid from res where tag = 'q1'), 'It is safe.', 'seller')$$, 'P0001', 'forbidden', 'G. a customer cannot answer as the seller');
select throws_ok($$select api.answer_question((select (r ->> 'id')::uuid from res where tag = 'q1'), 'It is safe.', 'staff')$$, 'P0001', 'forbidden', 'G. a customer cannot answer as staff');
select throws_ok($$select api.answer_question((select (r ->> 'id')::uuid from res where tag = 'q1'), 'It is safe.', 'robot')$$, 'P0001', 'invalid_input', 'G. unknown answerer type: invalid_input');
insert into res select 'a1', api.answer_question((select (r ->> 'id')::uuid from res where tag = 'q1'), 'I use it in the dishwasher.', 'customer');
select is((select r ->> 'status' from res where tag = 'a1'), 'pending', 'G. a customer answer is pending');
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
insert into res select 'a2', api.answer_question((select (r ->> 'id')::uuid from res where tag = 'q1'), 'Hand wash is best.', 'seller');
select is((select r ->> 'status' from res where tag = 'a2'), 'published', 'G. the seller''s answer about their own product is shown at once');
select is((api.seller_questions(10) -> 'items' -> 0 ->> 'answers')::int, 1, 'G. api.seller_questions counts the published answer');
select is(jsonb_array_length(api.seller_questions(10, null, true) -> 'items'), 0, 'G. ... so q1 is no longer unanswered');
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
insert into res select 'a3', api.answer_question((select (r ->> 'id')::uuid from res where tag = 'q1'), 'Korza team: top rack only.', 'staff');
select is((select r ->> 'status' from res where tag = 'a3'), 'pending', 'G. a staff answer is pending too (the PRD does not mark staff content as trusted)');
select throws_ok($$select api.review_moderate('answer', (select (r ->> 'id')::uuid from res where tag = 'a3'), 'publish')$$, 'P0001', 'own_content', 'G. a moderator cannot moderate their own answer');
select is((api.review_moderation_queue('answer', 50) ->> 'total')::int >= 2, true, 'G. the answer queue counts the pending answers');
select is((select count(*)::int from jsonb_array_elements(api.review_moderation_queue('answer', 50) -> 'items') i where (i ->> 'own_content')::boolean), 1, 'G. the queue flags the moderator''s own answer');
select is(api.review_moderate('answer', (select (r ->> 'id')::uuid from res where tag = 'a1'), 'publish') ->> 'status', 'published', 'G. publish the customer answer');
reset role;
set local role anon;
select is(jsonb_array_length(api.list_product_questions('b76d0000-0000-7000-8000-000000000001') -> 'items'), 1, 'G. anon sees one published question (q1; q2 was rejected)');
select is(jsonb_array_length(api.list_product_questions('b76d0000-0000-7000-8000-000000000001') -> 'items' -> 0 -> 'answers'), 2, 'G. ... with its two published answers, not the pending staff one');
reset role;

-- ============================================================================
-- H. Privacy centre: the export includes it, the erasure anonymises it, the 0064 flow still works
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7600000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'q5', api.submit_question('b76d0000-0000-7000-8000-000000000001', 'What is the height of it?');
reset role;
insert into compliance.data_export_request (id, user_id, status) values ('b7600000-0000-7000-8000-0000000004e1', 'b7600000-0000-7000-8000-000000000005', 'building');
select is(jsonb_array_length(compliance.build_export('b7600000-0000-7000-8000-0000000004e1') -> 'reviews'), 1, 'H. the export lists the person''s review');
select is(compliance.build_export('b7600000-0000-7000-8000-0000000004e1') -> 'reviews' -> 0 ->> 'body', 'Will buy again, call me on 99999 76005.', 'H. ... with its text');
select is(jsonb_array_length(compliance.build_export('b7600000-0000-7000-8000-0000000004e1') -> 'questions'), 1, 'H. ... and their question');
select is(compliance.build_export('b7600000-0000-7000-8000-0000000004e1') ? 'wishlist', true, 'H. the 0068 wishlist section is still there');
select is(compliance.build_export('b7600000-0000-7000-8000-0000000004e1') ? 'orders', true, 'H. the 0064 orders section is still there');
insert into compliance.erasure_request (id, user_id, status, requested_at, due_at)
values ('b7600000-0000-7000-8000-0000000004f1', 'b7600000-0000-7000-8000-000000000005', 'pending', now() - interval '30 days', now() - interval '1 day');
select is(compliance.erase_user('b7600000-0000-7000-8000-0000000004f1'), true, 'H. the erasure runs with reviews in the mix');
select is((select status from compliance.erasure_request where id = 'b7600000-0000-7000-8000-0000000004f1'), 'completed', 'H. ... and completes');
select is((select title is null and body is null and cardinality(media_ids) = 0 from reviews.review where id = (select (r ->> 'id')::uuid from res where tag = 'r5')), true, 'H. the review''s title, body and media are gone');
select is((select rating from reviews.review where id = (select (r ->> 'id')::uuid from res where tag = 'r5')), 5::smallint, 'H. the rating stays');
select is((select status from reviews.review where id = (select (r ->> 'id')::uuid from res where tag = 'r5')), 'published', 'H. ... still published');
select is((select review_count from reviews.rating_summary where product_id = 'b76d0000-0000-7000-8000-000000000001'), 2, 'H. the product''s aggregate is unchanged');
select is((select body from reviews.question where id = (select (r ->> 'id')::uuid from res where tag = 'q5')), '[removed]', 'H. the question text is replaced');
select is((select body from reviews.question where id = (select (r ->> 'id')::uuid from res where tag = 'q1')), 'Is it dishwasher safe?', 'H. another person''s question is untouched');
select is((select body from reviews.review where id = (select (r ->> 'id')::uuid from res where tag = 'r1')), 'Arrived well packed.', 'H. another person''s review is untouched');
select is((select status from identity.user_profile where user_id = 'b7600000-0000-7000-8000-000000000005'), 'erased', 'H. the profile is a tombstone (0064 flow)');
set local role anon;
select is((select count(*)::int from jsonb_array_elements(api.list_product_reviews('b76d0000-0000-7000-8000-000000000001') -> 'items') i where i ->> 'reviewer' is null), 1, 'H. an erased reviewer has no name in the public list');
reset role;

select * from finish();
rollback;
