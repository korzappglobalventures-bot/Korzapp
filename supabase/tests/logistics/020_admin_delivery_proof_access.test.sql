-- pgTAP: api.access_delivery_proof (migration 0242, DBSCHEMA C-245). One SELF shipment is placed, confirmed, packed, dispatched and delivered with the
-- real RPCs, with and without a photo. Ids are hex uuids prefixed d2420000. Fixtures are rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api', 'access_delivery_proof', array['uuid'], 'A. api.access_delivery_proof exists');
select ok((select p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false) from pg_proc p where p.oid = 'api.access_delivery_proof(uuid)'::regprocedure), 'A. SECURITY DEFINER with an empty search_path');
select is(has_function_privilege(r, 'api.access_delivery_proof(uuid)', 'EXECUTE'), e, 'A. ' || r || ' EXECUTE = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) v(r, e);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where p.oid = 'api.access_delivery_proof(uuid)'::regprocedure and a.grantee = 0), 0, 'A. not executable by PUBLIC');

create temp table res (tag text primary key, r jsonb);
create temp table sh  (tag text primary key, id uuid);
create temp table cd  (tag text primary key, code text);
grant all on res, sh, cd to anon, authenticated, r_worker;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
select ('5e242000-0000-7000-8000-00000000000' || n)::uuid, 'd2420000-0000-7000-8000-0000000000a1', 'Prf ' || n, 'Prf ' || n || ' Pvt Ltd', 'prf-s' || n, 'A',
       '08AAAAA242' || n || 'A1Z5', '08', 'approved', 'enabled', now(), 'd2420000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('6e242000-0000-7000-8000-00000000000' || n)::uuid, ('5e242000-0000-7000-8000-00000000000' || n)::uuid, 'W' || n, '{"line1":"1 Road"}'::jsonb, '302001' from generate_series(1, 2) n;
insert into parties.seller_delivery_settings (seller_id, modes) select ('5e242000-0000-7000-8000-00000000000' || n)::uuid, '{SELF}' from generate_series(1, 2) n;
insert into catalog.category (id, slug, name, path) values ('7e242000-0000-7000-8000-000000000001', 'prf-cat', 'Prf Category', 'prf-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('de242000-0000-7000-8000-00000000000' || n)::uuid, ('5e242000-0000-7000-8000-00000000000' || n)::uuid, '7e242000-0000-7000-8000-000000000001', 'Prf product ' || n, '6913', 'published' from generate_series(1, 2) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('ae242000-0000-7000-8000-00000000000' || n)::uuid, ('de242000-0000-7000-8000-00000000000' || n)::uuid, 'P' || n, 'ready', 50000 from generate_series(1, 2) n;
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('ee242000-0000-7000-8000-00000000000' || n)::uuid, ('de242000-0000-7000-8000-00000000000' || n)::uuid, ('5e242000-0000-7000-8000-00000000000' || n)::uuid, 'prf-l' || n, 'live' from generate_series(1, 2) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('ae242000-0000-7000-8000-00000000000' || n)::uuid, 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), 'd2420000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;
select inventory.receive_stock(('ae242000-0000-7000-8000-00000000000' || n)::uuid, ('6e242000-0000-7000-8000-00000000000' || n)::uuid,
       ('5e242000-0000-7000-8000-00000000000' || n)::uuid, 50, 'd2420000-0000-7000-8000-0000000000a2') from generate_series(1, 2) n;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad242000-0000-7000-8000-00000000000' || n)::uuid, ('c2420000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91993420000' || n, n || ' Main Road', 'Jaipur', '08', '302001' from generate_series(1, 2) n;
insert into cart.cart (id, user_id, pincode)
select ('ca242000-0000-7000-8000-00000000000' || n)::uuid, ('c2420000-0000-7000-8000-00000000000' || n)::uuid, '302001' from generate_series(1, 2) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb242000-0000-7000-8000-00000000000' || n)::uuid, ('ca242000-0000-7000-8000-00000000000' || n)::uuid, ('ae242000-0000-7000-8000-00000000000' || n)::uuid, ('5e242000-0000-7000-8000-00000000000' || n)::uuid, 1, '{}', 40000 from generate_series(1, 2) n;
insert into identity.role (id, code, scope) values ('ae242000-0000-7000-8000-0000000000f1', 'pgt_prf_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by)
select ('5f242000-0000-7000-8000-00000000000' || n)::uuid, ('c2420000-0000-7000-8000-0000000000e' || n)::uuid, 'seller', ('5e242000-0000-7000-8000-00000000000' || n)::uuid,
       'ae242000-0000-7000-8000-0000000000f1', 'active', 'd2420000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;
insert into auth.users (id, email) select ('b2420000-0000-7000-8000-0000000000' || n)::uuid, 'pgt-0242-' || n || '@korza.internal' from unnest(array[91, 92]) n;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), ('b2420000-0000-7000-8000-0000000000' || x.n)::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values (91, 'ops_admin'), (92, 'support_agent')) x(n, code) join identity.role r on r.code = x.code;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2420000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-prf-1', 'cod', 'ad242000-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c2420000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-prf-2', 'cod', 'ad242000-0000-7000-8000-000000000002');
reset role;
insert into sh select 's' || right(tag, 1), s.id from res r join oms.shipment s on s.order_id = (r.r ->> 'order_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2420000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p1')) is not null as c1;
select set_config('request.jwt.claims', '{"sub":"c2420000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p2')) is not null as c2;
reset role;
insert into storage.objects (bucket_id, name)
select 'pack-proof', 'sellers/5e242000-0000-7000-8000-00000000000' || n || '/shipments/' || (select id from sh where tag = 's' || n) || '/b2420000-0000-7000-8000-0000000000f' || n || '.webp' from generate_series(1, 2) n;
insert into storage.objects (bucket_id, name)
select 'delivery-proof', 'sellers/5e242000-0000-7000-8000-000000000001/shipments/' || (select id from sh where tag = 's1') || '/b2420000-0000-7000-8000-0000000000d1.webp';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2420000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment((select id from sh where tag = 's1')) is not null as a1;
select api.seller_add_pack_proof((select id from sh where tag = 's1'), 'sellers/5e242000-0000-7000-8000-000000000001/shipments/' || (select id from sh where tag = 's1') || '/b2420000-0000-7000-8000-0000000000f1.webp') is not null as f1;
select api.seller_mark_packed((select id from sh where tag = 's1')) is not null as k1;
select api.seller_dispatch((select id from sh where tag = 's1')) is not null as d1;
select set_config('request.jwt.claims', '{"sub":"c2420000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select api.seller_accept_shipment((select id from sh where tag = 's2')) is not null as a2;
select api.seller_add_pack_proof((select id from sh where tag = 's2'), 'sellers/5e242000-0000-7000-8000-000000000002/shipments/' || (select id from sh where tag = 's2') || '/b2420000-0000-7000-8000-0000000000f2.webp') is not null as f2;
select api.seller_mark_packed((select id from sh where tag = 's2')) is not null as k2;
select api.seller_dispatch((select id from sh where tag = 's2')) is not null as d2;
reset role;
insert into cd select sh.tag, c.code from logistics.delivery_code c join sh on sh.id = c.shipment_id;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2420000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select is(api.seller_confirm_delivery((select id from sh where tag = 's1'), (select code from cd where tag = 's1'), null, null, null,
  'sellers/5e242000-0000-7000-8000-000000000001/shipments/' || (select id from sh where tag = 's1') || '/b2420000-0000-7000-8000-0000000000d1.webp') ->> 'ok', 'true', 'B. s1 delivered with a photo');
select set_config('request.jwt.claims', '{"sub":"c2420000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select is(api.seller_confirm_delivery((select id from sh where tag = 's2'), (select code from cd where tag = 's2')) ->> 'ok', 'true', 'B. s2 delivered without a photo');
reset role;

-- C. refusals
set local role anon;
select throws_ok($$select api.access_delivery_proof('00000000-0000-7000-8000-000000000001')$$, '42501', null, 'C. anon cannot call it');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.access_delivery_proof('00000000-0000-7000-8000-000000000001')$$, 'P0001', 'not_authenticated', 'C. no token: not_authenticated');
select set_config('request.jwt.claims', '{"sub":"b2420000-0000-7000-8000-000000000092","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($q$select api.access_delivery_proof(%L)$q$, (select id from sh where tag = 's1')), 'P0001', 'forbidden', 'C. support_agent (no delivery.exceptions) is forbidden');
select set_config('request.jwt.claims', '{"sub":"c2420000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($q$select api.access_delivery_proof(%L)$q$, (select id from sh where tag = 's1')), 'P0001', 'forbidden', 'C. the shop that made the proof is forbidden here (staff only)');
select set_config('request.jwt.claims', '{"sub":"b2420000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal1"}', true);
select throws_ok(format($q$select api.access_delivery_proof(%L)$q$, (select id from sh where tag = 's1')), 'P0001', 'forbidden', 'C. ops_admin at aal1 is forbidden');

-- D. allowed
select set_config('request.jwt.claims', '{"sub":"b2420000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.access_delivery_proof(null)$$, 'P0001', 'invalid_input', 'D. a null shipment is invalid_input');
select throws_ok($$select api.access_delivery_proof('00000000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'D. an unknown shipment is not_found');
select throws_ok(format($q$select api.access_delivery_proof(%L)$q$, (select id from sh where tag = 's2')), 'P0001', 'not_found', 'D. a delivery without a photo is not_found');
select is((select array_agg(k order by k) from jsonb_object_keys(api.access_delivery_proof((select id from sh where tag = 's1'))) k), array['bucket', 'path'], 'D. the answer has the pinned key set');
select is(api.access_delivery_proof((select id from sh where tag = 's1')) ->> 'bucket', 'delivery-proof', 'D. the bucket is delivery-proof');
select is(api.access_delivery_proof((select id from sh where tag = 's1')) ->> 'path',
          'sellers/5e242000-0000-7000-8000-000000000001/shipments/' || (select id from sh where tag = 's1') || '/b2420000-0000-7000-8000-0000000000d1.webp', 'D. the path is the object name, without the bucket');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'logistics.delivery_proof.view' and target_id = (select id::text from sh where tag = 's1')), 3, 'E. each successful view wrote one audit row');
select is((select count(*)::int from audit.audit_log where action = 'logistics.delivery_proof.view' and target_id = (select id::text from sh where tag = 's2')), 0, 'E. a refusal wrote none');
select is((select actor_id from audit.audit_log where action = 'logistics.delivery_proof.view' order by id desc limit 1), 'b2420000-0000-7000-8000-000000000091'::uuid, 'E. the audit row names the staff member');
select is((select before is null and after is null from audit.audit_log where action = 'logistics.delivery_proof.view' order by id desc limit 1), true, 'E. the audit row holds no path or url');

select * from finish();
rollback;
