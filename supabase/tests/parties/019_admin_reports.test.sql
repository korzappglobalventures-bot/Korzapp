-- pgTAP: api.admin_report_orders / admin_report_supply / admin_report_service (migration 0125, DBSCHEMA C-129).
-- Real callers: `authenticated` plus request.jwt.claims. Ids are hex uuids prefixed b7125000. A dev database holds other data, so every
-- count is checked as a DELTA against a reading taken before the fixtures exist.
--   customers 301..303 (303 created just before the 7-day window), seller owners 311..313, staff 321 super_admin, 322 ops_admin, 323 support_agent
--   sellers: a1 approved B, a2 approved C, a3 applied B.   products: p1 published (a1), p2 published (a3, draft seller), p3 in_review, p4 rejected
--   orders / shipments (same number 1..8):
--     1 COD 10000 - 1000 discount, a1 SELF delivered 4 h after creation, one failed attempt
--     2 prepaid 20000, a1 PICKUP delivered, code locked in the future
--     3 COD 5000, a2 SELF delivered, code lock already over
--     4 COD 7000 placed ONE MINUTE BEFORE the 7-day window (in 30 days only)
--     5 prepaid 3000 placed EXACTLY at the start of the 7-day window (in)
--     6 prepaid 4000 pending_payment, never confirmed (not an order)
--     7 COD 6000 cancelled by the customer, 8 COD 2000 cancelled by the seller
begin;
set local search_path to extensions, public;
select no_plan();

-- A. structure and privileges
select has_function('api'::name, f::name, array['text'], 'api.' || f || ' exists')
  from unnest(array['admin_report_orders', 'admin_report_supply', 'admin_report_service']) f;
select ok(p.prosecdef and p.provolatile = 's' and coalesce(p.proconfig @> array['search_path=""'], false), p.proname || ' is STABLE SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('admin_report_orders', 'admin_report_supply', 'admin_report_service');
select is(has_function_privilege(r.rname, 'api.' || f || '(text)', 'EXECUTE'), r.expected, f || ': ' || r.rname || ' EXECUTE')
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected),
       unnest(array['admin_report_orders', 'admin_report_supply', 'admin_report_service']) f;
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where p.pronamespace = 'api'::regnamespace and a.grantee = 0
            and p.proname in ('admin_report_orders', 'admin_report_supply', 'admin_report_service')), 0, 'not executable by PUBLIC');
select is((select count(*)::int from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'reports.view' and r.code in ('super_admin', 'ops_admin')), 2,
          'reports.view is held by super_admin and ops_admin');
select is((select count(*)::int from identity.permission p where p.code = 'reports.view'), 2, 'and by no other role');

-- B. window edges (IST)
select is((select start_day from platform.report_window('last_7d')), ((now() at time zone 'Asia/Kolkata')::date - 6), 'last_7d starts 6 days before today (IST)');
select is((select start_day from platform.report_window('last_30d')), ((now() at time zone 'Asia/Kolkata')::date - 29), 'last_30d starts 29 days before today (IST)');
select is((select (from_ts at time zone 'Asia/Kolkata')::time from platform.report_window('last_7d')), '00:00'::time, 'a window starts at 00:00 IST');
select is((select extract(month from start_day)::int || '-' || extract(day from start_day)::int from platform.report_window('current_fy')), '4-1', 'current_fy starts on 1 April');
select ok((select start_day <= (now() at time zone 'Asia/Kolkata')::date and end_day - start_day <= 365 from platform.report_window('current_fy')), 'current_fy holds today and is at most 366 days');
select is((select bucket from platform.report_window('current_fy')), 'month', 'the financial year is cut per month');
select is((select fy from platform.report_window('current_fy')),
          (select case when extract(month from d) >= 4 then extract(year from d)::int else extract(year from d)::int - 1 end || '-' ||
                  lpad(((case when extract(month from d) >= 4 then extract(year from d)::int else extract(year from d)::int - 1 end + 1) % 100)::text, 2, '0')
             from (select (now() at time zone 'Asia/Kolkata')::date d) x), 'the financial year label is YYYY-YY');
select throws_ok($$select * from platform.report_window('last_90d')$$, 'P0001', 'invalid_input', 'an unknown window is invalid_input');
select throws_ok($$select * from platform.report_window(null)$$, 'P0001', 'invalid_input', 'a null window is invalid_input');

-- C. users and staff
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
create function pg_temp.u(n int) returns uuid language sql immutable as $f$ select ('b7125000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid $f$;
insert into auth.users (id, email)
select pg_temp.u(n), 'pgt-0125-' || n || '@korza.internal' from unnest(array[301, 302, 303, 311, 312, 313, 321, 322, 323]) n;
insert into identity.user_profile (user_id, display_name, phone_e164)
select pg_temp.u(n), 'Zz0125 ' || n, '+9199125' || lpad(n::text, 5, '0') from unnest(array[301, 302, 303]) n on conflict (user_id) do nothing;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), pg_temp.u(x.n), 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values (321, 'super_admin'), (322, 'ops_admin'), (323, 'support_agent')) x(n, code) join identity.role r on r.code = x.code;

-- D. base readings (nothing of the fixtures exists yet)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7125000-0000-7000-8000-000000000321","role":"authenticated","aal":"aal2"}', true);
insert into res select 'o7b', api.admin_report_orders('last_7d');
insert into res select 'o30b', api.admin_report_orders('last_30d');
insert into res select 's7b', api.admin_report_supply('last_7d');
insert into res select 's30b', api.admin_report_supply('last_30d');
insert into res select 'v7b', api.admin_report_service('last_7d');
reset role;

-- E. fixtures
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, enrolment_number, home_state_code, status, cod_status, approved_at, approved_by, created_by) values
  (pg_temp.u(1), pg_temp.u(311), 'Zz0125 One',   'zz0125-one',   'B', null,         '08', 'approved', 'enabled',  now(), pg_temp.u(399), pg_temp.u(311)),
  (pg_temp.u(2), pg_temp.u(312), 'Zz0125 Two',   'zz0125-two',   'C', 'ZZ0125ENR1', '08', 'approved', 'enabled',  now(), pg_temp.u(399), pg_temp.u(312)),
  (pg_temp.u(3), pg_temp.u(313), 'Zz0125 Three', 'zz0125-three', 'B', null,         '08', 'applied',  'disabled', null,  null,           pg_temp.u(313));
insert into catalog.category (id, slug, name, path) values (pg_temp.u(900), 'zz0125-cat', 'Zz0125 Category', 'zz0125-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  (pg_temp.u(11), pg_temp.u(1), pg_temp.u(900), 'Zz0125 p1', '9403', 'published'),
  (pg_temp.u(12), pg_temp.u(3), pg_temp.u(900), 'Zz0125 p2', '9403', 'published'),
  (pg_temp.u(13), pg_temp.u(1), pg_temp.u(900), 'Zz0125 p3', '9403', 'in_review'),
  (pg_temp.u(14), pg_temp.u(1), pg_temp.u(900), 'Zz0125 p4', '9403', 'rejected');

create temp table fx as
select n, pm, items, disc, seller, mode, st, ost,
       case n when 4 then (select from_ts - interval '1 minute' from platform.report_window('last_7d'))
              when 5 then (select from_ts from platform.report_window('last_7d')) else now() - interval '12 hours' end as placed
  from (values
    (1, 'cod',     10000, 1000, 1, 'SELF',   'delivered',       'confirmed'),
    (2, 'prepaid', 20000, 0,    1, 'PICKUP', 'delivered',       'confirmed'),
    (3, 'cod',      5000, 0,    2, 'SELF',   'delivered',       'confirmed'),
    (4, 'cod',      7000, 0,    1, 'SELF',   'confirmed',       'confirmed'),
    (5, 'prepaid',  3000, 0,    1, 'SELF',   'confirmed',       'confirmed'),
    (6, 'prepaid',  4000, 0,    1, 'SELF',   'pending_payment', 'pending_payment'),
    (7, 'cod',      6000, 0,    1, 'SELF',   'cancelled',       'cancelled'),
    (8, 'cod',      2000, 0,    2, 'SELF',   'cancelled',       'cancelled')) v(n, pm, items, disc, seller, mode, st, ost);

insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, discount_paise,
                         grand_total_paise, fee_config_snapshot, placed_idem_key, placed_at, expires_at)
select pg_temp.u(100 + n), 'ZZ0125-' || n, pg_temp.u(301), ost, pm, '08', '{}', items, disc, items - disc, '{}', 'zz0125:' || n, placed, now() + interval '1 day' from fx;
insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, cod_amount_paise, created_at, delivered_at)
select pg_temp.u(200 + n), pg_temp.u(100 + n), pg_temp.u(seller), mode, st, pm, case when pm = 'cod' then items - disc else 0 end, placed,
       case n when 1 then placed + interval '4 hours' when 2 then placed + interval '2 hours' when 3 then placed + interval '8 hours' end
  from fx;
insert into oms.shipment_event (shipment_id, to_status, source)
select pg_temp.u(200 + n), case when n = 6 then 'pending_payment' else 'confirmed' end, 'rpc' from fx;
insert into oms.shipment_event (shipment_id, from_status, to_status, source) values (pg_temp.u(201), 'out_for_delivery', 'delivery_failed', 'rpc');
insert into oms.cancellation (id, shipment_id, cancelled_by, reason_code, reason_text) values
  (pg_temp.u(407), pg_temp.u(207), 'customer', 'customer_cancelled', 'Zz0125 free text that must never be returned'),
  (pg_temp.u(408), pg_temp.u(208), 'seller', 'seller_rejected', null);
insert into logistics.delivery_code (shipment_id, kind, code, locked_until) values
  (pg_temp.u(202), 'pickup_code', '123456', now() + interval '1 hour'),
  (pg_temp.u(203), 'delivery_otp', '654321', now() - interval '1 hour');

insert into parties.customer_profile (user_id, created_at) values
  (pg_temp.u(301), now()), (pg_temp.u(302), now()), (pg_temp.u(303), (select from_ts - interval '1 minute' from platform.report_window('last_7d')));

insert into support.ticket (id, ticket_no, requester_id, requester_type, category, status, channel, subject) values
  (pg_temp.u(501), 'T-0125-000001', pg_temp.u(301), 'customer', 'order', 'open', 'web', 'Zz0125 ticket subject that must never be returned'),
  (pg_temp.u(502), 'T-0125-000002', pg_temp.u(301), 'customer', 'order', 'closed', 'web', 'Zz0125 closed');
insert into support.grievance (id, grievance_no, complainant_name, complainant_contact, against_type, description, status, acknowledge_due_at, resolve_due_at) values
  (pg_temp.u(511), 'G-0125-000001', 'Zz0125 Name', '+919912500301', 'platform', 'Zz0125 text', 'received', now() + interval '2 days', now() + interval '30 days'),
  (pg_temp.u(512), 'G-0125-000002', 'Zz0125 Name', '+919912500302', 'platform', 'Zz0125 text', 'resolved', now() + interval '2 days', now() + interval '30 days');
insert into support.sla_breach (subject_type, subject_id, kind, due_at, status_at_detection, detected_by)
values ('grievance', pg_temp.u(511)::text, 'acknowledge', now() - interval '1 hour', 'received', 'sweeper');

insert into search.query_log (query, result_count) values ('zz0125 a', 5), ('zz0125 b', 0), ('zz0125 c', 0), ('zz0125 d', null);

-- F. after readings and the checks of every definition
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7125000-0000-7000-8000-000000000321","role":"authenticated","aal":"aal2"}', true);
insert into res select 'o7a', api.admin_report_orders('last_7d');
insert into res select 'o30a', api.admin_report_orders('last_30d');
insert into res select 'ofy', api.admin_report_orders('current_fy');
insert into res select 's7a', api.admin_report_supply('last_7d');
insert into res select 's30a', api.admin_report_supply('last_30d');
insert into res select 'v7a', api.admin_report_service('last_7d');
reset role;

create function pg_temp.d(a text, b text, k text) returns bigint language sql as
  $f$ select (select (r ->> k)::bigint from res where tag = a) - (select (r ->> k)::bigint from res where tag = b) $f$;
create function pg_temp.dm(a text, b text, section text, field text, mode text) returns bigint language sql as
  $f$ select coalesce((select (e ->> field)::bigint from res, jsonb_array_elements(r -> section) e where tag = a and e ->> 'mode' = mode), 0)
          - coalesce((select (e ->> field)::bigint from res, jsonb_array_elements(r -> section) e where tag = b and e ->> 'mode' = mode), 0) $f$;

-- key sets
select is((select array(select jsonb_object_keys(r) order by 1) from res where tag = 'o7a'),
          array(select unnest(array['as_of', 'bucket', 'cancelled_by', 'cancellation_rate_pct', 'codes_locked_now', 'delivered_by_mode', 'failed_by_mode', 'from', 'fy', 'item_value_paise',
                'orders_cod', 'orders_placed', 'orders_prepaid', 'series', 'shipments_cancelled', 'shipments_confirmed', 'to', 'window']::text[]) order by 1), 'orders: fixed key set');
select is((select array(select jsonb_object_keys(r) order by 1) from res where tag = 's7a'),
          array(select unnest(array['active_sellers', 'as_of', 'bucket', 'from', 'fy', 'listings_in_review', 'listings_rejected', 'live_products', 'new_customers', 'new_customers_total',
                'sellers_by_segment', 'to', 'window']::text[]) order by 1), 'supply: fixed key set');
select is((select array(select jsonb_object_keys(r) order by 1) from res where tag = 'v7a'),
          array(select unnest(array['as_of', 'bucket', 'breaches', 'from', 'fy', 'grievances_open_now', 'grievances_received', 'searches', 'searches_log_from', 'searches_zero_result',
                'tickets_open_now', 'tickets_opened', 'to', 'window', 'zero_result_pct']::text[]) order by 1), 'service: fixed key set');
select is((select array(select jsonb_object_keys(r -> 'cancelled_by') order by 1) from res where tag = 'o7a'), array['admin', 'customer', 'seller', 'system']::text[], 'cancelled_by has the four actors');
select ok((select bool_and(r::text !~ 'b7125000|Zz0125|123456|654321') from res), 'no fixture id, free text or delivery code appears in any result');

-- orders (7 days)
select is(pg_temp.d('o7a', 'o7b', 'orders_placed'), 6::bigint, 'orders placed in 7 days: 1,2,3,5,7,8 (6 is unpaid, 4 is before the window, 5 is exactly at the edge)');
select is(pg_temp.d('o7a', 'o7b', 'orders_cod'), 4::bigint, 'COD orders: 1,3,7,8');
select is(pg_temp.d('o7a', 'o7b', 'orders_prepaid'), 2::bigint, 'prepaid orders: 2,5');
select is(pg_temp.d('o7a', 'o7b', 'item_value_paise'), 45000::bigint, 'item value = items minus discount of those orders, no fees');
select is(pg_temp.d('o30a', 'o30b', 'orders_placed'), 7::bigint, 'orders placed in 30 days: the same plus order 4');
select is(pg_temp.d('o30a', 'o30b', 'item_value_paise'), 52000::bigint, 'item value in 30 days adds order 4');
select is(pg_temp.d('ofy', 'o30b', 'orders_placed') >= 6, true, 'the financial year holds at least the 30-day orders of this month (fixtures are in it)');
select is(pg_temp.dm('o7a', 'o7b', 'delivered_by_mode', 'delivered', 'SELF'), 2::bigint, 'delivered SELF: 1 and 3');
select is(pg_temp.dm('o7a', 'o7b', 'delivered_by_mode', 'delivered', 'PICKUP'), 1::bigint, 'delivered PICKUP: 2');
select is((select (e ->> 'median_hours')::numeric from res, jsonb_array_elements(r -> 'delivered_by_mode') e where tag = 'o7a' and e ->> 'mode' = 'SELF'),
          (select round((percentile_cont(0.5) within group (order by extract(epoch from s.delivered_at - s.created_at) / 3600.0))::numeric, 1)
             from oms.shipment s where s.delivery_mode = 'SELF' and s.delivered_at >= (select from_ts from platform.report_window('last_7d'))),
          'median hours for SELF equals the definition computed straight from oms.shipment');
select is(pg_temp.dm('o7a', 'o7b', 'failed_by_mode', 'failed', 'SELF'), 1::bigint, 'one failed SELF attempt');
select is(pg_temp.d('o7a', 'o7b', 'codes_locked_now'), 1::bigint, 'one code locked now (the other lock is over)');
select is(pg_temp.d('o7a', 'o7b', 'shipments_confirmed'), 6::bigint, 'shipments confirmed in 7 days: 1,2,3,5,7,8');
select is(pg_temp.d('o7a', 'o7b', 'shipments_cancelled'), 2::bigint, 'shipments cancelled: 7,8');
select is((select (r -> 'cancelled_by' ->> 'customer')::int - (select (r -> 'cancelled_by' ->> 'customer')::int from res where tag = 'o7b') from res where tag = 'o7a'), 1, 'cancelled by the customer: +1');
select is((select (r -> 'cancelled_by' ->> 'seller')::int - (select (r -> 'cancelled_by' ->> 'seller')::int from res where tag = 'o7b') from res where tag = 'o7a'), 1, 'cancelled by the seller: +1');
select is((select (r ->> 'cancellation_rate_pct')::numeric from res where tag = 'o7a'),
          (select round(100.0 * (r ->> 'shipments_cancelled')::int / (r ->> 'shipments_confirmed')::int, 1) from res where tag = 'o7a'), 'the rate is cancelled over confirmed');
select is((select jsonb_array_length(r -> 'series') from res where tag = 'o7a'), 7, 'a 7-day series has 7 points');
select is((select jsonb_array_length(r -> 'series') from res where tag = 'o30a'), 30, 'a 30-day series has 30 points');
select is((select sum((e ->> 'orders')::int)::int from res, jsonb_array_elements(r -> 'series') e where tag = 'o7a'),
          (select (r ->> 'orders_placed')::int from res where tag = 'o7a'), 'the series adds up to the orders placed');
select is((select jsonb_array_length(r -> 'series') from res where tag = 'ofy'),
          (select ((extract(year from age(date_trunc('month', end_day), date_trunc('month', start_day))) * 12 + extract(month from age(date_trunc('month', end_day), date_trunc('month', start_day))))::int + 1)
             from platform.report_window('current_fy')), 'the financial year series has one point per month');

-- supply
select is((select (r -> 'sellers_by_segment' ->> 'B')::int - (select (r -> 'sellers_by_segment' ->> 'B')::int from res where tag = 's7b') from res where tag = 's7a'), 1, 'approved segment B: +1 (the draft seller is not counted)');
select is((select (r -> 'sellers_by_segment' ->> 'C')::int - (select (r -> 'sellers_by_segment' ->> 'C')::int from res where tag = 's7b') from res where tag = 's7a'), 1, 'approved segment C: +1');
select is((select (r -> 'sellers_by_segment' ->> 'A')::int - (select (r -> 'sellers_by_segment' ->> 'A')::int from res where tag = 's7b') from res where tag = 's7a'), 0, 'segment A: no change');
select is(pg_temp.d('s7a', 's7b', 'active_sellers'), 2::bigint, 'active sellers in 7 days: a1 and a2');
select is(pg_temp.d('s7a', 's7b', 'live_products'), 1::bigint, 'live products: p1 only (p2 belongs to a draft seller)');
select is(pg_temp.d('s7a', 's7b', 'listings_in_review'), 1::bigint, 'listings in review: p3');
select is(pg_temp.d('s7a', 's7b', 'listings_rejected'), 1::bigint, 'listings rejected: p4');
select is(pg_temp.d('s7a', 's7b', 'new_customers_total'), 2::bigint, 'new customers in 7 days: 301 and 302 (303 is one minute before the window)');
select is(pg_temp.d('s30a', 's30b', 'new_customers_total'), 3::bigint, 'new customers in 30 days: all three');

-- service
select is(pg_temp.d('v7a', 'v7b', 'tickets_opened'), 2::bigint, 'tickets opened: 2');
select is(pg_temp.d('v7a', 'v7b', 'tickets_open_now'), 1::bigint, 'tickets open now: 1 (the other is closed)');
select is(pg_temp.d('v7a', 'v7b', 'grievances_received'), 2::bigint, 'grievances received: 2');
select is(pg_temp.d('v7a', 'v7b', 'grievances_open_now'), 1::bigint, 'grievances open now: 1 (the other is resolved)');
select is((select (r -> 'breaches' ->> 'ack_overdue')::int - (select (r -> 'breaches' ->> 'ack_overdue')::int from res where tag = 'v7b') from res where tag = 'v7a'), 1, 'one recorded acknowledge breach');
select is(pg_temp.d('v7a', 'v7b', 'searches'), 3::bigint, 'searches: 3 (a row without a result count is not counted)');
select is(pg_temp.d('v7a', 'v7b', 'searches_zero_result'), 2::bigint, 'zero-result searches: 2');

-- G. access
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7125000-0000-7000-8000-000000000322","role":"authenticated","aal":"aal2"}', true);
select lives_ok($$select api.admin_report_service('last_30d')$$, 'ops_admin may read');
select throws_ok($$select api.admin_report_orders('last_90d')$$, 'P0001', 'invalid_input', 'an unknown window is invalid_input');
select throws_ok($$select api.admin_report_supply(null)$$, 'P0001', 'invalid_input', 'a null window is invalid_input');
select set_config('request.jwt.claims', '{"sub":"b7125000-0000-7000-8000-000000000323","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_report_orders('last_7d')$$, 'P0001', 'forbidden', 'support_agent: forbidden');
select set_config('request.jwt.claims', '{"sub":"b7125000-0000-7000-8000-000000000311","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_report_supply('last_7d')$$, 'P0001', 'forbidden', 'a seller owner: forbidden');
select set_config('request.jwt.claims', '{"sub":"b7125000-0000-7000-8000-000000000301","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_report_service('last_7d')$$, 'P0001', 'forbidden', 'a customer: forbidden');
select set_config('request.jwt.claims', '{"sub":"b7125000-0000-7000-8000-000000000321","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_report_orders('last_7d')$$, 'P0001', 'forbidden', 'super_admin with an AAL1 token: forbidden');
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_report_orders('last_7d')$$, 'P0001', 'not_authenticated', 'without a subject: not_authenticated');
set local role anon;
select throws_ok($$select api.admin_report_orders('last_7d')$$, '42501', null, 'anon cannot call it');
reset role;

-- H. the empty case: no search in the log gives null rates and no start date, never a made-up zero rate
delete from search.query_log;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7125000-0000-7000-8000-000000000321","role":"authenticated","aal":"aal2"}', true);
insert into res select 'v7e', api.admin_report_service('last_7d');
reset role;
select is((select r ->> 'searches' from res where tag = 'v7e'), '0', 'empty search log: 0 searches');
select is((select r -> 'zero_result_pct' from res where tag = 'v7e'), 'null'::jsonb, 'empty search log: the rate is null, not 0');
select is((select r -> 'searches_log_from' from res where tag = 'v7e'), 'null'::jsonb, 'empty search log: no start date');

select * from finish();
rollback;
