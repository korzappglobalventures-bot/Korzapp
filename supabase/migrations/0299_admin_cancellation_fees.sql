-- 0299_admin_cancellation_fees (DBSCHEMA C-299; repeat-cancellation fee, admin list and summary; plan docs/CANCELLATION-FEE-PLAN.md)
-- api.admin_cancellation_fees(status, limit, after): read only list of oms.cancellation_fee rows, newest first (keyset on created_at, id), plus a summary over ALL rows
-- (count and money per status, and the age of the oldest owed row). Gate: orders.view (AAL2 through has_permission), the same key as the admin order sheet.
-- A row carries the order number it was charged on, the shop, the order that carries it (applied / collected) and no personal data: no customer id, name or phone.
-- Needs 0297. Error codes reused: not_authenticated, forbidden, invalid_input. NOT BUILT: forgive or write-off, export, a filter by shop or date.
set lock_timeout = '5s';

create function api.admin_cancellation_fees(p_status text default null, p_limit int default 25, p_after jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit    int := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_at       timestamptz;
  v_rid      uuid;
  v_items    jsonb;
  v_has_more boolean;
  v_sum      jsonb;
begin
  if not (select api.has_permission('orders.view')) then
    if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_status is not null and p_status not in ('owed', 'applied', 'collected', 'waived') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_after is not null and p_after <> 'null'::jsonb then
    begin v_at := (p_after ->> 'created_at')::timestamptz; v_rid := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
  end if;

  select jsonb_build_object(
           'owed',      jsonb_build_object('count', count(*) filter (where status = 'owed'),      'paise', coalesce(sum(amount_paise) filter (where status = 'owed'), 0)::bigint),
           'applied',   jsonb_build_object('count', count(*) filter (where status = 'applied'),   'paise', coalesce(sum(amount_paise) filter (where status = 'applied'), 0)::bigint),
           'collected', jsonb_build_object('count', count(*) filter (where status = 'collected'), 'paise', coalesce(sum(amount_paise) filter (where status = 'collected'), 0)::bigint),
           'waived',    jsonb_build_object('count', count(*) filter (where status = 'waived'),    'paise', coalesce(sum(amount_paise) filter (where status = 'waived'), 0)::bigint),
           'oldest_owed_at', min(created_at) filter (where status = 'owed'))
    into v_sum from oms.cancellation_fee;

  with page as (
    select f.id, f.order_id, o.order_no, s.display_name as seller_name, f.amount_paise, f.status, f.created_at, f.applied_at,
           co.id as carried_by_order_id, co.order_no as carried_by_order_no,
           row_number() over (order by f.created_at desc, f.id desc) as rn
      from oms.cancellation_fee f
      join oms."order" o on o.id = f.order_id
      join oms.shipment sh on sh.id = f.shipment_id
      left join parties.seller s on s.id = sh.seller_id
      left join oms.shipment ash on ash.id = f.applied_shipment_id
      left join oms."order" co on co.id = ash.order_id
     where (p_status is null or f.status = p_status)
       and (v_rid is null or (f.created_at, f.id) < (v_at, v_rid))
  )
  select
    (select coalesce(jsonb_agg(jsonb_build_object(
         'id', g.id, 'order_id', g.order_id, 'order_no', g.order_no, 'seller_name', g.seller_name, 'amount_paise', g.amount_paise,
         'status', g.status, 'created_at', g.created_at, 'applied_at', g.applied_at,
         'carried_by_order_id', g.carried_by_order_id, 'carried_by_order_no', g.carried_by_order_no) order by g.rn), '[]'::jsonb)
       from page g where g.rn <= v_limit),
    (select count(*) > v_limit from page where rn <= v_limit + 1)
    into v_items, v_has_more;

  return jsonb_build_object('summary', v_sum, 'items', v_items, 'has_more', coalesce(v_has_more, false));
end $$;
revoke all on function api.admin_cancellation_fees(text, int, jsonb) from public, anon, service_role;
grant execute on function api.admin_cancellation_fees(text, int, jsonb) to authenticated;
