-- pgTAP: published answers on api.seller_questions (migration 0272, DBSCHEMA C-272). Ids are hex uuids prefixed 52720. Fixtures roll back.
begin;
set local search_path to extensions, public;
select no_plan();

-- fixtures: seller S1 (owner o1, delivery agent ag1), seller S2 (owner o2); customer c1 (display name "Asha Verma"), staff st1; one product per seller
insert into auth.users (id, email) select ('52720000-0000-7000-8000-0000000000' || n)::uuid, 'pgt-0272-' || n || '@korza.internal' from unnest(array['a1','a2','d1','c1','e1']) n;
insert into identity.user_profile (user_id, display_name) values
  ('52720000-0000-7000-8000-0000000000a1', 'Meera Shah'), ('52720000-0000-7000-8000-0000000000a2', 'Other Owner'),
  ('52720000-0000-7000-8000-0000000000d1', 'Agent'), ('52720000-0000-7000-8000-0000000000c1', 'Asha Verma'), ('52720000-0000-7000-8000-0000000000e1', 'Support Person');
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, home_state_code, status, cod_status, approved_at, approved_by)
values ('52720000-0000-7000-8000-000000000051', '52720000-0000-7000-8000-0000000000a1', 'Qa 1', 'Qa 1', 'qa0272-1', 'B', '08', 'approved', 'enabled', now(), '52720000-0000-7000-8000-0000000000e1'),
       ('52720000-0000-7000-8000-000000000052', '52720000-0000-7000-8000-0000000000a2', 'Qa 2', 'Qa 2', 'qa0272-2', 'B', '08', 'approved', 'enabled', now(), '52720000-0000-7000-8000-0000000000e1');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('52720000-0000-7000-8000-0000000000a1', 'seller_owner', '52720000-0000-7000-8000-000000000051'),
               ('52720000-0000-7000-8000-0000000000a2', 'seller_owner', '52720000-0000-7000-8000-000000000052'),
               ('52720000-0000-7000-8000-0000000000d1', 'seller_delivery_agent', '52720000-0000-7000-8000-000000000051')) u(uid, code, sid)
  join identity.role r on r.code = u.code;
insert into catalog.category (id, slug, name, path) values ('52720000-0000-7000-8000-000000000071', 'qa0272-cat', 'Qa Category', 'qa0272-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('52720000-0000-7000-8000-0000000000b1', '52720000-0000-7000-8000-000000000051', '52720000-0000-7000-8000-000000000071', 'Qa product 1', '6911', 'published'),
  ('52720000-0000-7000-8000-0000000000b2', '52720000-0000-7000-8000-000000000052', '52720000-0000-7000-8000-000000000071', 'Qa product 2', '6911', 'published');
insert into reviews.question (id, product_id, customer_id, body, status) values
  ('52720000-0000-7000-8000-0000000000f1', '52720000-0000-7000-8000-0000000000b1', '52720000-0000-7000-8000-0000000000c1', 'Is it dishwasher safe?', 'published'),
  ('52720000-0000-7000-8000-0000000000f2', '52720000-0000-7000-8000-0000000000b1', '52720000-0000-7000-8000-0000000000c1', 'Is it microwave safe?', 'published'),
  ('52720000-0000-7000-8000-0000000000f3', '52720000-0000-7000-8000-0000000000b2', '52720000-0000-7000-8000-0000000000c1', 'Other shop question', 'published');
insert into reviews.answer (id, question_id, answered_by, answerer_type, body, status, created_at) values
  ('52720000-0000-7000-8000-0000000000a9', '52720000-0000-7000-8000-0000000000f1', '52720000-0000-7000-8000-0000000000a1', 'seller', 'Hand wash is best.', 'published', now() - interval '2 hours'),
  ('52720000-0000-7000-8000-0000000000aa', '52720000-0000-7000-8000-0000000000f1', '52720000-0000-7000-8000-0000000000c1', 'customer', 'I run it in the dishwasher, fine so far.', 'published', now() - interval '1 hour'),
  ('52720000-0000-7000-8000-0000000000ab', '52720000-0000-7000-8000-0000000000f1', '52720000-0000-7000-8000-0000000000e1', 'staff', 'Staff note about care.', 'published', now()),
  ('52720000-0000-7000-8000-0000000000ac', '52720000-0000-7000-8000-0000000000f1', '52720000-0000-7000-8000-0000000000c1', 'customer', 'A pending answer.', 'pending', now()),
  ('52720000-0000-7000-8000-0000000000ad', '52720000-0000-7000-8000-0000000000f1', '52720000-0000-7000-8000-0000000000c1', 'customer', 'A rejected answer.', 'rejected', now()),
  ('52720000-0000-7000-8000-0000000000ae', '52720000-0000-7000-8000-0000000000f3', '52720000-0000-7000-8000-0000000000a2', 'seller', 'Other shop answer.', 'published', now());
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- A. structure: still one function, still SECURITY DEFINER, not executable by PUBLIC or anon
select is((select count(*)::int from pg_proc where pronamespace = 'api'::regnamespace and proname = 'seller_questions'), 1, 'A. one seller_questions');
select is(has_function_privilege('anon', 'api.seller_questions(int,jsonb,boolean)', 'EXECUTE'), false, 'A. anon cannot execute');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where p.pronamespace = 'api'::regnamespace and a.grantee = 0 and p.proname = 'seller_questions'), 0, 'A. not executable by PUBLIC');

-- B. the owner
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"52720000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
insert into res select 'r1', api.seller_questions(10);
select is(jsonb_array_length((select r -> 'items' from res where tag = 'r1')), 2, 'B. the owner sees only the two questions on their own product');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'items' -> 0 from res where tag = 'r1')) k),
          array['answer_items', 'answers', 'body', 'created_at', 'id', 'product_id', 'product_title'], 'B. an item has the old keys plus answer_items');
select is((select (i ->> 'answers')::int from jsonb_array_elements((select r -> 'items' from res where tag = 'r1')) i where i ->> 'id' = '52720000-0000-7000-8000-0000000000f1'), 3,
          'B. answers is still the count of published answers');
select is((select jsonb_array_length(i -> 'answer_items') from jsonb_array_elements((select r -> 'items' from res where tag = 'r1')) i where i ->> 'id' = '52720000-0000-7000-8000-0000000000f1'), 3,
          'B. the answered question lists its three published answers (pending and rejected are left out)');
select is((select jsonb_array_length(i -> 'answer_items') from jsonb_array_elements((select r -> 'items' from res where tag = 'r1')) i where i ->> 'id' = '52720000-0000-7000-8000-0000000000f2'), 0,
          'B. an unanswered question has an empty list');
create temp table ai as select a from jsonb_array_elements((select i -> 'answer_items' from jsonb_array_elements((select r -> 'items' from res where tag = 'r1')) i where i ->> 'id' = '52720000-0000-7000-8000-0000000000f1')) with ordinality t(a, n) order by n;
grant select on ai to authenticated;
select is((select array_agg(k order by k) from jsonb_object_keys((select a from ai limit 1)) k), array['answered_at', 'answered_by_name', 'answerer_type', 'body', 'id'], 'B. an answer has exactly id, body, time, type and first name (no user id)');
select is((select array_agg(a ->> 'answerer_type') from ai), array['seller', 'customer', 'staff'], 'B. oldest first');
select is((select array_agg(a ->> 'answered_by_name') from ai), array['Meera', 'Asha', null], 'B. first name only; staff has no name');
select ok(not ((select r::text from res where tag = 'r1') ~ 'Verma|Shah|Support Person|52720000-0000-7000-8000-0000000000e1'), 'B. no surname and no user id anywhere in the answer');
select ok(not ((select r::text from res where tag = 'r1') ~ 'pending answer|rejected answer|Other shop'), 'B. nothing pending, rejected or from another shop');
select is(jsonb_array_length(api.seller_questions(10, null, true) -> 'items'), 1, 'B. the unanswered filter still works (only q2)');

-- C. another seller sees only theirs
select set_config('request.jwt.claims', '{"sub":"52720000-0000-7000-8000-0000000000a2","role":"authenticated"}', true);
select is((select jsonb_agg(i ->> 'body') from jsonb_array_elements(api.seller_questions(10) -> 'items') i), '["Other shop question"]'::jsonb, 'C. the other seller sees only their own question');
select is(api.seller_questions(10) -> 'items' -> 0 -> 'answer_items' -> 0 ->> 'body', 'Other shop answer.', 'C. with their own answer');

-- D. a delivery-agent-only user is still refused; so is a plain user
select set_config('request.jwt.claims', '{"sub":"52720000-0000-7000-8000-0000000000d1","role":"authenticated"}', true);
select throws_ok($$select api.seller_questions()$$, 'P0001', 'forbidden', 'D. a delivery agent only: forbidden');
select set_config('request.jwt.claims', '{"sub":"52720000-0000-7000-8000-0000000000c1","role":"authenticated"}', true);
select throws_ok($$select api.seller_questions()$$, 'P0001', 'forbidden', 'D. a customer: forbidden');
reset role;

select * from finish();
rollback;
