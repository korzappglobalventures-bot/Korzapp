-- 0293_address_change_extra_charge (DBSCHEMA C-293; client decision 2026-12-31, follows 0292)
-- Client decision: while a shipment is in production, a new address farther than 1 km from the old one is allowed, and it costs the DIFFERENCE between the
-- shop's delivery fee for the new address and the fee already charged (never a refund when the new fee is lower). Cash on delivery: the difference is
-- added to the cash the delivery person collects. Prepaid: it would have to be paid online first.
--
-- BUILT
--   * oms.shipment.address_extra_paise (default 0): the extra charge added by an address change, for display and audit.
--   * parties.address_change_run(...): ONE rule for the preview and the change. Shared by two new customer RPCs:
--       api.preview_my_order_address_change(order, address)        -> {extra_paise, far, free_radius_m}  (changes nothing, runs every check)
--       api.change_my_order_address(order, address, accept_extra)  -> the change; accept_extra must equal the extra charge (the customer saw it)
--     The old two-argument api.change_my_order_address stays and calls the same core with accept null (so it still works when the extra is 0).
--   * Far (> radius) address, per live shipment: PICKUP costs nothing; SELF must still be offered by the shop at the new pincode (zones, holiday, served
--     area: parties.delivery_offer) and costs max(parties.delivery_fee(new) - delivery_fee_paise, 0); HYPERLOCAL and COURIER are refused (their price
--     is a quote or a band, not decided here). Errors: address_not_served (a shipment cannot be delivered there), address_extra_prepaid (extra > 0 on a
--     prepaid shipment), extra_charge_not_accepted (the customer did not accept exactly the extra charge).
--   * COD: shipment.delivery_fee_paise is NOT changed. cod_amount_paise and address_extra_paise are raised by the extra.
--
-- NOT BUILT, ON PURPOSE (each needs a decision or a third party)
--   * PREPAID: a second online payment for the extra needs a second payment intent per order. 49 migrations assume one intent per order (refunds, books,
--     reconciliation, Razorpay transfers), and no real gateway exists. A far address with extra > 0 on a prepaid shipment is refused (address_extra_prepaid).
--     A far address with extra = 0 (a flat-fee shop) is allowed for prepaid.
--   * The ISSUED INVOICE (issued at COD confirmation, 0035) is not changed and no invoice or credit note is made for the extra: how the extra is taxed and
--     documented is [VERIFY - CA]. The order total, the delivery posting, earnings and commission are untouched. The seller collects the extra in cash and
--     keeps it (SELF cash is the seller's; the platform's claim is the commission only).
--   * The order page does not yet show the extra as its own line (the cash to collect rises).
-- Error codes added: address_not_served, address_extra_prepaid, extra_charge_not_accepted.
set lock_timeout = '5s';

alter table oms.shipment add column address_extra_paise bigint not null default 0 check (address_extra_paise >= 0);

create function parties.address_change_run(p_uid uuid, p_order_id uuid, p_address_id uuid, p_accept bigint, p_dry boolean) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_o    oms."order"%rowtype;
  v_a    parties.customer_address%rowtype;
  v_new  jsonb;
  v_ids  jsonb;
  v_prod boolean;
  v_old_geo extensions.geography;
  v_new_geo extensions.geography;
  v_radius  int;
  v_far     boolean := false;
  v_extra   bigint := 0;
  v_one     bigint;
  r         record;
  v_plan    jsonb := '[]'::jsonb;
begin
  if p_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_order_id is null or p_address_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_accept is not null and p_accept < 0 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select * into v_o from oms."order" o where o.id = p_order_id and o.customer_id = p_uid for update;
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
  if exists (select 1 from payments.refund r2 join payments.payment_intent pi on pi.id = r2.intent_id
              where pi.order_id = v_o.id and r2.status in ('initiated', 'pending')) then
    raise exception 'refund_in_progress' using errcode = 'P0001';
  end if;

  select * into v_a from parties.customer_address a
   where a.id = p_address_id and a.user_id = p_uid and a.deleted_at is null;
  if not found then
    raise exception 'not_found' using errcode = 'P0001', detail = 'address';
  end if;
  if v_a.state_code::text <> v_o.place_of_supply_state then
    raise exception 'state_change_not_allowed' using errcode = 'P0001';        -- [VERIFY - CA]: place of supply and GST would change
  end if;
  if (v_o.ship_to ->> 'address_id') = v_a.id::text
     and v_o.ship_to ->> 'line1' = v_a.line1 and v_o.ship_to ->> 'pincode' = v_a.pincode::text then
    raise exception 'same_address' using errcode = 'P0001';
  end if;

  -- 0292: while a shipment is in production both addresses need a pin; farther than the free radius costs the fee difference (0293)
  v_prod := exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status = 'in_production');
  v_radius := coalesce(logistics.config_int_opt('orders.address_change_free_radius_m', 100, 5000), 1000);
  if v_prod then
    select d.geo into v_old_geo from oms.order_dropoff_point d where d.order_id = v_o.id;
    select p.geo into v_new_geo from parties.address_pin(v_a.id, p_uid) p;
    if v_old_geo is null or v_new_geo is null then
      raise exception 'address_pin_needed' using errcode = 'P0001';
    end if;
    v_far := extensions.st_distance(v_old_geo, v_new_geo) > v_radius;
  end if;

  if v_far then
    for r in
      select s.id, s.seller_id, s.delivery_mode, s.payment_method, s.delivery_fee_paise,
             coalesce(sum(oi.line_total_paise), 0)::bigint as subtotal
        from oms.shipment s
        left join oms.shipment_item si on si.shipment_id = s.id
        left join oms.order_item oi on oi.id = si.order_item_id
       where s.order_id = v_o.id and s.status <> 'cancelled'
       group by s.id order by s.id
    loop
      if r.delivery_mode = 'PICKUP' then
        v_one := 0;
      elsif r.delivery_mode = 'SELF' then
        if not ((parties.delivery_offer(r.seller_id, v_a.pincode::text, now()) -> 'offered') ? 'SELF') then
          raise exception 'address_not_served' using errcode = 'P0001';
        end if;
        v_one := greatest(parties.delivery_fee(r.seller_id, v_a.pincode::text, 'SELF', r.subtotal) - r.delivery_fee_paise, 0);
      else
        raise exception 'address_not_served' using errcode = 'P0001';          -- HYPERLOCAL / COURIER: priced by quote or band, not decided here
      end if;
      if v_one > 0 and r.payment_method <> 'cod' then
        raise exception 'address_extra_prepaid' using errcode = 'P0001';       -- a second online payment is not built
      end if;
      v_extra := v_extra + v_one;
      if v_one > 0 then v_plan := v_plan || jsonb_build_array(jsonb_build_object('shipment_id', r.id, 'extra', v_one)); end if;
    end loop;
  end if;

  if p_dry then
    return jsonb_build_object('dry_run', true, 'far', v_far, 'extra_paise', v_extra, 'free_radius_m', v_radius);
  end if;
  if v_extra > 0 and p_accept is distinct from v_extra then
    raise exception 'extra_charge_not_accepted' using errcode = 'P0001';
  end if;

  v_new := jsonb_build_object('name', v_a.name, 'phone_e164', v_a.phone_e164, 'line1', v_a.line1, 'line2', v_a.line2,
                              'landmark', v_a.landmark, 'city', v_a.city, 'state_code', v_a.state_code::text,
                              'pincode', v_a.pincode::text, 'address_id', v_a.id);
  update oms."order" set ship_to = v_new, address_changed_at = now(), version = version + 1 where id = v_o.id;

  if v_extra > 0 then
    update oms.shipment s
       set address_extra_paise = s.address_extra_paise + (e ->> 'extra')::bigint,
           cod_amount_paise    = s.cod_amount_paise + (e ->> 'extra')::bigint
      from jsonb_array_elements(v_plan) e
     where s.id = (e ->> 'shipment_id')::uuid;
  end if;

  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (p_uid, 'customer', 'oms.order.change_address', 'oms.order', v_o.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('address_id', v_o.ship_to ->> 'address_id', 'city', v_o.ship_to ->> 'city',
                             'state_code', v_o.ship_to ->> 'state_code', 'pincode', v_o.ship_to ->> 'pincode'),
          jsonb_build_object('address_id', v_a.id, 'city', v_a.city, 'state_code', v_a.state_code::text, 'pincode', v_a.pincode::text,
                             'extra_paise', v_extra));

  select coalesce(jsonb_agg(s.id::text order by s.id), '[]'::jsonb) into v_ids
    from oms.shipment s where s.order_id = v_o.id and s.status <> 'cancelled';
  perform platform.emit_outbox_event(
    'order', v_o.id::text, 'order.address_changed',
    jsonb_build_object('order_id', v_o.id, 'order_no', v_o.order_no, 'previous_address_id', v_o.ship_to ->> 'address_id',
                       'address_id', v_a.id, 'shipment_ids', v_ids, 'extra_paise', v_extra),
    p_uid);

  return jsonb_build_object('order_id', v_o.id, 'address_id', v_a.id, 'extra_paise', v_extra);
end $$;
alter function parties.address_change_run(uuid, uuid, uuid, bigint, boolean) owner to postgres;
revoke all on function parties.address_change_run(uuid, uuid, uuid, bigint, boolean) from public, anon, authenticated, service_role;

-- the two-argument change (0059 / 0292): same core, accept null
create or replace function api.change_my_order_address(p_order_id uuid, p_address_id uuid) returns jsonb
language sql security definer set search_path = '' as $$
  select parties.address_change_run((select auth.uid()), p_order_id, p_address_id, null, false) - 'extra_paise'
$$;

create function api.change_my_order_address(p_order_id uuid, p_address_id uuid, p_accept_extra_paise bigint) returns jsonb
language sql security definer set search_path = '' as $$
  select parties.address_change_run((select auth.uid()), p_order_id, p_address_id, p_accept_extra_paise, false)
$$;
revoke all on function api.change_my_order_address(uuid, uuid, bigint) from public, anon, service_role;
grant execute on function api.change_my_order_address(uuid, uuid, bigint) to authenticated;

create function api.preview_my_order_address_change(p_order_id uuid, p_address_id uuid) returns jsonb
language sql security definer set search_path = '' as $$
  select parties.address_change_run((select auth.uid()), p_order_id, p_address_id, null, true)
$$;
revoke all on function api.preview_my_order_address_change(uuid, uuid) from public, anon, service_role;
grant execute on function api.preview_my_order_address_change(uuid, uuid) to authenticated;
