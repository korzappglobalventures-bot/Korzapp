-- pgTAP: the customer's in-app inbox (migration 0220, DBSCHEMA C-223). The order is placed with the real api.place_order; outbox events are made with the real
-- platform.emit_outbox_event in the payload shape the real emitters write. Fixtures are rolled back. Ids are hex uuids prefixed 223 (a2230000, b2230000 ...).
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- A. structure and privileges ----------
select has_table('notify', 'customer_inbox', 'A. notify.customer_inbox exists');
select is((select relrowsecurity from pg_class where oid = 'notify.customer_inbox'::regclass), true, 'A. RLS is on');
select is(pg_get_userbyid((select relowner from pg_class where oid = 'notify.customer_inbox'::regclass))::text, 'r_notify', 'A. owned by r_notify');
select is(has_table_privilege(r, 'notify.customer_inbox', p), false, 'A. ' || r || ' has no direct ' || p)
  from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p;
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(rname, expected)
 cross join (values ('api.my_inbox(int, jsonb, boolean)'), ('api.my_inbox_unread()'), ('api.mark_inbox_read(uuid[])')) f(fn);
select is(has_function_privilege('authenticated', f, 'EXECUTE'), false, 'A. ' || f || ' is not callable by clients')
  from unnest(array['notify.on_outbox_customer_inbox()', 'notify.purge_customer_inbox()', 'notify.strip_customer_inbox(uuid)',
                    'notify.customer_inbox_export_json(uuid)', 'notify.inbox_retention_days()']) f;
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'A. ' || p.proname || ' is SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('my_inbox', 'my_inbox_unread', 'mark_inbox_read');
select is((select count(*)::int from pg_trigger where tgname = 'customer_inbox' and tgrelid = 'platform.outbox_event'::regclass and not tgisinternal), 1,
          'A. one producer trigger on the outbox');
select is((select count(*)::int from cron.job where jobname = 'notify-inbox-purge'), 1, 'A. the purge job is scheduled');

-- ---------- fixtures ----------
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('a2230000-0000-7000-8000-000000000001', '0a223000-0000-7000-8000-0000000000a1', 'Inbox Shop', 'Inbox Shop Pvt Ltd', 'inbox-s1', 'A', '08AAAAA2231A1Z5', '08', 'approved', 'enabled', now(), '0a223000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('b2230000-0000-7000-8000-000000000001', 'a2230000-0000-7000-8000-000000000001', 'W1', '{"line1":"1 Road"}'::jsonb, '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('a2230000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('c2230000-0000-7000-8000-000000000001', 'inbox-cat', 'Inbox Category', 'inbox-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d2230000-0000-7000-8000-000000000001', 'a2230000-0000-7000-8000-000000000001', 'c2230000-0000-7000-8000-000000000001', 'Inbox product', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('e2230000-0000-7000-8000-000000000001', 'd2230000-0000-7000-8000-000000000001', 'V1', 'ready', 50000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('f2230000-0000-7000-8000-000000000001', 'd2230000-0000-7000-8000-000000000001', 'a2230000-0000-7000-8000-000000000001', 'inbox-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('e2230000-0000-7000-8000-000000000001', 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a223000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('e2230000-0000-7000-8000-000000000001', 'b2230000-0000-7000-8000-000000000001', 'a2230000-0000-7000-8000-000000000001', 50, '0a223000-0000-7000-8000-0000000000a2');
insert into auth.users (id, phone, email)
select ('c2230000-0000-7000-8000-00000000000' || n)::uuid, '91992230000' || n, 'pgt-n223-' || n || '@korza.internal' from generate_series(2, 3) n;
insert into auth.users (id, phone) values ('0a223000-0000-7000-8000-0000000000a1', '919922300099');
insert into identity.user_profile (user_id) select id from auth.users where id::text like 'c2230000%' or id = '0a223000-0000-7000-8000-0000000000a1' on conflict do nothing;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('ad223000-0000-7000-8000-000000000002', 'c2230000-0000-7000-8000-000000000002', 'C2', '+919922300002', '2 Main Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values ('ca223000-0000-7000-8000-000000000002', 'c2230000-0000-7000-8000-000000000002', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values ('cb223000-0000-7000-8000-000000000002', 'ca223000-0000-7000-8000-000000000002', 'e2230000-0000-7000-8000-000000000001', 'a2230000-0000-7000-8000-000000000001', 1, '{}', 40000);
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2230000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-inbox-1', 'cod', 'ad223000-0000-7000-8000-000000000002');
reset role;
create function pg_temp.oid() returns uuid language sql as $f$ select (r ->> 'order_id')::uuid from res where tag = 'p1' $f$;
create function pg_temp.sid() returns uuid language sql as $f$ select id from oms.shipment where order_id = pg_temp.oid() limit 1 $f$;
delete from notify.customer_inbox;          -- the placing itself may already have written rows; the cases below start clean

-- a return, a ticket (fixtures only; the events are emitted by hand below)
insert into returns.return_request (id, order_id, shipment_id, customer_id, seller_id, status, customer_choice, request_key)
values ('12230000-0000-7000-8000-000000000001', pg_temp.oid(), pg_temp.sid(), 'c2230000-0000-7000-8000-000000000002', 'a2230000-0000-7000-8000-000000000001', 'return_requested', 'pickup', 'rk-inbox-0001');
insert into support.ticket (id, ticket_no, requester_id, requester_type, category, channel, subject)
values ('32230000-0000-7000-8000-000000000001', 'TKT-223-1', 'c2230000-0000-7000-8000-000000000002', 'customer', 'order', 'app', 'Where is it');

-- ---------- B. the producer ----------
select platform.emit_outbox_event('order', pg_temp.oid()::text, 'order.confirmed', jsonb_build_object('order_id', pg_temp.oid()));
select is((select count(*)::int from notify.customer_inbox where user_id = 'c2230000-0000-7000-8000-000000000002' and kind = 'order_confirmed'), 1, 'B. order.confirmed writes one line for the customer');
select is((select params ->> 'order_no' from notify.customer_inbox where kind = 'order_confirmed'), (select order_no::text from oms."order" where id = pg_temp.oid()), 'B. the line carries the order number');
select is((select entity_type || ':' || (entity_id = pg_temp.oid())::text from notify.customer_inbox where kind = 'order_confirmed'), 'order:true', 'B. the line points at the order');
select platform.emit_outbox_event('order', pg_temp.oid()::text, 'order.cancelled', jsonb_build_object('order_id', pg_temp.oid()));
select is((select count(*)::int from notify.customer_inbox where kind = 'order_cancelled'), 1, 'B. order.cancelled writes a line');
select platform.emit_outbox_event('shipment', pg_temp.sid()::text, 'shipment.packed', jsonb_build_object('shipment_id', pg_temp.sid()));
select platform.emit_outbox_event('shipment', pg_temp.sid()::text, 'shipment.out_for_delivery', jsonb_build_object('shipment_id', pg_temp.sid()));
select platform.emit_outbox_event('shipment', pg_temp.sid()::text, 'shipment.delivered', jsonb_build_object('shipment_id', pg_temp.sid()));
select is((select string_agg(kind, ',' order by kind) from notify.customer_inbox where kind like 'order\_%' and kind not in ('order_confirmed', 'order_cancelled')),
          'order_delivered,order_out_for_delivery,order_packed', 'B. packed, out for delivery and delivered each write a line');
select is((select params ->> 'shop' from notify.customer_inbox where kind = 'order_packed'), 'Inbox Shop', 'B. a shipment line carries the shop name');
select is((select (params::text ~* '(code|otp|phone|address|amount|paise)')::text from notify.customer_inbox where kind = 'order_out_for_delivery'), 'false',
          'B. no delivery code, phone, address or amount is ever in the params');
select platform.emit_outbox_event('ticket', '32230000-0000-7000-8000-000000000001', 'ticket.message_posted',
  jsonb_build_object('ticket_id', '32230000-0000-7000-8000-000000000001', 'author_type', 'staff', 'is_internal', true));
select is((select count(*)::int from notify.customer_inbox where kind = 'ticket_reply'), 0, 'B. an internal note writes nothing');
select platform.emit_outbox_event('ticket', '32230000-0000-7000-8000-000000000001', 'ticket.message_posted',
  jsonb_build_object('ticket_id', '32230000-0000-7000-8000-000000000001', 'author_type', 'customer', 'is_internal', false));
select is((select count(*)::int from notify.customer_inbox where kind = 'ticket_reply'), 0, 'B. the customer''s own message writes nothing');
select platform.emit_outbox_event('ticket', '32230000-0000-7000-8000-000000000001', 'ticket.message_posted',
  jsonb_build_object('ticket_id', '32230000-0000-7000-8000-000000000001', 'author_type', 'staff', 'is_internal', false));
select is((select params ->> 'ticket_no' from notify.customer_inbox where kind = 'ticket_reply'), 'TKT-223-1', 'B. a staff reply writes a line with the ticket number');
select platform.emit_outbox_event('return', '12230000-0000-7000-8000-000000000001', 'return.accepted',
  jsonb_build_object('return_id', '12230000-0000-7000-8000-000000000001', 'status', 'pickup_scheduled'));
select is((select params ->> 'status' || ':' || (params ->> 'code') from notify.customer_inbox where kind = 'return_update'),
          'pickup_scheduled:R12230000', 'B. a return step writes a line with the status and the short code');
select platform.emit_outbox_event('return', '12230000-0000-7000-8000-000000000001', 'return.requested',
  jsonb_build_object('return_id', '12230000-0000-7000-8000-000000000001', 'status', 'return_requested'));
select platform.emit_outbox_event('return', '12230000-0000-7000-8000-000000000001', 'return.refund_overdue',
  jsonb_build_object('return_id', '12230000-0000-7000-8000-000000000001', 'status', 'qc_passed'));
select platform.emit_outbox_event('return', '12230000-0000-7000-8000-000000000001', 'return.cancelled',
  jsonb_build_object('return_id', '12230000-0000-7000-8000-000000000001', 'status', 'return_cancelled'));
select is((select count(*)::int from notify.customer_inbox where kind = 'return_update'), 1, 'B. the request, the staff alert and the customer''s own cancel write nothing');
select platform.emit_outbox_event('order', gen_random_uuid()::text, 'order.confirmed', jsonb_build_object('order_id', gen_random_uuid()));
select platform.emit_outbox_event('order', 'not-a-uuid', 'order.confirmed', jsonb_build_object('order_id', 'not-a-uuid'));
select is((select count(*)::int from notify.customer_inbox where kind = 'order_confirmed'), 1, 'B. an unknown order, or a malformed id, writes nothing and raises nothing');
select platform.emit_outbox_event('order', pg_temp.oid()::text, 'order.placed', jsonb_build_object('order_id', pg_temp.oid()));
select is((select count(*)::int from notify.customer_inbox), 7, 'B. an event type the inbox does not list writes nothing (seven lines so far)');
select is((select count(distinct dedupe_key)::int from notify.customer_inbox), 7, 'B. every line has its own dedupe key (the outbox event id)');

-- ---------- C. reads ----------
set local role anon;
select throws_ok($$select api.my_inbox()$$, '42501', null, 'C. anon cannot read the inbox');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.my_inbox()$$, 'P0001', 'not_authenticated', 'C. no subject: not_authenticated');
select throws_ok($$select api.my_inbox_unread()$$, 'P0001', 'not_authenticated', 'C. unread count without a subject: not_authenticated');
select throws_ok($$select api.mark_inbox_read()$$, 'P0001', 'not_authenticated', 'C. mark read without a subject: not_authenticated');
select set_config('request.jwt.claims', '{"sub":"c2230000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is((api.my_inbox() -> 'items'), '[]'::jsonb, 'C. another customer sees none of it');
select is(api.my_inbox_unread(), 0, 'C. another customer has no unread');
select is((api.mark_inbox_read() ->> 'updated')::int, 0, 'C. another customer marking all read changes nothing of mine');
select set_config('request.jwt.claims', '{"sub":"c2230000-0000-7000-8000-000000000002","role":"authenticated"}', true);
create temp table pg1 as select api.my_inbox(4) as j;
select is((select array_agg(k order by k) from jsonb_object_keys((select j from pg1)) k), array['items', 'next', 'unread_count'], 'C. the page has exactly items, next, unread_count');
select is((select array_agg(k order by k) from jsonb_object_keys((select j -> 'items' -> 0 from pg1)) k),
          array['created_at', 'entity_id', 'entity_type', 'id', 'kind', 'params', 'read'], 'C. an item has exactly id, kind, entity_type, entity_id, params, created_at, read');
select is(jsonb_array_length((select j -> 'items' from pg1)), 4, 'C. the limit is honoured');
select is(((select j from pg1) ->> 'unread_count')::int, 7, 'C. unread count is all seven');
select is((select j -> 'items' -> 0 ->> 'kind' from pg1), 'return_update', 'C. newest first');
select ok(((select j -> 'next' from pg1)) is not null and jsonb_typeof((select j -> 'next' from pg1)) = 'object', 'C. a next cursor is given');
select is((select array_agg(k order by k) from jsonb_object_keys((select j -> 'next' from pg1)) k), array['created_at', 'id'], 'C. the cursor holds exactly created_at and id');
create temp table pg2 as select api.my_inbox(4, (select j -> 'next' from pg1)) as j;
select is(jsonb_array_length((select j -> 'items' from pg2)), 3, 'C. paging through gives the other three');
select is((select j -> 'next' from pg2), 'null'::jsonb, 'C. the last page has a JSON null next');
select is((select count(*)::int from (select x ->> 'id' from pg1, jsonb_array_elements(j -> 'items') x union
                                        select x ->> 'id' from pg2, jsonb_array_elements(j -> 'items') x) u), 7, 'C. no line is repeated or skipped across pages');
select throws_ok($$select api.my_inbox(5, '{"created_at":"x"}'::jsonb)$$, 'P0001', 'invalid_input', 'C. a malformed cursor: invalid_input');
select is(api.my_inbox_unread(), 7, 'C. the badge count is seven');

-- ---------- D. mark read ----------
select is((select array_agg(k order by k) from jsonb_object_keys(api.mark_inbox_read(array[(select (j -> 'items' -> 0 ->> 'id')::uuid from pg1)])) k), array['unread_count', 'updated'],
          'D. mark read answers exactly updated and unread_count');
select is(api.my_inbox_unread(), 6, 'D. one line marked read: six unread');
select is((api.mark_inbox_read(array[(select (j -> 'items' -> 0 ->> 'id')::uuid from pg1)]) ->> 'updated')::int, 0, 'D. marking it again changes nothing (idempotent)');
select is(jsonb_array_length(api.my_inbox(50, null, true) -> 'items'), 6, 'D. the unread-only filter hides it');
select throws_ok($$select api.mark_inbox_read((select array_agg(gen_random_uuid()) from generate_series(1, 201)))$$, 'P0001', 'invalid_input', 'D. more than 200 ids: invalid_input');
select is((api.mark_inbox_read() ->> 'updated')::int, 6, 'D. mark all read marks the remaining six');
select is(api.my_inbox_unread(), 0, 'D. nothing unread any more');
reset role;

-- ---------- E. retention (technical default 90 days; an approved row overrides) ----------
select is(notify.inbox_retention_days(), 90, 'E. no config row: 90 days (the technical default)');
update notify.customer_inbox set created_at = now() - interval '91 days' where kind = 'order_packed';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2230000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is(jsonb_array_length(api.my_inbox(50) -> 'items'), 6, 'E. a line older than the retention is hidden at once');
reset role;
select is(notify.purge_customer_inbox(), 1, 'E. the purge job removes exactly that line');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('inbox.retention_days', 'global', '7', 'int', tstzrange(now() - interval '1 minute', null, '[)'), '22300000-0000-7000-8000-0000000000f1', '22300000-0000-7000-8000-0000000000f2', 'pgTAP');
select is(notify.inbox_retention_days(), 7, 'E. an approved row overrides the default');
update platform.config_value set value = '"x"' where key = 'inbox.retention_days';
select is(notify.inbox_retention_days(), 90, 'E. a malformed row falls back to the default');

-- ---------- F. privacy ----------
select is(jsonb_array_length(notify.customer_inbox_export_json('c2230000-0000-7000-8000-000000000002')), 6, 'F. the export lists the person''s lines');
select is((select array_agg(k order by k) from jsonb_object_keys(notify.customer_inbox_export_json('c2230000-0000-7000-8000-000000000002') -> 0) k),
          array['created_at', 'kind', 'params', 'read'], 'F. an export entry has exactly kind, params, created_at, read (no id, no entity id)');
select is(notify.customer_inbox_export_json('c2230000-0000-7000-8000-000000000003'), '[]'::jsonb, 'F. another person''s export is empty');
select ok(pg_get_functiondef('compliance.build_export(uuid)'::regprocedure) like '%customer_inbox%', 'F. compliance.build_export carries the customer_inbox key');
select ok(pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) like '%strip_customer_inbox%', 'F. compliance.erase_user calls the strip');
select notify.strip_customer_inbox('c2230000-0000-7000-8000-000000000002');
select is((select count(*)::int from notify.customer_inbox), 0, 'F. erasure removes the person''s lines');

select * from finish();
rollback;
