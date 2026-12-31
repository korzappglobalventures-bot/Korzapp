-- 0294_cancel_after_accept_fee (DBSCHEMA C-294; client decision 2026-12-31; plan docs/CANCELLATION-FEE-PLAN.md, slice 1)
-- Client decision: a customer who has cancelled 2 orders in the last 30 days pays a fee on the next cancel AFTER the seller has accepted. The fee is the
-- delivery fee of the cancelled shipment, and it goes to the platform. A cancel before the seller accepts stays free (api.cancel_my_order, untouched).
--
-- SLICE 1 (this file): cash-on-delivery, ready-stock orders only.
--   * api.my_order_cancel_options(order): can the customer cancel now AFTER a seller accepted, and what would it cost (read only).
--   * api.cancel_my_order_after_accept(order, reason, accept_fee_paise): the cancel. The customer must accept exactly the fee shown (cancel_fee_not_accepted).
--     Allowed only when the order is confirmed, paid by COD, every live shipment is confirmed or seller_accepted, at least one is seller_accepted, no live item
--     is made to order (work may have started: [TBD, client]), and the shipments are not past acceptance. Stock is released, the pending COD ledger entry is
--     voided, shipments and the order are cancelled, the seller gets the existing order.cancelled event.
--   * oms.cancellation_fee: one row per shipment cancelled from seller_accepted with a fee, status 'owed'. NOTHING COLLECTS IT YET (slice 3: added to the
--     customer's next checkout). No ledger posting, no GST (a cancellation fee is [VERIFY - CA]), no privacy export or erasure hook yet.
--   * The count: distinct orders this customer cancelled (cancelled_by customer, any stage) in the last N days, not counting this order.
--     Config (approved rows, defaults are the client's decision): orders.cancel_fee_window_days (default 30), orders.cancel_fee_free_cancels (default 2).
--     The fee applies when that count is at least the free cancels.
-- NOT BUILT: prepaid orders (fee out of the refund, slice 2), made-to-order, seller_accepted shipments of HYPERLOCAL / COURIER already booked, the COD debt at
-- checkout, the customer-facing text outside the cancel form, seller and admin views of the fee.
-- Error codes added: cancel_fee_not_accepted. Reused: not_authenticated, invalid_input, not_found, invalid_state, refund_in_progress.
set lock_timeout = '5s';

create table oms.cancellation_fee (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null references oms."order"(id) on delete restrict,
  shipment_id  uuid not null unique references oms.shipment(id) on delete restrict,
  customer_id  uuid not null,
  amount_paise bigint not null check (amount_paise > 0),
  status       text not null default 'owed' check (status in ('owed', 'collected', 'waived')),
  created_at   timestamptz not null default now()
);
create index cancellation_fee_customer_idx on oms.cancellation_fee (customer_id, status);
create index cancellation_fee_order_idx on oms.cancellation_fee (order_id);
alter table oms.cancellation_fee enable row level security;            -- no policy and no grant: only definer functions read or write it
alter table oms.cancellation_fee owner to r_oms;
revoke all on oms.cancellation_fee from public, anon, authenticated, service_role;

-- the one rule: what would this customer pay if THIS order's accepted shipments were cancelled now (null = the cancel is not allowed)
create function parties.cancel_fee_quote(p_uid uuid, p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_o      oms."order"%rowtype;
  v_win    int := coalesce(logistics.config_int_opt('orders.cancel_fee_window_days', 1, 365), 30);
  v_free   int := coalesce(logistics.config_int_opt('orders.cancel_fee_free_cancels', 0, 100), 2);
  v_prior  int;
  v_acc    int;
  v_live   int;
  v_fee    bigint := 0;
begin
  select * into v_o from oms."order" o where o.id = p_order_id and o.customer_id = p_uid;
  if not found then return null; end if;
  if v_o.status <> 'confirmed' or v_o.payment_method <> 'cod' then return null; end if;
  select count(*) filter (where s.status = 'seller_accepted'), count(*)
    into v_acc, v_live
    from oms.shipment s where s.order_id = v_o.id and s.status <> 'cancelled';
  if v_acc = 0 or v_live = 0
     or exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status not in ('cancelled', 'confirmed', 'seller_accepted')) then
    return null;
  end if;
  if exists (select 1 from oms.shipment s join oms.shipment_item si on si.shipment_id = s.id join oms.order_item oi on oi.id = si.order_item_id
              where s.order_id = v_o.id and s.status <> 'cancelled' and oi.stock_type = 'made_to_order') then
    return null;
  end if;
  select count(distinct s.order_id)::int into v_prior
    from oms.cancellation c join oms.shipment s on s.id = c.shipment_id join oms."order" o on o.id = s.order_id
   where o.customer_id = p_uid and c.cancelled_by = 'customer' and o.id <> v_o.id and c.created_at >= now() - make_interval(days => v_win);
  if v_prior >= v_free then
    select coalesce(sum(s.delivery_fee_paise), 0)::bigint into v_fee
      from oms.shipment s where s.order_id = v_o.id and s.status = 'seller_accepted';
  end if;
  return jsonb_build_object('fee_paise', v_fee, 'prior_cancels', v_prior, 'free_cancels', v_free, 'window_days', v_win);
end $$;
alter function parties.cancel_fee_quote(uuid, uuid) owner to postgres;
revoke all on function parties.cancel_fee_quote(uuid, uuid) from public, anon, authenticated, service_role;

create function api.my_order_cancel_options(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_q   jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_order_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_q := parties.cancel_fee_quote(v_uid, p_order_id);
  if v_q is null then return jsonb_build_object('can_cancel_after_accept', false); end if;
  return jsonb_build_object('can_cancel_after_accept', true) || v_q;
end $$;
revoke all on function api.my_order_cancel_options(uuid) from public, anon, service_role;
grant execute on function api.my_order_cancel_options(uuid) to authenticated;

create function api.cancel_my_order_after_accept(p_order_id uuid, p_reason text default null, p_accept_fee_paise bigint default null) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_reason text := nullif(btrim(p_reason), '');
  v_o      oms."order"%rowtype;
  v_q      jsonb;
  v_fee    bigint;
  v_s      record;
  v_res    record;
  v_ids    jsonb := '[]'::jsonb;
  v_one    bigint;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_order_id is null or (p_reason is not null and length(v_reason) > 200) or (p_accept_fee_paise is not null and p_accept_fee_paise < 0) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select * into v_o from oms."order" o where o.id = p_order_id and o.customer_id = v_uid for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_o.status = 'cancelled' then
    if exists (select 1 from oms.cancellation c join oms.shipment s on s.id = c.shipment_id where s.order_id = v_o.id and c.cancelled_by = 'customer') then
      return jsonb_build_object('order_id', v_o.id, 'status', 'cancelled');           -- replay: nothing written
    end if;
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'order is already cancelled';
  end if;

  perform 1 from oms.shipment s where s.order_id = v_o.id order by s.id for update;
  v_q := parties.cancel_fee_quote(v_uid, v_o.id);
  if v_q is null then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'the order cannot be cancelled after the seller accepted';
  end if;
  v_fee := (v_q ->> 'fee_paise')::bigint;
  if v_fee > 0 and p_accept_fee_paise is distinct from v_fee then
    raise exception 'cancel_fee_not_accepted' using errcode = 'P0001';
  end if;

  perform 1 from inventory.reservation r where r.order_id = v_o.id order by r.sku_id, r.location_id, r.id for update;
  for v_res in select r.id from inventory.reservation r where r.order_id = v_o.id order by r.sku_id, r.location_id, r.id loop
    perform inventory.release(v_res.id);
  end loop;

  for v_s in
    select s.id, s.seller_id, s.status, s.delivery_fee_paise from oms.shipment s
     where s.order_id = v_o.id and s.status in ('confirmed', 'seller_accepted') order by s.id
  loop
    begin
      perform ledger.resolve_entry_by_key('cod_pending:' || v_s.id::text, 'voided', v_uid);
    exception when sqlstate 'P0001' then
      if sqlerrm not like 'not_found: key%' then raise; end if;
    end;
    update oms.shipment set status = 'cancelled', version = version + 1 where id = v_s.id;
    insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
    values (v_s.id, v_s.status, 'cancelled', v_uid, 'customer', v_reason, 'rpc', jsonb_build_object('seller_id', v_s.seller_id, 'after_accept', v_s.status = 'seller_accepted'));
    insert into oms.cancellation (id, shipment_id, cancelled_by, reason_code, reason_text, stock_released, refund_id, seller_penalty)
    values (gen_random_uuid(), v_s.id, 'customer', 'customer_cancelled', v_reason, true, null, false);
    v_one := case when v_s.status = 'seller_accepted' and (v_q ->> 'prior_cancels')::int >= (v_q ->> 'free_cancels')::int then v_s.delivery_fee_paise else 0 end;
    if v_one > 0 then
      insert into oms.cancellation_fee (order_id, shipment_id, customer_id, amount_paise) values (v_o.id, v_s.id, v_uid, v_one);
    end if;
    v_ids := v_ids || to_jsonb(v_s.id::text);
  end loop;

  update oms."order" set status = 'cancelled', version = version + 1 where id = v_o.id;
  update payments.payment_intent set status = 'expired', version = version + 1 where order_id = v_o.id and status in ('created', 'pending');

  perform platform.emit_outbox_event(
    'order', v_o.id::text, 'order.cancelled',
    jsonb_build_object('order_id', v_o.id, 'order_no', v_o.order_no, 'cancelled_by', 'customer', 'previous_status', v_o.status,
                       'payment_method', v_o.payment_method, 'shipment_ids', v_ids, 'stock_released', true, 'after_accept', true, 'fee_paise', v_fee),
    v_uid);
  return jsonb_build_object('order_id', v_o.id, 'status', 'cancelled', 'fee_paise', v_fee);
end $$;
revoke all on function api.cancel_my_order_after_accept(uuid, text, bigint) from public, anon, service_role;
grant execute on function api.cancel_my_order_after_accept(uuid, text, bigint) to authenticated;
