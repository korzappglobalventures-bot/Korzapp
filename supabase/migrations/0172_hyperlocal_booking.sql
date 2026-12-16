-- 0172_hyperlocal_booking
-- Source: docs/03-PRD.md 5.1 and 5.2 (provider layer), docs/05-system-design.md D8 and s28, docs/DBSCHEMA.md 15 (C-174), docs/HYPERLOCAL-PLAN.md.
-- Depends on 0171 (tables, status_rank, HYPERLOCAL edges, kill switch), 0071 (logistics.config_int), 0062 (seller step pattern), 0073 (finance_on_delivered
-- trigger: it fires on the shipment_event rows written here, so a HYPERLOCAL delivery posts the books exactly like a SELF one).
--
-- Slice H2: the booking lifecycle in the database. The partner calls themselves (quote, book, track, cancel) are made by the WORKER with the provider
-- adapter; this migration only decides and records. Every function below is callable by the worker role (and the migrating role) only, never by a browser
-- role; the seller, customer and admin screens come in slice H5.
--
--   logistics.hyperlocal_on()                     true only when ALL hold: approved config hyperlocal.enabled = true, kill switch off, an active or sandbox account
--   logistics.quote_store / fresh_quote           the 10-minute quote cache, keyed by route (pickup pincode, drop pincode, vehicle, weight band)
--   logistics.shipments_to_book(limit)            HYPERLOCAL shipments waiting at 'packed' with no live booking and attempts left
--   logistics.booking_begin(shipment, rebook)     picks the next provider by priority (a provider already tried for this shipment is skipped), writes the
--                                                 booking row 'requested' with key book:{shipment}:{attempt}; idempotent (a live booking is returned as is);
--                                                 returns the minimum the partner needs (pickup point, drop point, item count). No provider left or attempts used up:
--                                                 the shipment moves packed -> partner_unavailable (the ops desk's case) and the answer is 'unavailable'.
--   logistics.booking_result(booking, ...)        records the adapter's answer to book: booked (shipment packed -> partner_booked) or failed (fallback to the next
--                                                 provider, or unavailable). A fare above the quote plus hyperlocal.price_tolerance_bps is a failure
--                                                 'price_changed' and the answer carries cancel_external_id so the worker cancels it at the partner.
--   logistics.apply_provider_event(...)           one partner event (webhook or poll): dedupe, raw payload kept, rank rule, walks the shipment through every
--                                                 missing step in order (so a lost 'assigned' event does not block 'picked_up'), tracking row, outbox event.
--   logistics.booking_cancel_begin / _done        cancel (and rebook) while no rider has picked the parcel up; the partner call is made by the worker between them
--   logistics.bookings_to_poll / _to_cancel / requested_bookings_stale   work lists for the worker jobs
--   api.enqueue_delivery_webhook                  the only way the hyperlocal-webhook Edge Function puts a raw body on the pgmq 'delivery' lane
--   trigger on oms.shipment_event                 a shipment cancelled while a booking is live asks for that booking to be cancelled
--   trigger on logistics.provider_account         a 'mock' account can exist only where the dev marker row platform.config_value env.name = "dev" exists
-- Config (global, approved, in force; no row = the stated default, never an invented business value; none is seeded):
--   hyperlocal.enabled (bool, no default = off), hyperlocal.max_book_attempts 1..6 default 2, hyperlocal.price_tolerance_bps 0..10000 default 0,
--   hyperlocal.quote_max_age_minutes 1..60 default 10, hyperlocal.poll_interval_seconds 10..3600 default 60, hyperlocal.request_timeout_seconds 30..3600 default 120,
--   hyperlocal.webhook.max_body_bytes default 262144.
-- Error codes (P0001): invalid_input, not_found, invalid_state, payload_too_large.
set lock_timeout = '5s';

grant usage on schema logistics to r_worker;

-- ===== table changes =====
alter table logistics.provider_booking drop constraint if exists provider_booking_attempt_check;
alter table logistics.provider_booking add constraint provider_booking_attempt_check check (attempt between 1 and 6);   -- C-174: staff rebooks may go past the automatic 2
alter table logistics.provider_booking add column cancel_requested_at timestamptz;
alter table logistics.provider_booking add column rebook boolean not null default false;
create index provider_booking_cancel_idx on logistics.provider_booking (cancel_requested_at) where cancel_requested_at is not null;

-- ===== a mock provider can exist only on a database marked as dev =====
create function logistics.tg_mock_dev_only() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.provider = 'mock' and not exists (
       select 1 from platform.config_value c
        where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()) then
    raise exception 'mock_provider_dev_only' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger provider_account_mock_dev_only before insert or update on logistics.provider_account
  for each row execute function logistics.tg_mock_dev_only();

-- ===== config readers =====
create function logistics.config_bool(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select (c.value #>> '{}') = 'true' from platform.config_value c
     where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> now() and jsonb_typeof(c.value) = 'boolean'
     order by lower(c.valid) desc, c.id desc limit 1), false)
$$;

create function logistics.hyperlocal_on() returns boolean
language sql stable security definer set search_path = '' as $$
  select logistics.config_bool('hyperlocal.enabled')
     and not platform.flag_on('hyperlocal.disabled')
     and exists (select 1 from logistics.provider_account a where a.status in ('active', 'sandbox'))
$$;

-- ===== quote cache =====
create function logistics.quote_store(p_account uuid, p_pickup text, p_drop text, p_vehicle text, p_band text,
                                      p_serviceable boolean, p_fare_paise bigint, p_eta_minutes int, p_raw jsonb default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  insert into logistics.provider_quote (provider_account_id, pickup_pincode, drop_pincode, vehicle, weight_band, serviceable, fare_paise, eta_minutes, expires_at, raw)
  values (p_account, p_pickup, p_drop, p_vehicle, p_band, p_serviceable, case when p_serviceable then p_fare_paise end, p_eta_minutes,
          now() + make_interval(mins => logistics.config_int('hyperlocal.quote_max_age_minutes', 1, 60, 10)), p_raw)
  returning id into v_id;
  return v_id;
end $$;

-- The newest unexpired answer for a route, per provider priority (the lowest priority number that has an answer wins; an unserviceable answer counts).
create function logistics.fresh_quote(p_pickup text, p_drop text, p_vehicle text default 'two_wheeler', p_band text default 'w0', p_account uuid default null)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('quote_id', q.id, 'provider_account_id', q.provider_account_id, 'serviceable', q.serviceable,
                             'fare_paise', q.fare_paise, 'eta_minutes', q.eta_minutes, 'expires_at', q.expires_at)
    from logistics.provider_quote q join logistics.provider_account a on a.id = q.provider_account_id
   where q.pickup_pincode = p_pickup and q.drop_pincode = p_drop and q.vehicle = p_vehicle and q.weight_band = p_band
     and q.expires_at > now() and a.status in ('active', 'sandbox') and (p_account is null or q.provider_account_id = p_account)
   order by a.priority, q.created_at desc limit 1
$$;

-- ===== the one place a shipment walks the HYPERLOCAL ladder =====
-- Moves a shipment to p_to through every missing step (partner_booked -> partner_assigned -> picked_up -> out_for_delivery -> delivered), each step checked
-- against oms.transition, each with its own shipment_event and outbox event. Any other target is one step. Same status = nothing to do.
create function logistics.hl_walk(p_shipment_id uuid, p_to text, p_reason text, p_source text, p_payload jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s        oms.shipment%rowtype;
  v_ladder text[] := array['partner_booked', 'partner_assigned', 'picked_up', 'out_for_delivery', 'delivered'];
  v_cur    int;
  v_tgt    int;
  v_i      int;
  v_next   text;
  v_steps  text[];
begin
  select * into s from oms.shipment where id = p_shipment_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if s.status = p_to then return; end if;
  v_tgt := array_position(v_ladder, p_to);
  if v_tgt is not null then
    v_cur := coalesce(array_position(v_ladder, s.status), 0);          -- packed (or any non-ladder state) = before the ladder
    if p_reason = 'reassigned' and s.status = 'partner_assigned' and p_to = 'partner_booked' then
      v_steps := array[p_to];                                           -- the one explicit step back: the partner changed the rider
    elsif v_cur >= v_tgt then return;                                   -- already further along: never go back here
    else v_steps := v_ladder[v_cur + 1 : v_tgt];
    end if;
  else
    v_steps := array[p_to];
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
            p_payload || jsonb_build_object('seller_id', s.seller_id, 'hyperlocal', true));
    perform platform.emit_outbox_event('shipment', s.id::text, 'shipment.' || v_next,
      jsonb_build_object('shipment_id', s.id, 'order_id', s.order_id, 'seller_id', s.seller_id, 'status', v_next, 'delivery_mode', s.delivery_mode), null);
    s.status := v_next;
  end loop;
end $$;

-- ===== work lists =====
create function logistics.shipments_to_book(p_limit int default 20) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('shipment_id', x.id, 'rebook', x.rebook)), '[]'::jsonb)
    from (
      select s.id, coalesce(lb.rebook, false) as rebook
        from oms.shipment s
        left join lateral (select b.rebook, b.status from logistics.provider_booking b where b.shipment_id = s.id order by b.attempt desc limit 1) lb on true
       where logistics.hyperlocal_on() and s.delivery_mode = 'HYPERLOCAL' and s.status = 'packed'
         and not exists (select 1 from logistics.provider_booking b where b.shipment_id = s.id
                            and b.status in ('requested', 'booked', 'assigned', 'picked_up', 'out_for_delivery'))
         and ((select count(*) from logistics.provider_booking b where b.shipment_id = s.id) < logistics.config_int('hyperlocal.max_book_attempts', 1, 6, 2)
              or (lb.status = 'cancelled' and lb.rebook))
       order by s.created_at limit greatest(1, least(coalesce(p_limit, 20), 100))
    ) x
$$;

-- ===== begin a booking =====
create function logistics.booking_begin(p_shipment_id uuid, p_rebook boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s      oms.shipment%rowtype;
  o      oms."order"%rowtype;
  v_live logistics.provider_booking%rowtype;
  v_acc  logistics.provider_account%rowtype;
  v_n    int;
  v_max  int;
  v_id   uuid;
  v_wh   parties.seller_warehouse%rowtype;
  v_cnt  int;
begin
  if p_shipment_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into s from oms.shipment where id = p_shipment_id for update;
  if not found or s.delivery_mode <> 'HYPERLOCAL' then raise exception 'not_found' using errcode = 'P0001'; end if;

  select * into v_live from logistics.provider_booking b
   where b.shipment_id = s.id and b.status in ('requested', 'booked', 'assigned', 'picked_up', 'out_for_delivery');
  if found then return jsonb_build_object('result', 'already', 'booking_id', v_live.id, 'status', v_live.status); end if;
  if s.status <> 'packed' then return jsonb_build_object('result', 'not_ready', 'status', s.status); end if;
  if not logistics.hyperlocal_on() then return jsonb_build_object('result', 'off'); end if;

  select count(*)::int into v_n from logistics.provider_booking b where b.shipment_id = s.id;
  v_max := case when p_rebook then 6 else logistics.config_int('hyperlocal.max_book_attempts', 1, 6, 2) end;
  select * into v_acc from logistics.provider_account a
   where a.status in ('active', 'sandbox')
     and (p_rebook or not exists (select 1 from logistics.provider_booking b where b.shipment_id = s.id and b.provider_account_id = a.id))
   order by a.priority limit 1;
  if v_n >= v_max or v_acc.id is null then
    perform logistics.hl_walk(s.id, 'partner_unavailable', case when v_acc.id is null then 'no_provider' else 'attempts_used' end, 'worker');
    return jsonb_build_object('result', 'unavailable', 'reason', case when v_acc.id is null then 'no_provider' else 'attempts_used' end);
  end if;

  select * into o from oms."order" where id = s.order_id;
  select * into v_wh from parties.seller_warehouse w where w.seller_id = s.seller_id and w.active and w.is_pickup order by w.version desc, w.label limit 1;
  if v_wh.id is null then
    perform logistics.hl_walk(s.id, 'partner_unavailable', 'no_pickup_address', 'worker');
    return jsonb_build_object('result', 'unavailable', 'reason', 'no_pickup_address');
  end if;

  insert into logistics.provider_booking (shipment_id, provider_account_id, idempotency_key, attempt, rebook)
  values (s.id, v_acc.id, 'book:' || s.id::text || ':' || (v_n + 1)::text, v_n + 1, p_rebook)
  returning id into v_id;
  select coalesce(sum(si.qty), 0)::int into v_cnt from oms.shipment_item si where si.shipment_id = s.id;

  -- the minimum the partner needs: no email, no account id, no order value, no delivery code
  return jsonb_build_object(
    'result', 'begun', 'booking_id', v_id, 'idempotency_key', 'book:' || s.id::text || ':' || (v_n + 1)::text, 'attempt', v_n + 1,
    'provider_account_id', v_acc.id, 'provider', v_acc.provider, 'api_version', v_acc.api_version,
    'reference', o.order_no,
    'pickup', jsonb_build_object('shop', (select p.display_name from parties.seller p where p.id = s.seller_id), 'label', v_wh.label,
                                 'address', v_wh.address, 'pincode', v_wh.pincode),
    'drop', jsonb_build_object('name', o.ship_to ->> 'name', 'phone', o.ship_to ->> 'phone_e164', 'line1', o.ship_to ->> 'line1', 'line2', o.ship_to ->> 'line2',
                               'city', o.ship_to ->> 'city', 'pincode', o.ship_to ->> 'pincode'),
    'items', v_cnt, 'weight_band', 'w0', 'vehicle', 'two_wheeler');
end $$;

-- ===== the adapter's answer to book =====
create function logistics.booking_result(p_booking_id uuid, p_outcome text, p_quote_id uuid default null, p_external_id text default null,
                                         p_fare_paise bigint default null, p_tracking_url text default null, p_failure_code text default null,
                                         p_rider_label text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b       logistics.provider_booking%rowtype;
  s       oms.shipment%rowtype;
  v_q     logistics.provider_quote%rowtype;
  v_tol   int := logistics.config_int('hyperlocal.price_tolerance_bps', 0, 10000, 0);
  v_fail  text := p_failure_code;
  v_cancel_ext text;
  v_n     int;
  v_more  boolean;
begin
  if p_booking_id is null or p_outcome not in ('booked', 'failed') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into b from logistics.provider_booking where id = p_booking_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if b.status <> 'requested' then return jsonb_build_object('result', 'already', 'status', b.status); end if;      -- a replay changes nothing
  select * into s from oms.shipment where id = b.shipment_id for update;
  if p_quote_id is not null then select * into v_q from logistics.provider_quote where id = p_quote_id; end if;

  if p_outcome = 'booked' then
    if p_external_id is null or p_fare_paise is null or p_fare_paise < 0 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    if v_q.fare_paise is not null and p_fare_paise > v_q.fare_paise + (v_q.fare_paise * v_tol) / 10000 then
      v_fail := 'price_changed'; v_cancel_ext := p_external_id;                                                      -- booked at the partner above our cap: undo it there
    elsif s.status <> 'packed' then
      -- the shipment moved on (cancelled, say) while the partner call was in flight: keep the row, ask for a cancel
      update logistics.provider_booking set status = 'booked', status_rank = 20, external_id = p_external_id, quote_id = p_quote_id, fare_paise = p_fare_paise,
             tracking_url = p_tracking_url, cancel_requested_at = now(), cancelled_by = 'system', cancel_reason = 'shipment_not_packed', version = version + 1
       where id = b.id;
      return jsonb_build_object('result', 'cancel_requested');
    else
      update logistics.provider_booking set status = 'booked', status_rank = 20, external_id = p_external_id, quote_id = p_quote_id, fare_paise = p_fare_paise,
             tracking_url = p_tracking_url, rider_label = p_rider_label, last_event_at = now(), version = version + 1 where id = b.id;
      perform logistics.hl_walk(s.id, 'partner_booked', null, 'worker', jsonb_build_object('booking_id', b.id));
      insert into logistics.tracking_event (booking_id, shipment_id, occurred_at, status, status_rank) values (b.id, s.id, now(), 'booked', 20);
      perform platform.emit_outbox_event('shipment', s.id::text, 'hyperlocal.booked',
        jsonb_build_object('shipment_id', s.id, 'booking_id', b.id, 'provider_account_id', b.provider_account_id), null);
      return jsonb_build_object('result', 'booked', 'booking_id', b.id);
    end if;
  end if;

  -- failed (including the price-changed branch above)
  if v_fail is null or v_fail not in ('unserviceable', 'no_rider', 'price_changed', 'provider_error', 'timeout', 'rejected') then v_fail := 'provider_error'; end if;
  update logistics.provider_booking set status = 'failed', status_rank = 95, failure_code = v_fail, quote_id = coalesce(p_quote_id, quote_id),
         external_id = coalesce(p_external_id, external_id), version = version + 1 where id = b.id;
  select count(*)::int into v_n from logistics.provider_booking x where x.shipment_id = s.id;
  v_more := v_n < case when b.rebook then 6 else logistics.config_int('hyperlocal.max_book_attempts', 1, 6, 2) end
            and exists (select 1 from logistics.provider_account a where a.status in ('active', 'sandbox')
                           and (b.rebook or not exists (select 1 from logistics.provider_booking x where x.shipment_id = s.id and x.provider_account_id = a.id)));
  if s.status = 'packed' and not v_more then
    perform logistics.hl_walk(s.id, 'partner_unavailable', v_fail, 'worker', jsonb_build_object('booking_id', b.id));
  end if;
  return jsonb_build_object('result', case when v_more and s.status = 'packed' then 'fallback' else 'unavailable' end, 'failure_code', v_fail,
                            'cancel_external_id', v_cancel_ext, 'provider_account_id', b.provider_account_id);
end $$;

-- ===== one partner event =====
create function logistics.apply_provider_event(p_provider text, p_event_key text, p_external_id text, p_status text, p_occurred_at timestamptz,
                                               p_extra jsonb default '{}'::jsonb, p_raw jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b       logistics.provider_booking%rowtype;
  s       oms.shipment%rowtype;
  v_rank  smallint;
  v_note  boolean := (p_status = 'delayed');
  v_fail  text := nullif(p_extra ->> 'failure_code', '');
  v_by    text := nullif(p_extra ->> 'cancelled_by', '');
  v_back  boolean := coalesce((p_extra ->> 'back_edge')::boolean, false);
  v_to    text;
  v_ins   int;
begin
  if p_provider is null or p_event_key is null or p_external_id is null or p_status is null or p_occurred_at is null
     or jsonb_typeof(coalesce(p_extra, '{}'::jsonb)) <> 'object' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if not v_note and logistics.status_rank(p_status) is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_rank := logistics.status_rank(p_status);

  select b2.* into b from logistics.provider_booking b2 join logistics.provider_account a on a.id = b2.provider_account_id
   where a.provider = p_provider and b2.external_id = p_external_id for update of b2;
  if not found then
    return jsonb_build_object('result', 'unknown_booking');            -- nothing is recorded: the worker leaves the message to be read again
  end if;

  insert into logistics.provider_event_dedupe (provider, event_key) values (p_provider, p_event_key) on conflict do nothing;
  get diagnostics v_ins = row_count;
  if v_ins = 0 then return jsonb_build_object('result', 'duplicate'); end if;
  insert into logistics.provider_event_raw (provider, event_key, booking_external_id, payload, processed_at)
  values (p_provider, p_event_key, p_external_id, coalesce(p_raw, '{}'::jsonb), now());

  select * into s from oms.shipment where id = b.shipment_id for update;

  if v_note then
    insert into logistics.tracking_event (booking_id, shipment_id, occurred_at, status, note)
    values (b.id, s.id, p_occurred_at, 'delayed', left(p_extra ->> 'note', 200)) on conflict do nothing;
    perform platform.emit_outbox_event('shipment', s.id::text, 'hyperlocal.delayed', jsonb_build_object('shipment_id', s.id, 'booking_id', b.id), null);
    return jsonb_build_object('result', 'noted');
  end if;

  -- rank rule: a lower rank is kept as history and moves nothing; the only way back is the explicit reassignment (assigned -> booked)
  if v_rank < b.status_rank and not (v_back and b.status = 'assigned' and p_status = 'booked') then
    insert into logistics.tracking_event (booking_id, shipment_id, occurred_at, status, status_rank, note)
    values (b.id, s.id, p_occurred_at, p_status, v_rank, 'out_of_order') on conflict do nothing;
    return jsonb_build_object('result', 'stale');
  end if;
  if v_rank = b.status_rank and not v_back then
    update logistics.provider_booking set last_event_at = now(), tracking_url = coalesce(p_extra ->> 'tracking_url', tracking_url),
           rider_label = coalesce(left(p_extra ->> 'rider_label', 60), rider_label) where id = b.id;
    return jsonb_build_object('result', 'same');
  end if;

  update logistics.provider_booking set
         status = p_status, status_rank = v_rank, last_event_at = now(), version = version + 1,
         tracking_url = coalesce(p_extra ->> 'tracking_url', tracking_url),
         rider_label = case when p_status = 'booked' and v_back then null else coalesce(left(p_extra ->> 'rider_label', 60), rider_label) end,
         final_fare_paise = coalesce((p_extra ->> 'final_fare_paise')::bigint, final_fare_paise),
         cancelled_by = case when p_status in ('cancelled', 'failed') then coalesce(v_by, 'partner') else cancelled_by end,
         cancel_reason = case when p_status in ('cancelled', 'failed') then left(coalesce(p_extra ->> 'cancel_reason', cancel_reason), 300) else cancel_reason end,
         failure_code = case when p_status = 'failed' then coalesce(v_fail, 'rejected') else failure_code end
   where id = b.id;
  insert into logistics.tracking_event (booking_id, shipment_id, occurred_at, status, status_rank)
  values (b.id, s.id, p_occurred_at, p_status, v_rank) on conflict do nothing;

  -- shipment side
  if p_status in ('booked', 'assigned', 'picked_up', 'out_for_delivery', 'delivered') then
    v_to := case p_status when 'booked' then 'partner_booked' when 'assigned' then 'partner_assigned' else p_status end;
    if p_status = 'booked' and v_back then
      perform logistics.hl_walk(s.id, 'partner_booked', 'reassigned', 'webhook', jsonb_build_object('booking_id', b.id));
    else
      perform logistics.hl_walk(s.id, v_to, null, 'webhook', jsonb_build_object('booking_id', b.id));
    end if;
  elsif p_status in ('cancelled', 'failed') then
    if s.status in ('partner_booked', 'partner_assigned', 'packed') then
      perform logistics.hl_walk(s.id, 'partner_unavailable', coalesce(v_fail, 'partner_cancelled'), 'webhook', jsonb_build_object('booking_id', b.id));
    elsif s.status in ('picked_up', 'out_for_delivery') then
      perform logistics.hl_walk(s.id, 'delivery_failed', coalesce(v_fail, 'partner_failed'), 'webhook', jsonb_build_object('booking_id', b.id));
    end if;
  end if;
  perform platform.emit_outbox_event('shipment', s.id::text, 'hyperlocal.' || p_status,
    jsonb_build_object('shipment_id', s.id, 'booking_id', b.id, 'status', p_status), null);
  return jsonb_build_object('result', 'applied', 'booking_status', p_status);
end $$;

-- ===== cancel (and rebook) =====
create function logistics.booking_cancel_begin(p_shipment_id uuid, p_by text, p_reason text, p_rebook boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare b logistics.provider_booking%rowtype;
begin
  if p_shipment_id is null or p_by not in ('seller', 'customer', 'staff', 'system') or p_reason is null or char_length(btrim(p_reason)) not between 1 and 300 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into b from logistics.provider_booking where shipment_id = p_shipment_id
     and status in ('requested', 'booked', 'assigned', 'picked_up', 'out_for_delivery') for update;
  if not found then return jsonb_build_object('result', 'no_booking'); end if;
  if b.status_rank >= 40 then return jsonb_build_object('result', 'too_late', 'status', b.status); end if;          -- the parcel is with the rider
  if b.cancel_requested_at is not null then return jsonb_build_object('result', 'requested', 'booking_id', b.id); end if;   -- idempotent
  update logistics.provider_booking set cancel_requested_at = now(), cancelled_by = p_by, cancel_reason = left(btrim(p_reason), 300), rebook = p_rebook,
         version = version + 1 where id = b.id;
  return jsonb_build_object('result', 'requested', 'booking_id', b.id);
end $$;

create function logistics.booking_cancel_done(p_booking_id uuid, p_ok boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare b logistics.provider_booking%rowtype; s oms.shipment%rowtype;
begin
  select * into b from logistics.provider_booking where id = p_booking_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if b.status in ('cancelled', 'failed', 'delivered') then return jsonb_build_object('result', 'already', 'status', b.status); end if;
  if not coalesce(p_ok, false) then                                       -- the partner refused (the rider already has it): the booking goes on
    update logistics.provider_booking set cancel_requested_at = null, version = version + 1 where id = b.id;
    insert into logistics.tracking_event (booking_id, shipment_id, occurred_at, status, note) values (b.id, b.shipment_id, now(), b.status, 'cancel_refused') on conflict do nothing;
    return jsonb_build_object('result', 'refused');
  end if;
  update logistics.provider_booking set status = 'cancelled', status_rank = 95, version = version + 1 where id = b.id;
  insert into logistics.tracking_event (booking_id, shipment_id, occurred_at, status, status_rank) values (b.id, b.shipment_id, now(), 'cancelled', 95) on conflict do nothing;
  select * into s from oms.shipment where id = b.shipment_id for update;
  if s.status in ('partner_booked', 'partner_assigned') then
    perform logistics.hl_walk(s.id, 'packed', coalesce(b.cancel_reason, 'cancelled'), 'worker', jsonb_build_object('booking_id', b.id, 'cancelled_by', b.cancelled_by));
  end if;
  return jsonb_build_object('result', 'cancelled', 'rebook', b.rebook, 'shipment_id', b.shipment_id);
end $$;

create function logistics.bookings_to_cancel(p_limit int default 20) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('booking_id', b.id, 'external_id', b.external_id, 'provider', a.provider, 'shipment_id', b.shipment_id, 'rebook', b.rebook)), '[]'::jsonb)
    from (select * from logistics.provider_booking x where x.cancel_requested_at is not null
             and x.status in ('booked', 'assigned', 'picked_up', 'out_for_delivery') order by x.cancel_requested_at limit greatest(1, least(coalesce(p_limit, 20), 100))) b
    join logistics.provider_account a on a.id = b.provider_account_id
$$;

-- Claims the bookings whose turn it is to be polled (and stamps them, so the interval holds even with two workers). p_provider limits it to one provider
-- (the dev mock simulator uses 'mock' with a short p_min_age_seconds; real partners use the configured interval, Porter allows one call a minute per order).
create function logistics.bookings_to_poll(p_limit int default 20, p_provider text default null, p_min_age_seconds int default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb; v_age int := coalesce(p_min_age_seconds, logistics.config_int('hyperlocal.poll_interval_seconds', 10, 3600, 60));
begin
  with c as (
    update logistics.provider_booking b set last_polled_at = now()
     where b.id in (select x.id from logistics.provider_booking x join logistics.provider_account xa on xa.id = x.provider_account_id
                     where x.status in ('booked', 'assigned', 'picked_up', 'out_for_delivery') and x.external_id is not null
                       and (p_provider is null or xa.provider = p_provider)
                       and (x.last_polled_at is null or x.last_polled_at < now() - make_interval(secs => greatest(v_age, 1)))
                     order by x.last_polled_at nulls first limit greatest(1, least(coalesce(p_limit, 20), 100)) for update of x skip locked)
     returning b.id, b.external_id, b.status, b.provider_account_id, b.created_at, b.quote_id)
  select coalesce(jsonb_agg(jsonb_build_object('booking_id', c.id, 'external_id', c.external_id, 'status', c.status, 'provider', a.provider,
                                               'booked_at', c.created_at, 'drop_pincode', q.drop_pincode)), '[]'::jsonb)
    into v from c join logistics.provider_account a on a.id = c.provider_account_id left join logistics.provider_quote q on q.id = c.quote_id;
  return v;
end $$;

-- A booking stuck in 'requested' (the worker died between begin and result): the worker looks it up at the partner by our reference, or fails it.
create function logistics.requested_bookings_stale(p_limit int default 20) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('booking_id', b.id, 'idempotency_key', b.idempotency_key, 'provider', a.provider)), '[]'::jsonb)
    from (select * from logistics.provider_booking x where x.status = 'requested'
             and x.created_at < now() - make_interval(secs => logistics.config_int('hyperlocal.request_timeout_seconds', 30, 3600, 120))
             order by x.created_at limit greatest(1, least(coalesce(p_limit, 20), 100))) b
    join logistics.provider_account a on a.id = b.provider_account_id
$$;

-- ===== a cancelled shipment asks for its live booking to be cancelled =====
create function logistics.tg_shipment_cancelled() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.to_status = 'cancelled' then
    update logistics.provider_booking set cancel_requested_at = coalesce(cancel_requested_at, now()),
           cancelled_by = coalesce(cancelled_by, case when new.actor_role = 'seller' then 'seller' when new.actor_role = 'customer' then 'customer' else 'system' end),
           cancel_reason = coalesce(cancel_reason, 'shipment_cancelled')
     where shipment_id = new.shipment_id and status in ('requested', 'booked', 'assigned') and status_rank < 40;
  end if;
  return null;
end $$;
create trigger hyperlocal_on_shipment_cancelled after insert on oms.shipment_event
  for each row execute function logistics.tg_shipment_cancelled();

-- ===== webhook intake =====
create function api.enqueue_delivery_webhook(p_provider text, p_raw_body text, p_headers jsonb default '{}'::jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_max bigint := 262144;
  v_cfg bigint;
  v_headers jsonb := '{}'::jsonb;
  v_k text; v_v jsonb; v_n int := 0;
begin
  if p_provider is null or p_provider not in ('mock', 'porter', 'shadowfax')
     or p_raw_body is null or length(p_raw_body) = 0 or p_headers is null or jsonb_typeof(p_headers) <> 'object' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select (c.value #>> '{}')::bigint into v_cfg from platform.config_value c
   where c.key = 'hyperlocal.webhook.max_body_bytes' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,9}$' order by lower(c.valid) desc, c.id desc limit 1;
  if v_cfg is not null and v_cfg > 0 then v_max := least(v_cfg, 262144); end if;
  if octet_length(p_raw_body) > v_max then raise exception 'payload_too_large' using errcode = 'P0001'; end if;
  for v_k, v_v in select * from jsonb_each(p_headers) loop
    if v_n < 12 and (lower(v_k) = 'content-type' or lower(v_k) ~ '^x-[a-z0-9-]{1,40}$')
       and jsonb_typeof(v_v) = 'string' and length(v_v #>> '{}') <= 512 then
      v_headers := v_headers || jsonb_build_object(lower(v_k), v_v); v_n := v_n + 1;
    end if;
  end loop;
  return (select pgmq.send('delivery', jsonb_build_object('kind', 'webhook', 'provider', p_provider, 'raw_body', p_raw_body, 'headers', v_headers)))::bigint;
end $$;

-- ===== grants: the worker and the migrating role only =====
revoke all on function logistics.config_bool(text), logistics.hyperlocal_on(), logistics.hl_walk(uuid, text, text, text, jsonb),
  logistics.quote_store(uuid, text, text, text, text, boolean, bigint, int, jsonb), logistics.fresh_quote(text, text, text, text, uuid),
  logistics.shipments_to_book(int), logistics.booking_begin(uuid, boolean),
  logistics.booking_result(uuid, text, uuid, text, bigint, text, text, text),
  logistics.apply_provider_event(text, text, text, text, timestamptz, jsonb, jsonb),
  logistics.booking_cancel_begin(uuid, text, text, boolean), logistics.booking_cancel_done(uuid, boolean),
  logistics.bookings_to_cancel(int), logistics.bookings_to_poll(int, text, int), logistics.requested_bookings_stale(int),
  logistics.tg_mock_dev_only(), logistics.tg_shipment_cancelled()
  from public, anon, authenticated, service_role;
grant execute on function logistics.hyperlocal_on(), logistics.quote_store(uuid, text, text, text, text, boolean, bigint, int, jsonb),
  logistics.fresh_quote(text, text, text, text, uuid), logistics.shipments_to_book(int), logistics.booking_begin(uuid, boolean),
  logistics.booking_result(uuid, text, uuid, text, bigint, text, text, text),
  logistics.apply_provider_event(text, text, text, text, timestamptz, jsonb, jsonb),
  logistics.booking_cancel_begin(uuid, text, text, boolean), logistics.booking_cancel_done(uuid, boolean),
  logistics.bookings_to_cancel(int), logistics.bookings_to_poll(int, text, int), logistics.requested_bookings_stale(int) to r_worker, postgres;
revoke all on function api.enqueue_delivery_webhook(text, text, jsonb) from public, anon, authenticated;
grant execute on function api.enqueue_delivery_webhook(text, text, jsonb) to service_role, postgres;
