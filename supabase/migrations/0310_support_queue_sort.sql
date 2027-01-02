-- 0310_support_queue_sort
-- Source: QA report 2026-01 item 13 (admin Support tickets: the newest ticket should be easy to find, listed first).
-- Replaces api.support_queue from its LATEST text (0210). DBSCHEMA C-310.
--
-- WHAT THIS CHANGES
--   api.support_queue gets a last argument p_sort text default 'newest'.
--     'newest'   (new default): newest ticket first (created_at desc, id desc). Keyset cursor (created_at, id) going down.
--     'priority' (the old order): urgent, high, normal, low, then oldest first. Cursor (rank, created_at, id) going up.
--   Any other value is invalid_input (detail 'sort'). The cursor keys are unchanged (rank, created_at, id), so a cursor made by
--   either mode is read by the same code; a cursor is only valid with the sort it was made under (the admin app keeps the sort in
--   the query key, so a change of sort starts a new walk).
--   Nothing else changes: filters, seller_name, page size cap, gate (tickets.manage at AAL2).
-- The old five-argument function is dropped (its name and first five arguments are kept by the defaults of the new one).
-- A business note for the owner: 'newest' puts an old urgent ticket below newer normal ones. The priority badge is still shown
-- on every row and the admin page has a sort select to get the old order back.

set lock_timeout = '5s';

drop function api.support_queue(text, text, int, jsonb, uuid);

create function api.support_queue(p_status text default null, p_scope text default 'all', p_limit int default 25, p_after jsonb default null,
                                p_seller_id uuid default null, p_sort text default 'newest')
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
  if p_sort is null or p_sort not in ('newest','priority') then raise exception 'invalid_input' using errcode = 'P0001', detail = 'sort'; end if;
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
    select * from q
     where p_after is null
        or (p_sort = 'priority' and (rnk, created_at, id) > (v_rank, v_ts, v_aid))
        or (p_sort = 'newest' and (created_at, id) < (v_ts, v_aid))
     order by (case when p_sort = 'priority' then rnk else 0 end), (case when p_sort = 'priority' then created_at end),
              (case when p_sort = 'newest' then created_at end) desc nulls last, (case when p_sort = 'newest' then id end) desc nulls last, id
     limit v_limit + 1
  ), shown as (select id, rnk, created_at from page
                order by (case when p_sort = 'priority' then rnk else 0 end), (case when p_sort = 'priority' then created_at end),
                         (case when p_sort = 'newest' then created_at end) desc nulls last, (case when p_sort = 'newest' then id end) desc nulls last, id
                limit v_limit)
  select coalesce(jsonb_agg(support.ticket_item(t, true) || jsonb_build_object('rank', s.rnk, 'seller_name',
           coalesce((select se.display_name from parties.seller se where se.id = t.seller_id),
                    (select case when count(distinct s2.seller_id) = 1 then min(se2.display_name) end
                       from oms.shipment s2 join parties.seller se2 on se2.id = s2.seller_id
                      where (t.shipment_id is not null and s2.id = t.shipment_id)
                         or (t.shipment_id is null and t.order_id is not null and s2.order_id = t.order_id)))) order by (case when p_sort = 'priority' then s.rnk else 0 end), (case when p_sort = 'priority' then s.created_at end),
                  (case when p_sort = 'newest' then s.created_at end) desc nulls last, (case when p_sort = 'newest' then s.id end) desc nulls last, s.id), '[]'::jsonb),
         count(*), (select count(*) from page) > v_limit
    into v_items, v_n, v_more from shown s join support.ticket t on t.id = s.id;
  if v_more then
    v_next := jsonb_build_object('rank', (v_items -> (v_n - 1) ->> 'rank')::int, 'created_at', v_items -> (v_n - 1) ->> 'created_at', 'id', v_items -> (v_n - 1) ->> 'id');
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next);
end $$;

revoke all on function api.support_queue(text, text, int, jsonb, uuid, text) from public, anon;
grant execute on function api.support_queue(text, text, int, jsonb, uuid, text) to authenticated;
