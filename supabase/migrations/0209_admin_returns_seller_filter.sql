-- 0209_admin_returns_seller_filter
-- Source: the admin Returns queue could not be narrowed to one shop (each row already names its shop). docs/DBSCHEMA.md 29.1 C-209.
-- Replaces api.admin_returns_queue from its LATEST text (0189; 0195, 0198 and 0199 do not replace it).
--
-- WHAT THIS CHANGES
--   1. api.admin_returns_queue gets a last argument p_seller_id uuid default null. With a value, the rows, the per-group counts and the
--      overdue count all describe that shop only (so the tabs and the overdue pill agree with the list). An unknown id gives an empty
--      page and zero counts, not an error. Calls with the old six arguments still work through the default.
--   2. api.admin_return_seller_options() is new: the shops that have at least one return request (seller_id, display_name; by name;
--      at most 500), for the filter's dropdown. Same gate as the queue: returns.view at AAL2 through api.has_permission.
-- No table, index or policy changes (returns.return_request already has its seller_id column and the existing indexes serve it).
set lock_timeout = '5s';

drop function api.admin_returns_queue(text, text, int, timestamptz, uuid, boolean);

create function api.admin_returns_queue(p_group text default 'needs_answer', p_search text default null, p_limit int default 25,
                                        p_after_at timestamptz default null, p_after_id uuid default null, p_overdue boolean default false,
                                        p_seller_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_lim int := least(greatest(coalesce(p_limit, 25), 1), 100); v_q text := nullif(btrim(p_search), ''); v_rows jsonb; v_counts jsonb; v_overdue int; v_timer boolean := returns.cfg_int('returns.refund_sla_hours', 1, 720, null) is not null;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('returns.view')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_group is not null and p_group not in ('needs_answer', 'in_progress', 'rejected', 'closed', 'all') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if v_q is not null and char_length(v_q) > 40 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select coalesce(jsonb_object_agg(g, n), '{}'::jsonb) into v_counts
    from (select returns.status_group(r.status) g, count(*) n from returns.return_request r where (p_seller_id is null or r.seller_id = p_seller_id) group by 1) c;
  select count(*)::int into v_overdue from returns.return_request q2 where (p_seller_id is null or q2.seller_id = p_seller_id) and (v_timer and q2.refund_due_at is not null and now() >= q2.refund_due_at and not exists (select 1 from payments.refund f2 where f2.id = q2.refund_id and (f2.status = 'processed' or f2.awaiting_float_since is not null)));
  select coalesce(jsonb_agg(q.j order by q.created_at desc, q.id desc), '[]'::jsonb) into v_rows
    from (select r.id, r.created_at, jsonb_build_object(
                   'return_id', r.id, 'short_code', returns.short_code(r.id), 'status', r.status, 'group', returns.status_group(r.status),
                   'created_at', r.created_at, 'order_no', o.order_no,
                   'seller_name', (select sl.display_name from parties.seller sl where sl.id = r.seller_id),
                   'item_count', (select coalesce(sum(l.qty), 0) from returns.return_line l where l.return_id = r.id),
                   'has_fault', exists (select 1 from returns.return_line l where l.return_id = r.id and l.reason_kind = 'fault'),
                   'refund_overdue', (v_timer and r.refund_due_at is not null and now() >= r.refund_due_at and not exists (select 1 from payments.refund f2 where f2.id = r.refund_id and (f2.status = 'processed' or f2.awaiting_float_since is not null))),
                   'refund_due_at', r.refund_due_at,
                   'rejected_fault', r.status = 'pickup_rejected' and exists (select 1 from returns.return_line l where l.return_id = r.id and l.reason_kind = 'fault')) j
            from returns.return_request r join oms."order" o on o.id = r.order_id
           where (p_seller_id is null or r.seller_id = p_seller_id)
             and (coalesce(p_group, 'needs_answer') = 'all' or returns.status_group(r.status) = coalesce(p_group, 'needs_answer'))
             and (not coalesce(p_overdue, false) or (v_timer and r.refund_due_at is not null and now() >= r.refund_due_at and not exists (select 1 from payments.refund f2 where f2.id = r.refund_id and (f2.status = 'processed' or f2.awaiting_float_since is not null))))
             and (v_q is null or o.order_no ilike replace(replace(v_q, '%', ''), '_', '') || '%'
                              or returns.short_code(r.id) = upper(v_q))
             and (p_after_at is null or (r.created_at, r.id) < (p_after_at, coalesce(p_after_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
           order by r.created_at desc, r.id desc limit v_lim) q;
  return jsonb_build_object('items', v_rows, 'counts', v_counts, 'overdue_count', case when v_timer then v_overdue end,
    'next', case when jsonb_array_length(v_rows) = v_lim then jsonb_build_object('at', (v_rows -> (v_lim - 1)) -> 'created_at', 'id', (v_rows -> (v_lim - 1)) -> 'return_id') end);
end $$;

alter function api.admin_returns_queue(text, text, int, timestamptz, uuid, boolean, uuid) owner to postgres;

create function api.admin_return_seller_options() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('returns.view')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('seller_id', x.id, 'display_name', x.display_name) order by x.display_name, x.id)
      from (select se.id, se.display_name
              from parties.seller se
             where exists (select 1 from returns.return_request r where r.seller_id = se.id)
             order by se.display_name, se.id
             limit 500) x), '[]'::jsonb);
end $$;

revoke all on function api.admin_returns_queue(text, text, int, timestamptz, uuid, boolean, uuid) from public, anon, service_role;
grant execute on function api.admin_returns_queue(text, text, int, timestamptz, uuid, boolean, uuid) to authenticated;
revoke all on function api.admin_return_seller_options() from public, anon, authenticated, service_role;
grant execute on function api.admin_return_seller_options() to authenticated;
