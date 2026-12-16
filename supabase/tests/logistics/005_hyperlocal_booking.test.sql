-- pgTAP: hyperlocal booking lifecycle (migration 0172, DBSCHEMA C-174): the on/off rule, booking idempotency, fallback to the second provider, price change,
-- webhook replay and out-of-order events, the shipment walk, partner cancellation, cancel and rebook, the dev-only mock provider, and webhook intake.
-- Fixtures are inserted directly (same shape as 004); everything rolls back. Ids are hex uuids prefixed 72. Fake low-entropy values.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures ----------
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a720000-0000-7000-8000-0000000000a2', 'test dev marker');
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('57720000-0000-7000-8000-000000000001', '0a720000-0000-7000-8000-0000000000a1', 'Hyp 2', 'Hyp 2 Pvt Ltd', 'hyp-s2', 'A', '08AAAAA7201A1Z5', '08', 'approved', 'enabled', now(),
        '0a720000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
values ('66720000-0000-7000-8000-000000000001', '57720000-0000-7000-8000-000000000001', 'Shop', '{"line1":"1 Road"}'::jsonb, '302001');
insert into logistics.provider_account (id, provider, status, priority, api_version, credentials_ref) values
  ('a1720000-0000-7000-8000-000000000001', 'mock', 'sandbox', 1, 'mock-1', 'MOCK_HYPERLOCAL_SECRET'),
  ('a1720000-0000-7000-8000-000000000002', 'porter', 'disabled', 2, 'v1', 'PORTER_API_KEY_REF');

create function pg_temp.mk(n int) returns uuid language plpgsql as $$
declare v_o uuid := ('07720000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid; v_s uuid := ('b5720000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot,
                           placed_idem_key, expires_at)
  values (v_o, 'HYP-T' || n, 'c7720000-0000-7000-8000-000000000001', 'confirmed', 'prepaid', '08',
          '{"name":"Asha","phone_e164":"+919999900001","line1":"1 Main Road","city":"Jaipur","pincode":"302002"}'::jsonb, 10000, 10000, '{}'::jsonb, 'place:hyp-t' || n, now() + interval '1 hour');
  insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method)
  values (v_s, v_o, '57720000-0000-7000-8000-000000000001', 'HYPERLOCAL', 'packed', 'prepaid');
  return v_s;
end $$;
select pg_temp.mk(n) from generate_series(1, 8) n;
create function pg_temp.sid(n int) returns uuid language sql as $$ select ('b5720000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.st(n int) returns text language sql as $$ select status from oms.shipment where id = pg_temp.sid(n) $$;

-- ---------- permissions ----------
select is(has_function_privilege(r, 'logistics.booking_begin(uuid,boolean)', 'EXECUTE'), e, r || ' EXECUTE booking_begin = ' || e)
  from (values ('anon', false), ('authenticated', false), ('service_role', false), ('r_worker', true)) v(r, e);
select is(has_function_privilege(r, 'api.enqueue_delivery_webhook(text,text,jsonb)', 'EXECUTE'), e, r || ' EXECUTE enqueue_delivery_webhook = ' || e)
  from (values ('anon', false), ('authenticated', false), ('service_role', true)) v(r, e);

-- ---------- the on/off rule ----------
select is(logistics.hyperlocal_on(), false, 'off with no config row');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('hyperlocal.enabled', 'global', 'true'::jsonb, 'bool', tstzrange(now() - interval '1 day', null, '[)'), '0a720000-0000-7000-8000-0000000000a2',
        '0a720000-0000-7000-8000-0000000000a1', 'test');
select is(logistics.hyperlocal_on(), true, 'on with the approved row and an active or sandbox account');
update platform.feature_flag set enabled = true where key = 'hyperlocal.disabled';
select is(logistics.hyperlocal_on(), false, 'the kill switch turns it off');
update platform.feature_flag set enabled = false where key = 'hyperlocal.disabled';
select is(logistics.hyperlocal_on(), true, 'and back on');

-- ---------- begin: idempotent, picks provider 1, returns the minimum ----------
select is((logistics.shipments_to_book(50) -> 0 ->> 'rebook'), 'false', 'a packed shipment is on the work list');
create temp table r (tag text primary key, j jsonb);
insert into r select 'b1', logistics.booking_begin(pg_temp.sid(1));
select is((select j ->> 'result' from r where tag = 'b1'), 'begun', 'begin creates the booking');
select is((select j ->> 'idempotency_key' from r where tag = 'b1'), 'book:' || pg_temp.sid(1)::text || ':1', 'the business key');
select is((select j ->> 'provider' from r where tag = 'b1'), 'mock', 'provider with the lowest priority number first (the disabled porter is skipped)');
select ok(not (select j -> 'drop' ? 'email' from r where tag = 'b1') and not (select j ? 'order_total' from r where tag = 'b1'), 'no email and no order value go to the partner');
select is(logistics.booking_begin(pg_temp.sid(1)) ->> 'result', 'already', 'a second begin returns the live booking');
select is((select count(*)::int from logistics.provider_booking where shipment_id = pg_temp.sid(1)), 1, 'still one booking');

-- ---------- fallback: provider 1 unserviceable, provider 2 (made active) takes attempt 2, then nothing is left ----------
update logistics.provider_account set status = 'sandbox' where id = 'a1720000-0000-7000-8000-000000000002';
select is(logistics.booking_result((select (j ->> 'booking_id')::uuid from r where tag = 'b1'), 'failed', null, null, null, null, 'unserviceable') ->> 'result', 'fallback',
          'a failed first attempt falls back');
select is(pg_temp.st(1), 'packed', 'the shipment waits at packed meanwhile');
insert into r select 'b1b', logistics.booking_begin(pg_temp.sid(1));
select is((select j ->> 'provider' from r where tag = 'b1b'), 'porter', 'attempt 2 goes to the second provider');
select is((select (j ->> 'attempt')::int from r where tag = 'b1b'), 2, 'attempt number 2');
select is(logistics.booking_result((select (j ->> 'booking_id')::uuid from r where tag = 'b1b'), 'failed', null, null, null, null, 'no_rider') ->> 'result', 'unavailable',
          'both providers failed: unavailable');
select is(pg_temp.st(1), 'partner_unavailable', 'the shipment is handed to the ops desk (partner_unavailable)');
select is(logistics.booking_result((select (j ->> 'booking_id')::uuid from r where tag = 'b1b'), 'failed') ->> 'result', 'already', 'a replayed result changes nothing');

-- ---------- booked: shipment goes partner_booked; price change is a failure and names the booking to cancel ----------
insert into r select 'b2', logistics.booking_begin(pg_temp.sid(2));
select is(logistics.booking_result((select (j ->> 'booking_id')::uuid from r where tag = 'b2'), 'booked', null, 'ext-2', 5000, 'https://t.example/2') ->> 'result', 'booked', 'booked');
select is(pg_temp.st(2), 'partner_booked', 'shipment partner_booked');
select is((select status_rank from logistics.provider_booking where external_id = 'ext-2'), 20::smallint, 'booking rank 20');

insert into r select 'b3', logistics.booking_begin(pg_temp.sid(3));
select is(logistics.quote_store('a1720000-0000-7000-8000-000000000001', '302001', '302002', 'two_wheeler', 'w0', true, 5000, 30) is not null, true, 'a quote is stored');
select is((logistics.fresh_quote('302001', '302002') ->> 'fare_paise')::int, 5000, 'and found while fresh');
select is(logistics.fresh_quote('302001', '999999'), null, 'a different route has no quote');
insert into r select 'b3q', jsonb_build_object('q', (logistics.fresh_quote('302001', '302002') ->> 'quote_id'));
select is(logistics.booking_result((select (j ->> 'booking_id')::uuid from r where tag = 'b3'), 'booked', (select (j ->> 'q')::uuid from r where tag = 'b3q'), 'ext-3', 5001) ->> 'cancel_external_id',
          'ext-3', 'a fare above the quote (tolerance 0) is a failure and the partner booking is named for cancelling');
select is((select failure_code from logistics.provider_booking where external_id = 'ext-3'), 'price_changed', 'failure code price_changed');

-- ---------- events: replay, out of order, skipped steps ----------
select is(logistics.apply_provider_event('mock', 'ev-1', 'ext-2', 'assigned', now(), '{"rider_label":"Ravi"}') ->> 'result', 'applied', 'assigned applied');
select is(pg_temp.st(2), 'partner_assigned', 'shipment partner_assigned');
select is(logistics.apply_provider_event('mock', 'ev-1', 'ext-2', 'assigned', now()) ->> 'result', 'duplicate', 'the same event key is a duplicate');
select is(logistics.apply_provider_event('mock', 'ev-0', 'ext-2', 'booked', now() - interval '1 minute') ->> 'result', 'stale', 'an older, lower event moves nothing');
select is(pg_temp.st(2), 'partner_assigned', 'still assigned');
select is(logistics.apply_provider_event('mock', 'ev-x', 'nope', 'assigned', now()) ->> 'result', 'unknown_booking', 'an unknown booking is not recorded');
select is((select count(*)::int from logistics.provider_event_dedupe where event_key = 'ev-x'), 0, 'and does not consume the dedupe key');
select is(logistics.apply_provider_event('mock', 'ev-2', 'ext-2', 'delivered', now()) ->> 'result', 'applied', 'delivered, with two steps lost');
select is(pg_temp.st(2), 'delivered', 'shipment delivered');
select is((select count(*)::int from oms.shipment_event where shipment_id = pg_temp.sid(2) and to_status in ('picked_up', 'out_for_delivery', 'delivered')), 3,
          'the missing steps were walked in order, each with its own event');
select ok((select delivered_at is not null from oms.shipment where id = pg_temp.sid(2)), 'delivered_at set');
select is(logistics.apply_provider_event('mock', 'ev-3', 'ext-2', 'picked_up', now()) ->> 'result', 'stale', 'a late picked_up after delivered moves nothing');
select is((select count(*)::int from logistics.provider_event_raw where booking_external_id = 'ext-2'), 4, 'one raw payload per distinct event (ev-1, ev-0, ev-2, ev-3)');
select throws_ok($$select logistics.apply_provider_event('mock', 'ev-bad', 'ext-2', 'flying', now())$$, 'P0001', 'invalid_input', 'an unknown status is refused');

-- ---------- partner cancels after assignment; reassignment; delivery failed ----------
insert into r select 'b4', logistics.booking_begin(pg_temp.sid(4));
select logistics.booking_result((select (j ->> 'booking_id')::uuid from r where tag = 'b4'), 'booked', null, 'ext-4', 5000);
select logistics.apply_provider_event('mock', 'ev-4a', 'ext-4', 'assigned', now());
select is(logistics.apply_provider_event('mock', 'ev-4b', 'ext-4', 'booked', now(), '{"back_edge": true}') ->> 'result', 'applied', 'reassignment is the one allowed step back');
select is(pg_temp.st(4), 'partner_booked', 'shipment back to partner_booked');
select logistics.apply_provider_event('mock', 'ev-4c', 'ext-4', 'assigned', now());
select is(logistics.apply_provider_event('mock', 'ev-4d', 'ext-4', 'cancelled', now(), '{"cancelled_by":"partner","cancel_reason":"no rider"}') ->> 'result', 'applied', 'partner cancellation');
select is(pg_temp.st(4), 'partner_unavailable', 'the shipment is partner_unavailable');
select is((select cancelled_by from logistics.provider_booking where external_id = 'ext-4'), 'partner', 'cancelled by the partner');

insert into r select 'b5', logistics.booking_begin(pg_temp.sid(5));
select logistics.booking_result((select (j ->> 'booking_id')::uuid from r where tag = 'b5'), 'booked', null, 'ext-5', 5000);
select logistics.apply_provider_event('mock', 'ev-5a', 'ext-5', 'out_for_delivery', now());
select is(pg_temp.st(5), 'out_for_delivery', 'walked up to out_for_delivery');
select is(logistics.booking_cancel_begin(pg_temp.sid(5), 'seller', 'changed mind') ->> 'result', 'too_late', 'no cancel once the rider has the parcel');
select logistics.apply_provider_event('mock', 'ev-5b', 'ext-5', 'failed', now(), '{"failure_code":"rejected"}');
select is(pg_temp.st(5), 'delivery_failed', 'a partner failure after pickup is delivery_failed');

-- ---------- cancel and rebook ----------
insert into r select 'b6', logistics.booking_begin(pg_temp.sid(6));
select logistics.booking_result((select (j ->> 'booking_id')::uuid from r where tag = 'b6'), 'booked', null, 'ext-6', 5000);
select is(logistics.booking_cancel_begin(pg_temp.sid(6), 'seller', 'wrong parcel', true) ->> 'result', 'requested', 'cancel requested');
select is(logistics.booking_cancel_begin(pg_temp.sid(6), 'seller', 'wrong parcel', true) ->> 'result', 'requested', 'twice is the same request');
select is((logistics.bookings_to_cancel(10) -> 0 ->> 'external_id'), 'ext-6', 'on the cancel work list');
select is(logistics.booking_cancel_done((select (j ->> 'booking_id')::uuid from r where tag = 'b6'), true) ->> 'result', 'cancelled', 'cancel done');
select is(pg_temp.st(6), 'packed', 'the shipment is back at packed');
select is((select (e ->> 'rebook')::boolean from jsonb_array_elements(logistics.shipments_to_book(50)) e where (e ->> 'shipment_id')::uuid = pg_temp.sid(6)), true, 'and listed for a rebook');
select is(logistics.booking_begin(pg_temp.sid(6), true) ->> 'attempt', '2', 'the rebook is attempt 2');

-- a refused cancel keeps the booking
insert into r select 'b7', logistics.booking_begin(pg_temp.sid(7));
select logistics.booking_result((select (j ->> 'booking_id')::uuid from r where tag = 'b7'), 'booked', null, 'ext-7', 5000);
select logistics.booking_cancel_begin(pg_temp.sid(7), 'staff', 'test');
select is(logistics.booking_cancel_done((select (j ->> 'booking_id')::uuid from r where tag = 'b7'), false) ->> 'result', 'refused', 'a refused cancel');
select is((select status from logistics.provider_booking where external_id = 'ext-7'), 'booked', 'the booking goes on');

-- a shipment cancelled elsewhere asks for its booking to be cancelled
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_role, source) values (pg_temp.sid(7), 'partner_booked', 'cancelled', 'customer', 'rpc');
select is((select cancelled_by from logistics.provider_booking where external_id = 'ext-7'), 'staff', 'an existing cancel request is not overwritten');
insert into r select 'b8', logistics.booking_begin(pg_temp.sid(8));
select logistics.booking_result((select (j ->> 'booking_id')::uuid from r where tag = 'b8'), 'booked', null, 'ext-8', 5000);
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_role, source) values (pg_temp.sid(8), 'partner_booked', 'cancelled', 'customer', 'rpc');
select is((select cancelled_by from logistics.provider_booking where external_id = 'ext-8'), 'customer', 'a cancelled shipment requests the cancel of its live booking');

-- ---------- polling: claimed once per interval ----------
select is(jsonb_array_length(logistics.bookings_to_poll(50)) >= 1, true, 'bookings are claimed for polling');
select is(jsonb_array_length(logistics.bookings_to_poll(50)), 0, 'and not claimed again inside the interval');

-- ---------- the mock provider needs the dev marker ----------
delete from platform.config_value where key = 'env.name';
select throws_ok($$insert into logistics.provider_account (provider, status, priority, api_version, credentials_ref) values ('mock', 'sandbox', 5, 'x', 'MOCK_OTHER')$$,
                 'P0001', 'mock_provider_dev_only', 'a mock account is refused without the dev marker');

-- ---------- webhook intake ----------
select ok(api.enqueue_delivery_webhook('mock', '{"a":1}', '{"x-mock-signature":"abc","authorization":"secret"}') > 0, 'a body is queued');
select is((select message -> 'headers' ? 'authorization' from pgmq.q_delivery order by msg_id desc limit 1), false, 'only x-* and content-type headers are kept');
select throws_ok($$select api.enqueue_delivery_webhook('stripe', '{}')$$, 'P0001', 'invalid_input', 'an unknown provider is refused');
select throws_ok($$select api.enqueue_delivery_webhook('mock', '')$$, 'P0001', 'invalid_input', 'an empty body is refused');

select * from finish();
rollback;
