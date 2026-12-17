-- pgTAP: HYPERLOCAL end to end on the mock, driven the way the worker drives it (migration 0192 slice T7): quote, checkout, pay, book, partner events to delivered,
-- books, seller view, purge, switch-on checklist. Only the SQL half: the worker adapters and jobs have vitest tests. Rolled back. Ids prefixed 92.
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
select 'env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a920000-0000-7000-8000-0000000000a2', 'test dev marker' where not exists (select 1 from platform.config_value where key = 'env.name');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('hyperlocal.enabled', 'global', 'true'::jsonb, 'bool', tstzrange(now() - interval '1 day', null, '[)'), '0a920000-0000-7000-8000-0000000000a2', '0a920000-0000-7000-8000-0000000000a1', 'test'),
  ('hyperlocal.fee_model', 'global', '"fare_plus_buffer"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a920000-0000-7000-8000-0000000000a2', '0a920000-0000-7000-8000-0000000000a1', 'test');
insert into logistics.provider_account (id, provider, status, priority, api_version, credentials_ref)
values ('a1920000-0000-7000-8000-000000000001', 'mock', 'sandbox', 1, 'mock-1', 'MOCK_HYPERLOCAL_SECRET');
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('57920000-0000-7000-8000-000000000001', '0a920000-0000-7000-8000-0000000000a1', 'Rider Shop', 'Rider Shop Pvt Ltd', 'pgt-rider', 'A', '08AAAAA7401A1Z5', '08', 'approved', 'enabled', now(),
        '0a920000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
values ('66920000-0000-7000-8000-000000000001', '57920000-0000-7000-8000-000000000001', 'Shop', '{"line1":"1 Road"}'::jsonb, '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('57920000-0000-7000-8000-000000000001', '{HYPERLOCAL}');
insert into catalog.category (id, slug, name, path) values ('71920000-0000-7000-8000-000000000001', 'pgt-rider-cat', 'PGT Rider', 'pgt-rider-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values ('d1920000-0000-7000-8000-000000000001', '57920000-0000-7000-8000-000000000001', '71920000-0000-7000-8000-000000000001', 'Rider item', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('a1920000-0000-7000-8000-0000000000a1', 'd1920000-0000-7000-8000-000000000001', 'R1', 'ready', 10000);
insert into catalog.listing (id, product_id, seller_id, slug, status)
values ('e1920000-0000-7000-8000-000000000001', 'd1920000-0000-7000-8000-000000000001', '57920000-0000-7000-8000-000000000001', 'pgt-rider-l', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
values ('a1920000-0000-7000-8000-0000000000a1', 10000, 10000, tstzrange(now() - interval '1 day', null, '[)'), '0a920000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a1920000-0000-7000-8000-0000000000a1', '66920000-0000-7000-8000-000000000001', '57920000-0000-7000-8000-000000000001', 100, '0a920000-0000-7000-8000-0000000000a2');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad920000-0000-7000-8000-00000000000' || n)::uuid, ('c1920000-0000-7000-8000-00000000000' || n)::uuid, 'U' || n, '+91999990000' || n, n || ' Main Road', 'Jaipur', '08', '302002' from generate_series(1, 2) n;
insert into cart.cart (id, user_id, pincode) select ('ca920000-0000-7000-8000-00000000000' || n)::uuid, ('c1920000-0000-7000-8000-00000000000' || n)::uuid, '302002' from generate_series(1, 2) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select gen_random_uuid(), ('ca920000-0000-7000-8000-00000000000' || n)::uuid, 'a1920000-0000-7000-8000-0000000000a1', '57920000-0000-7000-8000-000000000001', 1, '{}', 10000 from generate_series(1, 2) n;
select logistics.quote_store('a1920000-0000-7000-8000-000000000001', '302001', '302002', 'two_wheeler', 'w0', true, 6000, 35);

create or replace function pg_temp.legs(p_key text, p_code text, p_dir text) returns bigint language sql stable as $$
  select coalesce(sum(l.amount_paise), 0)::bigint from ledger.journal_line l
    join ledger.journal_key k on k.entry_id = l.entry_id and k.entry_created_at = l.entry_created_at
    join ledger.account a on a.id = l.account_id
   where k.idempotency_key = p_key and a.code = p_code and l.direction = p_dir $$;

select ok(exists (select 1 from ledger.account where code = 'provider_payable' and owner_type = 'platform' and normal_side = 'credit'), 'A. provider_payable exists (credit)');
select ok(exists (select 1 from ledger.account where code = 'delivery_cost_expense' and owner_type = 'platform' and normal_side = 'debit'), 'A. delivery_cost_expense exists (debit)');

-- ---------- checkout offers HYPERLOCAL and place_order freezes the fee ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1920000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'pv', api.checkout_preview('ad920000-0000-7000-8000-000000000001');
select throws_ok($$select api.place_order('k-hl-1', 'prepaid', 'ad920000-0000-7000-8000-000000000001', 10000)$$, 'P0001', 'price_changed', 'the old total (no fee) is refused: the fee is part of the total');
insert into res select 'o1', api.place_order('k-hl-1', 'prepaid', 'ad920000-0000-7000-8000-000000000001', 16000);
insert into res select 'i1', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'o1'), 'k-hl-pi-1');
insert into res select 'c1', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'o1'), 'captured');
select set_config('request.jwt.claims', '{"sub":"c1920000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-hl-2', 'cod', 'ad920000-0000-7000-8000-000000000002', 16000)$$, 'P0001', 'cod_not_available', 'COD is refused for a rider delivery');
reset role;

select is((select r #>> '{delivery,sellers,0,recommended}' from res where tag = 'pv'), 'HYPERLOCAL', 'the preview recommends HYPERLOCAL');
select is((select r #>> '{delivery,sellers,0,fee_paise,HYPERLOCAL}' from res where tag = 'pv'), '6000', 'and shows its fee');
select is((select s.delivery_mode || '|' || s.delivery_fee_paise from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o1')), 'HYPERLOCAL|6000', 'the shipment carries the mode and the frozen fee');
select is((select grand_total_paise from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'o1')), 16000::bigint, 'the order total includes the fee');
select is((select r ->> 'order_status' from res where tag = 'c1'), 'confirmed', 'the paid order is confirmed');


-- ---------- the shipment is packed, then the worker's steps ----------
create temp table fx as select s.id as sid, s.order_id as oid from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o1');
grant select on fx to authenticated;
update oms.shipment set status = 'packed' where id = (select sid from fx);
select is((logistics.shipments_to_book(10) -> 0 ->> 'shipment_id')::uuid, (select sid from fx), 'D. the packed rider shipment is on the work list');
create temp table bk as select logistics.booking_begin((select sid from fx)) as j;
select is((select j ->> 'result' from bk), 'begun', 'D. begin');
select is((select j ->> 'provider' from bk), 'mock', 'D. the mock is chosen');
select is(logistics.booking_result((select (j ->> 'booking_id')::uuid from bk), 'booked', (logistics.fresh_quote('302001', '302002') ->> 'quote_id')::uuid, 'ext-920', 6000, 'https://example.test/t/920') ->> 'result', 'booked',
          'D. booked at the quoted fare');
select is((select status from oms.shipment where id = (select sid from fx)), 'partner_booked', 'D. shipment partner_booked');
select is(logistics.apply_provider_event('mock', 'e-920-1', 'ext-920', 'assigned', now(), '{"rider_label":"Ravi"}') ->> 'result', 'applied', 'D. assigned');
select is(logistics.apply_provider_event('mock', 'e-920-1', 'ext-920', 'assigned', now()) ->> 'result', 'duplicate', 'D. a replayed webhook changes nothing');
select is(logistics.apply_provider_event('mock', 'e-920-2', 'ext-920', 'picked_up', now()) ->> 'result', 'applied', 'D. picked up');
select is(logistics.apply_provider_event('mock', 'e-920-3', 'ext-920', 'out_for_delivery', now()) ->> 'result', 'applied', 'D. out for delivery');
select is((select status from oms.shipment where id = (select sid from fx)), 'out_for_delivery', 'D. the shipment follows');

-- the customer sees a safe view while it is on the way
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1920000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'trk', api.my_delivery_tracking((select sid from fx));
reset role;
select is((select r #>> '{tracking,rider_label}' from res where tag = 'trk'), 'Ravi', 'E. the customer sees the rider first name');
select ok(not ((select r::text from res where tag = 'trk') ~ '(fare|ext-920|phone)'), 'E. and no fare, partner id or phone');

-- delivered by the partner's event: the shipment, the partner charge and the books follow
select is(logistics.apply_provider_event('mock', 'e-920-4', 'ext-920', 'delivered', now(), '{"final_fare_paise":5500}') ->> 'result', 'applied', 'F. delivered');
select is((select status from oms.shipment where id = (select sid from fx)), 'delivered', 'F. the shipment is delivered');
create or replace function pg_temp.legs(p_key text, p_code text, p_dir text) returns bigint language sql stable as $$
  select coalesce(sum(l.amount_paise), 0)::bigint from ledger.journal_line l
    join ledger.journal_key k on k.entry_id = l.entry_id and k.entry_created_at = l.entry_created_at
    join ledger.account a on a.id = l.account_id
   where k.idempotency_key = p_key and a.code = p_code and l.direction = p_dir $$;
select is(pg_temp.legs('delivered:' || (select sid::text from fx), 'seller_payable', 'C'), 9900::bigint, 'F. the seller is owed items less commission, not the fee');
select is(pg_temp.legs('delivered:' || (select sid::text from fx), 'delivery_fee_revenue', 'C'), 6000::bigint, 'F. the fee is the platform revenue');
select is(pg_temp.legs('hl_cost:' || (select (j ->> 'booking_id') from bk), 'delivery_cost_expense', 'D'), 5500::bigint, 'F. the partner charge is booked once at the final fare');
select is(logistics.apply_provider_event('mock', 'e-920-5', 'ext-920', 'delivered', now(), '{"final_fare_paise":5500}') ->> 'result', 'same', 'F. a second delivered event (new key) changes nothing');
select is((select count(*)::int from ledger.journal_key where idempotency_key = 'hl_cost:' || (select (j ->> 'booking_id') from bk)), 1, 'F. still one posting');

-- ---------- retention: an old raw event is blanked only with both approved rows ----------
update logistics.provider_event_raw set received_at = now() - interval '200 days' where event_key = 'e-920-2';
select is(logistics.purge_raw_events() ->> 'result', 'no_retention_row', 'G. no retention row: nothing is purged');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('hyperlocal.raw_event_retention_days', 'global', '90'::jsonb, 'int', tstzrange(now() - interval '1 day', null, '[)'), '0a920000-0000-7000-8000-0000000000a2', '0a920000-0000-7000-8000-0000000000a1', 'test');
select is(logistics.purge_raw_events() ->> 'mode', 'dry_run', 'G. a dry run until the mode row exists');
select is((select count(*)::int from logistics.provider_event_raw where purged_at is not null), 0, 'G. the dry run changed nothing');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('hyperlocal.raw_event_purge_mode', 'global', '"blank"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a920000-0000-7000-8000-0000000000a2', '0a920000-0000-7000-8000-0000000000a1', 'test');
select is((logistics.purge_raw_events() ->> 'events')::int, 1, 'G. one old payload is blanked');
select is((select count(*)::int from logistics.provider_event_raw where purged_at is null), (select count(*)::int from logistics.provider_event_raw) - 1, 'G. the recent ones stay');

select * from finish();
rollback;
