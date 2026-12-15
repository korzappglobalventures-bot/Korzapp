-- 0125_admin_reports
-- Source: docs/03-PRD.md section 4.3 "Reports and analytics" (one metric definition per KPI; delivery metrics split by mode),
-- docs/DBSCHEMA.md section 29.1 C-129 (this entry, with every KPI definition).
-- Depends on 0004 (api.has_permission, AAL2 rule), 0011 (oms.order, shipment, shipment_event, cancellation), 0006 (parties.seller),
-- 0007 (catalog.product), 0071 (logistics.delivery_code), 0066 / 0076 / 0099 (support.grievance, ticket, sla_breach),
-- 0048 (search.query_log), 0127 (parties.customer_profile).
--
-- Three READ-ONLY RPCs for the admin /reports screen. Counts, sums and medians only: no id, phone, address or free text is ever returned
-- (cancellation.reason_text, ticket.subject and query_log.query are never read). No audit row: nothing personal is exposed.
--   api.admin_report_orders(p_window)   orders placed, COD / prepaid, item value, delivered by mode, failures, cancellations
--   api.admin_report_supply(p_window)   sellers by tax segment, active sellers, live products, listing queue, new customers
--   api.admin_report_service(p_window)  tickets, grievances, recorded SLA breaches, searches
-- Gate: NEW key reports.view (super_admin and ops_admin, AAL2 through has_permission; not on the admin entry gate list).
--
-- Windows (p_window is an enum, so the length is bounded: at most 366 days). All edges are IST (Asia/Kolkata), from 00:00 of the first day to now():
--   last_7d       today and the 6 days before it          series per day
--   last_30d      today and the 29 days before it         series per day
--   current_fy    1 April (IST) of the Indian financial year that holds today, to now()    series per month
-- The 1 April start is the statutory financial year (DBSCHEMA section 3), not a business value, so it is not a config row.
--
-- KPI definitions (one per KPI):
--   orders_placed      oms.order rows with placed_at in the window that reached 'confirmed' at least once (a shipment_event with to_status
--                      'confirmed'). A later cancellation does not remove an order. Unpaid or failed prepaid attempts are not orders.
--   orders_cod/prepaid the same orders split by oms.order.payment_method.
--   item_value_paise   sum(items_total_paise - discount_paise) of those orders. NOT GMV: no delivery fee, COD fee or tax, and no GMV rule is applied ([VERIFY - CA]).
--   delivered_by_mode  shipments with delivered_at in the window, per delivery_mode; median_hours = median of (delivered_at - shipment.created_at).
--                      Only modes that have a row are listed (HYPERLOCAL and COURIER are not built).
--   failed_by_mode     shipment_event rows with to_status 'delivery_failed' and occurred_at in the window, per mode (a failed ATTEMPT; a retry that fails again counts again).
--   codes_locked_now   logistics.delivery_code rows with locked_until > now(). A snapshot, NOT windowed: the table keeps no history.
--   shipments_confirmed / shipments_cancelled / cancellation_rate_pct
--                      shipments created in the window that reached 'confirmed' at least once; of those, the ones whose status is now 'cancelled';
--                      the rate is the second over the first, null when the first is 0. cancelled_by counts them by oms.cancellation.cancelled_by.
--   sellers_by_segment parties.seller with status 'approved', by tax_segment (A regular GST, B composition, C unregistered): a TAX segment, not a performance tier.
--   active_sellers     distinct sellers with a shipment created in the window that reached 'confirmed'.
--   live_products      catalog.product with status 'published' whose seller is 'approved' (the rule of the 0114 funnel).
--   listings_in_review / listings_rejected   catalog.product rows now in those statuses (snapshot, not windowed).
--   new_customers      parties.customer_profile created in the window (a customer is a user with a customer profile, as in 0127).
--   tickets_opened / tickets_open_now / grievances_received / grievances_open_now
--                      support.ticket.created_at and support.grievance.received_at in the window; "now" = status not resolved / closed / rejected.
--   breaches           support.sla_breach rows of subject grievance with detected_at in the window: ack_overdue (kind acknowledge), resolve_overdue (kind resolve).
--   searches / searches_zero_result / zero_result_pct
--                      search.query_log rows with at in the window and result_count not null; the ones with result_count = 0; the rate, null when there are no searches.
--                      query_log is kept 90 days, so a long window can be cut short: searches_log_from says where the data really starts.
-- No target or threshold exists anywhere: the screen shows the raw number.
--
-- Cost: plain aggregates over the window, no per-row function calls; no index is added (measured, see C-129).
-- Error codes (SQLSTATE P0001): not_authenticated, forbidden, invalid_input.
set lock_timeout = '5s';

-- ===== permission (draft mapping like 0111; the owner reviews the role matrix) =====
insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-000000000005', 'reports.view'),
  ('00000000-0000-7000-9000-000000000006', 'reports.view')
on conflict do nothing;

-- ===== helpers (no client grant) =====
create function platform.report_window(p_window text)
returns table (from_ts timestamptz, to_ts timestamptz, start_day date, end_day date, bucket text, fy text)
language plpgsql stable set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_start date;
  v_y int;
begin
  if p_window is null or p_window not in ('last_7d', 'last_30d', 'current_fy') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_y := extract(year from v_today)::int;
  if p_window = 'last_7d' then
    v_start := v_today - 6;
  elsif p_window = 'last_30d' then
    v_start := v_today - 29;
  else
    v_start := make_date(case when extract(month from v_today) >= 4 then v_y else v_y - 1 end, 4, 1);
  end if;
  return query select (v_start::timestamp at time zone 'Asia/Kolkata'), now(), v_start, v_today,
                      case when p_window = 'current_fy' then 'month' else 'day' end,
                      case when p_window = 'current_fy'
                           then extract(year from v_start)::int::text || '-' || lpad(((extract(year from v_start)::int + 1) % 100)::text, 2, '0') end;
end $$;

create function platform.report_bucket(p_ts timestamptz, p_bucket text) returns date
language sql stable set search_path = '' as $$
  select case when p_bucket = 'month' then date_trunc('month', p_ts at time zone 'Asia/Kolkata')::date
              else (p_ts at time zone 'Asia/Kolkata')::date end
$$;

create function platform.report_periods(p_start date, p_end date, p_bucket text) returns setof date
language sql stable set search_path = '' as $$
  select g::date
    from generate_series(case when p_bucket = 'month' then date_trunc('month', p_start)::date else p_start end, p_end,
                         case when p_bucket = 'month' then interval '1 month' else interval '1 day' end) g
$$;

revoke all on function platform.report_window(text), platform.report_bucket(timestamptz, text), platform.report_periods(date, date, text)
  from public, anon, authenticated, service_role;

-- ===== api.admin_report_orders =====
create function api.admin_report_orders(p_window text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  w record;
  v_series jsonb; v_delivered jsonb; v_failed jsonb; v_cancelled_by jsonb;
  v_placed int; v_cod int; v_prepaid int; v_value bigint; v_conf int; v_canc int;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('reports.view')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  select * into w from platform.report_window(p_window);

  with o as (
    select oo.payment_method, (oo.items_total_paise - oo.discount_paise) as v, platform.report_bucket(oo.placed_at, w.bucket) as b
      from oms."order" oo
     where oo.placed_at >= w.from_ts and oo.placed_at <= w.to_ts
       and exists (select 1 from oms.shipment s join oms.shipment_event e on e.shipment_id = s.id and e.to_status = 'confirmed'
                    where s.order_id = oo.id)),
  tot as (
    select count(*)::int as n, (count(*) filter (where payment_method = 'cod'))::int as cod,
           (count(*) filter (where payment_method = 'prepaid'))::int as pre, coalesce(sum(v), 0)::bigint as val from o),
  ser as (
    select coalesce(jsonb_agg(jsonb_build_object('period', p, 'orders', coalesce(x.n, 0)) order by p), '[]'::jsonb) as j
      from platform.report_periods(w.start_day, w.end_day, w.bucket) p
      left join (select b, count(*)::int as n from o group by b) x on x.b = p)
  select tot.n, tot.cod, tot.pre, tot.val, ser.j into v_placed, v_cod, v_prepaid, v_value, v_series from tot, ser;

  select coalesce(jsonb_agg(jsonb_build_object('mode', t.m, 'delivered', t.n, 'median_hours', t.h) order by t.m), '[]'::jsonb) into v_delivered
    from (select s.delivery_mode as m, count(*)::int as n,
                 round((percentile_cont(0.5) within group (order by extract(epoch from s.delivered_at - s.created_at) / 3600.0))::numeric, 1) as h
            from oms.shipment s where s.delivered_at >= w.from_ts and s.delivered_at <= w.to_ts group by s.delivery_mode) t;

  select coalesce(jsonb_agg(jsonb_build_object('mode', t.m, 'failed', t.n) order by t.m), '[]'::jsonb) into v_failed
    from (select s.delivery_mode as m, count(*)::int as n
            from oms.shipment_event e join oms.shipment s on s.id = e.shipment_id
           where e.to_status = 'delivery_failed' and e.occurred_at >= w.from_ts and e.occurred_at <= w.to_ts group by s.delivery_mode) t;

  with r as (
    select s.id, s.status from oms.shipment s
     where s.created_at >= w.from_ts and s.created_at <= w.to_ts
       and exists (select 1 from oms.shipment_event e where e.shipment_id = s.id and e.to_status = 'confirmed'))
  select (select count(*)::int from r), (select (count(*) filter (where status = 'cancelled'))::int from r),
         (select jsonb_build_object(
            'customer', count(*) filter (where c.cancelled_by = 'customer'), 'seller', count(*) filter (where c.cancelled_by = 'seller'),
            'system', count(*) filter (where c.cancelled_by = 'system'), 'admin', count(*) filter (where c.cancelled_by = 'admin'))
            from r join oms.cancellation c on c.shipment_id = r.id where r.status = 'cancelled')
    into v_conf, v_canc, v_cancelled_by;

  return jsonb_build_object(
    'window', p_window, 'from', w.start_day, 'to', w.end_day, 'bucket', w.bucket, 'fy', w.fy, 'as_of', now(),
    'orders_placed', v_placed, 'orders_cod', v_cod, 'orders_prepaid', v_prepaid, 'item_value_paise', v_value,
    'series', v_series,
    'delivered_by_mode', v_delivered, 'failed_by_mode', v_failed,
    'codes_locked_now', (select count(*)::int from logistics.delivery_code d where d.locked_until > now()),
    'shipments_confirmed', v_conf, 'shipments_cancelled', v_canc,
    'cancellation_rate_pct', case when v_conf > 0 then round(100.0 * v_canc / v_conf, 1) end,
    'cancelled_by', v_cancelled_by);
end $$;

-- ===== api.admin_report_supply =====
create function api.admin_report_supply(p_window text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  w record; v_new jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('reports.view')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  select * into w from platform.report_window(p_window);

  select coalesce(jsonb_agg(jsonb_build_object('period', p, 'customers', coalesce(x.n, 0)) order by p), '[]'::jsonb) into v_new
    from platform.report_periods(w.start_day, w.end_day, w.bucket) p
    left join (select platform.report_bucket(c.created_at, w.bucket) as b, count(*)::int as n
                 from parties.customer_profile c where c.created_at >= w.from_ts and c.created_at <= w.to_ts group by 1) x on x.b = p;

  return jsonb_build_object(
    'window', p_window, 'from', w.start_day, 'to', w.end_day, 'bucket', w.bucket, 'fy', w.fy, 'as_of', now(),
    'sellers_by_segment', jsonb_build_object(
      'A', (select count(*)::int from parties.seller s where s.status = 'approved' and s.tax_segment = 'A'),
      'B', (select count(*)::int from parties.seller s where s.status = 'approved' and s.tax_segment = 'B'),
      'C', (select count(*)::int from parties.seller s where s.status = 'approved' and s.tax_segment = 'C')),
    'active_sellers', (select count(distinct s.seller_id)::int from oms.shipment s
                        where s.created_at >= w.from_ts and s.created_at <= w.to_ts
                          and exists (select 1 from oms.shipment_event e where e.shipment_id = s.id and e.to_status = 'confirmed')),
    'live_products', (select count(*)::int from catalog.product p join parties.seller s on s.id = p.seller_id and s.status = 'approved'
                       where p.status = 'published'),
    'listings_in_review', (select count(*)::int from catalog.product p where p.status = 'in_review'),
    'listings_rejected', (select count(*)::int from catalog.product p where p.status = 'rejected'),
    'new_customers_total', (select coalesce(sum((e ->> 'customers')::int), 0)::int from jsonb_array_elements(v_new) e),
    'new_customers', v_new);
end $$;

-- ===== api.admin_report_service =====
create function api.admin_report_service(p_window text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  w record; v_s int; v_z int; v_from timestamptz;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('reports.view')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  select * into w from platform.report_window(p_window);

  select count(*)::int, (count(*) filter (where q.result_count = 0))::int, min(q.at)
    into v_s, v_z, v_from
    from search.query_log q where q.at >= w.from_ts and q.at <= w.to_ts and q.result_count is not null;

  return jsonb_build_object(
    'window', p_window, 'from', w.start_day, 'to', w.end_day, 'bucket', w.bucket, 'fy', w.fy, 'as_of', now(),
    'tickets_opened', (select count(*)::int from support.ticket t where t.created_at >= w.from_ts and t.created_at <= w.to_ts),
    'tickets_open_now', (select count(*)::int from support.ticket t where t.status not in ('resolved', 'closed')),
    'grievances_received', (select count(*)::int from support.grievance g where g.received_at >= w.from_ts and g.received_at <= w.to_ts),
    'grievances_open_now', (select count(*)::int from support.grievance g where g.status not in ('resolved', 'rejected')),
    'breaches', jsonb_build_object(
      'ack_overdue', (select count(*)::int from support.sla_breach b where b.subject_type = 'grievance' and b.kind = 'acknowledge'
                         and b.detected_at >= w.from_ts and b.detected_at <= w.to_ts),
      'resolve_overdue', (select count(*)::int from support.sla_breach b where b.subject_type = 'grievance' and b.kind = 'resolve'
                         and b.detected_at >= w.from_ts and b.detected_at <= w.to_ts)),
    'searches', v_s, 'searches_zero_result', v_z,
    'zero_result_pct', case when v_s > 0 then round(100.0 * v_z / v_s, 1) end,
    'searches_log_from', v_from);
end $$;

revoke all on function api.admin_report_orders(text), api.admin_report_supply(text), api.admin_report_service(text) from public, anon, service_role;
grant execute on function api.admin_report_orders(text), api.admin_report_supply(text), api.admin_report_service(text) to authenticated;
