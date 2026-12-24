-- 0232 seller performance read (DBSCHEMA C-235, wave 3 lane 3B item 3).
-- api.seller_performance(p_window_days, p_seller_id): counts over the caller's OWN shop for the last 7, 30 or 90 IST days (today included):
--   orders        shipments created in the window that left pending_payment / payment_failed (a shipment is the shop's order)
--   delivered     of those, delivered (delivered, picked_up_by_customer, settlement_eligible)
--   cancelled     of those, cancelled or capacity_rejected
--   returns       return requests of this shop created in the window
--   on_time       ONLY where a source exists: shipments delivered in the window that carry a promise_at; null counts and available = false when none does.
--                 oms.shipment.promise_at is not filled by any code today, so on a fresh system this says "not available". No target, no grade, no ranking.
--   reviews       published reviews created in the window: count and the average rounded to one decimal, as the cards round (round(sum / count, 1)); null average with no review
-- Same gate as earnings: not for a person who is only a delivery agent (parties.seller_ids_full), a multi-seller caller must name the shop
-- (seller_selection_required). Read only, stable. Invented targets, badges or "seller levels" are NOT built (they would be business rules).
set lock_timeout = '5s';

create function api.seller_performance(p_window_days int default 30, p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_ids uuid[]; v_id uuid; v_today date := parties.ist_date(now());
  v_from timestamptz; v_to timestamptz; v_orders int; v_delivered int; v_cancelled int; v_returns int; v_ot_n int; v_ot_ok int;
  v_rv_n int; v_rv_sum bigint;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_window_days is null or p_window_days not in (7, 30, 90) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  if cardinality(v_ids) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_seller_id is null then
    if cardinality(v_ids) > 1 then raise exception 'seller_selection_required' using errcode = 'P0001', detail = array_to_string(v_ids, ','); end if;
    v_id := v_ids[1];
  elsif not (p_seller_id = any (v_ids)) then
    raise exception 'invalid_input' using errcode = 'P0001';
  else
    v_id := p_seller_id;
  end if;

  v_from := ((v_today - (p_window_days - 1))::timestamp) at time zone 'Asia/Kolkata';
  v_to   := ((v_today + 1)::timestamp) at time zone 'Asia/Kolkata';

  select count(*) filter (where s.status not in ('pending_payment', 'payment_failed')),
         count(*) filter (where s.status in ('delivered', 'picked_up_by_customer', 'settlement_eligible')),
         count(*) filter (where s.status in ('cancelled', 'capacity_rejected'))
    into v_orders, v_delivered, v_cancelled
    from oms.shipment s where s.seller_id = v_id and s.created_at >= v_from and s.created_at < v_to;
  select count(*) into v_returns from returns.return_request r where r.seller_id = v_id and r.created_at >= v_from and r.created_at < v_to;
  select count(*), count(*) filter (where s.delivered_at <= s.promise_at) into v_ot_n, v_ot_ok
    from oms.shipment s
   where s.seller_id = v_id and s.delivered_at >= v_from and s.delivered_at < v_to and s.promise_at is not null;
  select count(*), coalesce(sum(r.rating), 0) into v_rv_n, v_rv_sum
    from reviews.review r where r.seller_id = v_id and r.status = 'published' and r.created_at >= v_from and r.created_at < v_to;

  return jsonb_build_object(
    'window_days', p_window_days, 'from_day', v_today - (p_window_days - 1), 'to_day', v_today,
    'orders', v_orders, 'delivered', v_delivered, 'cancelled', v_cancelled, 'returns', v_returns,
    'on_time', jsonb_build_object('available', v_ot_n > 0, 'delivered_with_promise', v_ot_n, 'on_time', case when v_ot_n > 0 then v_ot_ok end),
    'reviews', jsonb_build_object('count', v_rv_n, 'average', case when v_rv_n > 0 then round(v_rv_sum::numeric / v_rv_n, 1) end));
end $$;

revoke all on function api.seller_performance(int, uuid) from public, anon, authenticated, service_role;
grant execute on function api.seller_performance(int, uuid) to authenticated;
