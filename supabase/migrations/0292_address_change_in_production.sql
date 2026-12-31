-- 0292_address_change_in_production (DBSCHEMA C-292; client decision 2026-12-31, PHASES section 15)
-- Client decision: a made-to-order order may change its delivery address while a shipment is "in production"; it is blocked once a shipment is
-- ready, packed or dispatched. Condition: while a shipment is in production the new address must be within 1 km of the old one.
-- (A farther address is meant to cost extra delivery charge, collected on delivery for COD or before the change for prepaid. THAT PART IS NOT BUILT
--  in this slice: a farther address is refused with address_too_far. Slice B is planned in docs/ORDER-TRACKING-PLAN.md section "Address change in production".)
--
-- What changes
--   * oms.address_change_states() now lists 'in_production' (was confirmed, seller_accepted). The customer timeline (can_change_address) and the staff order
--     override (0240) read this one function, so they follow.
--   * api.change_my_order_address (0059 text, the latest) gains one rule, ONLY when a live shipment is in_production: both addresses need a GPS pin and the
--     distance must be at most the free radius. Before production nothing changes (no distance rule, as before).
--       - new error address_pin_needed: the order's current address or the new one has no pin;
--       - new error address_too_far: the pins are more than the radius apart.
--   * Radius: approved config row orders.address_change_free_radius_m (100 to 5000); no row = 1000 (the client's 1 km).
-- The distance is never returned and no coordinate is written to audit or outbox (the audit row keeps ids, city, state, pincode as before).
set lock_timeout = '5s';

create or replace function oms.address_change_states() returns text[]
language sql immutable parallel safe set search_path = '' as
$$ select array['confirmed', 'seller_accepted', 'in_production']::text[] $$;

create or replace function api.change_my_order_address(p_order_id uuid, p_address_id uuid) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid  uuid := (select auth.uid());
  v_o    oms."order"%rowtype;
  v_a    parties.customer_address%rowtype;
  v_new  jsonb;
  v_ids  jsonb;
  v_prod boolean;
  v_old_geo extensions.geography;
  v_new_geo extensions.geography;
  v_radius  int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_order_id is null or p_address_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select * into v_o from oms."order" o where o.id = p_order_id and o.customer_id = v_uid for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_o.address_changed_at is not null then
    raise exception 'already_changed' using errcode = 'P0001';
  end if;
  if v_o.status <> 'confirmed' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'order is ' || v_o.status;
  end if;

  perform 1 from oms.shipment s where s.order_id = v_o.id order by s.id for update;
  if not exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status <> 'cancelled')
     or exists (select 1 from oms.shipment s
                 where s.order_id = v_o.id and s.status <> 'cancelled' and not (s.status = any (oms.address_change_states()))) then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'a shipment is past the point where the address can change';
  end if;
  if exists (select 1 from payments.refund r join payments.payment_intent pi on pi.id = r.intent_id
              where pi.order_id = v_o.id and r.status in ('initiated', 'pending')) then
    raise exception 'refund_in_progress' using errcode = 'P0001';
  end if;

  select * into v_a from parties.customer_address a
   where a.id = p_address_id and a.user_id = v_uid and a.deleted_at is null;
  if not found then
    raise exception 'not_found' using errcode = 'P0001', detail = 'address';
  end if;
  if v_a.state_code::text <> v_o.place_of_supply_state then
    raise exception 'state_change_not_allowed' using errcode = 'P0001';        -- [VERIFY - CA]: place of supply and GST would change
  end if;
  if (v_o.ship_to ->> 'address_id') = v_a.id::text
     and v_o.ship_to ->> 'line1' = v_a.line1 and v_o.ship_to ->> 'pincode' = v_a.pincode::text then
    raise exception 'same_address' using errcode = 'P0001';                    -- nothing consumed
  end if;

  -- 0292: while a shipment is in production the new address must be within the free radius of the current one (both pins needed)
  v_prod := exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status = 'in_production');
  if v_prod then
    select d.geo into v_old_geo from oms.order_dropoff_point d where d.order_id = v_o.id;
    select p.geo into v_new_geo from parties.address_pin(v_a.id, v_uid) p;
    if v_old_geo is null or v_new_geo is null then
      raise exception 'address_pin_needed' using errcode = 'P0001';
    end if;
    v_radius := coalesce(logistics.config_int_opt('orders.address_change_free_radius_m', 100, 5000), 1000);
    if extensions.st_distance(v_old_geo, v_new_geo) > v_radius then
      raise exception 'address_too_far' using errcode = 'P0001';
    end if;
  end if;

  v_new := jsonb_build_object('name', v_a.name, 'phone_e164', v_a.phone_e164, 'line1', v_a.line1, 'line2', v_a.line2,
                              'landmark', v_a.landmark, 'city', v_a.city, 'state_code', v_a.state_code::text,
                              'pincode', v_a.pincode::text, 'address_id', v_a.id);
  update oms."order" set ship_to = v_new, address_changed_at = now(), version = version + 1 where id = v_o.id;

  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'customer', 'oms.order.change_address', 'oms.order', v_o.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('address_id', v_o.ship_to ->> 'address_id', 'city', v_o.ship_to ->> 'city',
                             'state_code', v_o.ship_to ->> 'state_code', 'pincode', v_o.ship_to ->> 'pincode'),
          jsonb_build_object('address_id', v_a.id, 'city', v_a.city, 'state_code', v_a.state_code::text, 'pincode', v_a.pincode::text));

  select coalesce(jsonb_agg(s.id::text order by s.id), '[]'::jsonb) into v_ids
    from oms.shipment s where s.order_id = v_o.id and s.status <> 'cancelled';
  perform platform.emit_outbox_event(
    'order', v_o.id::text, 'order.address_changed',
    jsonb_build_object('order_id', v_o.id, 'order_no', v_o.order_no, 'previous_address_id', v_o.ship_to ->> 'address_id',
                       'address_id', v_a.id, 'shipment_ids', v_ids),
    v_uid);

  return jsonb_build_object('order_id', v_o.id, 'address_id', v_a.id);
end $$;
