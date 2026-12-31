-- pgTAP: structured reason kind on a reported delivery failure (migration 0291, DBSCHEMA C-291): api.seller_report_delivery_failed gains an
-- optional p_kind ('customer_unavailable' | 'wrong_address' | 'tried_rejected' | 'other'), stored on oms.shipment_event.payload and surfaced by
-- api.admin_delivery_exceptions_queue (failure_reason_kind) and api.admin_delivery_exception_detail (timeline reason_kind). Orders are placed,
-- confirmed and dispatched with the real RPCs, same fixture shape as supabase/tests/logistics/003_delivery_exceptions_admin.test.sql.
-- Ids are hex uuids prefixed '29' (referencing migration 0291). S1 and S2 are both SELF; S1 gets a kind, S2 omits it (backward compatible).
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure ----------
select has_function('api', 'seller_report_delivery_failed', array['uuid','text','text'], 'api.seller_report_delivery_failed(uuid,text,text) exists');
select is(has_function_privilege(r, 'api.seller_report_delivery_failed(uuid,text,text)', 'EXECUTE'), e, r || ' EXECUTE report_failed = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);

-- ---------- fixtures ----------
create temp table res (tag text primary key, r jsonb);
create temp table sh  (tag text primary key, id uuid);
grant all on res, sh to anon, authenticated, r_worker;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
select ('56290000-0000-7000-8000-00000000000' || n)::uuid, '0a290000-0000-7000-8000-0000000000a1', 'DlvKind ' || n, 'DlvKind ' || n || ' Pvt Ltd', 'dlvkind-s' || n, 'A',
       '08AAAAA290' || n || 'A1Z5', '08', 'approved', 'enabled', now(), '0a290000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('66290000-0000-7000-8000-00000000000' || n)::uuid, ('56290000-0000-7000-8000-00000000000' || n)::uuid, 'W' || n, '{"line1":"1 Road"}'::jsonb, '324001' from generate_series(1, 2) n;
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('56290000-0000-7000-8000-000000000001', '{SELF}'), ('56290000-0000-7000-8000-000000000002', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('76290000-0000-7000-8000-000000000001', 'dlvkind-cat', 'DlvKind Category', 'dlvkind-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('d6290000-0000-7000-8000-00000000000' || n)::uuid, ('56290000-0000-7000-8000-00000000000' || n)::uuid, '76290000-0000-7000-8000-000000000001', 'DlvKind product ' || n, '6913', 'published' from generate_series(1, 2) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('a6290000-0000-7000-8000-00000000000' || n)::uuid, ('d6290000-0000-7000-8000-00000000000' || n)::uuid, 'DK' || n, 'ready', 50000 from generate_series(1, 2) n;
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('e6290000-0000-7000-8000-00000000000' || n)::uuid, ('d6290000-0000-7000-8000-00000000000' || n)::uuid, ('56290000-0000-7000-8000-00000000000' || n)::uuid, 'dlvkind-l' || n, 'live' from generate_series(1, 2) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('a6290000-0000-7000-8000-00000000000' || n)::uuid, 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a290000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;
select inventory.receive_stock(('a6290000-0000-7000-8000-00000000000' || n)::uuid, ('66290000-0000-7000-8000-00000000000' || n)::uuid,
       ('56290000-0000-7000-8000-00000000000' || n)::uuid, 50, '0a290000-0000-7000-8000-0000000000a2') from generate_series(1, 2) n;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad290000-0000-7000-8000-00000000000' || n)::uuid, ('c6290000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91993290000' || n, n || ' Main Road', 'Kota', '08', '324001' from generate_series(1, 2) n;
insert into cart.cart (id, user_id, pincode)
select ('ca290000-0000-7000-8000-00000000000' || n)::uuid, ('c6290000-0000-7000-8000-00000000000' || n)::uuid, '324001' from generate_series(1, 2) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb290000-0000-7000-8000-00000000000' || n)::uuid, ('ca290000-0000-7000-8000-00000000000' || n)::uuid, ('a6290000-0000-7000-8000-00000000000' || n)::uuid, ('56290000-0000-7000-8000-00000000000' || n)::uuid, 1, '{}', 40000 from generate_series(1, 2) n;
insert into identity.role (id, code, scope) values ('ae290000-0000-7000-8000-000000000001', 'pgt_dlvkind_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by)
select ('5f290000-0000-7000-8000-00000000000' || n)::uuid, ('c6290000-0000-7000-8000-0000000000e' || n)::uuid, 'seller', ('56290000-0000-7000-8000-00000000000' || n)::uuid,
       'ae290000-0000-7000-8000-000000000001', 'active', '0a290000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;

-- admin fixture: A1 holds platform role ops_admin (delivery.exceptions)
insert into auth.users (id, email) values ('f1290000-0000-7000-8000-000000000001', 'pgt-dlvkind-a1@korza.internal');
insert into identity.user_profile (user_id, display_name) values ('f1290000-0000-7000-8000-000000000001', 'DlvKind Admin');
insert into identity.user_role (user_id, role_id, granted_by)
select 'f1290000-0000-7000-8000-000000000001', r.id, '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'ops_admin';
create function pg_temp.as_admin() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'f1290000-0000-7000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal2')::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.as_admin() to public;

-- orders 1..2 placed and confirmed by their customers, then accepted/packed/dispatched (both SELF)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6290000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-dlvkind-1', 'cod', 'ad290000-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6290000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-dlvkind-2', 'cod', 'ad290000-0000-7000-8000-000000000002');
reset role;
insert into sh select 's' || right(tag, 1), s.id from res r join oms.shipment s on s.order_id = (r.r ->> 'order_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6290000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p1')) is not null as c1;
select set_config('request.jwt.claims', '{"sub":"c6290000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p2')) is not null as c2;
reset role;
insert into storage.objects (bucket_id, name)
select 'pack-proof', 'sellers/56290000-0000-7000-8000-00000000000' || n || '/shipments/' || (select id from sh where tag = 's' || n) || '/b6290000-0000-7000-8000-0000000000f' || n || '.webp' from generate_series(1, 2) n;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6290000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment((select id from sh where tag = 's1')) is not null as a1;
select api.seller_add_pack_proof((select id from sh where tag = 's1'), 'sellers/56290000-0000-7000-8000-000000000001/shipments/' || (select id from sh where tag = 's1') || '/b6290000-0000-7000-8000-0000000000f1.webp') is not null as f1;
select api.seller_mark_packed((select id from sh where tag = 's1')) is not null as k1;
select set_config('request.jwt.claims', '{"sub":"c6290000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select api.seller_accept_shipment((select id from sh where tag = 's2')) is not null as a2;
select api.seller_add_pack_proof((select id from sh where tag = 's2'), 'sellers/56290000-0000-7000-8000-000000000002/shipments/' || (select id from sh where tag = 's2') || '/b6290000-0000-7000-8000-0000000000f2.webp') is not null as f2;
select api.seller_mark_packed((select id from sh where tag = 's2')) is not null as k2;
select set_config('request.jwt.claims', '{"sub":"c6290000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select is(api.seller_dispatch((select id from sh where tag = 's1')) ->> 'status', 'out_for_delivery', 'S1 dispatched (SELF)');
select set_config('request.jwt.claims', '{"sub":"c6290000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select is(api.seller_dispatch((select id from sh where tag = 's2')) ->> 'status', 'out_for_delivery', 'S2 dispatched (SELF)');
reset role;

-- ============================================================================
-- A. an unknown kind is refused before anything is written
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6290000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select throws_ok(
  format($q$select api.seller_report_delivery_failed(%L, 'Customer tried the shoes, did not keep them', 'not_a_real_kind')$q$, (select id from sh where tag = 's1')),
  'P0001', 'invalid_input', 'an unknown kind is refused');
reset role;
select is((select status from oms.shipment where id = (select id from sh where tag = 's1')), 'out_for_delivery', 'S1 is still out for delivery (nothing was written)');

-- ============================================================================
-- B. the doorstep-trial kind is accepted, stored, and surfaced by both admin reads
-- ============================================================================
set local role authenticated;
select is(api.seller_report_delivery_failed((select id from sh where tag = 's1'), 'Customer tried the shoes, did not keep them', 'tried_rejected') ->> 'status',
  'delivery_failed', 'S1 reported failed with a kind');
reset role;
select pg_temp.as_admin();
select is((select i ->> 'failure_reason_kind' from jsonb_array_elements(api.admin_delivery_exceptions_queue('delivery_failed') -> 'items') i
            where i ->> 'shipment_id' = (select id::text from sh where tag = 's1')), 'tried_rejected',
  'the queue shows the structured kind');
select is((select i ->> 'reason' from jsonb_array_elements(api.admin_delivery_exceptions_queue('delivery_failed') -> 'items') i
            where i ->> 'shipment_id' = (select id::text from sh where tag = 's1')), 'Customer tried the shoes, did not keep them',
  'the free-text reason is unchanged alongside it');
select is((select e ->> 'reason_kind' from jsonb_array_elements(api.admin_delivery_exception_detail((select id from sh where tag = 's1')) -> 'timeline') e
            where e ->> 'to' = 'delivery_failed'), 'tried_rejected',
  'the detail timeline carries the same kind on its delivery_failed entry');

-- ============================================================================
-- C. omitting the kind (old 2-argument call site) still works, with a null kind
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6290000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select is(api.seller_report_delivery_failed((select id from sh where tag = 's2'), 'Customer was not home') ->> 'status',
  'delivery_failed', 'S2 reported failed with no kind (backward compatible)');
reset role;
select pg_temp.as_admin();
select is((select i ->> 'failure_reason_kind' from jsonb_array_elements(api.admin_delivery_exceptions_queue('delivery_failed') -> 'items') i
            where i ->> 'shipment_id' = (select id::text from sh where tag = 's2')), null,
  'no kind was given, so none is shown');

select * from finish();
rollback;
