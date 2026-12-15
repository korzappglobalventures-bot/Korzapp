-- pgTAP: seller fulfilment steps (migration 0062, DBSCHEMA C-61): start production, mark ready, pack proof, packed, dispatch, invoice view.
-- Orders are placed with the real api.place_order and confirmed with api.confirm_cod_order, then the seller acts as a real caller.
-- Fixtures are rolled back. Ids are hex uuids prefixed 62. Every count is scoped to fixture ids.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure ----------
select has_function('api', f.n::name, f.a::name[], 'api.' || f.n || ' exists')
  from (values ('seller_shipment_actions', array['uuid']), ('seller_start_production', array['uuid']), ('seller_mark_ready', array['uuid']),
               ('seller_add_pack_proof', array['uuid','text']), ('seller_mark_packed', array['uuid']), ('seller_dispatch', array['uuid']),
               ('seller_get_invoice', array['uuid'])) as f(n, a);
select is(has_function_privilege(r, 'api.seller_dispatch(uuid)', 'EXECUTE'), e, r || ' EXECUTE dispatch = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select ok(exists (select 1 from oms.transition where machine = 'shipment' and from_state = 'seller_accepted' and to_state = 'packed'), 'edge seller_accepted -> packed is seeded');
select ok(exists (select 1 from oms.transition where machine = 'shipment' and from_state = 'ready' and to_state = 'packed'), 'edge ready -> packed is seeded');
select is((select count(*)::int from storage.buckets where id = 'pack-proof' and not public and file_size_limit = 1048576), 1, 'bucket pack-proof is private, 1 MiB');

-- ---------- fixtures ----------
create temp table res (tag text primary key, r jsonb);
create temp table sh  (tag text primary key, id uuid);
grant all on res, sh to anon, authenticated, r_worker;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('56200000-0000-7000-8000-000000000001', '0a620000-0000-7000-8000-0000000000a1', 'Ful One',   'Ful One Pvt Ltd',   'ful-s1', 'A', '08AAAAA6201A1Z5', '08', 'approved', 'enabled', now(), '0a620000-0000-7000-8000-0000000000a2'),
  ('56200000-0000-7000-8000-000000000002', '0a620000-0000-7000-8000-0000000000a1', 'Ful Two',   'Ful Two Pvt Ltd',   'ful-s2', 'A', '08AAAAA6202A1Z5', '08', 'approved', 'enabled', now(), '0a620000-0000-7000-8000-0000000000a2'),
  ('56200000-0000-7000-8000-000000000003', '0a620000-0000-7000-8000-0000000000a1', 'Ful Three', 'Ful Three Pvt Ltd', 'ful-s3', 'A', '08AAAAA6203A1Z5', '08', 'approved', 'enabled', now(), '0a620000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('66200000-0000-7000-8000-00000000000' || n)::uuid, ('56200000-0000-7000-8000-00000000000' || n)::uuid, 'W' || n, '{"line1":"1 Road"}'::jsonb, '302001'
  from generate_series(1, 3) n;
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('56200000-0000-7000-8000-000000000001', '{SELF}'), ('56200000-0000-7000-8000-000000000002', '{PICKUP}'), ('56200000-0000-7000-8000-000000000003', '{PICKUP}');   -- 0109: checkout never offers HYPERLOCAL; S3's shipment is flipped to HYPERLOCAL below
insert into catalog.category (id, slug, name, path) values ('76200000-0000-7000-8000-000000000001', 'ful-cat', 'Ful Category', 'ful-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('d6200000-0000-7000-8000-00000000000' || n)::uuid, ('56200000-0000-7000-8000-00000000000' || least(n, 3))::uuid, '76200000-0000-7000-8000-000000000001', 'Ful product ' || n, '6913', 'published'
  from generate_series(1, 4) n;
-- products 1 and 2 belong to S1, 3 to S3? keep it explicit: P1 S1, P2 S1, P3 S3 ... P4 S3; S2 gets its own below
update catalog.product set seller_id = '56200000-0000-7000-8000-000000000001' where id in ('d6200000-0000-7000-8000-000000000001', 'd6200000-0000-7000-8000-000000000002');
update catalog.product set seller_id = '56200000-0000-7000-8000-000000000002' where id = 'd6200000-0000-7000-8000-000000000003';
update catalog.product set seller_id = '56200000-0000-7000-8000-000000000003' where id = 'd6200000-0000-7000-8000-000000000004';
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('a6200000-0000-7000-8000-00000000000' || n)::uuid, ('d6200000-0000-7000-8000-00000000000' || n)::uuid, 'F' || n, 'ready', 50000 from generate_series(1, 4) n;
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('e6200000-0000-7000-8000-00000000000' || n)::uuid, p.id, p.seller_id, 'ful-l' || n, 'live' from catalog.product p, generate_series(1, 4) n
 where p.id = ('d6200000-0000-7000-8000-00000000000' || n)::uuid;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('a6200000-0000-7000-8000-00000000000' || n)::uuid, 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a620000-0000-7000-8000-0000000000a2' from generate_series(1, 4) n;
select inventory.receive_stock(('a6200000-0000-7000-8000-00000000000' || n)::uuid,
       (select w.id from parties.seller_warehouse w where w.seller_id = p.seller_id), p.seller_id, 50, '0a620000-0000-7000-8000-0000000000a2')
  from generate_series(1, 4) n join catalog.product p on p.id = ('d6200000-0000-7000-8000-00000000000' || n)::uuid;

insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad620000-0000-7000-8000-00000000000' || n)::uuid, ('c6200000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91993620000' || n, n || ' Main Road', 'Jaipur', '08', '302001' from generate_series(1, 4) n;
insert into cart.cart (id, user_id, pincode)
select ('ca620000-0000-7000-8000-00000000000' || n)::uuid, ('c6200000-0000-7000-8000-00000000000' || n)::uuid, '302001' from generate_series(1, 4) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb620000-0000-7000-8000-00000000000' || n)::uuid, ('ca620000-0000-7000-8000-00000000000' || n)::uuid, ('a6200000-0000-7000-8000-00000000000' || n)::uuid, p.seller_id, 1, '{}', 40000
  from generate_series(1, 4) n join catalog.product p on p.id = ('d6200000-0000-7000-8000-00000000000' || n)::uuid;

-- sellers' people: u1 staff of S1, u2 of S2, u3 of S3, u9 no membership
insert into identity.role (id, code, scope) values ('ae620000-0000-7000-8000-000000000001', 'pgt_ful_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by)
select ('5f620000-0000-7000-8000-00000000000' || n)::uuid, ('c6200000-0000-7000-8000-0000000000e' || n)::uuid, 'seller', ('56200000-0000-7000-8000-00000000000' || n)::uuid,
       'ae620000-0000-7000-8000-000000000001', 'active', '0a620000-0000-7000-8000-0000000000a2' from generate_series(1, 3) n;

-- orders 1 and 2 are S1 (SELF; 2 is turned into made-to-order below), 3 is S2 (PICKUP), 4 is S3 (HYPERLOCAL)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-ful-1', 'cod', 'ad620000-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-ful-2', 'cod', 'ad620000-0000-7000-8000-000000000002');
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-ful-3', 'cod', 'ad620000-0000-7000-8000-000000000003');
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'p4', api.place_order('k-ful-4', 'cod', 'ad620000-0000-7000-8000-000000000004');
reset role;
-- 0109: HYPERLOCAL is never offered at checkout (not built), so the fourth order is placed as PICKUP and then flipped here: this test is about the
-- HYPERLOCAL stage rules, not about how the mode was chosen.
alter table oms.order_item disable trigger order_item_immutable;
update oms.order_item set delivery_mode = 'HYPERLOCAL' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p4');
alter table oms.order_item enable trigger order_item_immutable;
update oms.shipment set delivery_mode = 'HYPERLOCAL' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p4');
-- the second order's item is a made-to-order item (a COD order cannot be placed with one, so the snapshot is flipped here)
alter table oms.order_item disable trigger order_item_immutable;
update oms.order_item set stock_type = 'made_to_order', lead_time_days = 5 where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p2');
alter table oms.order_item enable trigger order_item_immutable;
insert into sh select 's' || right(tag, 1), s.id from res r join oms.shipment s on s.order_id = (r.r ->> 'order_id')::uuid where r.tag in ('p1', 'p2', 'p3', 'p4');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p1')) is not null as c1;
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p2')) is not null as c2;
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p3')) is not null as c3;
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p4')) is not null as c4;
reset role;
select is((select count(*)::int from oms.shipment where id in (select id from sh) and status = 'confirmed'), 4, 'four shipments are confirmed');
select is((select count(*)::int from oms.shipment s join sh on sh.id = s.id where s.delivery_mode = 'SELF'), 2, 'orders 1 and 2 are SELF');

-- ---------- the seller accepts, then who can do what ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment((select id from sh where tag = 's1')) is not null as a1;
select api.seller_accept_shipment((select id from sh where tag = 's2')) is not null as a2;
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select api.seller_accept_shipment((select id from sh where tag = 's3')) is not null as a3;
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-0000000000e3","role":"authenticated"}', true);
select api.seller_accept_shipment((select id from sh where tag = 's4')) is not null as a4;

select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select is(api.seller_shipment_actions((select id from sh where tag = 's1')) -> 'next', '["add_pack_proof","mark_packed"]'::jsonb, 'ready stock after accept: add proof or pack');
select is(api.seller_shipment_actions((select id from sh where tag = 's2')) -> 'next', '["start_production","add_pack_proof"]'::jsonb, 'made-to-order after accept: start production');
select throws_ok(format($q$select api.seller_shipment_actions(%L)$q$, (select id from sh where tag = 's3')), 'P0001', 'not_found', 'another seller''s shipment: not_found');
select throws_ok(format($q$select api.seller_mark_packed(%L)$q$, (select id from sh where tag = 's3')), 'P0001', 'not_found', 'nor can it be packed');
select throws_ok($$select api.seller_mark_packed(null)$$, 'P0001', 'invalid_input', 'null id');
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-0000000000e9","role":"authenticated"}', true);
select throws_ok(format($q$select api.seller_mark_packed(%L)$q$, (select id from sh where tag = 's1')), 'P0001', 'not_found', 'a user with no seller: not_found');
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.seller_mark_packed('00000000-0000-7000-8000-000000000001')$$, 'P0001', 'not_authenticated', 'no user');
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);

-- ---------- ready stock, SELF (shipment 1) ----------
select throws_ok(format($q$select api.seller_mark_packed(%L)$q$, (select id from sh where tag = 's1')), 'P0001', 'pack_proof_required', 'packing needs a pack proof');
select throws_ok(format($q$select api.seller_dispatch(%L)$q$, (select id from sh where tag = 's1')), 'P0001', 'invalid_state', 'dispatch before packed: invalid_state');
select throws_ok(format($q$select api.seller_start_production(%L)$q$, (select id from sh where tag = 's1')), 'P0001', 'invalid_state', 'ready stock has no production step');
select throws_ok(format($q$select api.seller_add_pack_proof(%L, 'nope.webp')$q$, (select id from sh where tag = 's1')), 'P0001', 'invalid_input', 'bad path shape');
select throws_ok(format($q$select api.seller_add_pack_proof(%L, %L)$q$, (select id from sh where tag = 's1'),
  'sellers/56200000-0000-7000-8000-000000000001/shipments/' || (select id from sh where tag = 's1') || '/b6200000-0000-7000-8000-0000000000f9.webp'), 'P0001', 'invalid_input', 'the file must exist in storage');
reset role;
insert into storage.objects (bucket_id, name) select 'pack-proof', 'sellers/56200000-0000-7000-8000-000000000001/shipments/' || id || '/b6200000-0000-7000-8000-0000000000f1.webp' from sh where tag = 's1';
insert into storage.objects (bucket_id, name) select 'pack-proof', 'sellers/56200000-0000-7000-8000-000000000001/shipments/' || id || '/b6200000-0000-7000-8000-0000000000f2.webp' from sh where tag = 's2';
insert into storage.objects (bucket_id, name) select 'pack-proof', 'sellers/56200000-0000-7000-8000-000000000002/shipments/' || id || '/b6200000-0000-7000-8000-0000000000f3.webp' from sh where tag = 's3';
insert into storage.objects (bucket_id, name) select 'pack-proof', 'sellers/56200000-0000-7000-8000-000000000003/shipments/' || id || '/b6200000-0000-7000-8000-0000000000f4.webp' from sh where tag = 's4';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select throws_ok(format($q$select api.seller_add_pack_proof(%L, %L)$q$, (select id from sh where tag = 's1'),
  'sellers/56200000-0000-7000-8000-000000000001/shipments/' || (select id from sh where tag = 's2') || '/b6200000-0000-7000-8000-0000000000f2.webp'), 'P0001', 'invalid_input', 'a photo filed under another shipment is refused');
select is(api.seller_add_pack_proof((select id from sh where tag = 's1'),
  'sellers/56200000-0000-7000-8000-000000000001/shipments/' || (select id from sh where tag = 's1') || '/b6200000-0000-7000-8000-0000000000f1.webp') ->> 'has_pack_proof', 'true', 'pack proof recorded');
select is(api.seller_add_pack_proof((select id from sh where tag = 's1'),
  'sellers/56200000-0000-7000-8000-000000000001/shipments/' || (select id from sh where tag = 's1') || '/b6200000-0000-7000-8000-0000000000f1.webp') ->> 'has_pack_proof', 'true', 'the same photo again is a replay');
select is(api.seller_mark_packed((select id from sh where tag = 's1')) ->> 'status', 'packed', 'seller_accepted -> packed');
select is(api.seller_mark_packed((select id from sh where tag = 's1')) ->> 'status', 'packed', 'replay: still packed');
select is(api.seller_shipment_actions((select id from sh where tag = 's1')) -> 'next', '["add_pack_proof","dispatch"]'::jsonb, 'packed SELF: dispatch');
select is(api.seller_dispatch((select id from sh where tag = 's1')) ->> 'status', 'out_for_delivery', 'SELF dispatch -> out_for_delivery');
select is(api.seller_dispatch((select id from sh where tag = 's1')) ->> 'status', 'out_for_delivery', 'replay');
select is(jsonb_array_length(api.seller_shipment_actions((select id from sh where tag = 's1')) -> 'timeline'), 6, 'timeline holds every event including the pack proof');
reset role;
select is((select version from oms.shipment where id = (select id from sh where tag = 's1')), 5, 'version moved once per real change (confirm, accept, proof, packed, dispatch)');
select is((select count(*)::int from oms.shipment_event where shipment_id = (select id from sh where tag = 's1') and to_status = 'out_for_delivery' and actor_role = 'seller'), 1, 'one event for dispatch');
select is((select count(*)::int from platform.outbox_event where aggregate_type = 'shipment' and aggregate_id = (select id::text from sh where tag = 's1') and event_type = 'shipment.out_for_delivery'), 1, 'one outbox event for dispatch');
select is((select count(*)::int from catalog.media where owner_type = 'shipment' and owner_id = (select id from sh where tag = 's1')), 1, 'one pack-proof media row');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);

-- ---------- made-to-order (shipment 2) ----------
select throws_ok(format($q$select api.seller_mark_packed(%L)$q$, (select id from sh where tag = 's2')), 'P0001', 'invalid_state', 'made-to-order cannot be packed before it is made');
select is(api.seller_start_production((select id from sh where tag = 's2')) ->> 'status', 'in_production', 'start production');
select is(api.seller_start_production((select id from sh where tag = 's2')) ->> 'status', 'in_production', 'replay');
select is(api.seller_shipment_actions((select id from sh where tag = 's2')) -> 'next', '["mark_ready"]'::jsonb, 'in production: mark ready');
select is(api.seller_mark_ready((select id from sh where tag = 's2')) ->> 'status', 'ready', 'ready');
select throws_ok(format($q$select api.seller_mark_packed(%L)$q$, (select id from sh where tag = 's2')), 'P0001', 'pack_proof_required', 'still needs a proof');
select is(api.seller_add_pack_proof((select id from sh where tag = 's2'),
  'sellers/56200000-0000-7000-8000-000000000001/shipments/' || (select id from sh where tag = 's2') || '/b6200000-0000-7000-8000-0000000000f2.webp') ->> 'has_pack_proof', 'true', 'proof added');
select is(api.seller_mark_packed((select id from sh where tag = 's2')) ->> 'status', 'packed', 'ready -> packed');

-- ---------- PICKUP (shipment 3) and HYPERLOCAL (shipment 4) ----------
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select api.seller_add_pack_proof((select id from sh where tag = 's3'),
  'sellers/56200000-0000-7000-8000-000000000002/shipments/' || (select id from sh where tag = 's3') || '/b6200000-0000-7000-8000-0000000000f3.webp') is not null as pr3;
select is(api.seller_mark_packed((select id from sh where tag = 's3')) ->> 'status', 'packed', 'PICKUP packed');
select is(api.seller_dispatch((select id from sh where tag = 's3')) ->> 'status', 'ready_for_pickup', 'PICKUP dispatch -> ready_for_pickup');
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-0000000000e3","role":"authenticated"}', true);
select api.seller_add_pack_proof((select id from sh where tag = 's4'),
  'sellers/56200000-0000-7000-8000-000000000003/shipments/' || (select id from sh where tag = 's4') || '/b6200000-0000-7000-8000-0000000000f4.webp') is not null as pr4;
select is(api.seller_mark_packed((select id from sh where tag = 's4')) ->> 'status', 'packed', 'HYPERLOCAL packed');
select is(api.seller_shipment_actions((select id from sh where tag = 's4')) ->> 'dispatch_supported', 'false', 'dispatch is not offered for HYPERLOCAL');
select throws_ok(format($q$select api.seller_dispatch(%L)$q$, (select id from sh where tag = 's4')), 'P0001', 'mode_not_supported', 'HYPERLOCAL dispatch needs the logistics module');

-- ---------- invoice ----------
select set_config('request.jwt.claims', '{"sub":"c6200000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select ok((api.seller_get_invoice((select id from sh where tag = 's1')) ->> 'number') is not null, 'the seller can read the invoice of their shipment');
select is(api.seller_get_invoice((select id from sh where tag = 's1')) -> 'seller' ->> 'legal_name', 'Ful One Pvt Ltd', 'with the seller''s legal name from the order snapshot');
select is(jsonb_array_length(api.seller_get_invoice((select id from sh where tag = 's1')) -> 'lines'), 1, 'and its lines');
select is((api.seller_get_invoice((select id from sh where tag = 's1')) ->> 'total_paise')::int, 40000, 'and the total');
select throws_ok(format($q$select api.seller_get_invoice(%L)$q$, (select id from sh where tag = 's3')), 'P0001', 'not_found', 'another seller''s invoice: not_found');
select has_function('api', 'seller_get_invoice', array['uuid']::name[], 'invoice RPC present');

select * from finish();
rollback;
