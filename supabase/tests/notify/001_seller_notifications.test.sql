-- pgTAP: seller in-app notifications (migration 0070, DBSCHEMA C-71): triggers, dedupe, inbox read, mark read, isolation, a failing producer never blocks the fact.
-- Orders are placed with the real api.place_order and confirmed with api.confirm_cod_order. Fixtures are rolled back. Ids are hex uuids prefixed 70.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure ----------
select has_table('notify', 'seller_notification', 'notify.seller_notification exists');
select has_function('api', 'my_notifications', array['integer','jsonb','boolean'], 'api.my_notifications exists');
select has_function('api', 'mark_notifications_read', array['uuid[]'], 'api.mark_notifications_read exists');
select is(has_function_privilege(r, 'api.my_notifications(integer,jsonb,boolean)', 'EXECUTE'), e, r || ' EXECUTE my_notifications = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select is(has_table_privilege('authenticated', 'notify.seller_notification', 'SELECT'), false, 'no table grant: the inbox is read through the RPC');
select is(has_function_privilege('authenticated', 'notify.add_seller_notification(uuid,text,text,uuid,jsonb,text)', 'EXECUTE'), false, 'the writer is not callable by clients');
select ok(exists (select 1 from pg_trigger t where t.tgrelid = v.t::regclass and t.tgname = 'seller_notify' and not t.tgisinternal), v.t || ' has the producer trigger')
  from (values ('oms.shipment_event'), ('catalog.product'), ('parties.seller_application_event'), ('parties.seller')) as v(t);

-- ---------- fixtures ----------
create temp table res (tag text primary key, r jsonb);
create temp table sh  (tag text primary key, id uuid);
grant all on res, sh to anon, authenticated, r_worker;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('56700000-0000-7000-8000-000000000001', '0a670000-0000-7000-8000-0000000000a1', 'Not One', 'Not One Pvt Ltd', 'not-s1', 'A', '08AAAAA6701A1Z5', '08', 'approved', 'enabled', now(), '0a670000-0000-7000-8000-0000000000a2'),
  ('56700000-0000-7000-8000-000000000002', '0a670000-0000-7000-8000-0000000000a1', 'Not Two', 'Not Two Pvt Ltd', 'not-s2', 'A', '08AAAAA6702A1Z5', '08', 'approved', 'enabled', now(), '0a670000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('66700000-0000-7000-8000-00000000000' || n)::uuid, ('56700000-0000-7000-8000-00000000000' || n)::uuid, 'W' || n, '{"line1":"1 Road"}'::jsonb, '302001' from generate_series(1, 2) n;
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('56700000-0000-7000-8000-000000000001', '{SELF}'), ('56700000-0000-7000-8000-000000000002', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('76700000-0000-7000-8000-000000000001', 'not-cat', 'Not Category', 'not-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('d6700000-0000-7000-8000-00000000000' || n)::uuid, ('56700000-0000-7000-8000-00000000000' || n)::uuid, '76700000-0000-7000-8000-000000000001', 'Not product ' || n, '6913', 'published'
  from generate_series(1, 2) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('a6700000-0000-7000-8000-00000000000' || n)::uuid, ('d6700000-0000-7000-8000-00000000000' || n)::uuid, 'N' || n, 'ready', 50000 from generate_series(1, 2) n;
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('e6700000-0000-7000-8000-00000000000' || n)::uuid, ('d6700000-0000-7000-8000-00000000000' || n)::uuid, ('56700000-0000-7000-8000-00000000000' || n)::uuid, 'not-l' || n, 'live' from generate_series(1, 2) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('a6700000-0000-7000-8000-00000000000' || n)::uuid, 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a670000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;
select inventory.receive_stock(('a6700000-0000-7000-8000-00000000000' || n)::uuid, ('66700000-0000-7000-8000-00000000000' || n)::uuid,
       ('56700000-0000-7000-8000-00000000000' || n)::uuid, 50, '0a670000-0000-7000-8000-0000000000a2') from generate_series(1, 2) n;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad670000-0000-7000-8000-00000000000' || n)::uuid, ('c6700000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91993670000' || n, n || ' Main Road', 'Jaipur', '08', '302001' from generate_series(1, 2) n;
insert into cart.cart (id, user_id, pincode)
select ('ca670000-0000-7000-8000-00000000000' || n)::uuid, ('c6700000-0000-7000-8000-00000000000' || n)::uuid, '302001' from generate_series(1, 2) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb670000-0000-7000-8000-00000000000' || n)::uuid, ('ca670000-0000-7000-8000-00000000000' || n)::uuid, ('a6700000-0000-7000-8000-00000000000' || n)::uuid, ('56700000-0000-7000-8000-00000000000' || n)::uuid, 1, '{}', 40000 from generate_series(1, 2) n;
insert into identity.role (id, code, scope) values ('ae670000-0000-7000-8000-000000000001', 'pgt_not_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by)
select ('5f670000-0000-7000-8000-00000000000' || n)::uuid, ('c6700000-0000-7000-8000-0000000000e' || n)::uuid, 'seller', ('56700000-0000-7000-8000-00000000000' || n)::uuid,
       'ae670000-0000-7000-8000-000000000001', 'active', '0a670000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;

-- ---------- A. a confirmed order notifies its seller, once ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-not-1', 'cod', 'ad670000-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6700000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-not-2', 'cod', 'ad670000-0000-7000-8000-000000000002');
reset role;
insert into sh select 's' || right(tag, 1), s.id from res r join oms.shipment s on s.order_id = (r.r ->> 'order_id')::uuid where r.tag in ('p1', 'p2');
select is((select count(*)::int from notify.seller_notification where seller_id in ('56700000-0000-7000-8000-000000000001', '56700000-0000-7000-8000-000000000002')), 0, 'a placed but unconfirmed order notifies nobody');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p1')) is not null as c1;
select set_config('request.jwt.claims', '{"sub":"c6700000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p2')) is not null as c2;
reset role;
select is((select count(*)::int from notify.seller_notification where kind = 'order_new' and seller_id = '56700000-0000-7000-8000-000000000001' and entity_id = (select id from sh where tag = 's1')), 1, 'seller 1 got one order_new');
select is((select count(*)::int from notify.seller_notification where kind = 'order_new' and seller_id = '56700000-0000-7000-8000-000000000002' and entity_id = (select id from sh where tag = 's2')), 1, 'seller 2 got one order_new');
select is((select params ->> 'order_no' from notify.seller_notification where kind = 'order_new' and entity_id = (select id from sh where tag = 's1')), (select o.order_no::text from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 'it carries the order number');
select is((select params::text !~ '(Main Road|993670000|Jaipur)' from notify.seller_notification where kind = 'order_new' and entity_id = (select id from sh where tag = 's1')), true, 'and no customer address or phone');
-- the same fact replayed cannot make a second row
select notify.add_seller_notification('56700000-0000-7000-8000-000000000001', 'order_new', 'shipment', (select id from sh where tag = 's1'), '{}',
  (select dedupe_key from notify.seller_notification where kind = 'order_new' and entity_id = (select id from sh where tag = 's1')));
select is((select count(*)::int from notify.seller_notification where kind = 'order_new' and entity_id = (select id from sh where tag = 's1')), 1, 'the dedupe key blocks a duplicate');

-- ---------- B. the seller's own action does not notify; the customer's cancel does ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6700000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment((select id from sh where tag = 's1')) is not null as a1;
reset role;
select is((select count(*)::int from notify.seller_notification where seller_id = '56700000-0000-7000-8000-000000000001' and kind = 'order_update'), 0, 'a seller accepting is not an update for the seller');
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, source)
values ((select id from sh where tag = 's2'), 'confirmed', 'cancelled', 'c6700000-0000-7000-8000-000000000002', 'customer', 'rpc');
select is((select params ->> 'status' from notify.seller_notification where seller_id = '56700000-0000-7000-8000-000000000002' and kind = 'order_update'), 'cancelled', 'a customer cancel notifies the seller');

-- ---------- C. products ----------
update catalog.product set status = 'draft', version = version + 1 where id = 'd6700000-0000-7000-8000-000000000001';
update catalog.product set status = 'in_review', version = version + 1 where id = 'd6700000-0000-7000-8000-000000000001';
select is((select (params ->> 'resubmission')::boolean from notify.seller_notification where kind = 'product_in_review' and entity_id = 'd6700000-0000-7000-8000-000000000001'), false, 'first submission: product_in_review, not a resubmission');
update catalog.product set status = 'rejected', review_reason = 'Photo is blurry', version = version + 1 where id = 'd6700000-0000-7000-8000-000000000001';
select is((select params ->> 'reason' from notify.seller_notification where kind = 'product_rejected' and entity_id = 'd6700000-0000-7000-8000-000000000001'), 'Photo is blurry', 'a rejection carries the moderator''s reason');
update catalog.product set status = 'in_review', version = version + 1 where id = 'd6700000-0000-7000-8000-000000000001';
select is((select count(*)::int from notify.seller_notification where kind = 'product_in_review' and entity_id = 'd6700000-0000-7000-8000-000000000001' and (params ->> 'resubmission')::boolean), 1, 'sent again after a rejection: a resubmission');
update catalog.product set status = 'published', review_reason = null, version = version + 1 where id = 'd6700000-0000-7000-8000-000000000001';
select is((select count(*)::int from notify.seller_notification where kind = 'product_approved' and entity_id = 'd6700000-0000-7000-8000-000000000001'), 1, 'approval notifies');
update catalog.product set status = 'paused', version = version + 1 where id = 'd6700000-0000-7000-8000-000000000001';
select is((select count(*)::int from notify.seller_notification where entity_id = 'd6700000-0000-7000-8000-000000000001'), 4, 'a pause is the seller''s own act: nothing new');

-- ---------- D. KYC and account ----------
insert into parties.seller_application_event (id, seller_id, kind, from_status, to_status, actor_user_id, reason)
values ('ae670000-0000-7000-8000-0000000000b1', '56700000-0000-7000-8000-000000000001', 'info_requested', 'kyc_pending', 'kyc_info_needed', '0a670000-0000-7000-8000-0000000000a2', 'Upload a clear PAN');
insert into parties.seller_application_event (id, seller_id, kind, from_status, to_status, actor_user_id)
values ('ae670000-0000-7000-8000-0000000000b2', '56700000-0000-7000-8000-000000000001', 'document_added', null, null, '0a670000-0000-7000-8000-0000000000a2');
select is((select params ->> 'reason' from notify.seller_notification where kind = 'kyc_info_needed' and seller_id = '56700000-0000-7000-8000-000000000001'), 'Upload a clear PAN', 'info requested notifies with the fix hint');
select is((select count(*)::int from notify.seller_notification where entity_type = 'seller' and seller_id = '56700000-0000-7000-8000-000000000001'), 1, 'a document upload is not a notification');
update parties.seller set status = 'warned', version = version + 1 where id = '56700000-0000-7000-8000-000000000002';
select is((select params ->> 'status' from notify.seller_notification where kind = 'account_alert' and seller_id = '56700000-0000-7000-8000-000000000002'), 'warned', 'a warning notifies');

-- ---------- E. a broken producer never blocks the fact ----------
alter table notify.seller_notification add constraint pgt_force_fail check (kind <> 'account_alert') not valid;
select lives_ok($$update parties.seller set status = 'suspended', version = version + 1 where id = '56700000-0000-7000-8000-000000000002'$$, 'the seller update still succeeds when the notification insert fails');
alter table notify.seller_notification drop constraint pgt_force_fail;
select is((select status from parties.seller where id = '56700000-0000-7000-8000-000000000002'), 'suspended', 'and the fact is committed');

-- ---------- F. the inbox: scope, order, paging, unread, mark read ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6700000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select ok((api.my_notifications(50) -> 'items') @> '[{"kind":"order_new"}]'::jsonb, 'seller 1 sees their order_new');
select is((select count(*)::int from jsonb_array_elements(api.my_notifications(50) -> 'items') i where i ->> 'entity_id' = (select id::text from sh where tag = 's2')), 0, 'and nothing about seller 2''s shipment');
select is((api.my_notifications(50) ->> 'unread_count')::int, 6, 'six unread: order_new, in_review x2, rejected, approved, kyc_info_needed');
select is((api.my_notifications(50) -> 'items' -> 0 ->> 'kind'), 'kyc_info_needed', 'newest first');
select is(jsonb_array_length(api.my_notifications(2) -> 'items'), 2, 'a page of 2');
select ok(api.my_notifications(2) -> 'next' is not null and api.my_notifications(2) ->> 'next' <> 'null', 'there is a next page');
select is(jsonb_array_length(api.my_notifications(2, api.my_notifications(2) -> 'next') -> 'items'), 2, 'the next page has 2');
select is((select count(distinct i ->> 'id')::int from jsonb_array_elements(api.my_notifications(3) -> 'items' || (api.my_notifications(3, api.my_notifications(3) -> 'next') -> 'items')) i), 6, 'two pages of 3 cover all six with no repeat');
select is(api.my_notifications(50, api.my_notifications(3, api.my_notifications(3) -> 'next') -> 'next') -> 'next', 'null'::jsonb, 'the last page has no next');
select throws_ok($$select api.my_notifications(10, '{"x":1}')$$, 'P0001', 'invalid_input', 'a malformed cursor');

-- mark read: seller 2 cannot mark seller 1's rows
select set_config('t.one', (api.my_notifications(50) -> 'items' -> 0 ->> 'id'), true);
select set_config('request.jwt.claims', '{"sub":"c6700000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select is((api.mark_notifications_read(array[current_setting('t.one')::uuid]) ->> 'updated')::int, 0, 'another seller''s id updates nothing');
select set_config('request.jwt.claims', '{"sub":"c6700000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select is((api.mark_notifications_read(array[current_setting('t.one')::uuid]) ->> 'updated')::int, 1, 'the owner marks one');
select is((api.mark_notifications_read(array[current_setting('t.one')::uuid]) ->> 'updated')::int, 0, 'marking again is a no-op');
select is((api.my_notifications(50) ->> 'unread_count')::int, 5, 'unread went down by one');
select is(jsonb_array_length(api.my_notifications(50, null, true) -> 'items'), 5, 'the unread filter');
select is((api.mark_notifications_read() ->> 'unread_count')::int, 0, 'mark all');
select throws_ok('select api.mark_notifications_read(array(select gen_random_uuid() from generate_series(1, 201)))', 'P0001', 'invalid_input', 'too many ids');

-- a person with no seller sees nothing; signed out is refused
select set_config('request.jwt.claims', '{"sub":"c6700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(jsonb_array_length(api.my_notifications(50) -> 'items'), 0, 'a customer has no inbox');
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.my_notifications()$$, 'P0001', 'not_authenticated', 'signed out');
reset role;

select * from finish();
rollback;
