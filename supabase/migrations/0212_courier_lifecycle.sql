-- 0212_courier_lifecycle (DBSCHEMA C-212). Slice C3 and C4 of docs/COURIER-PLAN.md: booking, waybill, pickup, tracking, failed delivery (NDR), return to the
-- seller, the MOCK courier simulator, and the dev-only "Advance now". Nothing here calls a real courier.
-- Depends on 0211 (tables, edges, courier_on, courier_bands), 0172 (config_int), 0182 (parties.seller_ids_full pattern, audit insert), 0014 (packed -> ready_to_ship).
-- The shared state machine is logistics.courier_apply_event (a real courier adapter will call it too, from the worker); the mock is only a script that feeds it.
--   logistics.courier_dev_ok()                 true only where the dev marker row exists AND a mock courier account is active or sandbox
--   logistics.courier_walk(...)                the one place a COURIER shipment walks its ladder (ready_to_ship, picked_up, in_transit, out_for_delivery, delivered)
--   logistics.courier_book(shipment)           packed shipment -> waybill (mock: KZ + 10 hex), shipment ready_to_ship, pickup scheduled for the next day; idempotent
--   logistics.courier_apply_event(...)         one courier message: dedupe by key, the allowed-next table, tracking row, shipment edge, NDR case, outbox event
--   logistics.courier_mock_script / _advance / _tick / courier_expire_ndr   the mock: last digit of the drop pincode picks the scenario (see docs/COURIER-PLAN.md)
--   pg_cron job courier-mock-tick (every minute) books packed COURIER shipments and moves due waybills one stage; it does nothing unless courier_on() and courier_dev_ok()
--   api.dev_courier_advance(shipment, assume_reply)   a tester moves one parcel one stage at once; refused unless courier_dev_ok(); shop owner or staff with delivery.exceptions
--   api.my_courier_tracking, api.courier_reply_ndr    the customer: status, waybill, timeline, and the answer to a failed delivery (try again or return)
--   api.seller_courier, api.seller_courier_label       the shop: waybill, timeline, and the data of a printable label
--   api.admin_courier_overview, api.admin_courier_list staff with delivery.exceptions
-- Failed delivery (NDR): a failed attempt opens a case; the customer has courier.ndr_reply_hours (default 48) to answer 'reattempt' or 'return'; no answer = return.
-- After courier.ndr_max_attempts (default 3) failed attempts the parcel goes back to the seller by itself. Both are approved config rows, [TBD, client].
-- Config (approved, in force; no row = the default): courier.ndr_reply_hours 1..720 default 48, courier.ndr_max_attempts 1..9 default 3,
--   courier.mock_step_seconds 5..3600 default 60 (mock only), courier.mock_cost_bps 0..20000 default 8000 (the mock courier's charge as a share of the customer fee).
-- Error codes (P0001): not_authenticated, forbidden, invalid_input, not_found, invalid_state, mode_not_supported, not_available.
set lock_timeout = '5s';

grant usage on schema logistics to r_worker;

create function logistics.courier_dev_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from platform.config_value c
                  where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now())
     and exists (select 1 from logistics.courier_account a where a.provider = 'mock' and a.status in ('active', 'sandbox'))
$$;

-- ===== the one place a COURIER shipment walks its ladder =====
create function logistics.courier_walk(p_shipment_id uuid, p_to text, p_reason text, p_source text, p_payload jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s        oms.shipment%rowtype;
  v_ladder text[] := array['ready_to_ship', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered'];
  v_cur    int;
  v_tgt    int;
  v_next   text;
  v_steps  text[];
begin
  select * into s from oms.shipment where id = p_shipment_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if s.status = p_to then return; end if;
  v_tgt := array_position(v_ladder, p_to);
  if v_tgt is not null and (s.status = 'packed' or array_position(v_ladder, s.status) is not null) then
    v_cur := coalesce(array_position(v_ladder, s.status), 0);
    if v_cur >= v_tgt then return; end if;                              -- already further along: never go back here
    v_steps := v_ladder[v_cur + 1 : v_tgt];
  else
    v_steps := array[p_to];                                              -- a retry (delivery_failed -> out_for_delivery), the return path, lost, damaged
  end if;
  foreach v_next in array v_steps loop
    if not exists (select 1 from oms.transition t where t.machine = 'shipment' and t.from_state = s.status and t.to_state = v_next
                      and t.delivery_mode in (s.delivery_mode, '*')) then
      raise exception 'invalid_state' using errcode = 'P0001', detail = 'no ' || s.status || ' -> ' || v_next || ' transition';
    end if;
    update oms.shipment set status = v_next, version = version + 1,
                            delivered_at = case when v_next = 'delivered' then now() else delivered_at end
     where id = s.id;
    insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
    values (s.id, s.status, v_next, null, 'partner', case when v_next = p_to then p_reason end, p_source,
            p_payload || jsonb_build_object('seller_id', s.seller_id, 'courier', true));
    perform platform.emit_outbox_event('shipment', s.id::text, 'shipment.' || v_next,
      jsonb_build_object('shipment_id', s.id, 'order_id', s.order_id, 'seller_id', s.seller_id, 'status', v_next, 'delivery_mode', s.delivery_mode), null);
    s.status := v_next;
  end loop;
end $$;

-- ===== one courier message =====
-- p_status: a waybill status (pickup_scheduled, picked_up, in_transit, out_for_delivery, delivery_attempt_failed, delivered, rto_initiated, rto_in_transit,
-- rto_delivered, lost, damaged) or a note that moves nothing (delayed, pickup_missed). p_note for a failed attempt: customer_unavailable, address_issue, refused, other.
create function logistics.courier_apply_event(p_awb_id uuid, p_event_key text, p_status text, p_occurred_at timestamptz, p_note text default null,
                                              p_source text default 'webhook', p_pickup_at timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a      logistics.awb%rowtype;
  s      oms.shipment%rowtype;
  v_ins  int;
  v_ok   boolean;
  v_note boolean := p_status in ('delayed', 'pickup_missed');
  v_why  text;
begin
  if p_awb_id is null or p_event_key is null or p_status is null or p_occurred_at is null or char_length(p_event_key) > 120
     or p_status not in ('pickup_scheduled', 'picked_up', 'in_transit', 'out_for_delivery', 'delivery_attempt_failed', 'delivered', 'rto_initiated',
                         'rto_in_transit', 'rto_delivered', 'lost', 'damaged', 'delayed', 'pickup_missed')
     or p_source not in ('rpc', 'worker', 'webhook', 'cron') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into a from logistics.awb where id = p_awb_id for update;
  if not found then return jsonb_build_object('result', 'unknown_awb'); end if;
  insert into logistics.courier_event (awb_id, event_key, status, occurred_at, note) values (a.id, p_event_key, p_status, p_occurred_at, left(p_note, 200))
    on conflict do nothing;
  get diagnostics v_ins = row_count;
  if v_ins = 0 then return jsonb_build_object('result', 'duplicate'); end if;
  select * into s from oms.shipment where id = a.shipment_id for update;

  if v_note then
    insert into logistics.tracking_event (booking_id, awb_id, shipment_id, occurred_at, status, note)
    values (a.id, a.id, s.id, p_occurred_at, p_status, left(p_note, 200)) on conflict do nothing;
    update logistics.awb set last_event_at = now() where id = a.id;
    perform platform.emit_outbox_event('shipment', s.id::text, 'courier.' || p_status, jsonb_build_object('shipment_id', s.id, 'awb_id', a.id), null);
    return jsonb_build_object('result', 'noted');
  end if;

  v_ok := case a.status
    when 'booked' then p_status = 'pickup_scheduled'
    when 'pickup_scheduled' then p_status = 'picked_up'
    when 'picked_up' then p_status in ('in_transit', 'lost', 'damaged')
    when 'in_transit' then p_status in ('out_for_delivery', 'lost', 'damaged')
    when 'out_for_delivery' then p_status in ('delivered', 'delivery_attempt_failed')
    when 'delivery_attempt_failed' then p_status in ('out_for_delivery', 'rto_initiated')
    when 'rto_initiated' then p_status = 'rto_in_transit'
    when 'rto_in_transit' then p_status = 'rto_delivered'
    else false end;
  if not v_ok then
    insert into logistics.tracking_event (booking_id, awb_id, shipment_id, occurred_at, status, note)
    values (a.id, a.id, s.id, p_occurred_at, p_status, 'out_of_order') on conflict do nothing;
    return jsonb_build_object('result', 'stale');
  end if;

  update logistics.awb set status = p_status, last_event_at = now(), version = version + 1,
         pickup_scheduled_at = case when p_status = 'pickup_scheduled' then coalesce(p_pickup_at, p_occurred_at + interval '1 day') else pickup_scheduled_at end,
         delivery_attempts = case when p_status = 'out_for_delivery' then delivery_attempts + 1 else delivery_attempts end
   where id = a.id returning * into a;
  insert into logistics.tracking_event (booking_id, awb_id, shipment_id, occurred_at, status, note)
  values (a.id, a.id, s.id, p_occurred_at, p_status, left(p_note, 200)) on conflict do nothing;

  if p_status = 'picked_up' then perform logistics.courier_walk(s.id, 'picked_up', null, p_source, jsonb_build_object('awb_id', a.id));
  elsif p_status = 'in_transit' then perform logistics.courier_walk(s.id, 'in_transit', null, p_source, jsonb_build_object('awb_id', a.id));
  elsif p_status = 'out_for_delivery' then
    perform logistics.courier_walk(s.id, 'out_for_delivery', null, p_source, jsonb_build_object('awb_id', a.id));
    update logistics.ndr_case set status = 'reattempt', replied_at = coalesce(replied_at, now()) where awb_id = a.id and status = 'open';
  elsif p_status = 'delivered' then perform logistics.courier_walk(s.id, 'delivered', null, p_source, jsonb_build_object('awb_id', a.id));
  elsif p_status = 'delivery_attempt_failed' then
    v_why := case when p_note in ('customer_unavailable', 'address_issue', 'refused') then p_note else 'other' end;
    perform logistics.courier_walk(s.id, 'delivery_failed', v_why, p_source, jsonb_build_object('awb_id', a.id, 'attempt', a.delivery_attempts));
    if a.delivery_attempts >= logistics.config_int('courier.ndr_max_attempts', 1, 9, 3) then
      perform logistics.courier_apply_event(a.id, 'auto-rto:' || a.id::text || ':' || a.delivery_attempts::text, 'rto_initiated', p_occurred_at, 'attempts_used', p_source);
    else
      insert into logistics.ndr_case (awb_id, shipment_id, attempt_no, reason, reply_by)
      values (a.id, s.id, a.delivery_attempts, v_why, now() + make_interval(hours => logistics.config_int('courier.ndr_reply_hours', 1, 720, 48)))
      on conflict do nothing;
    end if;
  elsif p_status = 'rto_initiated' then
    perform logistics.courier_walk(s.id, 'rto_initiated', coalesce(p_note, 'return_to_seller'), p_source, jsonb_build_object('awb_id', a.id));
    update logistics.ndr_case set status = case when p_note = 'no_reply' then 'expired' else 'return' end, replied_at = coalesce(replied_at, now())
     where awb_id = a.id and status = 'open';
  elsif p_status = 'rto_in_transit' then perform logistics.courier_walk(s.id, 'rto_in_transit', null, p_source, jsonb_build_object('awb_id', a.id));
  elsif p_status = 'rto_delivered' then
    perform logistics.courier_walk(s.id, 'rto_delivered', null, p_source, jsonb_build_object('awb_id', a.id));
    perform logistics.courier_walk(s.id, 'returned_to_seller', null, p_source, jsonb_build_object('awb_id', a.id));
  elsif p_status = 'lost' then perform logistics.courier_walk(s.id, 'lost_in_transit', 'lost', p_source, jsonb_build_object('awb_id', a.id));
  elsif p_status = 'damaged' then perform logistics.courier_walk(s.id, 'damaged_in_transit', 'damaged', p_source, jsonb_build_object('awb_id', a.id));
  end if;
  perform platform.emit_outbox_event('shipment', s.id::text, 'courier.' || p_status, jsonb_build_object('shipment_id', s.id, 'awb_id', a.id, 'status', p_status), null);
  return jsonb_build_object('result', 'applied', 'awb_status', p_status);
end $$;

-- ===== booking (mock) =====
create function logistics.courier_book(p_shipment_id uuid, p_source text default 'cron') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s       oms.shipment%rowtype;
  v_acc   uuid;
  v_prov  text;
  v_w     int;
  v_bands jsonb := logistics.courier_bands();
  e       jsonb;
  v_band  text;
  v_n     int;
  v_awb   uuid := gen_random_uuid();
  v_cost  bigint;
begin
  select * into s from oms.shipment where id = p_shipment_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if s.delivery_mode <> 'COURIER' then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  if s.status <> 'packed' then return jsonb_build_object('result', 'not_packed'); end if;
  if not logistics.courier_on() then return jsonb_build_object('result', 'off'); end if;
  if exists (select 1 from logistics.awb x where x.shipment_id = s.id and x.status not in ('cancelled', 'delivered', 'rto_delivered', 'lost', 'damaged')) then
    return jsonb_build_object('result', 'already_booked');
  end if;
  select count(*)::int into v_n from logistics.awb x where x.shipment_id = s.id;
  if v_n >= 3 then return jsonb_build_object('result', 'attempts_used'); end if;
  select a.id, a.provider into v_acc, v_prov from logistics.courier_account a where a.status in ('active', 'sandbox') order by a.created_at limit 1;
  if v_prov is distinct from 'mock' then return jsonb_build_object('result', 'provider_not_ready'); end if;   -- a real courier is booked by its worker adapter
  select case when bool_or(k.weight_g is null) then null else least(sum(k.weight_g::bigint * si.qty), 2000000000)::int end into v_w
    from oms.shipment_item si join oms.order_item oi on oi.id = si.order_item_id join catalog.sku k on k.id = oi.sku_id where si.shipment_id = s.id;
  if v_w is null then return jsonb_build_object('result', 'weight_missing'); end if;
  if v_bands is null then return jsonb_build_object('result', 'no_bands'); end if;
  for e in select x from jsonb_array_elements(v_bands) x loop
    if v_w <= (e ->> 'max_g')::int then v_band := e ->> 'code'; exit; end if;
  end loop;
  if v_band is null then return jsonb_build_object('result', 'too_heavy'); end if;
  v_cost := (s.delivery_fee_paise * logistics.config_int('courier.mock_cost_bps', 0, 20000, 8000)) / 10000;
  insert into logistics.awb (id, shipment_id, courier_account_id, attempt, awb_code, courier_name, status, weight_g, weight_band, fare_paise)
  values (v_awb, s.id, v_acc, v_n + 1, 'KZ' || upper(substr(replace(v_awb::text, '-', ''), 1, 10)), 'Mock Express', 'booked', v_w, v_band, v_cost);
  insert into logistics.courier_event (awb_id, event_key, status, occurred_at) values (v_awb, 'booked', 'booked', now());
  insert into logistics.tracking_event (booking_id, awb_id, shipment_id, occurred_at, status) values (v_awb, v_awb, s.id, now(), 'booked');
  perform logistics.courier_walk(s.id, 'ready_to_ship', null, p_source, jsonb_build_object('awb_id', v_awb));
  perform logistics.courier_apply_event(v_awb, 'pickup-scheduled', 'pickup_scheduled', now(), null, p_source);
  perform platform.emit_outbox_event('shipment', s.id::text, 'courier.booked', jsonb_build_object('shipment_id', s.id, 'awb_id', v_awb), null);
  return jsonb_build_object('result', 'booked', 'awb_id', v_awb);
end $$;

-- ===== the mock courier =====
-- The steps after booking, by the last digit of the drop pincode. 'fail' = a failed delivery attempt; the next 'out_for_delivery' waits for the customer's answer.
create function logistics.courier_mock_script(p_digit text, p_max int) returns text[]
language plpgsql immutable set search_path = '' as $$
declare v text[]; i int;
begin
  if p_digit = '2' then return array['note:pickup_missed', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered']; end if;
  if p_digit = '3' then return array['picked_up', 'in_transit', 'out_for_delivery', 'fail', 'out_for_delivery', 'delivered']; end if;
  if p_digit = '4' then
    v := array['picked_up', 'in_transit'];
    for i in 1 .. greatest(p_max, 1) loop v := v || array['out_for_delivery', 'fail']; end loop;
    return v;                                                            -- after the last failed attempt the parcel returns by itself
  end if;
  if p_digit = '5' then return array['picked_up', 'in_transit', 'note:delayed', 'out_for_delivery', 'delivered']; end if;
  if p_digit = '6' then return array['picked_up', 'in_transit', 'lost']; end if;
  if p_digit = '7' then return array['picked_up', 'in_transit', 'damaged']; end if;
  return array['picked_up', 'in_transit', 'out_for_delivery', 'delivered'];
end $$;

-- Moves one waybill one stage. p_assume = 'reattempt' or 'return' answers an open failed-delivery case for the customer (a tester shortcut).
create function logistics.courier_mock_advance(p_awb_id uuid, p_assume text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a        logistics.awb%rowtype;
  v_pin    text;
  v_script text[];
  v_idx    int;
  v_tok    text;
  v_stat   text;
  v_note   text;
  v_key    text;
  c        logistics.ndr_case%rowtype;
  v_res    jsonb;
begin
  select * into a from logistics.awb where id = p_awb_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if a.status in ('cancelled', 'delivered', 'rto_delivered', 'lost', 'damaged') then return jsonb_build_object('result', 'finished', 'awb_status', a.status); end if;
  select o.ship_to ->> 'pincode' into v_pin from oms.shipment s join oms."order" o on o.id = s.order_id where s.id = a.shipment_id;

  if a.status = 'rto_initiated' then v_stat := 'rto_in_transit'; v_key := 'mock:' || a.id::text || ':rto_in_transit';
  elsif a.status = 'rto_in_transit' then v_stat := 'rto_delivered'; v_key := 'mock:' || a.id::text || ':rto_delivered';
  else
    v_script := logistics.courier_mock_script(right(coalesce(v_pin, '0'), 1), logistics.config_int('courier.ndr_max_attempts', 1, 9, 3));
    v_idx := a.mock_step + 1;
    if v_idx > cardinality(v_script) then return jsonb_build_object('result', 'script_done', 'awb_status', a.status); end if;
    v_tok := v_script[v_idx];
    v_key := 'mock:' || a.id::text || ':' || v_idx::text;
    if a.status = 'delivery_attempt_failed' then                          -- the next attempt needs the customer's answer
      select * into c from logistics.ndr_case x where x.awb_id = a.id order by x.attempt_no desc limit 1;
      if found and c.status = 'open' then
        if p_assume in ('reattempt', 'return') then
          if p_assume = 'return' then
            update logistics.ndr_case set status = 'return', replied_at = now(), reply_note = 'test: assumed' where id = c.id;
            v_res := logistics.courier_apply_event(a.id, 'ndr-return:' || c.id::text, 'rto_initiated', now(), 'customer_return', 'rpc');
            return jsonb_build_object('result', 'applied', 'awb_status', 'rto_initiated', 'detail', v_res ->> 'result');
          end if;
          update logistics.ndr_case set status = 'reattempt', replied_at = now(), reply_note = 'test: assumed' where id = c.id;
        else
          return jsonb_build_object('result', 'waiting_customer', 'awb_status', a.status, 'reply_by', c.reply_by);
        end if;
      end if;
    end if;
    if v_tok like 'note:%' then v_stat := substr(v_tok, 6);
    elsif v_tok = 'fail' then v_stat := 'delivery_attempt_failed'; v_note := 'customer_unavailable';
    else v_stat := v_tok;
    end if;
  end if;
  v_res := logistics.courier_apply_event(a.id, v_key, v_stat, now(), v_note, case when p_assume is null then 'cron' else 'rpc' end);
  if v_idx is not null and v_res ->> 'result' in ('applied', 'noted') then
    update logistics.awb set mock_step = v_idx where id = a.id;
  end if;
  return jsonb_build_object('result', coalesce(v_res ->> 'result', 'applied'), 'awb_status', (select x.status from logistics.awb x where x.id = a.id), 'applied', v_stat);
end $$;

-- A failed delivery nobody answered in time: the parcel goes back to the seller.
create function logistics.courier_expire_ndr() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; v_n int := 0;
begin
  for r in select c.id, c.awb_id from logistics.ndr_case c where c.status = 'open' and c.reply_by < now() order by c.reply_by limit 100 loop
    perform logistics.courier_apply_event(r.awb_id, 'ndr-expired:' || r.id::text, 'rto_initiated', now(), 'no_reply', 'cron');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create function logistics.courier_mock_tick() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r      record;
  v_step int := logistics.config_int('courier.mock_step_seconds', 5, 3600, 60);
  v_book int := 0;
  v_adv  int := 0;
begin
  if not (logistics.courier_on() and logistics.courier_dev_ok()) then return jsonb_build_object('result', 'off'); end if;
  for r in select s.id from oms.shipment s where s.delivery_mode = 'COURIER' and s.status = 'packed'
              and not exists (select 1 from logistics.awb x where x.shipment_id = s.id) order by s.created_at limit 50 loop
    begin
      if logistics.courier_book(r.id, 'cron') ->> 'result' = 'booked' then v_book := v_book + 1; end if;
    exception when others then null;                                      -- one bad shipment never stops the others
    end;
  end loop;
  for r in select x.id from logistics.awb x where x.status not in ('cancelled', 'delivered', 'rto_delivered', 'lost', 'damaged')
              and x.last_event_at < now() - make_interval(secs => v_step) order by x.last_event_at limit 100 loop
    begin
      if logistics.courier_mock_advance(r.id) ->> 'result' in ('applied', 'noted') then v_adv := v_adv + 1; end if;
    exception when others then null;
    end;
  end loop;
  perform logistics.courier_expire_ndr();
  return jsonb_build_object('result', 'ran', 'booked', v_book, 'advanced', v_adv);
end $$;

select cron.schedule('courier-mock-tick', '* * * * *', $$select logistics.courier_mock_tick()$$);

-- ===== timeline for screens: customer-safe statuses and note codes only =====
create function logistics.courier_events_json(p_awb_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('status', t.status, 'at', t.occurred_at, 'note', t.note) order by t.occurred_at, t.id), '[]'::jsonb)
    from logistics.tracking_event t
   where t.awb_id = p_awb_id and (t.note is null or t.note in ('delayed', 'pickup_missed', 'customer_unavailable', 'address_issue', 'refused', 'other'))
$$;

create function logistics.courier_ndr_json(p_awb_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select (select jsonb_build_object('case_id', c.id, 'attempt_no', c.attempt_no, 'reason', c.reason, 'status', c.status, 'reply_by', c.reply_by,
                                    'can_reply', c.status = 'open' and c.reply_by > now())
            from logistics.ndr_case c where c.awb_id = p_awb_id order by c.attempt_no desc limit 1)
$$;

-- ===== customer =====
create function api.my_courier_tracking(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s     oms.shipment%rowtype;
  a     logistics.awb%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select s2.* into s from oms.shipment s2 join oms."order" o on o.id = s2.order_id where s2.id = p_shipment_id and o.customer_id = v_uid;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if s.delivery_mode <> 'COURIER' then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  select * into a from logistics.awb x where x.shipment_id = s.id order by x.attempt desc limit 1;
  return jsonb_build_object('shipment_id', s.id, 'delivery_mode', s.delivery_mode, 'status', s.status,
    'awb', case when a.id is not null then jsonb_build_object('code', a.awb_code, 'courier_name', a.courier_name, 'status', a.status,
                'pickup_scheduled_at', a.pickup_scheduled_at, 'tracking_url', a.tracking_url, 'delivery_attempts', a.delivery_attempts) end,
    'ndr', case when a.id is not null then logistics.courier_ndr_json(a.id) end,
    'events', case when a.id is not null then logistics.courier_events_json(a.id) else '[]'::jsonb end);
end $$;

create function api.courier_reply_ndr(p_shipment_id uuid, p_action text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s     oms.shipment%rowtype;
  a     logistics.awb%rowtype;
  c     logistics.ndr_case%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_action not in ('reattempt', 'return') or char_length(coalesce(p_note, '')) > 200 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select s2.* into s from oms.shipment s2 join oms."order" o on o.id = s2.order_id where s2.id = p_shipment_id and o.customer_id = v_uid for update of s2;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if s.delivery_mode <> 'COURIER' then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  select * into a from logistics.awb x where x.shipment_id = s.id order by x.attempt desc limit 1 for update;
  if not found then raise exception 'invalid_state' using errcode = 'P0001', detail = 'no waybill'; end if;
  select * into c from logistics.ndr_case x where x.awb_id = a.id and x.status = 'open' and x.reply_by > now() order by x.attempt_no desc limit 1 for update;
  if not found then raise exception 'invalid_state' using errcode = 'P0001', detail = 'nothing to answer'; end if;
  update logistics.ndr_case set status = case when p_action = 'return' then 'return' else 'reattempt' end, replied_at = now(), reply_note = left(btrim(p_note), 200)
   where id = c.id;
  if p_action = 'return' then
    perform logistics.courier_apply_event(a.id, 'ndr-return:' || c.id::text, 'rto_initiated', now(), 'customer_return', 'rpc');
  end if;
  return api.my_courier_tracking(s.id);
end $$;

-- ===== seller =====
create function api.seller_courier(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s     oms.shipment%rowtype;
  a     logistics.awb%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select * into s from oms.shipment x where x.id = p_shipment_id and x.seller_id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]));
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if s.delivery_mode <> 'COURIER' then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  select * into a from logistics.awb x where x.shipment_id = s.id order by x.attempt desc limit 1;
  return jsonb_build_object('shipment_id', s.id, 'status', s.status, 'can_advance', logistics.courier_dev_ok(),
    'awb', case when a.id is not null then jsonb_build_object('code', a.awb_code, 'courier_name', a.courier_name, 'status', a.status,
                'weight_g', a.weight_g, 'weight_band', a.weight_band, 'pickup_scheduled_at', a.pickup_scheduled_at,
                'delivery_attempts', a.delivery_attempts, 'tracking_url', a.tracking_url) end,
    'ndr', case when a.id is not null then logistics.courier_ndr_json(a.id) end,
    'events', case when a.id is not null then logistics.courier_events_json(a.id) else '[]'::jsonb end);
end $$;

-- The data of a printable label (a real courier's label is a file in Storage; the mock prints this).
create function api.seller_courier_label(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid  uuid := (select auth.uid());
  s      oms.shipment%rowtype;
  a      logistics.awb%rowtype;
  o      oms."order"%rowtype;
  w      parties.seller_warehouse%rowtype;
  v_shop text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select * into s from oms.shipment x where x.id = p_shipment_id and x.seller_id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]));
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if s.delivery_mode <> 'COURIER' then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  select * into a from logistics.awb x where x.shipment_id = s.id order by x.attempt desc limit 1;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into o from oms."order" where id = s.order_id;
  select * into w from parties.seller_warehouse x where x.seller_id = s.seller_id and x.active and x.is_pickup order by x.version desc, x.label limit 1;
  select display_name into v_shop from parties.seller where id = s.seller_id;
  return jsonb_build_object('awb_code', a.awb_code, 'courier_name', a.courier_name, 'order_no', o.order_no, 'weight_g', a.weight_g, 'payment', 'PREPAID',
    'pickup_scheduled_at', a.pickup_scheduled_at,
    'from', jsonb_build_object('shop', v_shop, 'address', w.address, 'pincode', w.pincode::text),
    'to', jsonb_build_object('name', o.ship_to ->> 'name', 'phone', o.ship_to ->> 'phone_e164', 'line1', o.ship_to ->> 'line1', 'line2', o.ship_to ->> 'line2',
                             'city', o.ship_to ->> 'city', 'pincode', o.ship_to ->> 'pincode'),
    'items', (select coalesce(sum(si.qty), 0)::int from oms.shipment_item si where si.shipment_id = s.id));
end $$;

-- ===== tester shortcut: dev only =====
create function api.dev_courier_advance(p_shipment_id uuid, p_assume_reply text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s     oms.shipment%rowtype;
  a     logistics.awb%rowtype;
  v_res jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_assume_reply is not null and p_assume_reply not in ('reattempt', 'return') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into s from oms.shipment x where x.id = p_shipment_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if not (s.seller_id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[])) or (select api.has_permission('delivery.exceptions'))) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if not logistics.courier_dev_ok() then raise exception 'not_available' using errcode = 'P0001'; end if;
  if s.delivery_mode <> 'COURIER' then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  select * into a from logistics.awb x where x.shipment_id = s.id order by x.attempt desc limit 1;
  if not found or a.status in ('cancelled', 'delivered', 'rto_delivered', 'lost', 'damaged') then
    if s.status = 'packed' then
      v_res := logistics.courier_book(s.id, 'rpc');
    else
      return jsonb_build_object('result', 'nothing_to_do', 'shipment_status', s.status);
    end if;
  else
    v_res := logistics.courier_mock_advance(a.id, p_assume_reply);
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'tester', 'logistics.courier.dev_advance', 'oms.shipment', s.id::text, 'dev advance now',
          nullif(current_setting('app.request_id', true), ''), '{}'::jsonb, jsonb_build_object('result', v_res ->> 'result'));
  return v_res || jsonb_build_object('shipment_status', (select x.status from oms.shipment x where x.id = s.id));
end $$;

-- ===== staff (permission delivery.exceptions, AAL2 through has_permission) =====
create function api.admin_courier_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('delivery.exceptions')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'on', logistics.courier_on(), 'enabled_row', logistics.config_bool('courier.enabled'), 'kill_switch', platform.flag_on('courier.disabled'),
    'bands_ok', logistics.courier_bands() is not null, 'dev_ok', logistics.courier_dev_ok(),
    'accounts', coalesce((select jsonb_agg(jsonb_build_object('provider', a.provider, 'status', a.status, 'api_version', a.api_version, 'secret_name', a.credentials_ref)
                                           order by a.created_at) from logistics.courier_account a), '[]'::jsonb),
    'awb_24h', coalesce((select jsonb_object_agg(t.status, t.n) from (select x.status, count(*)::int as n from logistics.awb x
                           where x.created_at > now() - interval '24 hours' group by x.status) t), '{}'::jsonb),
    'open_ndr', (select count(*)::int from logistics.ndr_case c where c.status = 'open'),
    'config', coalesce((select jsonb_object_agg(c.key, c.value) from platform.config_value c
                         where c.key like 'courier.%' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()), '{}'::jsonb));
end $$;

create function api.admin_courier_list(p_status text default null, p_limit int default 50, p_before timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_lim int := greatest(1, least(coalesce(p_limit, 50), 100));
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('delivery.exceptions')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_status is not null and p_status not in ('booked', 'pickup_scheduled', 'picked_up', 'in_transit', 'out_for_delivery', 'delivery_attempt_failed', 'delivered',
                                               'rto_initiated', 'rto_in_transit', 'rto_delivered', 'lost', 'damaged') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  return coalesce((
    select jsonb_agg(row_to_json(x)::jsonb order by x.created_at desc) from (
      select a.id as awb_id, a.shipment_id, o.order_no, sl.display_name as seller_name, a.awb_code, a.courier_name, a.status, a.weight_g, a.delivery_attempts,
             a.fare_paise, a.created_at, s.status as shipment_status,
             exists (select 1 from logistics.ndr_case c where c.awb_id = a.id and c.status = 'open') as ndr_open
        from logistics.awb a
        join oms.shipment s on s.id = a.shipment_id join oms."order" o on o.id = s.order_id join parties.seller sl on sl.id = s.seller_id
       where (p_status is null or a.status = p_status) and (p_before is null or a.created_at < p_before)
       order by a.created_at desc limit v_lim) x), '[]'::jsonb);
end $$;

-- ===== ownership and grants =====
alter function logistics.courier_dev_ok() owner to postgres;
alter function logistics.courier_walk(uuid, text, text, text, jsonb) owner to postgres;
alter function logistics.courier_apply_event(uuid, text, text, timestamptz, text, text, timestamptz) owner to postgres;
alter function logistics.courier_book(uuid, text) owner to postgres;
alter function logistics.courier_mock_script(text, int) owner to postgres;
alter function logistics.courier_mock_advance(uuid, text) owner to postgres;
alter function logistics.courier_expire_ndr() owner to postgres;
alter function logistics.courier_mock_tick() owner to postgres;
alter function logistics.courier_events_json(uuid) owner to postgres;
alter function logistics.courier_ndr_json(uuid) owner to postgres;
alter function api.my_courier_tracking(uuid) owner to postgres;
alter function api.courier_reply_ndr(uuid, text, text) owner to postgres;
alter function api.seller_courier(uuid) owner to postgres;
alter function api.seller_courier_label(uuid) owner to postgres;
alter function api.dev_courier_advance(uuid, text) owner to postgres;
alter function api.admin_courier_overview() owner to postgres;
alter function api.admin_courier_list(text, int, timestamptz) owner to postgres;
revoke all on function logistics.courier_dev_ok(), logistics.courier_walk(uuid, text, text, text, jsonb),
  logistics.courier_apply_event(uuid, text, text, timestamptz, text, text, timestamptz), logistics.courier_book(uuid, text),
  logistics.courier_mock_script(text, int), logistics.courier_mock_advance(uuid, text), logistics.courier_expire_ndr(), logistics.courier_mock_tick(),
  logistics.courier_events_json(uuid), logistics.courier_ndr_json(uuid),
  api.my_courier_tracking(uuid), api.courier_reply_ndr(uuid, text, text), api.seller_courier(uuid), api.seller_courier_label(uuid),
  api.dev_courier_advance(uuid, text), api.admin_courier_overview(), api.admin_courier_list(text, int, timestamptz) from public, anon, authenticated, service_role;
grant execute on function logistics.courier_apply_event(uuid, text, text, timestamptz, text, text, timestamptz), logistics.courier_expire_ndr() to r_worker, postgres;
grant execute on function api.my_courier_tracking(uuid), api.courier_reply_ndr(uuid, text, text), api.seller_courier(uuid), api.seller_courier_label(uuid),
  api.dev_courier_advance(uuid, text), api.admin_courier_overview(), api.admin_courier_list(text, int, timestamptz) to authenticated;
