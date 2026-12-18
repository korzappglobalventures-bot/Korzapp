-- pgTAP: notification events, rules and starter wording (migration 0151, DBSCHEMA C-151). Orders are placed with the real api.place_order. Events are
-- hand-made with the payload shape the real emitters write, then planned with notify.plan_event. Fixtures are rolled back. Ids are hex uuids prefixed 51.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- A. structure and the shipped wording ----------
select has_table('notify', 'event_rule', 'notify.event_rule exists');
select has_function('notify', 'plan_event', array['jsonb'], 'notify.plan_event exists');
select is(has_function_privilege('authenticated', 'notify.plan_event(jsonb)', 'EXECUTE'), false, 'clients cannot plan events');
select is(has_function_privilege('r_worker', 'notify.plan_event(jsonb)', 'EXECUTE'), true, 'the worker can');
select is((select count(*)::int from notify.event_rule where enabled), 15, 'fifteen rules ship');
select is((select count(*)::int from notify.event_rule r where not exists (
            select 1 from notify.template t where t.template_key = r.template_key and t.channel = 'sms' and t.locale = 'en')
          or not exists (select 1 from notify.template t where t.template_key = r.template_key and t.channel = 'whatsapp' and t.locale = 'hi')), 0,
          'every rule has an English and a Hindi wording on sms and whatsapp');
select is((select count(*)::int from notify.template where status <> 'draft' or dlt_template_id is not null or provider_template_id is not null), 0, 'every starter template is a draft with no DLT or provider id');
select is((select count(*)::int from notify.template where body ~* '(code|otp)\s*(is|:)\s*\{\{'), 0, 'no template can carry a delivery code in its body');
select is((select count(*)::int from notify.template where variables && array['code', 'otp', 'delivery_code', 'phone', 'email', 'address', 'name']), 0, 'no template declares a personal or secret variable');
select is((select count(*)::int from notify.event_rule where category = 'marketing'), 0, 'no marketing rule exists');

-- ---------- fixtures ----------
create temp table res (tag text primary key, r jsonb);
create temp table sh  (tag text primary key, id uuid);
grant all on res, sh to anon, authenticated, r_worker;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('55100000-0000-7000-8000-000000000001', '0a510000-0000-7000-8000-0000000000a1', 'Evt One', 'Evt One Pvt Ltd', 'evt-s1', 'A', '08AAAAA5101A1Z5', '08', 'approved', 'enabled', now(), '0a510000-0000-7000-8000-0000000000a2'),
  ('55100000-0000-7000-8000-000000000002', '0a510000-0000-7000-8000-0000000000a1', 'Evt Two', 'Evt Two Pvt Ltd', 'evt-s2', 'A', '08AAAAA5102A1Z5', '08', 'approved', 'enabled', now(), '0a510000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('65100000-0000-7000-8000-00000000000' || n)::uuid, ('55100000-0000-7000-8000-00000000000' || n)::uuid, 'W' || n, '{"line1":"1 Road"}'::jsonb, '302001' from generate_series(1, 2) n;
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('55100000-0000-7000-8000-000000000001', '{SELF}'), ('55100000-0000-7000-8000-000000000002', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('75100000-0000-7000-8000-000000000001', 'evt-cat', 'Evt Category', 'evt-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('d5100000-0000-7000-8000-00000000000' || n)::uuid, ('55100000-0000-7000-8000-00000000000' || n)::uuid, '75100000-0000-7000-8000-000000000001', 'Evt product ' || n, '6913', 'published'
  from generate_series(1, 2) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('a5100000-0000-7000-8000-00000000000' || n)::uuid, ('d5100000-0000-7000-8000-00000000000' || n)::uuid, 'V' || n, 'ready', 50000 from generate_series(1, 2) n;
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('e5100000-0000-7000-8000-00000000000' || n)::uuid, ('d5100000-0000-7000-8000-00000000000' || n)::uuid, ('55100000-0000-7000-8000-00000000000' || n)::uuid, 'evt-l' || n, 'live' from generate_series(1, 2) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('a5100000-0000-7000-8000-00000000000' || n)::uuid, 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a510000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;
select inventory.receive_stock(('a5100000-0000-7000-8000-00000000000' || n)::uuid, ('65100000-0000-7000-8000-00000000000' || n)::uuid,
       ('55100000-0000-7000-8000-00000000000' || n)::uuid, 50, '0a510000-0000-7000-8000-0000000000a2') from generate_series(1, 2) n;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad510000-0000-7000-8000-00000000000' || n)::uuid, ('c5100000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91993510000' || n, n || ' Main Road', 'Jaipur', '08', '302001' from generate_series(1, 2) n;
insert into cart.cart (id, user_id, pincode)
select ('ca510000-0000-7000-8000-00000000000' || n)::uuid, ('c5100000-0000-7000-8000-00000000000' || n)::uuid, '302001' from generate_series(1, 2) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb510000-0000-7000-8000-00000000000' || n)::uuid, ('ca510000-0000-7000-8000-00000000000' || n)::uuid, ('a5100000-0000-7000-8000-00000000000' || n)::uuid, ('55100000-0000-7000-8000-00000000000' || n)::uuid, 1, '{}', 40000 from generate_series(1, 2) n;

insert into auth.users (id, phone, email)
select ('c5100000-0000-7000-8000-00000000000' || n)::uuid, '91991510000' || n, 'pgt-n51-' || n || '@korza.internal' from generate_series(1, 2) n;
insert into auth.users (id, phone) values ('0a510000-0000-7000-8000-0000000000a1', '919915100099');
insert into identity.user_profile (user_id) select id from auth.users where id::text like 'c5100000%' or id = '0a510000-0000-7000-8000-0000000000a1' on conflict do nothing;
update identity.user_profile set locale = 'hi-IN' where user_id = 'c5100000-0000-7000-8000-000000000002';
create function pg_temp.cfg(p_key text, p_val jsonb, p_type text) returns void language sql as $f$
  insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
  values (p_key, 'global', p_val, p_type, tstzrange(now() - interval '1 minute', null, '[)'), '51000000-0000-7000-8000-0000000000f1', '51000000-0000-7000-8000-0000000000f2', 'pgTAP')
$f$;
select pg_temp.cfg('notify.send_enabled', 'true', 'bool'); select pg_temp.cfg('notify.provider.sms', '"sandbox"', 'text'); select pg_temp.cfg('notify.provider.whatsapp', '"sandbox"', 'text');
create function pg_temp.ev(p_id bigint, p_type text, p_agg text, p_payload jsonb) returns int language sql as $f$
  select notify.plan_event(jsonb_build_object('event_id', p_id, 'event_type', p_type, 'aggregate_id', p_agg, 'payload', p_payload))
$f$;
create temp table n (tag text primary key, v int);
grant all on n to public;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c5100000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-evt-1', 'cod', 'ad510000-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c5100000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-evt-2', 'cod', 'ad510000-0000-7000-8000-000000000002');
reset role;
insert into sh select 's' || right(tag, 1), s.id from res r join oms.shipment s on s.order_id = (r.r ->> 'order_id')::uuid where r.tag in ('p1', 'p2');
create function pg_temp.oid(p text) returns uuid language sql as $f$ select (r ->> 'order_id')::uuid from res where tag = p $f$;

-- ---------- B. order events ----------
select is(pg_temp.ev(101, 'order.confirmed', pg_temp.oid('p1')::text, jsonb_build_object('order_id', pg_temp.oid('p1'))), 2, 'B. a confirmed order makes two jobs: the customer and the seller');
select is((select template_key || ':' || recipient_ref || ':' || channel || ':' || (vars ->> 'order_no') from notify.job where event_id = 101 and template_key = 'order_confirmed'),
          'order_confirmed:c5100000-0000-7000-8000-000000000001:whatsapp:' || (select order_no::text from oms."order" where id = pg_temp.oid('p1')), 'B. the customer gets order_confirmed on whatsapp with the order number');
select is((select recipient_ref from notify.job where event_id = 101 and template_key = 'seller_new_order'), '0a510000-0000-7000-8000-0000000000a1', 'B. the seller job goes to the shop owner');
select is(pg_temp.ev(101, 'order.confirmed', pg_temp.oid('p1')::text, jsonb_build_object('order_id', pg_temp.oid('p1'))), 0, 'B. the same event again makes nothing (idempotent)');
select is(pg_temp.ev(102, 'order.confirmed', pg_temp.oid('p1')::text, jsonb_build_object('order_id', pg_temp.oid('p1'))), 1, 'B. a second event for the same order: the customer is not told twice (once per order), the seller is');
select is(pg_temp.ev(103, 'order.placed', pg_temp.oid('p1')::text, jsonb_build_object('order_id', pg_temp.oid('p1'))), 0, 'B. cash on delivery: no separate "received" message (the confirmation follows)');
update oms."order" set payment_method = 'prepaid' where id = pg_temp.oid('p2');
select is(pg_temp.ev(104, 'order.placed', pg_temp.oid('p2')::text, jsonb_build_object('order_id', pg_temp.oid('p2'))), 1, 'B. a prepaid order gets the "received" message');
select is((select locale from notify.job where event_id = 104), 'hi', 'B. a Hindi-language profile gets the Hindi locale');
select is(pg_temp.ev(105, 'order.cancelled', pg_temp.oid('p2')::text, jsonb_build_object('order_id', pg_temp.oid('p2'), 'order_no', 1)), 1, 'B. a cancelled order tells the customer');
select is(pg_temp.ev(106, 'order.confirmed', gen_random_uuid()::text, jsonb_build_object('order_id', gen_random_uuid())), 0, 'B. an order that does not exist makes no job and no error');
select is(pg_temp.ev(107, 'cms.home_changed', 'x', '{}'), 0, 'B. an event type with no rule makes nothing');
select throws_ok($$select notify.plan_event('{"event_type":"order.confirmed","event_id":"abc"}'::jsonb)$$, 'P0001', 'invalid_input', 'B. a malformed event id is refused (the planner sends it to the dead-letter queue)');
select throws_ok($$select pg_temp.ev(108, 'order.confirmed', 'x', '{"order_id":"not-a-uuid"}')$$, '22P02', null, 'B. a payload that cannot be read raises, so the message is retried and then dead-lettered, never half-planned');

-- ---------- C. shipment events: the delivery code is never in a body ----------
select is(pg_temp.ev(201, 'shipment.packed', (select id from sh where tag = 's1')::text, jsonb_build_object('shipment_id', (select id from sh where tag = 's1'))), 1, 'C. packed tells the customer');
select is((select vars ->> 'shop' from notify.job where event_id = 201), 'Evt One', 'C. with the shop name');
select is(pg_temp.ev(202, 'shipment.out_for_delivery', (select id from sh where tag = 's1')::text, '{}'), 1, 'C. dispatched makes one job for a SELF shipment');
select is((select template_key from notify.job where event_id = 202), 'order_dispatched_code', 'C. and it is the variant that points to the order page for the code');
select is((select (vars - 'order_no')::text !~* '(code|otp|[0-9]{6})' from notify.job where event_id = 202), true, 'C. the job variables hold no code');
select is((select count(*)::int from notify.template where template_key = 'order_dispatched_code' and body ~ '[0-9]{4,}'), 0, 'C. the wording holds no digits at all');
-- delivered: the event already exists (parties.seller_step writes shipment.<status>); this migration must NOT add a second writer
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
values ((select id from sh where tag = 's1'), 'out_for_delivery', 'delivered', null, 'seller', null, 'rpc', '{}');
select is((select count(*)::int from platform.outbox_event where event_type = 'shipment.delivered' and aggregate_id = (select id from sh where tag = 's1')::text), 0, 'C. a bare delivered history row writes no outbox event (no duplicate writer; the seller step is the one)');
select is(pg_temp.ev(203, 'shipment.delivered', (select id from sh where tag = 's1')::text, '{}'), 1, 'C. the event the seller step writes tells the customer');

-- ---------- D. support ticket reply ----------
insert into support.ticket (id, ticket_no, requester_id, requester_type, category, channel, subject)
values ('7c510000-0000-7000-8000-000000000001', 'TKT-PGT-51', 'c5100000-0000-7000-8000-000000000001', 'customer', 'order', 'app', 'Where is it');
select is(pg_temp.ev(301, 'ticket.message_posted', '7c510000-0000-7000-8000-000000000001', '{"ticket_id":"7c510000-0000-7000-8000-000000000001","author_type":"staff","is_internal":false}'), 1, 'D. a staff reply tells the requester');
select is((select vars ->> 'ticket_no' from notify.job where event_id = 301), 'TKT-PGT-51', 'D. with the ticket number only');
select is(pg_temp.ev(302, 'ticket.message_posted', '7c510000-0000-7000-8000-000000000001', '{"ticket_id":"7c510000-0000-7000-8000-000000000001","author_type":"staff","is_internal":true}'), 0, 'D. an internal note never leaves the building');
select is(pg_temp.ev(303, 'ticket.message_posted', '7c510000-0000-7000-8000-000000000001', '{"ticket_id":"7c510000-0000-7000-8000-000000000001","author_type":"customer","is_internal":false}'), 0, 'D. the customer''s own message is not echoed back');

-- ---------- E. review ----------
select is(pg_temp.ev(401, 'review.published', 'r1', '{"seller_id":"55100000-0000-7000-8000-000000000001"}'), 1, 'E. a published review tells the shop owner');
select is(pg_temp.ev(402, 'review.published', 'r1', '{"seller_id":"55100000-0000-7000-8000-000000000001"}'), 0, 'E. the same review published again (after an edit) is not announced twice');

-- ---------- F. grievance: the complainant''s copy ----------
insert into support.grievance (id, grievance_no, complainant_name, complainant_contact, against_type, description, acknowledge_due_at, resolve_due_at)
values ('9c510000-0000-7000-8000-000000000001', 'GRV-PGT-1', 'A Person', '+919915100001', 'platform', 'pgTAP', now() + interval '2 days', now() + interval '30 days'),
       ('9c510000-0000-7000-8000-000000000002', 'GRV-PGT-2', 'B Person', 'b.person@example.com', 'platform', 'pgTAP', now() + interval '2 days', now() + interval '30 days');
select is(pg_temp.ev(501, 'grievance.received', '9c510000-0000-7000-8000-000000000001', '{"grievance_id":"9c510000-0000-7000-8000-000000000001"}'), 1, 'F. a recorded grievance sends the complainant a copy notice');
select is((select recipient_kind || ':' || coalesce(user_id::text, 'guest') || ':' || category from notify.job where event_id = 501), 'grievance_contact:guest:legal', 'F. to a guest complainant, as a legal message');
select is(pg_temp.ev(502, 'grievance.status_changed', '9c510000-0000-7000-8000-000000000001', '{"grievance_id":"9c510000-0000-7000-8000-000000000001","from":"received","to":"acknowledged"}'), 1, 'F. acknowledged is sent');
select is(pg_temp.ev(503, 'grievance.status_changed', '9c510000-0000-7000-8000-000000000001', '{"grievance_id":"9c510000-0000-7000-8000-000000000001","from":"acknowledged","to":"investigating"}'), 0, 'F. investigating is not');
select is(pg_temp.ev(504, 'grievance.status_changed', '9c510000-0000-7000-8000-000000000001', '{"grievance_id":"9c510000-0000-7000-8000-000000000001","from":"investigating","to":"resolved"}'), 1, 'F. resolved is sent');
select is(pg_temp.ev(505, 'grievance.status_changed', '9c510000-0000-7000-8000-000000000001', '{"grievance_id":"9c510000-0000-7000-8000-000000000001","from":"investigating","to":"rejected"}'), 0, 'F. rejected sends nothing yet (wording is a client decision)');
-- the copy counts as sent only when a REAL provider delivered it
select count(*) from notify.claim_jobs(50);
select is(notify.job_finish((select id from notify.job where event_id = 501), 1, 'sent', false, 'sandbox', 'sbx', null, 1, null, 0, false), 'sent', 'F. the sandbox "sends" the copy notice');
select is((select copy_sent_at from support.grievance where id = '9c510000-0000-7000-8000-000000000001'), null, 'F. but copy_sent_at stays null: the sandbox is not a real delivery');
select is(pg_temp.ev(506, 'grievance.received', '9c510000-0000-7000-8000-000000000001', '{"grievance_id":"9c510000-0000-7000-8000-000000000001"}'), 0, 'F. (the copy notice is once per grievance)');
update notify.job set status = 'sending', attempts = 1, leased_until = now() + interval '1 minute' where event_id = 501;
select is(notify.job_finish((select id from notify.job where event_id = 501), 1, 'sent', false, 'fake_real', 'm-1', null, 1, null, 0, true), 'sent', 'F. a real provider reports delivery');
select ok((select copy_sent_at is not null from support.grievance where id = '9c510000-0000-7000-8000-000000000001'), 'F. now copy_sent_at is set');
select is(pg_temp.ev(507, 'grievance.received', '9c510000-0000-7000-8000-000000000002', '{"grievance_id":"9c510000-0000-7000-8000-000000000002"}'), 1, 'F. an email-only complainant still gets a job');
select is((select status || ':' || suppressed_reason from notify.job where event_id = 507), 'suppressed:no_contact', 'F. recorded as suppressed (no_contact): phone channels are on, an email channel is not');
select is((select copy_sent_at from support.grievance where id = '9c510000-0000-7000-8000-000000000002'), null, 'F. and copy_sent_at stays null');

-- ---------- G. privacy events ----------
select is(pg_temp.ev(601, 'privacy.export_ready', 'x', '{"user_id":"c5100000-0000-7000-8000-000000000001","request_id":"7e510000-0000-7000-8000-000000000001"}'), 1, 'G. an export that is ready tells the person');
select is(pg_temp.ev(602, 'privacy.erasure_requested', 'x', '{"user_id":"c5100000-0000-7000-8000-000000000001","request_id":"7e510000-0000-7000-8000-000000000002","due_at":"2026-12-24T10:00:00Z"}'), 1, 'G. an erasure that is scheduled tells the person');
select is((select vars ->> 'date' from notify.job where event_id = 602), '24 Dec 2026', 'G. with the date in India time');
select is(pg_temp.ev(603, 'privacy.erasure_requested', 'x', '{"user_id":"c5100000-0000-7000-8000-000000000001","request_id":"7e510000-0000-7000-8000-000000000003"}'), 0, 'G. an erasure event with no date makes no message (never a hole in the text)');

-- ---------- H. no personal data in any job ----------
select is((select count(*)::int from notify.job where vars::text ~* '(993510000|99151|@|Main Road|Jaipur|A Person|B Person)'), 0, 'H. no job holds a phone, email, address or name');

select * from finish();
rollback;
