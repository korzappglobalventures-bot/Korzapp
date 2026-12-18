-- 0208_admin_orders_seller_filter
-- Source: the admin Orders list could not be narrowed to one shop and did not say which shop an order belongs to.
-- docs/DBSCHEMA.md 29.1 C-208. Replaces api.admin_orders from its latest text (0036; nothing replaced it since).
--
-- WHAT THIS CHANGES
--   1. api.admin_orders gets a fourth argument p_seller_id uuid default null. With a value, only orders that have at least one
--      shipment of that seller are counted and listed (total, paging and order are the same rules as before). An unknown id gives an
--      empty page, not an error. The old three-argument call still works through the default.
--   2. Each item gains seller_name: the shop's display name when the order has exactly one seller, null when it has several.
--      A shop name is business data (already public on the shop page), not customer personal data.
--   3. api.admin_order_seller_options() is new: the shops that have at least one shipment, for the filter's dropdown
--      (seller_id, display_name; by name; at most 500). Same gate as the list: orders.view at AAL2 through api.has_permission.
-- No table, index or policy changes: oms.shipment already has shipment_seller_idx and shipment_order_idx.
set lock_timeout = '5s';

drop function api.admin_orders(int, int, text);

create function api.admin_orders(p_limit int default 20, p_offset int default 0, p_status text default null,
                                 p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_limit int;
  v_total bigint;
  v_items jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if not (select api.has_permission('orders.view')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_limit is null or p_limit < 1 or p_offset is null or p_offset < 0
     or (p_status is not null and length(btrim(p_status)) = 0) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, 50);

  select count(*) into v_total
    from oms."order" o
   where (p_status is null or o.status = p_status)
     and (p_seller_id is null
          or exists (select 1 from oms.shipment s where s.order_id = o.id and s.seller_id = p_seller_id));

  select coalesce(jsonb_agg(jsonb_build_object(
           'order_id', p.id, 'order_no', p.order_no, 'status', p.status, 'payment_method', p.payment_method,
           'grand_total_paise', p.grand_total_paise, 'placed_at', p.placed_at,
           'shipment_count', c.shipments, 'seller_count', c.sellers, 'seller_name', c.seller_name)
         order by p.placed_at desc, p.id desc), '[]'::jsonb)
    into v_items
    from (select o.id, o.order_no, o.status, o.payment_method, o.grand_total_paise, o.placed_at
            from oms."order" o
           where (p_status is null or o.status = p_status)
             and (p_seller_id is null
                  or exists (select 1 from oms.shipment s where s.order_id = o.id and s.seller_id = p_seller_id))
           order by o.placed_at desc, o.id desc
           limit v_limit offset p_offset) p
    left join lateral (
      select count(*)::int as shipments,
             count(distinct s.seller_id)::int as sellers,
             case when count(distinct s.seller_id) = 1 then min(se.display_name) end as seller_name
        from oms.shipment s
        join parties.seller se on se.id = s.seller_id
       where s.order_id = p.id) c on true;

  return jsonb_build_object('total', v_total, 'limit', v_limit, 'offset', p_offset, 'items', v_items);
end $$;

create function api.admin_order_seller_options() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if not (select api.has_permission('orders.view')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('seller_id', x.id, 'display_name', x.display_name) order by x.display_name, x.id)
      from (select se.id, se.display_name
              from parties.seller se
             where exists (select 1 from oms.shipment s where s.seller_id = se.id)
             order by se.display_name, se.id
             limit 500) x), '[]'::jsonb);
end $$;

revoke all on function api.admin_orders(int, int, text, uuid) from public, anon, authenticated, service_role;
grant execute on function api.admin_orders(int, int, text, uuid) to authenticated;
revoke all on function api.admin_order_seller_options() from public, anon, authenticated, service_role;
grant execute on function api.admin_order_seller_options() to authenticated;
