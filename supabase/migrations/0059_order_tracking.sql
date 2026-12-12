-- 0059_order_tracking
-- Source: docs/03-PRD.md 4.1 ("Orders and tracking": timeline built only from real events, invoice download with the seller named as
-- prominently as Korza, one address change before dispatch), 3.x tax and invoicing (A / B / C documents, gapless numbering),
-- docs/05-system-design.md oms module, docs/DBSCHEMA.md 11 (oms), 13 (tax), 29.1 (C-25, C-27, C-62).
-- Depends on 0011 (oms), 0013 / 0035 (tax.invoice issued at COD confirmation), 0036 / 0042 (get_my_order), 0037 (customer_address),
-- 0042 (cancel_my_order lock order), 0044 / 0045 (payments.refund).
--
-- Three customer RPCs, schema `api`, SECURITY DEFINER, empty search_path, owned by the migrating role, EXECUTE: authenticated only.
--   api.get_my_order_timeline(p_order_id)            read: per-shipment ordered steps from REAL shipment events, plus the address-change flags
--   api.change_my_order_address(p_order_id, p_address_id)   write: one address change before dispatch
--   api.get_my_order_invoices(p_order_id)            read: the sale invoice(s) of the order, issuer = the seller snapshot
--
-- TIMELINE. Steps per shipment, fixed order: placed, confirmed, seller_accepted, packed, shipped, out_for_delivery, delivered;
--   a PICKUP shipment has placed, confirmed, seller_accepted, packed, ready_for_pickup, delivered (no courier steps for a store pickup).
--   `placed` = oms.order.placed_at. Every other step is done only when a oms.shipment_event with a matching to_status exists (its
--   first occurrence is the timestamp). A step without an event is `pending` with at = null: nothing is invented. The first pending
--   step is `current` (unless the shipment ended). A shipment with a `cancelled` event ends: terminal = 'cancelled', terminal_at.
--   Writers today (0062 seller fulfilment): packed, out_for_delivery (SELF) and ready_for_pickup (PICKUP). NO WRITER yet for shipped
--   (courier / hyperlocal) or delivered (OTP, GPS, proof): those read pending until the delivery-mode features exist; the mapping
--   below says which events will count once they are written. in_production and ready (made-to-order) are not timeline steps. One query: the events of all the order's shipments are read through the (shipment_id, occurred_at)
--   index of every partition; occurred_at >= placed_at prunes the older partitions.
--   `refunded_at` = latest processed_at of a processed refund of the order (null if none); `refund_open` = a refund is initiated / pending.
--
-- ADDRESS CHANGE (once, before dispatch). Allowed exactly when, under a row lock on the order:
--   the order is `confirmed`, every non-cancelled shipment is in oms.address_change_states() (confirmed, seller_accepted), at least one
--   such shipment exists, no refund is initiated / pending, address_changed_at is null, and the new address is a live address of the
--   caller in the SAME state as place_of_supply_state. A different state is refused (state_change_not_allowed): it changes place of
--   supply and the GST on the issued invoice [VERIFY - CA]; nothing tax-related is invented. The issued invoice is NOT touched (its
--   customer_snapshot keeps the address at issue time, C-62). The allowed shipment states are one function so adding made-to-order
--   states later ([TBD]) is a one-line change.
--   Writes: oms.order.ship_to (same shape as place_order), address_changed_at, version + 1; audit.audit_log row (ids and city / state /
--   pincode only, no street or phone); outbox 'order.address_changed' (ids only, no PII).
--   Lock order: the order row first, exactly as api.cancel_my_order (0042), so a cancel and a change serialise. A second call after
--   success is `already_changed`; a call with the address already on the order is `same_address` (nothing consumed).
--
-- INVOICES. Reads tax.invoice (INV / BOS / SIM only; FEE invoices are addressed to sellers) with lines. Issuer name = the
--   seller_legal_name snapshot of the order item, issuer tax id = tax.invoice.issuer_id (GSTIN | enrolment no.). tax_mode stays
--   'placeholder_no_gst': every tax amount is the 0 placeholder of C-25 / C-27.
--
-- Error codes (SQLSTATE P0001, message = code): not_authenticated, invalid_input, not_found, invalid_state, refund_in_progress,
--   already_changed, same_address, state_change_not_allowed.
set lock_timeout = '5s';

alter table oms."order" add column address_changed_at timestamptz;

-- ===== the allowed shipment states, one place =====
create function oms.address_change_states() returns text[]
language sql immutable parallel safe set search_path = '' as
$$ select array['confirmed', 'seller_accepted']::text[] $$;
-- [TBD - client] made-to-order states (in_production, ready) are NOT included: the spec does not say, and made-to-order timing is [TBD].
alter function oms.address_change_states() owner to r_oms;   -- every oms function is owned by the module role (001 test)
revoke all on function oms.address_change_states() from public, anon, authenticated, service_role;

-- ===== api.get_my_order_timeline =====
create function api.get_my_order_timeline(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid      uuid := (select auth.uid());
  v_o        oms."order"%rowtype;
  v_ships    jsonb;
  v_can      boolean;
  v_refunded timestamptz;
  v_open     boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_order_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into v_o from oms."order" o where o.id = p_order_id and o.customer_id = v_uid;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  with sh as (
    select s.id, s.created_at, s.status, s.delivery_mode, sl.display_name
      from oms.shipment s
      left join parties.seller sl on sl.id = s.seller_id
     where s.order_id = v_o.id
  ),
  ev as (
    select e.shipment_id, e.to_status, min(e.occurred_at) as at
      from oms.shipment_event e
     where e.shipment_id in (select id from sh)
       and e.occurred_at >= v_o.placed_at - interval '1 minute'
     group by e.shipment_id, e.to_status
  ),
  -- which shipment_event.to_status values count for each step (the `placed` step has no event: it is the order row)
  -- (the last column: true = every mode, false = PICKUP only, null = every mode except PICKUP)
  k(ord, key, sts, pick) as (values
    (1, 'placed',           array[]::text[], true),
    (2, 'confirmed',        array['confirmed'], true),
    (3, 'seller_accepted',  array['seller_accepted'], true),
    (4, 'packed',           array['packed'], true),
    (5, 'ready_for_pickup', array['ready_for_pickup'], false),
    (5, 'shipped',          array['partner_booked', 'ready_to_ship', 'picked_up', 'in_transit'], null),
    (6, 'out_for_delivery', array['out_for_delivery'], null),
    (7, 'delivered',        array['delivered', 'picked_up_by_customer'], true)
  ),
  st as (
    select sh.id as shipment_id, k.ord, k.key,
           case when k.ord = 1 then v_o.placed_at
                else (select min(ev.at) from ev where ev.shipment_id = sh.id and ev.to_status = any (k.sts)) end as at
      from sh join k on k.pick is true or (k.pick is false) = (sh.delivery_mode = 'PICKUP')
  ),
  term as (
    select sh.id as shipment_id, (select ev.at from ev where ev.shipment_id = sh.id and ev.to_status = 'cancelled') as at
      from sh
  ),
  cur as (
    select st.shipment_id, min(st.ord) filter (where st.at is null) as cur_ord
      from st group by st.shipment_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', sh.id, 'seller_name', sh.display_name, 'status', sh.status, 'delivery_mode', sh.delivery_mode,
           'terminal', case when term.at is not null then 'cancelled' end, 'terminal_at', term.at,
           'steps', (select jsonb_agg(jsonb_build_object(
                       'key', st.key, 'at', st.at,
                       'state', case when st.at is not null then 'done'
                                     when term.at is null and st.ord = cur.cur_ord then 'current'
                                     else 'pending' end)
                     order by st.ord)
                       from st where st.shipment_id = sh.id))
         order by sh.created_at, sh.id), '[]'::jsonb)
    into v_ships
    from sh
    join term on term.shipment_id = sh.id
    join cur on cur.shipment_id = sh.id;

  select max(r.processed_at) filter (where r.status = 'processed'),
         coalesce(bool_or(r.status in ('initiated', 'pending')), false)
    into v_refunded, v_open
    from payments.refund r
    join payments.payment_intent pi on pi.id = r.intent_id
   where pi.order_id = v_o.id;

  v_can := v_o.status = 'confirmed' and v_o.address_changed_at is null and not v_open
    and exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status <> 'cancelled')
    and not exists (select 1 from oms.shipment s
                     where s.order_id = v_o.id and s.status <> 'cancelled' and not (s.status = any (oms.address_change_states())));

  return jsonb_build_object(
    'order_id', v_o.id, 'order_status', v_o.status, 'placed_at', v_o.placed_at,
    'shipments', v_ships, 'refunded_at', v_refunded, 'refund_open', v_open,
    'can_change_address', v_can, 'address_changed_at', v_o.address_changed_at, 'place_of_supply_state', v_o.place_of_supply_state,
    'ship_to', jsonb_build_object('name', v_o.ship_to ->> 'name', 'line1', v_o.ship_to ->> 'line1', 'line2', v_o.ship_to ->> 'line2',
                                  'landmark', v_o.ship_to ->> 'landmark', 'city', v_o.ship_to ->> 'city',
                                  'state_code', v_o.ship_to ->> 'state_code', 'pincode', v_o.ship_to ->> 'pincode',
                                  'address_id', v_o.ship_to ->> 'address_id'));
end $$;

-- ===== api.change_my_order_address =====
create function api.change_my_order_address(p_order_id uuid, p_address_id uuid) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid  uuid := (select auth.uid());
  v_o    oms."order"%rowtype;
  v_a    parties.customer_address%rowtype;
  v_new  jsonb;
  v_ids  jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_order_id is null or p_address_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  -- own order only; the row stays locked until commit (same first lock as api.cancel_my_order): two taps serialise here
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

  -- shipments in a fixed order, locked; every live one must still be before dispatch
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

-- ===== api.get_my_order_invoices =====
create function api.get_my_order_invoices(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_o   oms."order"%rowtype;
  v_inv jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_order_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into v_o from oms."order" o where o.id = p_order_id and o.customer_id = v_uid;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'number', v.number, 'doc_type', v.doc_type, 'status', v.status, 'fy', v.fy, 'issued_at', v.issued_at,
           'seller_legal_name', (select min(oi.seller_legal_name) from tax.invoice_line l
                                   join oms.order_item oi on oi.id = l.order_item_id where l.invoice_id = v.id),
           'seller_tax_id', v.issuer_id, 'place_of_supply_state', v.place_of_supply_state,
           'bill_to', v.customer_snapshot,
           'taxable_paise', v.taxable_paise, 'cgst_paise', v.cgst_paise, 'sgst_paise', v.sgst_paise, 'igst_paise', v.igst_paise,
           'round_off_paise', v.round_off_paise, 'total_paise', v.total_paise,
           'lines', (select coalesce(jsonb_agg(jsonb_build_object(
                       'description', l.description, 'hsn', l.hsn, 'qty', l.qty, 'taxable_paise', l.taxable_paise,
                       'gst_rate_bps', l.gst_rate_bps, 'cgst_paise', l.cgst_paise, 'sgst_paise', l.sgst_paise,
                       'igst_paise', l.igst_paise) order by l.id), '[]'::jsonb)
                       from tax.invoice_line l where l.invoice_id = v.id))
         order by v.issued_at, v.number), '[]'::jsonb)
    into v_inv
    from tax.invoice v
   where v.order_id = v_o.id and v.doc_type in ('INV', 'BOS', 'SIM');

  return jsonb_build_object('order_id', v_o.id, 'order_no', v_o.order_no, 'payment_method', v_o.payment_method,
                            'placed_at', v_o.placed_at, 'tax_mode', 'placeholder_no_gst', 'invoices', v_inv);
end $$;

revoke all on function api.get_my_order_timeline(uuid)            from public, anon, authenticated, service_role;
revoke all on function api.change_my_order_address(uuid, uuid)    from public, anon, authenticated, service_role;
revoke all on function api.get_my_order_invoices(uuid)            from public, anon, authenticated, service_role;
grant execute on function api.get_my_order_timeline(uuid)         to authenticated;
grant execute on function api.change_my_order_address(uuid, uuid) to authenticated;
grant execute on function api.get_my_order_invoices(uuid)         to authenticated;
