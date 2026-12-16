-- pgTAP: round 2 of the delivery-agent cut-off (migration 0093, DBSCHEMA C-95): store profile, notifications, support tickets, reviews and Q&A.
-- Ids are hex uuids prefixed 93. One seller S1: owner o1, staff st1 (seller_staff), agent ag1 (seller_delivery_agent). Fixtures roll back.
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('56930000-0000-7000-8000-000000000001', '0a930000-0000-7000-8000-0000000000a1', 'Agt2 1', 'Agt2 1 Pvt Ltd', 'agt2-s1', 'A', '08AAAAA9301A1Z5', '08', 'approved', 'enabled', now(), '0a930000-0000-7000-8000-0000000000a2');
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
insert into auth.users (id, email) values ('0a930000-0000-7000-8000-0000000000a1', 'pgt-a2-o1@korza.internal'), ('0a930000-0000-7000-8000-0000000000e1', 'pgt-a2-st@korza.internal'), ('0a930000-0000-7000-8000-0000000000d1', 'pgt-a2-ag@korza.internal'), ('c6930000-0000-7000-8000-000000000001', 'pgt-a2-c1@korza.internal');
insert into identity.user_profile (user_id, display_name) values
  ('0a930000-0000-7000-8000-0000000000a1', 'Owner'), ('0a930000-0000-7000-8000-0000000000e1', 'Staff'), ('0a930000-0000-7000-8000-0000000000d1', 'Agent'), ('c6930000-0000-7000-8000-000000000001', 'Cust');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, '56930000-0000-7000-8000-000000000001'::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a930000-0000-7000-8000-0000000000a1', 'seller_owner'), ('0a930000-0000-7000-8000-0000000000e1', 'seller_staff'), ('0a930000-0000-7000-8000-0000000000d1', 'seller_delivery_agent')) as u(uid, code)
  join identity.role r on r.code = u.code;
insert into catalog.category (id, slug, name, path) values ('76930000-0000-7000-8000-000000000001', 'agt2-cat', 'Agt2 Category', 'agt2-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values ('d6930000-0000-7000-8000-000000000001', '56930000-0000-7000-8000-000000000001', '76930000-0000-7000-8000-000000000001', 'Agt2 product', '6913', 'published');
insert into reviews.question (id, product_id, customer_id, body, status) values ('96930000-0000-7000-8000-000000000001', 'd6930000-0000-7000-8000-000000000001', 'c6930000-0000-7000-8000-000000000001', 'Is this oven safe?', 'published');
insert into notify.seller_notification (seller_id, kind, entity_type, entity_id, dedupe_key) values ('56930000-0000-7000-8000-000000000001', 'order_new', 'seller', '56930000-0000-7000-8000-000000000001', 'agt2-n1');

-- ---------- owner: unchanged ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a930000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is(api.get_my_store() ->> 'seller_id', '56930000-0000-7000-8000-000000000001', 'owner reads the store profile');
select is((api.my_notifications() ->> 'unread_count')::int, 1, 'owner sees the notification');
select is(jsonb_array_length(api.seller_questions() -> 'items'), 1, 'owner sees the question');
select is(jsonb_typeof(api.seller_reviews() -> 'items'), 'array', 'owner reads the reviews list');
insert into res select 't1', api.submit_ticket('shipping', 'Parcel issue', 'The courier lost it', null, null, 'k-agt2-tkt-0001');
select is((select r ->> 'status' from res where tag = 't1'), 'open', 'owner raises a seller ticket');

-- ---------- staff (seller_staff): unchanged ----------
select set_config('request.jwt.claims', '{"sub":"0a930000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select is(api.get_my_store() ->> 'seller_id', '56930000-0000-7000-8000-000000000001', 'staff reads the store profile');
select is(jsonb_array_length(api.list_my_tickets() -> 'items'), 1, 'staff sees the seller ticket');
select is(jsonb_array_length(api.seller_questions() -> 'items'), 1, 'staff sees the question');

-- ---------- agent ----------
select set_config('request.jwt.claims', '{"sub":"0a930000-0000-7000-8000-0000000000d1","role":"authenticated"}', true);
select throws_ok($$select api.get_my_store()$$, 'P0001', 'not_found', 'agent: no store profile');
select throws_ok($$select api.update_store_profile('56930000-0000-7000-8000-000000000001', 0, '{"tagline":"x"}', 'k-agt2-store-0001')$$, 'P0001', 'not_found', 'agent: cannot edit the store profile');
select is((api.my_notifications() ->> 'unread_count')::int, 0, 'agent: no unread notifications');
select is(jsonb_array_length(api.my_notifications() -> 'items'), 0, 'agent: an empty inbox');
select is(api.mark_notifications_read() ->> 'updated', '0', 'agent: marks nothing');
select is(jsonb_array_length(api.list_my_tickets() -> 'items'), 0, 'agent: does not see the seller tickets');
select throws_ok(format($q$select api.get_ticket(%L)$q$, (select (r ->> 'id')::uuid from res where tag = 't1')), 'P0001', 'not_found', 'agent: a seller ticket is not found');
select throws_ok($$select api.seller_questions()$$, 'P0001', 'forbidden', 'agent: no seller questions');
select throws_ok($$select api.seller_reviews()$$, 'P0001', 'forbidden', 'agent: no seller reviews');
select throws_ok($$select api.answer_question('96930000-0000-7000-8000-000000000001', 'Yes, it is safe to use.', 'seller')$$, 'P0001', null, 'agent: cannot answer as the seller');
select throws_ok($$select api.seller_reply_review('96930000-0000-7000-8000-000000000001', 'Thanks for the review')$$, 'P0001', null, 'agent: cannot reply to a review');
reset role;
-- the owner's notification is still unread: the agent changed nothing
select is((select count(*)::int from notify.seller_notification where seller_id = '56930000-0000-7000-8000-000000000001' and read_at is null), 1, 'the notification is still unread');

select * from finish();
rollback;
