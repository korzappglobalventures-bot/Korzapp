-- pgTAP: admin delivery exceptions desk (migration 0107, DBSCHEMA C-111): api.admin_delivery_exceptions_queue,
-- admin_delivery_exception_detail, admin_retry_delivery, admin_unlock_delivery_code.
-- Orders are placed, confirmed and dispatched with the real RPCs (0031, 0038, 0062, 0071), same fixture shape as
-- supabase/tests/logistics/001_delivery_proof.test.sql. Ids are hex uuids prefixed '73'. S1 SELF (will fail then
-- be admin-retried), S2 SELF (will have its code locked), S3 PICKUP (will have its code locked too, proving the
-- queue covers both modes). P1 is a plain customer with no admin role; A1 is staff with role ops_admin
-- (identity.permission 'delivery.exceptions', seeded 0005) used at both aal1 (refused) and aal2 (allowed).
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure ----------
select has_function('api', f.n::name, f.a::name[], 'api.' || f.n || ' exists')
  from (values ('admin_delivery_exceptions_queue', array['text','integer','jsonb']),
               ('admin_delivery_exception_detail', array['uuid']),
               ('admin_retry_delivery', array['uuid','text']),
               ('admin_unlock_delivery_code', array['uuid','text'])) as f(n, a);
select is(has_function_privilege(r, 'api.admin_delivery_exceptions_queue(text,integer,jsonb)', 'EXECUTE'), e, r || ' EXECUTE queue = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select is(has_function_privilege(r, 'api.admin_retry_delivery(uuid,text)', 'EXECUTE'), e, r || ' EXECUTE retry = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select ok(exists (select 1 from identity.permission p join identity.role r on r.id = p.role_id
                    where p.code = 'delivery.exceptions' and r.code = 'ops_admin'), 'ops_admin holds delivery.exceptions');

-- ---------- fixtures ----------
create temp table res (tag text primary key, r jsonb);
create temp table sh  (tag text primary key, id uuid);
create temp table cd  (tag text primary key, code text);
grant all on res, sh, cd to anon, authenticated, r_worker;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
select ('56730000-0000-7000-8000-00000000000' || n)::uuid, '0a730000-0000-7000-8000-0000000000a1', 'DlvEx ' || n, 'DlvEx ' || n || ' Pvt Ltd', 'dlvex-s' || n, 'A',
       '08AAAAA730' || n || 'A1Z5', '08', 'approved', 'enabled', now(), '0a730000-0000-7000-8000-0000000000a2' from generate_series(1, 3) n;
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('66730000-0000-7000-8000-00000000000' || n)::uuid, ('56730000-0000-7000-8000-00000000000' || n)::uuid, 'W' || n, '{"line1":"1 Road"}'::jsonb, '302001' from generate_series(1, 3) n;
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('56730000-0000-7000-8000-000000000001', '{SELF}'), ('56730000-0000-7000-8000-000000000002', '{SELF}'), ('56730000-0000-7000-8000-000000000003', '{PICKUP}');
insert into catalog.category (id, slug, name, path) values ('76730000-0000-7000-8000-000000000001', 'dlvex-cat', 'DlvEx Category', 'dlvex-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('d6730000-0000-7000-8000-00000000000' || n)::uuid, ('56730000-0000-7000-8000-00000000000' || n)::uuid, '76730000-0000-7000-8000-000000000001', 'DlvEx product ' || n, '6913', 'published' from generate_series(1, 3) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('a6730000-0000-7000-8000-00000000000' || n)::uuid, ('d6730000-0000-7000-8000-00000000000' || n)::uuid, 'DX' || n, 'ready', 50000 from generate_series(1, 3) n;
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('e6730000-0000-7000-8000-00000000000' || n)::uuid, ('d6730000-0000-7000-8000-00000000000' || n)::uuid, ('56730000-0000-7000-8000-00000000000' || n)::uuid, 'dlvex-l' || n, 'live' from generate_series(1, 3) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('a6730000-0000-7000-8000-00000000000' || n)::uuid, 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a730000-0000-7000-8000-0000000000a2' from generate_series(1, 3) n;
select inventory.receive_stock(('a6730000-0000-7000-8000-00000000000' || n)::uuid, ('66730000-0000-7000-8000-00000000000' || n)::uuid,
       ('56730000-0000-7000-8000-00000000000' || n)::uuid, 50, '0a730000-0000-7000-8000-0000000000a2') from generate_series(1, 3) n;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad730000-0000-7000-8000-00000000000' || n)::uuid, ('c6730000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91993730000' || n, n || ' Main Road', 'Jaipur', '08', '302001' from generate_series(1, 3) n;
insert into cart.cart (id, user_id, pincode)
select ('ca730000-0000-7000-8000-00000000000' || n)::uuid, ('c6730000-0000-7000-8000-00000000000' || n)::uuid, '302001' from generate_series(1, 3) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb730000-0000-7000-8000-00000000000' || n)::uuid, ('ca730000-0000-7000-8000-00000000000' || n)::uuid, ('a6730000-0000-7000-8000-00000000000' || n)::uuid, ('56730000-0000-7000-8000-00000000000' || n)::uuid, 1, '{}', 40000 from generate_series(1, 3) n;
insert into identity.role (id, code, scope) values ('ae730000-0000-7000-8000-000000000001', 'pgt_dlvex_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by)
select ('5f730000-0000-7000-8000-00000000000' || n)::uuid, ('c6730000-0000-7000-8000-0000000000e' || n)::uuid, 'seller', ('56730000-0000-7000-8000-00000000000' || n)::uuid,
       'ae730000-0000-7000-8000-000000000001', 'active', '0a730000-0000-7000-8000-0000000000a2' from generate_series(1, 3) n;

-- admin/staff fixtures: A1 holds platform role ops_admin (delivery.exceptions); P1 is a plain customer with no admin role
insert into auth.users (id, email)
values ('f1060000-0000-7000-8000-000000000001', 'pgt-dlvex-a1@korza.internal'),
       ('f1060000-0000-7000-8000-000000000002', 'pgt-dlvex-p1@korza.internal');
insert into identity.user_profile (user_id, display_name) values
  ('f1060000-0000-7000-8000-000000000001', 'DlvEx Admin'), ('f1060000-0000-7000-8000-000000000002', 'DlvEx Plain');
insert into identity.user_role (user_id, role_id, granted_by)
select 'f1060000-0000-7000-8000-000000000001', r.id, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role r where r.code = 'ops_admin';

create function pg_temp.as_admin(p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'f1060000-0000-7000-8000-000000000001', 'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.as_admin(text) to public;
create function pg_temp.as_plain() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'f1060000-0000-7000-8000-000000000002', 'role', 'authenticated', 'aal', 'aal2')::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.as_plain() to public;

-- orders 1..3 placed and confirmed by their customers, then accepted/packed/dispatched
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-dlvex-1', 'cod', 'ad730000-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-dlvex-2', 'cod', 'ad730000-0000-7000-8000-000000000002');
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-dlvex-3', 'cod', 'ad730000-0000-7000-8000-000000000003');
reset role;
insert into sh select 's' || right(tag, 1), s.id from res r join oms.shipment s on s.order_id = (r.r ->> 'order_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p1')) is not null as c1;
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p2')) is not null as c2;
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p3')) is not null as c3;
reset role;
insert into storage.objects (bucket_id, name)
select 'pack-proof', 'sellers/56730000-0000-7000-8000-00000000000' || n || '/shipments/' || (select id from sh where tag = 's' || n) || '/b6730000-0000-7000-8000-0000000000f' || n || '.webp' from generate_series(1, 3) n;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment((select id from sh where tag = 's1')) is not null as a1;
select api.seller_add_pack_proof((select id from sh where tag = 's1'), 'sellers/56730000-0000-7000-8000-000000000001/shipments/' || (select id from sh where tag = 's1') || '/b6730000-0000-7000-8000-0000000000f1.webp') is not null as f1;
select api.seller_mark_packed((select id from sh where tag = 's1')) is not null as k1;
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select api.seller_accept_shipment((select id from sh where tag = 's2')) is not null as a2;
select api.seller_add_pack_proof((select id from sh where tag = 's2'), 'sellers/56730000-0000-7000-8000-000000000002/shipments/' || (select id from sh where tag = 's2') || '/b6730000-0000-7000-8000-0000000000f2.webp') is not null as f2;
select api.seller_mark_packed((select id from sh where tag = 's2')) is not null as k2;
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-0000000000e3","role":"authenticated"}', true);
select api.seller_accept_shipment((select id from sh where tag = 's3')) is not null as a3;
select api.seller_add_pack_proof((select id from sh where tag = 's3'), 'sellers/56730000-0000-7000-8000-000000000003/shipments/' || (select id from sh where tag = 's3') || '/b6730000-0000-7000-8000-0000000000f3.webp') is not null as f3;
select api.seller_mark_packed((select id from sh where tag = 's3')) is not null as k3;
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select is(api.seller_dispatch((select id from sh where tag = 's1')) ->> 'status', 'out_for_delivery', 'S1 dispatched (SELF)');
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select is(api.seller_dispatch((select id from sh where tag = 's2')) ->> 'status', 'out_for_delivery', 'S2 dispatched (SELF)');
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-0000000000e3","role":"authenticated"}', true);
select is(api.seller_dispatch((select id from sh where tag = 's3')) ->> 'status', 'ready_for_pickup', 'S3 dispatched (PICKUP)');
reset role;
insert into cd select sh.tag, c.code from logistics.delivery_code c join sh on sh.id = c.shipment_id;

-- ============================================================================
-- A. permission gating (before any exception exists)
-- ============================================================================
select pg_temp.as_plain();
select throws_ok($$select api.admin_delivery_exceptions_queue()$$, 'P0001', 'forbidden', 'a plain authenticated user cannot read the queue');
select throws_ok(format($q$select api.admin_delivery_exception_detail(%L)$q$, (select id from sh where tag = 's1')), 'P0001', 'forbidden', 'nor the detail');
select throws_ok(format($q$select api.admin_retry_delivery(%L, 'because')$q$, (select id from sh where tag = 's1')), 'P0001', 'forbidden', 'nor retry');
select pg_temp.as_admin('aal1');
select throws_ok($$select api.admin_delivery_exceptions_queue()$$, 'P0001', 'forbidden', 'ops_admin at aal1 is refused (platform permission needs aal2)');
select pg_temp.as_admin('aal2');
select lives_ok($$select api.admin_delivery_exceptions_queue()$$, 'ops_admin at aal2 may read the queue');
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_delivery_exceptions_queue()$$, 'P0001', 'not_authenticated', 'signed out');
reset role;

-- ============================================================================
-- B. S1 fails, appears in the queue, admin retries it
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select is(api.seller_report_delivery_failed((select id from sh where tag = 's1'), 'Customer not at home') ->> 'status', 'delivery_failed', 'S1 reported failed');
reset role;
select pg_temp.as_admin('aal2');
select ok((api.admin_delivery_exceptions_queue('delivery_failed') -> 'items') @> jsonb_build_array(jsonb_build_object('shipment_id', (select id::text from sh where tag = 's1'))),
  'S1 appears in the delivery_failed queue');
select is((select i ->> 'reason' from jsonb_array_elements(api.admin_delivery_exceptions_queue('delivery_failed') -> 'items') i
            where i ->> 'shipment_id' = (select id::text from sh where tag = 's1')), 'Customer not at home', 'with the seller''s reason');
select is((select i ->> 'retry_count' from jsonb_array_elements(api.admin_delivery_exceptions_queue('delivery_failed') -> 'items') i
            where i ->> 'shipment_id' = (select id::text from sh where tag = 's1')), '1', 'one failure so far');
select ok((api.admin_delivery_exception_detail((select id from sh where tag = 's1')) -> 'next') @> '["retry"]'::jsonb, 'retry is offered on the detail');
select throws_ok(format($q$select api.admin_retry_delivery(%L, 'x')$q$, (select id from sh where tag = 's1')), 'P0001', 'invalid_input', 'a reason under 3 chars is refused');
select throws_ok(format($q$select api.admin_retry_delivery(%L, 'because the seller is unreachable')$q$, (select id from sh where tag = 's3')), 'P0001', 'mode_not_supported', 'retry is a SELF-only action');
select is((api.admin_retry_delivery((select id from sh where tag = 's1'), 'because the seller is unreachable')) ->> 'status', 'out_for_delivery', 'admin retry moves S1 back out for delivery');
reset role;
-- logistics.delivery_code, audit.audit_log and platform.outbox_event grant no direct SELECT to authenticated (only to the
-- definer functions and the worker/service role), so these checks run as the privileged test-runner role, same as 001.
select is((select count(*)::int from oms.shipment_event where shipment_id = (select id from sh where tag = 's1') and to_status = 'out_for_delivery' and actor_role = 'staff'), 1, 'one staff-attributed event');
select is((select count(*)::int from audit.audit_log where action = 'logistics.delivery.admin_retry' and target_id = (select id::text from sh where tag = 's1')), 1, 'one audit row');
select is((select count(*)::int from platform.outbox_event where aggregate_type = 'shipment' and aggregate_id = (select id::text from sh where tag = 's1') and event_type = 'shipment.out_for_delivery'), 2, 'two outbox events: the original dispatch and the admin retry');
select is((select locked_until from logistics.delivery_code where shipment_id = (select id from sh where tag = 's1')), null, 'a fresh code was issued (unlocked)');
insert into cd select 's1b', code from logistics.delivery_code where shipment_id = (select id from sh where tag = 's1');

select pg_temp.as_admin('aal2');
select ok(not ((api.admin_delivery_exceptions_queue('delivery_failed') -> 'items') @> jsonb_build_array(jsonb_build_object('shipment_id', (select id::text from sh where tag = 's1')))),
  'S1 no longer appears once retried');
select throws_ok(format($q$select api.admin_retry_delivery(%L, 'because')$q$, (select id from sh where tag = 's1')), 'P0001', 'invalid_state', 'retrying an out_for_delivery shipment is refused');
reset role;

-- ============================================================================
-- C. S2 (SELF) and S3 (PICKUP) get their codes locked by repeated wrong attempts
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select api.seller_confirm_delivery((select id from sh where tag = 's2'), (select case when code = '000000' then '000001' else '000000' end from cd where tag = 's2')) is not null as w1;
select api.seller_confirm_delivery((select id from sh where tag = 's2'), (select case when code = '000000' then '000001' else '000000' end from cd where tag = 's2')) is not null as w2;
select api.seller_confirm_delivery((select id from sh where tag = 's2'), (select case when code = '000000' then '000001' else '000000' end from cd where tag = 's2')) is not null as w3;
select api.seller_confirm_delivery((select id from sh where tag = 's2'), (select case when code = '000000' then '000001' else '000000' end from cd where tag = 's2')) is not null as w4;
select is(api.seller_confirm_delivery((select id from sh where tag = 's2'), (select case when code = '000000' then '000001' else '000000' end from cd where tag = 's2')) ->> 'error', 'code_locked', 'the fifth wrong code locks S2');
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-0000000000e3","role":"authenticated"}', true);
select api.seller_confirm_delivery((select id from sh where tag = 's3'), (select case when code = '000000' then '000001' else '000000' end from cd where tag = 's3')) is not null as x1;
select api.seller_confirm_delivery((select id from sh where tag = 's3'), (select case when code = '000000' then '000001' else '000000' end from cd where tag = 's3')) is not null as x2;
select api.seller_confirm_delivery((select id from sh where tag = 's3'), (select case when code = '000000' then '000001' else '000000' end from cd where tag = 's3')) is not null as x3;
select api.seller_confirm_delivery((select id from sh where tag = 's3'), (select case when code = '000000' then '000001' else '000000' end from cd where tag = 's3')) is not null as x4;
select is(api.seller_confirm_delivery((select id from sh where tag = 's3'), (select case when code = '000000' then '000001' else '000000' end from cd where tag = 's3')) ->> 'error', 'code_locked', 'the fifth wrong code locks S3 (PICKUP)');
reset role;

select pg_temp.as_admin('aal2');
select is(jsonb_array_length(api.admin_delivery_exceptions_queue('code_locked') -> 'items'), 2, 'both S2 (SELF) and S3 (PICKUP) are in the code_locked queue');
select ok((api.admin_delivery_exception_detail((select id from sh where tag = 's2')) -> 'next') @> '["unlock_code"]'::jsonb, 'unlock_code is offered on S2''s detail');
select throws_ok(format($q$select api.admin_unlock_delivery_code(%L, 'stuck customer')$q$, (select id from sh where tag = 's1')), 'P0001', 'invalid_state', 'S1''s fresh code (reissued by the admin retry) is not locked');
select is((api.admin_unlock_delivery_code((select id from sh where tag = 's2'), 'stuck customer, asked for a fresh code')) ->> 'shipment_id', (select id::text from sh where tag = 's2'), 'admin unlocks S2');
reset role;
select is((select attempts from logistics.delivery_code where shipment_id = (select id from sh where tag = 's2')), 0::smallint, 'attempts reset on S2');
select is((select locked_until from logistics.delivery_code where shipment_id = (select id from sh where tag = 's2')), null, 'lock cleared on S2');
select is((select count(*)::int from audit.audit_log where action = 'logistics.delivery_code.admin_unlocked' and target_id = (select id::text from sh where tag = 's2')), 1, 'one audit row for the unlock');

select pg_temp.as_admin('aal2');
select throws_ok(format($q$select api.admin_unlock_delivery_code(%L, 'already fine')$q$, (select id from sh where tag = 's2')), 'P0001', 'invalid_state', 'unlocking an already-unlocked code is refused');
select is(jsonb_array_length(api.admin_delivery_exceptions_queue('code_locked') -> 'items'), 1, 'only S3 remains code_locked');
select is((api.admin_unlock_delivery_code((select id from sh where tag = 's3'), 'stuck customer, pickup counter')) ->> 'shipment_id', (select id::text from sh where tag = 's3'), 'admin unlocks S3 (PICKUP) too');
select is(jsonb_array_length(api.admin_delivery_exceptions_queue('code_locked') -> 'items'), 0, 'the code_locked queue is now empty');
select is(jsonb_array_length(api.admin_delivery_exceptions_queue() -> 'items'), 0, 'and so is the combined queue');

-- ============================================================================
-- D. not_found and pagination shape (still signed in as the admin)
-- ============================================================================
select throws_ok($$select api.admin_delivery_exception_detail('00000000-0000-7000-8000-000000000000')$$, 'P0001', 'not_found', 'an unknown shipment is not_found');
select throws_ok($$select api.admin_retry_delivery('00000000-0000-7000-8000-000000000000', 'because')$$, 'P0001', 'not_found', 'retrying an unknown shipment is not_found');
select throws_ok($$select api.admin_delivery_exceptions_queue('not_a_kind')$$, 'P0001', 'invalid_input', 'an unrecognised kind is refused');
select is(api.admin_delivery_exceptions_queue() ->> 'next', null, 'no next page when the queue is empty');
reset role;

select * from finish();
rollback;
