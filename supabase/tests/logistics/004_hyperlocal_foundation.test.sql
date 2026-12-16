-- pgTAP: hyperlocal foundation (migration 0171, DBSCHEMA C-172): tables, status rank, booking idempotency and the one-live-booking rule,
-- the HYPERLOCAL transition edges, the kill switch and that nothing is readable by a client role. Fake low-entropy values; everything rolls back.
-- Ids are hex uuids prefixed 71.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure ----------
select has_table('logistics', t::name, 'logistics.' || t || ' exists')
  from unnest(array['provider_account', 'provider_quote', 'provider_booking', 'provider_event_dedupe', 'provider_event_raw', 'tracking_event']) t;
select is((select relrowsecurity from pg_class where oid = ('logistics.' || t)::regclass), true, t || ' has RLS on')
  from unnest(array['provider_account', 'provider_quote', 'provider_booking', 'provider_event_dedupe', 'provider_event_raw', 'tracking_event']) t;
select is(has_table_privilege(r, 'logistics.' || t, 'SELECT'), false, r || ' cannot read logistics.' || t)
  from unnest(array['provider_account', 'provider_quote', 'provider_booking', 'provider_event_dedupe', 'provider_event_raw', 'tracking_event']) t,
       unnest(array['anon', 'authenticated']) r;
select is(logistics.status_rank('booked'), 20::smallint, 'rank of booked');
select ok(logistics.status_rank('delivered') > logistics.status_rank('out_for_delivery'), 'delivered outranks out_for_delivery');
select ok(logistics.status_rank('cancelled') > logistics.status_rank('delivered'), 'terminal failure outranks delivered');
select is(logistics.status_rank('nonsense'), null, 'an unknown status has no rank');

-- ---------- provider account: a secret NAME only (a mock account needs the dev marker, 0172) ----------
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a710000-0000-7000-8000-0000000000a2', 'test dev marker');
select lives_ok($$insert into logistics.provider_account (id, provider, status, priority, api_version, credentials_ref)
                  values ('a1710000-0000-7000-8000-000000000001', 'mock', 'sandbox', 1, 'mock-1', 'MOCK_HYPERLOCAL_SECRET')$$, 'a secret name is accepted');
select throws_ok($$insert into logistics.provider_account (provider, status, priority, api_version, credentials_ref)
                    values ('mock', 'sandbox', 2, 'mock-1', 'not a name 123')$$, '23514', null, 'a value that is not an upper-case name is refused');
select throws_ok($$insert into logistics.provider_account (provider, status, priority, api_version, credentials_ref)
                    values ('mock', 'sandbox', 1, 'mock-1', 'OTHER_NAME')$$, '23505', null, 'one account per provider and priority');

-- ---------- quote: unserviceable carries no price ----------
select throws_ok($$insert into logistics.provider_quote (provider_account_id, pickup_pincode, drop_pincode, serviceable, fare_paise, expires_at)
                    values ('a1710000-0000-7000-8000-000000000001', '302001', '302002', false, 5000, now())$$, '23514', null, 'an unserviceable quote with a price is refused');
select lives_ok($$insert into logistics.provider_quote (provider_account_id, pickup_pincode, drop_pincode, serviceable, fare_paise, eta_minutes, expires_at)
                  values ('a1710000-0000-7000-8000-000000000001', '302001', '302002', true, 5000, 45, now() + interval '10 minutes')$$, 'a serviceable quote is stored');

-- ---------- booking: needs a real shipment; build the smallest valid one ----------
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('57710000-0000-7000-8000-000000000001', '0a710000-0000-7000-8000-0000000000a1', 'Hyp 1', 'Hyp 1 Pvt Ltd', 'hyp-s1', 'A', '08AAAAA7101A1Z5', '08', 'approved', 'enabled', now(),
        '0a710000-0000-7000-8000-0000000000a2');
insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot,
                         placed_idem_key, expires_at)
values ('07710000-0000-7000-8000-000000000001', 'HYP-T1', 'c7710000-0000-7000-8000-000000000001', 'confirmed', 'prepaid', '08', '{}'::jsonb, 10000, 10000, '{}'::jsonb,
        'place:hyp-t1', now() + interval '1 hour');
insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method)
values ('b5710000-0000-7000-8000-000000000001', '07710000-0000-7000-8000-000000000001', '57710000-0000-7000-8000-000000000001', 'HYPERLOCAL', 'packed', 'prepaid');

select lives_ok($$insert into logistics.provider_booking (shipment_id, provider_account_id, idempotency_key, attempt)
                  values ('b5710000-0000-7000-8000-000000000001', 'a1710000-0000-7000-8000-000000000001', 'book:b5710000-0000-7000-8000-000000000001:1', 1)$$,
                 'attempt 1 with its business key is stored');
select throws_ok($$insert into logistics.provider_booking (shipment_id, provider_account_id, idempotency_key, attempt)
                    values ('b5710000-0000-7000-8000-000000000001', 'a1710000-0000-7000-8000-000000000001', 'book:b5710000-0000-7000-8000-000000000001:1', 1)$$,
                 '23505', null, 'the same business key cannot be booked twice');
select throws_ok($$insert into logistics.provider_booking (shipment_id, provider_account_id, idempotency_key, attempt)
                    values ('b5710000-0000-7000-8000-000000000001', 'a1710000-0000-7000-8000-000000000001', 'book:random-' || gen_random_uuid()::text, 2)$$,
                 '23514', null, 'a random key is refused: the key must be book:{shipment}:{attempt}');
select throws_ok($$insert into logistics.provider_booking (shipment_id, provider_account_id, idempotency_key, attempt)
                    values ('b5710000-0000-7000-8000-000000000001', 'a1710000-0000-7000-8000-000000000001', 'book:b5710000-0000-7000-8000-000000000001:2', 2)$$,
                 '23505', null, 'a second live booking for the same shipment is refused');
update logistics.provider_booking set status = 'cancelled', status_rank = 95 where shipment_id = 'b5710000-0000-7000-8000-000000000001';
select lives_ok($$insert into logistics.provider_booking (shipment_id, provider_account_id, idempotency_key, attempt)
                  values ('b5710000-0000-7000-8000-000000000001', 'a1710000-0000-7000-8000-000000000001', 'book:b5710000-0000-7000-8000-000000000001:2', 2)$$,
                 'after a cancel, attempt 2 may be booked');
select throws_ok($$insert into logistics.provider_booking (shipment_id, provider_account_id, idempotency_key, attempt)
                    values ('b5710000-0000-7000-8000-000000000001', 'a1710000-0000-7000-8000-000000000001', 'book:b5710000-0000-7000-8000-000000000001:7', 7)$$,
                 '23514', null, 'a seventh attempt is refused');
select throws_ok($$update logistics.provider_booking set status = 'delivered' where idempotency_key like '%:2'$$, '23514', null,
                 'status and status_rank cannot disagree');
select throws_ok($$update logistics.provider_booking set tracking_url = 'http://x.example/t' where idempotency_key like '%:2'$$, '23514', null,
                 'a tracking link must be https');

-- ---------- dedupe: the first insert wins ----------
select lives_ok($$insert into logistics.provider_event_dedupe (provider, event_key) values ('mock', 'evt-1')$$, 'first event is recorded');
select throws_ok($$insert into logistics.provider_event_dedupe (provider, event_key) values ('mock', 'evt-1')$$, '23505', null, 'a replay finds the row');
select lives_ok($$insert into logistics.provider_event_raw (provider, event_key, payload) values ('mock', 'evt-1', '{}'::jsonb)$$, 'raw event lands in a monthly partition');
select lives_ok($$insert into logistics.tracking_event (booking_id, shipment_id, occurred_at, status, status_rank)
                  values (gen_random_uuid(), 'b5710000-0000-7000-8000-000000000001', now(), 'booked', 20)$$, 'a tracking event needs no awb');

-- ---------- transition edges ----------
select is((select count(*)::int from oms.transition where machine = 'shipment' and delivery_mode = 'HYPERLOCAL'), 16, 'sixteen HYPERLOCAL shipment edges (one from 0014, fifteen new)');
select ok(exists (select 1 from oms.transition where machine = 'shipment' and from_state = 'out_for_delivery' and to_state = 'delivered' and delivery_mode = 'HYPERLOCAL'
                    and required_permission is null), 'delivered by the partner is a system edge');
select ok(not exists (select 1 from oms.transition where machine = 'shipment' and delivery_mode = 'HYPERLOCAL' and from_state = 'delivered' and to_state <> 'delivered_disputed'),
          'nothing leaves delivered');
select ok(exists (select 1 from oms.transition where machine = 'shipment' and from_state = 'partner_unavailable' and to_state = 'mode_changed'
                    and required_permission = 'orders.override_status' and requires_reason), 'a mode change needs staff and a reason');

-- ---------- kill switch ----------
select is((select enabled from platform.feature_flag where key = 'hyperlocal.disabled'), false, 'the kill switch is seeded off');
select is((select kind from platform.feature_flag where key = 'hyperlocal.disabled'), 'kill_switch', 'it is a kill switch');
select is((select count(*)::int from platform.config_value where key like 'hyperlocal.%'), 0, 'no hyperlocal config row is seeded');

select * from finish();
rollback;
