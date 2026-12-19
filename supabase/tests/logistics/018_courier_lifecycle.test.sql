-- pgTAP: COURIER lifecycle on the mock courier (migration 0212, DBSCHEMA C-212): booking, scenarios by drop pincode digit, NDR, dedupe, Advance now, reads, privileges.
-- One seller (COURIER), pickup 302001. Customers drop at 302000 (normal), 302003 (one failed try), 302004 (all tries fail), 302006 (lost), 302007 (damaged), 302002 (pickup missed).
-- Everything rolls back. Fake low-entropy values; ids prefixed 74.
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
select 'env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a740000-0000-7000-8000-0000000000a2', 'test dev marker'
 where not exists (select 1 from platform.config_value c where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now());
-- approved test rows, only where hosted dev has none yet
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
select v.k, 'global', v.v::jsonb, v.t, tstzrange(now() - interval '1 day', null, '[)'), '0a740000-0000-7000-8000-0000000000a2', '0a740000-0000-7000-8000-0000000000a1', 'test'
  from (values ('courier.enabled', 'true', 'bool'),
               ('courier.weight_bands', '[{"code":"w500","max_g":500,"fee_paise":4000},{"code":"w1000","max_g":1000,"fee_paise":6000}]', 'json'),
               ('courier.ndr_max_attempts', '3', 'int'),
               ('courier.ndr_reply_hours', '48', 'int')) v(k, v, t)
 where not exists (select 1 from platform.config_value c where c.key = v.k and c.scope = 'global' and c.valid @> now());
update platform.config_value set value = '[{"code":"w500","max_g":500,"fee_paise":4000},{"code":"w1000","max_g":1000,"fee_paise":6000}]'::jsonb
 where key = 'courier.weight_bands' and scope = 'global' and valid @> now();
update platform.config_value set value = '3'::jsonb where key = 'courier.ndr_max_attempts' and scope = 'global' and valid @> now();
update platform.config_value set value = '48'::jsonb where key = 'courier.ndr_reply_hours' and scope = 'global' and valid @> now();
insert into logistics.courier_account (id, provider, status, api_version, credentials_ref)
select 'a1740000-0000-7000-8000-0000000000c1', 'mock', 'sandbox', 'mock-1', 'MOCK_COURIER_SECRET'
 where not exists (select 1 from logistics.courier_account where provider = 'mock' and status in ('active', 'sandbox'));

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('57740000-0000-7000-8000-000000000001', '0a740000-0000-7000-8000-0000000000a1', 'Courier Shop', 'Courier Shop Pvt Ltd', 'pgt-courier', 'A', '08AAAAA7401A1Z5', '08', 'approved', 'enabled', now(),
        '0a740000-0000-7000-8000-0000000000a2');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select '0a740000-0000-7000-8000-0000000000a1'::uuid, r.id, '57740000-0000-7000-8000-000000000001'::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role r where r.code = 'seller_owner';
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
values ('66740000-0000-7000-8000-000000000001', '57740000-0000-7000-8000-000000000001', 'Shop', '{"line1":"1 Road"}'::jsonb, '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('57740000-0000-7000-8000-000000000001', '{COURIER}');
insert into catalog.category (id, slug, name, path) values ('71740000-0000-7000-8000-000000000001', 'pgt-cou2-cat', 'PGT COU2', 'pgt-cou2-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values ('d1740000-0000-7000-8000-000000000001', '57740000-0000-7000-8000-000000000001', '71740000-0000-7000-8000-000000000001', 'Cou item', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise, weight_g) values ('a1740000-0000-7000-8000-0000000000a1', 'd1740000-0000-7000-8000-000000000001', 'C1', 'ready', 10000, 400);
insert into catalog.listing (id, product_id, seller_id, slug, status)
values ('e1740000-0000-7000-8000-000000000001', 'd1740000-0000-7000-8000-000000000001', '57740000-0000-7000-8000-000000000001', 'pgt-cou2-l', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
values ('a1740000-0000-7000-8000-0000000000a1', 10000, 10000, tstzrange(now() - interval '1 day', null, '[)'), '0a740000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a1740000-0000-7000-8000-0000000000a1', '66740000-0000-7000-8000-000000000001', '57740000-0000-7000-8000-000000000001', 100, '0a740000-0000-7000-8000-0000000000a2');

-- customers 1..6 with their drop pincodes
create temp table cust (n int primary key, pin text);
insert into cust values (1, '302000'), (2, '302003'), (3, '302004'), (4, '302006'), (5, '302007'), (6, '302002');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad740000-0000-7000-8000-00000000000' || n)::uuid, ('c1740000-0000-7000-8000-00000000000' || n)::uuid, 'U' || n, '+91999990000' || n, n || ' Main Road', 'Jaipur', '08', pin from cust;
insert into cart.cart (id, user_id, pincode) select ('ca740000-0000-7000-8000-00000000000' || n)::uuid, ('c1740000-0000-7000-8000-00000000000' || n)::uuid, pin from cust;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select gen_random_uuid(), ('ca740000-0000-7000-8000-00000000000' || n)::uuid, 'a1740000-0000-7000-8000-0000000000a1', '57740000-0000-7000-8000-000000000001', 1, '{}', 10000 from cust;

-- ---------- place and pay six orders (item 10000 + courier fee 4000 for 400 g) ----------
do $$
declare n int; v_o jsonb;
begin
  for n in 1 .. 6 loop
    perform set_config('request.jwt.claims', format('{"sub":"c1740000-0000-7000-8000-00000000000%s","role":"authenticated"}', n), true);
    set local role authenticated;
    v_o := api.place_order('k-cou-' || n, 'prepaid', ('ad740000-0000-7000-8000-00000000000' || n)::uuid, 14000);
    perform api.create_payment_intent((v_o ->> 'order_id')::uuid, 'k-cou-pi-' || n);
    perform api.dev_simulate_payment((v_o ->> 'order_id')::uuid, 'captured');
    reset role;
    insert into res values ('o' || n, v_o);
  end loop;
end $$;
create temp table sh (n int primary key, sid uuid);
grant all on sh to authenticated;
insert into sh select n, (select s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o' || n)) from cust;

select is((select count(*)::int from sh where sid is not null), 6, 'A. six COURIER shipments exist');
select is((select s.delivery_mode || '|' || s.delivery_fee_paise from oms.shipment s where s.id = (select sid from sh where n = 1)), 'COURIER|4000', 'A. mode and the frozen 400 g fee');

-- move every shipment to packed (the seller's own steps are tested elsewhere)
update oms.shipment set status = 'packed' where id in (select sid from sh);

-- ---------- booking ----------
select is(logistics.courier_book((select sid from sh where n = 1), 'rpc') ->> 'result', 'booked', 'B. a packed courier shipment books');
select is((select s.status from oms.shipment s where s.id = (select sid from sh where n = 1)), 'ready_to_ship', 'B. the shipment is ready to ship');
select is((select a.status from logistics.awb a where a.shipment_id = (select sid from sh where n = 1)), 'pickup_scheduled', 'B. the waybill has a pickup scheduled');
select ok((select a.awb_code ~ '^KZ[0-9A-F]{10}$' from logistics.awb a where a.shipment_id = (select sid from sh where n = 1)), 'B. the mock waybill number is KZ plus 10 hex');
select is((select a.weight_g || '|' || a.weight_band || '|' || a.fare_paise from logistics.awb a where a.shipment_id = (select sid from sh where n = 1)), '400|w500|3200', 'B. weight, band and the mock charge (80 percent of 4000)');
select is(logistics.courier_book((select sid from sh where n = 1), 'rpc') ->> 'result', 'not_packed', 'B. booking again is refused (not packed any more)');
select is((select count(*)::int from logistics.awb a where a.shipment_id = (select sid from sh where n = 1)), 1, 'B. one waybill only');

-- ---------- scenario 0: the normal walk, with dedupe and a stale event ----------
create temp table w1 as select id as awb from logistics.awb where shipment_id = (select sid from sh where n = 1);
select is(logistics.courier_apply_event((select awb from w1), 'x-pick', 'picked_up', now(), null, 'webhook') ->> 'result', 'applied', 'C. picked up applies');
select is(logistics.courier_apply_event((select awb from w1), 'x-pick', 'picked_up', now(), null, 'webhook') ->> 'result', 'duplicate', 'C. the same event key is a duplicate');
select is(logistics.courier_apply_event((select awb from w1), 'x-old', 'pickup_scheduled', now(), null, 'webhook') ->> 'result', 'stale', 'C. an event that goes backwards is stale');
select is((select s.status from oms.shipment s where s.id = (select sid from sh where n = 1)), 'picked_up', 'C. the shipment follows');
select throws_ok($$select logistics.courier_apply_event((select awb from w1), 'x-bad', 'nonsense', now(), null, 'webhook')$$, 'P0001', 'invalid_input', 'C. an unknown status is refused');
select is(logistics.courier_apply_event(gen_random_uuid(), 'x-unk', 'picked_up', now(), null, 'webhook') ->> 'result', 'unknown_awb', 'C. an unknown waybill is answered, not raised');
select is(logistics.courier_mock_advance((select awb from w1)) ->> 'awb_status', 'picked_up', 'C. the mock steps from its own position (step counter 0 repeats picked_up as duplicate or stale)');

-- run the rest of scenario 0 with the simulator until finished
do $$
declare v_awb uuid := (select awb from w1); i int := 0; v_r jsonb;
begin
  update logistics.awb set mock_step = 1 where id = v_awb;                  -- picked_up is step 1
  while i < 10 loop
    v_r := logistics.courier_mock_advance(v_awb);
    exit when v_r ->> 'result' in ('finished', 'script_done');
    i := i + 1;
  end loop;
end $$;
select is((select a.status from logistics.awb a where a.id = (select awb from w1)), 'delivered', 'D. the normal scenario ends delivered');
select is((select s.status from oms.shipment s where s.id = (select sid from sh where n = 1)), 'delivered', 'D. and so does the shipment');
select ok(exists (select 1 from ledger.journal_key k where k.idempotency_key = 'delivered:' || (select sid::text from sh where n = 1)), 'D. the books posted at delivery');

-- ---------- scenario 3: one failed try, the customer asks for another ----------
select is(logistics.courier_book((select sid from sh where n = 2), 'rpc') ->> 'result', 'booked', 'E. booked (drop ends in 3)');
create temp table w2 as select id as awb from logistics.awb where shipment_id = (select sid from sh where n = 2);
do $$
declare v_awb uuid := (select awb from w2); i int := 0; v_r jsonb;
begin
  while i < 10 loop
    v_r := logistics.courier_mock_advance(v_awb);
    exit when v_r ->> 'result' in ('finished', 'script_done', 'waiting_customer');
    i := i + 1;
  end loop;
  insert into res values ('stop2', v_r);
end $$;
select is((select r ->> 'result' from res where tag = 'stop2'), 'waiting_customer', 'E. the simulator waits for the customer after a failed try');
select is((select a.status from logistics.awb a where a.id = (select awb from w2)), 'delivery_attempt_failed', 'E. the waybill shows the failed attempt');
select is((select count(*)::int from logistics.ndr_case c where c.awb_id = (select awb from w2) and c.status = 'open'), 1, 'E. one open question to the customer');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1740000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.courier_reply_ndr((select sid from sh where n = 2), 'reattempt', null)$$, 'P0001', 'not_found', 'E. another customer cannot answer');
select set_config('request.jwt.claims', '{"sub":"c1740000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.courier_reply_ndr((select sid from sh where n = 2), 'maybe', null)$$, 'P0001', 'invalid_input', 'E. an unknown answer is refused');
insert into res select 'rep2', api.courier_reply_ndr((select sid from sh where n = 2), 'reattempt', 'please come after 6');
select is((select r #>> '{ndr,status}' from res where tag = 'rep2'), 'reattempt', 'E. the answer is recorded');
select throws_ok($$select api.courier_reply_ndr((select sid from sh where n = 2), 'return', null)$$, 'P0001', 'invalid_state', 'E. a second answer has nothing to answer');
reset role;
do $$
declare v_awb uuid := (select awb from w2); i int := 0; v_r jsonb;
begin
  while i < 10 loop
    v_r := logistics.courier_mock_advance(v_awb);
    exit when v_r ->> 'result' in ('finished', 'script_done');
    i := i + 1;
  end loop;
end $$;
select is((select a.status from logistics.awb a where a.id = (select awb from w2)), 'delivered', 'E. after the answer the second try delivers');
select is((select a.delivery_attempts::int from logistics.awb a where a.id = (select awb from w2)), 2, 'E. two attempts counted');

-- ---------- scenario 4: every try fails, the parcel goes back ----------
select is(logistics.courier_book((select sid from sh where n = 3), 'rpc') ->> 'result', 'booked', 'F. booked (drop ends in 4)');
create temp table w3 as select id as awb from logistics.awb where shipment_id = (select sid from sh where n = 3);
do $$
declare v_awb uuid := (select awb from w3); i int := 0; v_r jsonb;
begin
  while i < 30 loop
    v_r := logistics.courier_mock_advance(v_awb, 'reattempt');
    exit when v_r ->> 'result' in ('finished', 'script_done');
    i := i + 1;
  end loop;
end $$;
select is((select a.status from logistics.awb a where a.id = (select awb from w3)), 'rto_delivered', 'F. after the last attempt the parcel returns by itself');
select is((select s.status from oms.shipment s where s.id = (select sid from sh where n = 3)), 'returned_to_seller', 'F. the shipment is returned to the seller');
select is((select a.delivery_attempts::int from logistics.awb a where a.id = (select awb from w3)), 3, 'F. three attempts were used');
select ok(not exists (select 1 from ledger.journal_key k where k.idempotency_key = 'delivered:' || (select sid::text from sh where n = 3)), 'F. nothing was posted as delivered');

-- ---------- scenario 6 and 7: lost, damaged ----------
select logistics.courier_book((select sid from sh where n = 4), 'rpc');
select logistics.courier_book((select sid from sh where n = 5), 'rpc');
create temp table w45 as select s.n, a.id as awb from logistics.awb a join sh s on s.sid = a.shipment_id where s.n in (4, 5);
do $$
declare r record; i int; v_r jsonb;
begin
  for r in select awb from w45 loop
    i := 0;
    while i < 10 loop
      v_r := logistics.courier_mock_advance(r.awb);
      exit when v_r ->> 'result' in ('finished', 'script_done');
      i := i + 1;
    end loop;
  end loop;
end $$;
select is((select s.status from oms.shipment s where s.id = (select sid from sh where n = 4)), 'lost_in_transit', 'G. drop ending in 6 is lost');
select is((select s.status from oms.shipment s where s.id = (select sid from sh where n = 5)), 'damaged_in_transit', 'G. drop ending in 7 is damaged');

-- ---------- scenario 2: pickup missed note ----------
select logistics.courier_book((select sid from sh where n = 6), 'rpc');
create temp table w6 as select id as awb from logistics.awb where shipment_id = (select sid from sh where n = 6);
select is(logistics.courier_mock_advance((select awb from w6)) ->> 'result', 'noted', 'H. the first step is a note (pickup missed)');
select is((select a.status from logistics.awb a where a.id = (select awb from w6)), 'pickup_scheduled', 'H. a note does not move the waybill');
select ok(exists (select 1 from logistics.tracking_event t where t.awb_id = (select awb from w6) and t.status = 'pickup_missed'), 'H. but it is on the timeline');

-- ---------- reads ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1740000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'trk1', api.my_courier_tracking((select sid from sh where n = 1));
select is((select r #>> '{awb,status}' from res where tag = 'trk1'), 'delivered', 'I. the customer sees the waybill status');
select ok((select jsonb_array_length(r -> 'events') >= 5 from res where tag = 'trk1'), 'I. and a timeline');
select throws_ok($$select api.my_courier_tracking((select sid from sh where n = 2))$$, 'P0001', 'not_found', 'I. not someone else''s shipment');
-- the seller
select set_config('request.jwt.claims', '{"sub":"0a740000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
insert into res select 'sel1', api.seller_courier((select sid from sh where n = 1));
select is((select r #>> '{awb,courier_name}' from res where tag = 'sel1'), 'Mock Express', 'J. the seller sees the courier');
select is((select r ->> 'can_advance' from res where tag = 'sel1'), 'true', 'J. and that Advance now is available (dev)');
insert into res select 'lab1', api.seller_courier_label((select sid from sh where n = 1));
select is((select r #>> '{to,pincode}' from res where tag = 'lab1'), '302000', 'J. the label carries the drop pincode');
select is((select r #>> '{from,pincode}' from res where tag = 'lab1'), '302001', 'J. and the pickup pincode');
-- Advance now: seller on a not-yet-booked shipment does nothing but is allowed
select is(api.dev_courier_advance((select sid from sh where n = 1)) ->> 'result', 'nothing_to_do', 'K. Advance now on a delivered shipment has nothing to do');
select is(api.dev_courier_advance((select sid from sh where n = 6)) ->> 'result', 'applied', 'K. Advance now moves a live waybill one stage');
select throws_ok($$select api.dev_courier_advance((select sid from sh where n = 1), 'maybe')$$, 'P0001', 'invalid_input', 'K. a bad assumed reply is refused');
select set_config('request.jwt.claims', '{"sub":"c1740000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok($$select api.dev_courier_advance((select sid from sh where n = 1))$$, 'P0001', 'not_found', 'K. a stranger gets not_found');
select throws_ok($$select api.seller_courier((select sid from sh where n = 1))$$, 'P0001', 'not_found', 'K. a customer is not the seller');
select throws_ok($$select api.admin_courier_overview()$$, 'P0001', 'forbidden', 'L. staff reads need delivery.exceptions');
reset role;
select ok((select count(*) from audit.audit_log where action = 'logistics.courier.dev_advance') >= 1, 'K. Advance now left an audit row');

-- ---------- Advance now refused outside dev ----------
update platform.config_value set valid = tstzrange(now() - interval '2 days', now() - interval '1 day', '[)') where key = 'env.name' and scope = 'global' and valid @> now();
select ok(not logistics.courier_dev_ok(), 'M. without the dev marker the simulator is off');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a740000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select api.dev_courier_advance((select sid from sh where n = 1))$$, 'P0001', 'not_available', 'M. Advance now is refused');
reset role;
select is(logistics.courier_mock_tick() ->> 'result', 'off', 'M. the tick does nothing');

-- ---------- privileges, cron ----------
select ok(not has_function_privilege('authenticated', 'logistics.courier_apply_event(uuid,text,text,timestamptz,text,text,timestamptz)', 'execute'), 'N. authenticated cannot call the event function');
select ok(not has_function_privilege('anon', 'api.dev_courier_advance(uuid,text)', 'execute'), 'N. anon cannot call Advance now');
select ok(has_function_privilege('r_worker', 'logistics.courier_apply_event(uuid,text,text,timestamptz,text,text,timestamptz)', 'execute'), 'N. the worker can apply events');
select ok(exists (select 1 from cron.job where jobname = 'courier-mock-tick'), 'N. the mock tick job is scheduled');

select * from finish();
rollback;
