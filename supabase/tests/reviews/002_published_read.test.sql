-- pgTAP: api.review_moderation_published (migration 0086, DBSCHEMA C-88). Fixtures are rows inserted directly as the migrating role
-- (the order, its items and the reviews/questions/answers in each status); every caller is real (`set local role authenticated` plus
-- request.jwt.claims). Ids use the 'e8300000' prefix; every count is scoped to fixture ids. The whole file is rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- users: 01 and 02 customers, 03 catalog moderator (staff_membership), 04 plain user, 05 seller owner
insert into auth.users (id, email)
select ('e8300000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-rvp-' || n || '@korza.internal' from generate_series(1, 5) n;
insert into identity.user_profile (user_id, display_name)
select ('e8300000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'Rvp User ' || n from generate_series(1, 5) n;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), 'e8300000-0000-7000-8000-000000000003'::uuid, 'platform', r.id, 'active', 'e8300000-0000-7000-8000-000000000005'::uuid
  from identity.role r where r.code = 'catalog_moderator';
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('e8300000-0000-7000-8000-000000000011', 'e8300000-0000-7000-8000-000000000005', 'Rvp Seller', 'pgt-rvp-s1', 'B', '29', 'approved', now(), '00000000-0000-7000-8000-0000000000ff');
insert into catalog.category (id, slug, name, path) values ('e8300000-0000-7000-8000-000000000021', 'pgt-rvp-cat', 'Rvp Category', 'pgt-rvp-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values ('e8300000-0000-7000-8000-0000000000d1', 'e8300000-0000-7000-8000-000000000011', 'e8300000-0000-7000-8000-000000000021', 'Rvp lamp', '6913', 'published');
insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to,
                         items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
values ('e8300000-0000-7000-8000-000000000031', 'RVPTEST-O1', 'e8300000-0000-7000-8000-000000000001', 'confirmed', 'cod', '07', '{"line1":"pgtap"}',
        10000, 10000, '{}', 'rvptest:o1', now() + interval '15 minutes');
-- six order items (line 1..6), one per review
insert into oms.order_item (id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, seller_legal_name, seller_tax_id,
                            tax_segment, hsn, gst_rate_bps, place_of_supply_state, mrp_paise, unit_price_paise, taxable_value_paise,
                            line_total_paise, commission_rate_bps, commission_rate_id, fee_config_version, stock_type, return_policy, delivery_mode)
select ('e8300000-0000-7000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'e8300000-0000-7000-8000-000000000031', n::smallint,
       'e8300000-0000-7000-8000-000000000011', 'e8300000-0000-7000-8000-0000000000d1', gen_random_uuid(), 1, '{}', 'x', 'y', 'A', '6911',
       0, '07', 0, 0, 0, 0, 0, 7, 'v1', 'ready', '{}', 'SELF'
  from generate_series(1, 6) n;
-- reviews: 01 published (oldest), 02 published, 03 published by the moderator (own content), 04 pending, 05 rejected, 06 removed
insert into reviews.review (id, order_item_id, product_id, seller_id, customer_id, rating, title, body, status, created_at)
select ('e8300000-0000-7000-8000-0000000002' || lpad(n::text, 2, '0'))::uuid, ('e8300000-0000-7000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid,
       'e8300000-0000-7000-8000-0000000000d1', 'e8300000-0000-7000-8000-000000000011',
       case when n = 3 then 'e8300000-0000-7000-8000-000000000003' else 'e8300000-0000-7000-8000-000000000001' end::uuid,
       4, 'Title ' || n, 'Body ' || n,
       (array['published', 'published', 'published', 'pending', 'rejected', 'removed'])[n], now() - make_interval(mins => 60 - n * 5)
  from generate_series(1, 6) n;
-- questions: 01 published, 02 published, 03 pending, 04 rejected, 05 removed
insert into reviews.question (id, product_id, customer_id, body, status, created_at)
select ('e8300000-0000-7000-8000-0000000003' || lpad(n::text, 2, '0'))::uuid, 'e8300000-0000-7000-8000-0000000000d1',
       'e8300000-0000-7000-8000-000000000002', 'Question number ' || n || '?', (array['published', 'published', 'pending', 'rejected', 'removed'])[n],
       now() - make_interval(mins => 60 - n * 5)
  from generate_series(1, 5) n;
-- answers (all on question 01): 01 published, 02 pending, 03 rejected, 04 removed
insert into reviews.answer (id, question_id, answered_by, answerer_type, body, status, created_at)
select ('e8300000-0000-7000-8000-0000000004' || lpad(n::text, 2, '0'))::uuid, 'e8300000-0000-7000-8000-000000000301',
       'e8300000-0000-7000-8000-000000000005', 'seller', 'Answer number ' || n, (array['published', 'pending', 'rejected', 'removed'])[n],
       now() - make_interval(mins => 60 - n * 5)
  from generate_series(1, 4) n;

create function pg_temp.as_user(p_n int, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'e8300000-0000-7000-8000-0000000000' || lpad(p_n::text, 2, '0'),
                     'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.as_user(int, text) to public;
create temp table res (tag text, r jsonb);
grant all on res to public;

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select ok(p.prosecdef and p.proconfig @> array['search_path=""'], 'A. api.review_moderation_published is SECURITY DEFINER, empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = 'review_moderation_published';
select is(has_function_privilege(r, 'api.review_moderation_published(text,int,jsonb)', 'EXECUTE'), r = 'authenticated', 'A. ' || r || ' EXECUTE')
  from unnest(array['anon', 'service_role', 'authenticated']) r;
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where a.grantee = 0 and p.pronamespace = 'api'::regnamespace and p.proname = 'review_moderation_published'), 0, 'A. not executable by PUBLIC');

-- ============================================================================
-- B. Who may call it
-- ============================================================================
reset role;
select pg_temp.as_user(4);
select throws_ok($$select api.review_moderation_published('review')$$, 'P0001', 'forbidden', 'B. a plain signed-in user is refused');
select pg_temp.as_user(1);
select throws_ok($$select api.review_moderation_published('question')$$, 'P0001', 'forbidden', 'B. a customer is refused');
select pg_temp.as_user(3, 'aal1');
select throws_ok($$select api.review_moderation_published('review')$$, 'P0001', 'forbidden', 'B. a moderator on AAL1 is refused (platform permission needs AAL2)');
reset role;
select set_config('request.jwt.claims', '', true);
set local role authenticated;
select throws_ok($$select api.review_moderation_published('review')$$, 'P0001', 'forbidden', 'B. no JWT subject is refused');

-- ============================================================================
-- C. Reviews: published only, newest first, paging
-- ============================================================================
select pg_temp.as_user(3);
insert into res select 'rv', api.review_moderation_published('review', 50);
select is((select r ->> 'kind' from res where tag = 'rv'), 'review', 'C. kind echoed');
select is((select jsonb_agg(i ->> 'id') from res, jsonb_array_elements(r -> 'items') i where tag = 'rv' and i ->> 'id' like 'e8300000-%'),
          '["e8300000-0000-7000-8000-000000000203","e8300000-0000-7000-8000-000000000202","e8300000-0000-7000-8000-000000000201"]'::jsonb,
          'C. the three published reviews, newest first; pending, rejected and removed are absent');
select ok((select (r ->> 'total')::int >= 3 from res where tag = 'rv'), 'C. total counts published rows');
select is((select (i ->> 'own_content')::boolean from res, jsonb_array_elements(r -> 'items') i where tag = 'rv' and i ->> 'id' = 'e8300000-0000-7000-8000-000000000203'),
          true, 'C. the moderator''s own review is flagged');
select is((select i ->> 'reviewer' from res, jsonb_array_elements(r -> 'items') i where tag = 'rv' and i ->> 'id' = 'e8300000-0000-7000-8000-000000000201'),
          'Rvp', 'C. only the reviewer''s first name is returned');
-- paging with limit 1 over the whole table: the keyset walks without repeating or skipping a fixture row
create temp table walk (n int, id text);
grant all on walk to public;
do $$
declare v_after jsonb := null; v_res jsonb; v_i int := 0;
begin
  loop
    v_res := api.review_moderation_published('review', 1, v_after);
    v_i := v_i + 1;
    insert into walk values (v_i, v_res -> 'items' -> 0 ->> 'id');
    v_after := nullif(v_res -> 'next', 'null'::jsonb);
    exit when v_after is null or v_i > 500;
  end loop;
end $$;
select is((select count(*)::int from walk where id like 'e8300000-%'), 3, 'C. paging one at a time visits each published fixture review once');
select is((select count(*)::int from (select id from walk group by id having count(*) > 1) d), 0, 'C. paging never repeats a row');

-- ============================================================================
-- D. Questions and answers
-- ============================================================================
insert into res select 'q', api.review_moderation_published('question', 50);
select is((select jsonb_agg(i ->> 'id') from res, jsonb_array_elements(r -> 'items') i where tag = 'q' and i ->> 'id' like 'e8300000-%'),
          '["e8300000-0000-7000-8000-000000000302","e8300000-0000-7000-8000-000000000301"]'::jsonb,
          'D. only the two published questions, newest first');
insert into res select 'a', api.review_moderation_published('answer', 50);
select is((select jsonb_agg(i ->> 'id') from res, jsonb_array_elements(r -> 'items') i where tag = 'a' and i ->> 'id' like 'e8300000-%'),
          '["e8300000-0000-7000-8000-000000000401"]'::jsonb, 'D. only the published answer');
select is((select i ->> 'question' from res, jsonb_array_elements(r -> 'items') i where tag = 'a' and i ->> 'id' = 'e8300000-0000-7000-8000-000000000401'),
          'Question number 1?', 'D. the answer carries its question');

-- ============================================================================
-- E. Validation, and the loop with review_moderate(remove)
-- ============================================================================
select throws_ok($$select api.review_moderation_published('banana')$$, 'P0001', 'invalid_input', 'E. unknown kind');
select throws_ok($$select api.review_moderation_published('review', 0)$$, 'P0001', 'invalid_input', 'E. limit below 1');
select throws_ok($$select api.review_moderation_published('review', 5, '{"created_at":"not a date","id":"x"}'::jsonb)$$, 'P0001', 'invalid_input', 'E. a bad cursor');
select throws_ok($$select api.review_moderation_published('review', 5, '{"created_at":"2026-01-01T00:00:00Z"}'::jsonb)$$, 'P0001', 'invalid_input', 'E. a cursor without an id');
select is(api.review_moderate('review', 'e8300000-0000-7000-8000-000000000201', 'remove', 'Contains a phone number') ->> 'status', 'removed',
          'E. a listed review can be removed');
select is((select count(*)::int from jsonb_array_elements(api.review_moderation_published('review', 50) -> 'items') i where i ->> 'id' like 'e8300000-%'), 2,
          'E. the removed review no longer appears');
select is((select count(*)::int from jsonb_array_elements(api.review_moderation_published('question', 50) -> 'items') i where i ->> 'id' like 'e8300000-%'), 2,
          'E. questions are unaffected');

reset role;
select * from finish();
rollback;
