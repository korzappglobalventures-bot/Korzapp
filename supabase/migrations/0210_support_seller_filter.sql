-- 0210_support_seller_filter
-- Source: the admin Support queue could not be narrowed to one shop and did not name the shop. docs/DBSCHEMA.md 29.1 C-210.
-- Replaces api.support_queue from its LATEST text (0076; no later migration replaces it).
--
-- WHAT "A SHOP'S TICKETS" MEANS
--   support.ticket.seller_id is set only when a SELLER raised the ticket (0076). A customer's ticket about an order has no seller_id, so
--   filtering on that column alone would miss it. A ticket belongs to a shop when it was raised by that shop (seller_id), OR it is about
--   a shipment of that shop, OR (no shipment named) it is about an order that has a shipment of that shop. A ticket about a two-shop
--   order therefore shows under both shops; a customer ticket with no order belongs to no shop.
-- WHAT THIS CHANGES
--   1. api.support_queue gets a last argument p_seller_id uuid default null (the old four-argument call still works). With a value only
--      tickets that belong to that shop are listed; the keyset paging and the priority-then-age order are unchanged. An unknown id
--      gives an empty page.
--   2. Each staff item gains seller_name: the raising shop for a seller ticket, else the one shop of the ticket's shipment or order,
--      else null (no order, or several shops). Business data, not customer data. support.ticket_item (shared with the requester's own
--      reads) is NOT changed, so customers and sellers see no new key.
--   3. api.support_seller_options() is new: the shops that have at least one ticket by the rule above (seller_id, display_name; by name;
--      at most 500), for the dropdown. Gated on tickets.manage at AAL2 through api.has_permission, like the queue.
-- No table, index or policy changes (the existing (seller_id, status) index on support.ticket and the shipment indexes serve the filter).
set lock_timeout = '5s';

drop function api.support_queue(text, text, int, jsonb);

create function api.support_queue(p_status text default null, p_scope text default 'all', p_limit int default 25, p_after jsonb default null,
                                p_seller_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_limit int; v_rank int; v_ts timestamptz; v_aid uuid; v_items jsonb; v_n int; v_next jsonb; v_more boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('tickets.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_status is not null and p_status not in ('open','pending_customer','pending_seller','pending_internal','resolved','closed') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'status'; end if;
  if p_scope is null or p_scope not in ('all','mine','unassigned') then raise exception 'invalid_input' using errcode = 'P0001', detail = 'scope'; end if;
  if p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin v_rank := (p_after ->> 'rank')::int; v_ts := (p_after ->> 'created_at')::timestamptz; v_aid := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
    if v_rank is null or v_ts is null or v_aid is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  with q as (
    select t.*, case t.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end as rnk
      from support.ticket t
     where ((p_status is null and t.status not in ('resolved','closed')) or t.status = p_status)
       and (p_seller_id is null or t.seller_id = p_seller_id
            or exists (select 1 from oms.shipment s
                        where s.seller_id = p_seller_id
                          and ((t.shipment_id is not null and s.id = t.shipment_id)
                               or (t.shipment_id is null and t.order_id is not null and s.order_id = t.order_id))))
       and (p_scope = 'all' or (p_scope = 'mine' and t.assigned_to = v_uid) or (p_scope = 'unassigned' and t.assigned_to is null))
  ), page as (
    select * from q where p_after is null or (rnk, created_at, id) > (v_rank, v_ts, v_aid)
     order by rnk, created_at, id limit v_limit + 1
  ), shown as (select id, rnk, created_at from page order by rnk, created_at, id limit v_limit)
  select coalesce(jsonb_agg(support.ticket_item(t, true) || jsonb_build_object('rank', s.rnk, 'seller_name',
           coalesce((select se.display_name from parties.seller se where se.id = t.seller_id),
                    (select case when count(distinct s2.seller_id) = 1 then min(se2.display_name) end
                       from oms.shipment s2 join parties.seller se2 on se2.id = s2.seller_id
                      where (t.shipment_id is not null and s2.id = t.shipment_id)
                         or (t.shipment_id is null and t.order_id is not null and s2.order_id = t.order_id)))) order by s.rnk, s.created_at, s.id), '[]'::jsonb),
         count(*), (select count(*) from page) > v_limit
    into v_items, v_n, v_more from shown s join support.ticket t on t.id = s.id;
  if v_more then
    v_next := jsonb_build_object('rank', (v_items -> (v_n - 1) ->> 'rank')::int, 'created_at', v_items -> (v_n - 1) ->> 'created_at', 'id', v_items -> (v_n - 1) ->> 'id');
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next);
end $$;

create function api.support_seller_options() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('tickets.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('seller_id', x.id, 'display_name', x.display_name) order by x.display_name, x.id)
      from (select se.id, se.display_name
              from parties.seller se
             where exists (select 1 from support.ticket t where t.seller_id = se.id)
                or exists (select 1 from support.ticket t join oms.shipment s
                                on (t.shipment_id is not null and s.id = t.shipment_id)
                                or (t.shipment_id is null and t.order_id is not null and s.order_id = t.order_id)
                            where s.seller_id = se.id)
             order by se.display_name, se.id
             limit 500) x), '[]'::jsonb);
end $$;

revoke all on function api.support_queue(text, text, int, jsonb, uuid) from public, anon;
grant execute on function api.support_queue(text, text, int, jsonb, uuid) to authenticated;
revoke all on function api.support_seller_options() from public, anon;
grant execute on function api.support_seller_options() to authenticated;
