-- pgTAP: api.admin_seller_funnel (migration 0114, DBSCHEMA C-118). Real callers: `authenticated` plus request.jwt.claims. Ids are hex uuids prefixed b7112000.
-- A dev database holds other sellers, so every count is checked as a DELTA against a reading taken after the "no stage" seller exists.
--   Users: 01..07 owners of sellers a1..a7, 09 customer, e1 super_admin, e2 ops_admin, e3 support_agent, ff approver.
--   a1 kyc_pending, submitted             -> kyc_submitted
--   a2 approved, submitted, 1 listing     -> kyc_submitted, kyc_approved, first_listing
--   a3 approved, resubmitted, 5 published, delivered shipment -> submitted, approved, listing, live_5, first_sale
--   a4 approved, 4 published, picked_up_by_customer shipment  -> approved, listing, first_sale   (4 is not 5)
--   a5 on_hold, approved_at set, 5 published                  -> approved, listing               (status is not approved or live)
--   a6 applied only                                           -> nothing (the empty case)
--   a7 approved, 1 published, shipment still confirmed        -> approved, listing               (no sale yet)
begin;
set local search_path to extensions, public;
select no_plan();

-- A. structure and privileges
select has_function('api'::name, 'admin_seller_funnel'::name, array[]::text[], 'api.admin_seller_funnel exists');
select ok(p.prosecdef and p.provolatile = 's' and coalesce(p.proconfig @> array['search_path=""'], false), 'it is STABLE SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = 'admin_seller_funnel';
select is(has_function_privilege(r.rname, 'api.admin_seller_funnel()', 'EXECUTE'), r.expected, r.rname || ' EXECUTE')
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where p.pronamespace = 'api'::regnamespace and a.grantee = 0 and p.proname = 'admin_seller_funnel'),
          0, 'not executable by PUBLIC');

-- B. fixtures: staff, the no-stage seller first
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
insert into auth.users (id, email)
select u::uuid, 'pgt-0114-' || right(u, 2) || '@korza.internal'
  from unnest(array['b7112000-0000-7000-8000-000000000001', 'b7112000-0000-7000-8000-000000000002', 'b7112000-0000-7000-8000-000000000003',
                    'b7112000-0000-7000-8000-000000000004', 'b7112000-0000-7000-8000-000000000005', 'b7112000-0000-7000-8000-000000000006',
                    'b7112000-0000-7000-8000-000000000007', 'b7112000-0000-7000-8000-000000000009', 'b7112000-0000-7000-8000-0000000000e1',
                    'b7112000-0000-7000-8000-0000000000e2', 'b7112000-0000-7000-8000-0000000000e3']) u;
insert into identity.user_profile (user_id, display_name, phone_e164) values
  ('b7112000-0000-7000-8000-000000000009', 'Zz0114 Customer', '+919911200009') on conflict (user_id) do nothing;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('b7112000-0000-7000-8000-0000000000e1', 'super_admin'), ('b7112000-0000-7000-8000-0000000000e2', 'ops_admin'),
               ('b7112000-0000-7000-8000-0000000000e3', 'support_agent')) as u(uid, code)
  join identity.role r on r.code = u.code;

insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, cod_status, approved_at, approved_by, created_by) values
  ('b7112000-0000-7000-8000-0000000000a6', 'b7112000-0000-7000-8000-000000000006', 'Zz0114 Six', 'zz0114-six', 'B', '08', 'applied', 'disabled', null, null, 'b7112000-0000-7000-8000-000000000006');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7112000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
insert into res select 'base', api.admin_seller_funnel();
reset role;

-- the other sellers
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, cod_status, approved_at, approved_by, created_by) values
  ('b7112000-0000-7000-8000-0000000000a1', 'b7112000-0000-7000-8000-000000000001', 'Zz0114 One',   'zz0114-one',   'B', '08', 'kyc_pending', 'disabled', null, null, 'b7112000-0000-7000-8000-000000000001'),
  ('b7112000-0000-7000-8000-0000000000a2', 'b7112000-0000-7000-8000-000000000002', 'Zz0114 Two',   'zz0114-two',   'B', '08', 'approved', 'enabled', now(), 'b7112000-0000-7000-8000-0000000000ff', 'b7112000-0000-7000-8000-000000000002'),
  ('b7112000-0000-7000-8000-0000000000a3', 'b7112000-0000-7000-8000-000000000003', 'Zz0114 Three', 'zz0114-three', 'B', '08', 'approved', 'enabled', now(), 'b7112000-0000-7000-8000-0000000000ff', 'b7112000-0000-7000-8000-000000000003'),
  ('b7112000-0000-7000-8000-0000000000a4', 'b7112000-0000-7000-8000-000000000004', 'Zz0114 Four',  'zz0114-four',  'B', '08', 'approved', 'enabled', now(), 'b7112000-0000-7000-8000-0000000000ff', 'b7112000-0000-7000-8000-000000000004'),
  ('b7112000-0000-7000-8000-0000000000a5', 'b7112000-0000-7000-8000-000000000005', 'Zz0114 Five',  'zz0114-five',  'B', '08', 'on_hold', 'disabled', now(), 'b7112000-0000-7000-8000-0000000000ff', 'b7112000-0000-7000-8000-000000000005'),
  ('b7112000-0000-7000-8000-0000000000a7', 'b7112000-0000-7000-8000-000000000007', 'Zz0114 Seven', 'zz0114-seven', 'B', '08', 'approved', 'enabled', now(), 'b7112000-0000-7000-8000-0000000000ff', 'b7112000-0000-7000-8000-000000000007');
-- a3, a4 and a7 sell, so they need a tax identity (api.place_order refuses a seller without one)
update parties.seller set tax_segment = 'A', gstin = '08AAAAA112' || right(id::text, 1) || 'A1Z5' where id::text like 'b7112000-%a3' or id::text like 'b7112000-%a4' or id::text like 'b7112000-%a7';
insert into parties.seller_application_event (id, seller_id, kind, from_status, to_status, actor_user_id) values
  (gen_random_uuid(), 'b7112000-0000-7000-8000-0000000000a1', 'submitted',   'applied', 'kyc_pending', 'b7112000-0000-7000-8000-000000000001'),
  (gen_random_uuid(), 'b7112000-0000-7000-8000-0000000000a2', 'submitted',   'applied', 'kyc_pending', 'b7112000-0000-7000-8000-000000000002'),
  (gen_random_uuid(), 'b7112000-0000-7000-8000-0000000000a2', 'submitted',   'applied', 'kyc_pending', 'b7112000-0000-7000-8000-000000000002'),   -- twice: one seller counts once
  (gen_random_uuid(), 'b7112000-0000-7000-8000-0000000000a3', 'resubmitted', 'kyc_info_needed', 'kyc_pending', 'b7112000-0000-7000-8000-000000000003'),
  (gen_random_uuid(), 'b7112000-0000-7000-8000-0000000000a6', 'created',     null, 'applied', 'b7112000-0000-7000-8000-000000000006');             -- not a submission

insert into catalog.category (id, slug, name, path) values ('b7112000-0000-7000-8000-0000000000c0', 'zz0114-cat', 'Zz0114 Category', 'zz0114-cat');
-- products: a2 one draft; a3 five (11..15), a4 four (21..24), a5 five (31..35), a7 one (41); all published except a2's
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('b7112000-0000-7000-8000-0000000003' || lpad(n::text, 2, '0'))::uuid, ('b7112000-0000-7000-8000-0000000000a' || r.s)::uuid,
       'b7112000-0000-7000-8000-0000000000c0', 'Zz0114 product ' || r.s || '-' || n, '9403', case when r.s = 2 then 'draft' else 'published' end
  from (values (2, 1, 1), (3, 11, 15), (4, 21, 24), (5, 31, 35), (7, 41, 41)) r(s, lo, hi), generate_series(r.lo, r.hi) n;
-- one listing per seller that has one (its first product)
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('b7112000-0000-7000-8000-0000000004' || lpad(r.n::text, 2, '0'))::uuid, ('b7112000-0000-7000-8000-0000000003' || lpad(r.n::text, 2, '0'))::uuid,
       ('b7112000-0000-7000-8000-0000000000a' || r.s)::uuid, 'zz0114-l' || r.n, case when r.s = 2 then 'in_review' else 'live' end
  from (values (2, 1), (3, 11), (4, 21), (5, 31), (7, 41)) r(s, n);

-- a3, a4 and a7 each sell their first product in one COD order (one shipment per seller)
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('b7112000-0000-7000-8000-0000000000b' || r.s)::uuid, ('b7112000-0000-7000-8000-0000000000a' || r.s)::uuid, 'W1', '{"city":"Jaipur"}', '302001'
  from (values (3), (4), (7)) r(s);
insert into parties.seller_delivery_settings (seller_id, modes)
select ('b7112000-0000-7000-8000-0000000000a' || r.s)::uuid, '{SELF}' from (values (3), (4), (7)) r(s);
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, mrp_paise)
select ('b7112000-0000-7000-8000-0000000005' || lpad(r.n::text, 2, '0'))::uuid, ('b7112000-0000-7000-8000-0000000003' || lpad(r.n::text, 2, '0'))::uuid, 'S' || r.n, '{}', 'ready', 90000
  from (values (11), (21), (41)) r(n);
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('b7112000-0000-7000-8000-0000000005' || lpad(r.n::text, 2, '0'))::uuid, 80000, 90000, tstzrange(now() - interval '1 day', null, '[)'), 'b7112000-0000-7000-8000-0000000000ff'
  from (values (11), (21), (41)) r(n);
select inventory.receive_stock(('b7112000-0000-7000-8000-0000000005' || lpad(r.n::text, 2, '0'))::uuid, ('b7112000-0000-7000-8000-0000000000b' || r.s)::uuid,
                               ('b7112000-0000-7000-8000-0000000000a' || r.s)::uuid, 50, 'b7112000-0000-7000-8000-0000000000ff')
  from (values (3, 11), (4, 21), (7, 41)) r(s, n);
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('b7112000-0000-7000-8000-0000000000d1', 'b7112000-0000-7000-8000-000000000009', 'Zz0114 Customer', '+919911200009', '112 Test Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values ('b7112000-0000-7000-8000-0000000000d2', 'b7112000-0000-7000-8000-000000000009', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('b7112000-0000-7000-8000-0000000006' || lpad(r.n::text, 2, '0'))::uuid, 'b7112000-0000-7000-8000-0000000000d2',
       ('b7112000-0000-7000-8000-0000000005' || lpad(r.n::text, 2, '0'))::uuid, ('b7112000-0000-7000-8000-0000000000a' || r.s)::uuid, 1, '{}', 80000
  from (values (3, 11), (4, 21), (7, 41)) r(s, n);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7112000-0000-7000-8000-000000000009","role":"authenticated","aal":"aal2"}', true);
select api.place_order('zz0114-k-o1', 'cod', 'b7112000-0000-7000-8000-0000000000d1');
reset role;
update oms.shipment set delivered_at = now() where seller_id = 'b7112000-0000-7000-8000-0000000000a3';
update oms.shipment set status = 'picked_up_by_customer' where seller_id = 'b7112000-0000-7000-8000-0000000000a4';
update oms.shipment set status = 'confirmed' where seller_id = 'b7112000-0000-7000-8000-0000000000a7';
select is((select count(*)::int from oms.shipment where seller_id::text like 'b7112000-%'), 3, 'B. the order made three shipments, one per seller');

-- C. permission
set local role anon;
select throws_ok($$select api.admin_seller_funnel()$$, '42501', null, 'C. anon cannot call it');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_seller_funnel()$$, 'P0001', 'not_authenticated', 'C. without a subject: not_authenticated');
select set_config('request.jwt.claims', '{"sub":"b7112000-0000-7000-8000-0000000000e3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_seller_funnel()$$, 'P0001', 'forbidden', 'C. support_agent (no sellers.view): forbidden');
select set_config('request.jwt.claims', '{"sub":"b7112000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_seller_funnel()$$, 'P0001', 'forbidden', 'C. a seller owner: forbidden');
select set_config('request.jwt.claims', '{"sub":"b7112000-0000-7000-8000-000000000009","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_seller_funnel()$$, 'P0001', 'forbidden', 'C. a customer: forbidden');
select set_config('request.jwt.claims', '{"sub":"b7112000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_seller_funnel()$$, 'P0001', 'forbidden', 'C. super_admin with an AAL1 token: forbidden');
select set_config('request.jwt.claims', '{"sub":"b7112000-0000-7000-8000-0000000000e2","role":"authenticated","aal":"aal2"}', true);
insert into res select 'after', api.admin_seller_funnel();
reset role;

-- D. counts, as deltas against the reading taken after the no-stage seller existed
select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'after')) k),
          array['as_of', 'first_listing', 'first_sale', 'kyc_approved', 'kyc_submitted', 'lead', 'live_5_products'], 'D. the output keys are exactly the contract keys');
select is((select r -> 'lead' from res where tag = 'after'), 'null'::jsonb, 'D. lead is null: no table records it, never a made-up number');
select is((select (a.r ->> 'kyc_submitted')::int - (b.r ->> 'kyc_submitted')::int from res a, res b where a.tag = 'after' and b.tag = 'base'), 3,
          'D. kyc_submitted +3 (a1, a2 once although it has two events, a3 resubmitted; a6 only "created")');
select is((select (a.r ->> 'kyc_approved')::int - (b.r ->> 'kyc_approved')::int from res a, res b where a.tag = 'after' and b.tag = 'base'), 5,
          'D. kyc_approved +5 (a2, a3, a4, a5 on hold, a7; not a1 or a6)');
select is((select (a.r ->> 'first_listing')::int - (b.r ->> 'first_listing')::int from res a, res b where a.tag = 'after' and b.tag = 'base'), 5,
          'D. first_listing +5 (a2 in review, a3, a4, a5, a7)');
select is((select (a.r ->> 'live_5_products')::int - (b.r ->> 'live_5_products')::int from res a, res b where a.tag = 'after' and b.tag = 'base'), 1,
          'D. live_5_products +1: a3 only (a4 has 4, a5 has 5 but is on hold)');
select is((select (a.r ->> 'first_sale')::int - (b.r ->> 'first_sale')::int from res a, res b where a.tag = 'after' and b.tag = 'base'), 2,
          'D. first_sale +2: a3 (delivered_at) and a4 (picked_up_by_customer); a7 is still confirmed');

-- the empty case: the seller with no stage (a6) is already in the base reading; a reading as a seller-free change adds nothing
select is((select count(*)::int from parties.seller s where s.id = 'b7112000-0000-7000-8000-0000000000a6'), 1, 'D. the no-stage seller exists in both readings');

-- no seller id and no personal field anywhere in the output
select is((select r::text ~* '(b7112000|seller_id|display_name|zz0114|phone|email|slug|@)' from res where tag = 'after'), false, 'D. no seller id, name, slug, phone or email appears in the output');
select is((select bool_and(jsonb_typeof(v) in ('number', 'null', 'string')) from res, jsonb_each(r) e(k, v) where tag = 'after'), true, 'D. every value is a plain count, null or the timestamp');

-- a boundary: the fifth published product moves a4 into the stage
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('b7112000-0000-7000-8000-000000000325', 'b7112000-0000-7000-8000-0000000000a4', 'b7112000-0000-7000-8000-0000000000c0', 'Zz0114 product 4-fifth', '9403', 'published');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7112000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
insert into res select 'fifth', api.admin_seller_funnel();
reset role;
select is((select (a.r ->> 'live_5_products')::int - (b.r ->> 'live_5_products')::int from res a, res b where a.tag = 'fifth' and b.tag = 'after'), 1,
          'D. a fifth published product moves a4 into live_5_products');
update catalog.product set status = 'paused' where id = 'b7112000-0000-7000-8000-000000000325';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7112000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
insert into res select 'paused', api.admin_seller_funnel();
reset role;
select is((select (a.r ->> 'live_5_products')::int - (b.r ->> 'live_5_products')::int from res a, res b where a.tag = 'paused' and b.tag = 'after'), 0,
          'D. live_5_products is "currently": pausing the fifth product moves a4 back out');

select * from finish();
rollback;
