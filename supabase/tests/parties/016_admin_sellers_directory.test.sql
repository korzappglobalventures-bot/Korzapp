-- pgTAP: admin Sellers directory (migration 0111, DBSCHEMA C-115): api.admin_sellers_list and api.admin_seller_detail, permission sellers.view.
-- Real callers: `authenticated` plus request.jwt.claims. Ids are hex uuids prefixed b6111000 (b6111000-0000-7000-8000-0000000000XX). All rolled back.
--   Users: 01..06 owners of sellers a1..a6, 09 customer, a1 super_admin, a2 ops_admin, a3 support_agent (no sellers.view), ff approver.
--   Sellers: a1 Alpha (A, approved, Jaipur, badge, bank, profile, one order, grievances, tickets), a2 Beta (B, approved, Udaipur, open maker request),
--            a3 Gamma (C, on_hold), a4 Delta (B, approved, no warehouse), a5 Pending (kyc_pending: outside the directory), a6 "100% Cotton" (B, approved).
-- The names all carry the marker "zz0111", so a dev database holding other sellers does not disturb the totals.
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure, privileges, seed
-- ============================================================================
select has_function('api'::name, 'admin_sellers_list'::name, array['text', 'text', 'text', 'text', 'integer', 'jsonb'], 'api.admin_sellers_list exists');
select has_function('api'::name, 'admin_seller_detail'::name, array['uuid'], 'api.admin_seller_detail exists');
select ok(p.prosecdef and p.provolatile = 's' and coalesce(p.proconfig @> array['search_path=""'], false),
          'the list is STABLE SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = 'admin_sellers_list';
select ok(p.prosecdef and p.provolatile = 'v' and coalesce(p.proconfig @> array['search_path=""'], false),
          'the detail is VOLATILE SECURITY DEFINER with an empty search_path (it writes the audit row)')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = 'admin_seller_detail';
select is(has_function_privilege(r.rname, f.sig, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.sig)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected),
       (values ('api.admin_sellers_list(text, text, text, text, int, jsonb)'), ('api.admin_seller_detail(uuid)')) f(sig);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'api'::regnamespace and a.grantee = 0 and p.proname in ('admin_sellers_list', 'admin_seller_detail')),
          0, 'neither function is executable by PUBLIC');
select is(has_function_privilege('authenticated', 'parties.admin_sellers_match(text, text, text)', 'EXECUTE')
          or has_function_privilege('authenticated', 'parties.seller_home_city(uuid)', 'EXECUTE')
          or has_function_privilege('authenticated', 'parties.seller_badge_on(uuid)', 'EXECUTE'), false, 'the helpers have no client grant');
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'sellers.view'),
          array['ops_admin', 'super_admin']::text[], 'sellers.view is seeded to super_admin and ops_admin only');

-- ============================================================================
-- B. Fixtures (as the migrating role)
-- ============================================================================
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into auth.users (id, email)
select u::uuid, 'pgt-0111-' || right(u, 2) || '@korza.internal'
  from unnest(array['b6111000-0000-7000-8000-000000000001', 'b6111000-0000-7000-8000-000000000002', 'b6111000-0000-7000-8000-000000000003',
                    'b6111000-0000-7000-8000-000000000004', 'b6111000-0000-7000-8000-000000000005', 'b6111000-0000-7000-8000-000000000006',
                    'b6111000-0000-7000-8000-000000000009', 'b6111000-0000-7000-8000-0000000000a1', 'b6111000-0000-7000-8000-0000000000a2',
                    'b6111000-0000-7000-8000-0000000000a3']) u;
insert into identity.user_profile (user_id, display_name, phone_e164) values
  ('b6111000-0000-7000-8000-000000000009', 'Zz0111 Customer', '+919911100009'),
  ('b6111000-0000-7000-8000-000000000001', 'Zz0111 Owner One', '+919911100001')
on conflict (user_id) do nothing;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('b6111000-0000-7000-8000-0000000000a1', 'super_admin'), ('b6111000-0000-7000-8000-0000000000a2', 'ops_admin'),
               ('b6111000-0000-7000-8000-0000000000a3', 'support_agent')) as u(uid, code)
  join identity.role r on r.code = u.code;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, udyam_number, enrolment_number, pan_enc, pan_last4,
                            home_state_code, status, approved_at, approved_by, created_by, created_at) values
  ('b6111000-0000-7000-8000-0000000000a1', 'b6111000-0000-7000-8000-000000000001', 'Zz0111 Alpha', 'Zz0111 Alpha Pvt Ltd', 'zz0111-alpha', 'A',
   '08AAAAA0111A1Z5', 'UDYAM-RJ-17-0011155', null, '\x01', 'K12Z', '08', 'approved', now(), 'b6111000-0000-7000-8000-0000000000ff',
   'b6111000-0000-7000-8000-000000000001', now() - interval '3 days'),
  ('b6111000-0000-7000-8000-0000000000a2', 'b6111000-0000-7000-8000-000000000002', 'Zz0111 Beta', null, 'zz0111-beta', 'B',
   null, null, null, null, null, '08', 'approved', now(), 'b6111000-0000-7000-8000-0000000000ff',
   'b6111000-0000-7000-8000-000000000002', now() - interval '2 days'),
  ('b6111000-0000-7000-8000-0000000000a3', 'b6111000-0000-7000-8000-000000000003', 'Zz0111 Gamma', null, 'zz0111-gamma', 'C',
   null, null, 'ENR-0111-7788', null, null, '08', 'on_hold', null, null,
   'b6111000-0000-7000-8000-000000000003', now() - interval '1 day'),
  ('b6111000-0000-7000-8000-0000000000a4', 'b6111000-0000-7000-8000-000000000004', 'Zz0111 Delta', null, 'zz0111-delta', 'B',
   null, null, null, null, null, '08', 'approved', now(), 'b6111000-0000-7000-8000-0000000000ff',
   'b6111000-0000-7000-8000-000000000004', now() - interval '4 days'),
  ('b6111000-0000-7000-8000-0000000000a5', 'b6111000-0000-7000-8000-000000000005', 'Zz0111 Pending', null, 'zz0111-pending', 'B',
   null, null, null, null, null, '08', 'kyc_pending', null, null,
   'b6111000-0000-7000-8000-000000000005', now() - interval '6 days'),
  ('b6111000-0000-7000-8000-0000000000a6', 'b6111000-0000-7000-8000-000000000006', 'Zz0111 100% Cotton', null, 'zz0111-cotton', 'B',
   null, null, null, null, null, '08', 'approved', now(), 'b6111000-0000-7000-8000-0000000000ff',
   'b6111000-0000-7000-8000-000000000006', now() - interval '5 days');

update parties.seller set cod_status = 'enabled' where id = 'b6111000-0000-7000-8000-0000000000a1';
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('b6111000-0000-7000-8000-0000000000b1', 'b6111000-0000-7000-8000-0000000000a1', 'W1', '{"city":"Jaipur"}', '302001'),
  ('b6111000-0000-7000-8000-0000000000b2', 'b6111000-0000-7000-8000-0000000000a2', 'W1', '{"city":"Udaipur"}', '313001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('b6111000-0000-7000-8000-0000000000a1', '{SELF}');

insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, status, is_primary, created_at) values
  ('b6111000-0000-7000-8000-0000000000c1', 'b6111000-0000-7000-8000-0000000000a1', 'Holder Zz0111', 'HDFC0001111', '\x02', '4321', 'verified', true,  now() - interval '10 days'),
  ('b6111000-0000-7000-8000-0000000000c2', 'b6111000-0000-7000-8000-0000000000a1', 'Holder Zz0111', 'HDFC0001111', '\x03', '9999', 'retired',  false, now() - interval '20 days'),
  ('b6111000-0000-7000-8000-0000000000c3', 'b6111000-0000-7000-8000-0000000000a1', 'Holder Zz0111', 'HDFC0001111', '\x04', '7777', 'pending',  false, now() - interval '1 day');

insert into parties.seller_maker_verification (id, seller_id, method, status, badge_valid_to) values
  ('b6111000-0000-7000-8000-0000000000d1', 'b6111000-0000-7000-8000-0000000000a1', 'field_visit', 'passed', (now() at time zone 'Asia/Kolkata')::date + 100),
  ('b6111000-0000-7000-8000-0000000000d2', 'b6111000-0000-7000-8000-0000000000a2', 'sample_review', 'pending', null),
  ('b6111000-0000-7000-8000-0000000000d3', 'b6111000-0000-7000-8000-0000000000a4', 'field_visit', 'passed', (now() at time zone 'Asia/Kolkata')::date - 1);

insert into parties.seller_profile (seller_id, logo_path, description, maker_story, grievance_name, grievance_phone, grievance_email, version) values
  ('b6111000-0000-7000-8000-0000000000a1', 'sellers/b6111000-0000-7000-8000-0000000000a1/logo/b6111000-0000-7000-8000-0000000000e1.webp',
   'Zz0111 shop text', 'Zz0111 story text', 'Grievance Person', '+919911100077', 'grievance-0111@example.test', 1);

insert into parties.seller_application_event (id, seller_id, kind, from_status, to_status, actor_user_id, reason) values
  ('b6111000-0000-7000-8000-0000000000f1', 'b6111000-0000-7000-8000-0000000000a1', 'created', null, 'applied', 'b6111000-0000-7000-8000-000000000001', null),
  ('b6111000-0000-7000-8000-0000000000f2', 'b6111000-0000-7000-8000-0000000000a1', 'approved', 'kyc_pending', 'approved', 'b6111000-0000-7000-8000-0000000000ff', 'Zz0111 looks fine');

-- products of Alpha: one published, one draft
insert into catalog.category (id, slug, name, path) values ('b6111000-0000-7000-8000-0000000000e2', 'zz0111-cat', 'Zz0111 Category', 'zz0111-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('b6111000-0000-7000-8000-0000000000e3', 'b6111000-0000-7000-8000-0000000000a1', 'b6111000-0000-7000-8000-0000000000e2', 'Teak stool', '9403', 'published'),
  ('b6111000-0000-7000-8000-0000000000e4', 'b6111000-0000-7000-8000-0000000000a1', 'b6111000-0000-7000-8000-0000000000e2', 'Draft stool', '9403', 'draft');
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, mrp_paise) values
  ('b6111000-0000-7000-8000-0000000000e5', 'b6111000-0000-7000-8000-0000000000e3', 'TS', '{"finish":"natural"}', 'ready', 90000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('b6111000-0000-7000-8000-0000000000e6', 'b6111000-0000-7000-8000-0000000000e3', 'b6111000-0000-7000-8000-0000000000a1', 'zz0111-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('b6111000-0000-7000-8000-0000000000e5', 80000, 90000, tstzrange(now() - interval '1 day', null, '[)'), 'b6111000-0000-7000-8000-0000000000ff');
select inventory.receive_stock('b6111000-0000-7000-8000-0000000000e5', 'b6111000-0000-7000-8000-0000000000b1', 'b6111000-0000-7000-8000-0000000000a1', 50, 'b6111000-0000-7000-8000-0000000000ff');

-- one customer order for Alpha, placed through the real api.place_order
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('b6111000-0000-7000-8000-0000000000e7', 'b6111000-0000-7000-8000-000000000009', 'Zz0111 Customer', '+919911100009', '111 Test Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values ('b6111000-0000-7000-8000-0000000000e8', 'b6111000-0000-7000-8000-000000000009', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise) values
  ('b6111000-0000-7000-8000-0000000000e9', 'b6111000-0000-7000-8000-0000000000e8', 'b6111000-0000-7000-8000-0000000000e5', 'b6111000-0000-7000-8000-0000000000a1', 1, '{}', 80000);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b6111000-0000-7000-8000-000000000009","role":"authenticated","aal":"aal2"}', true);
select api.place_order('zz0111-k-o1', 'cod', 'b6111000-0000-7000-8000-0000000000e7');
reset role;

-- grievances about Alpha (one open, one resolved) and tickets raised by Alpha's owner (one open, one closed)
alter table support.grievance disable trigger grievance_rate_guard;
insert into support.grievance (id, grievance_no, complainant_name, complainant_contact, against_type, seller_id, description,
                               status, received_at, acknowledge_due_at, resolve_due_at) values
  ('b6111000-0000-7000-8000-0000000000f3', 'ZZ0111-G1', 'Zz0111 Person', 'zz0111-g1@example.test', 'seller', 'b6111000-0000-7000-8000-0000000000a1', 'open one',
   'received', now(), now() + interval '2 days', now() + interval '29 days'),
  ('b6111000-0000-7000-8000-0000000000f4', 'ZZ0111-G2', 'Zz0111 Person', 'zz0111-g2@example.test', 'seller', 'b6111000-0000-7000-8000-0000000000a1', 'done one',
   'resolved', now() - interval '5 days', now() - interval '3 days', now() + interval '24 days');
alter table support.grievance enable trigger grievance_rate_guard;
insert into support.ticket (id, ticket_no, requester_id, requester_type, seller_id, category, channel, subject, status) values
  ('b6111000-0000-7000-8000-0000000000f5', 'ZZ0111-T1', 'b6111000-0000-7000-8000-000000000001', 'seller', 'b6111000-0000-7000-8000-0000000000a1', 'other', 'web', 'open ticket', 'open'),
  ('b6111000-0000-7000-8000-0000000000f6', 'ZZ0111-T2', 'b6111000-0000-7000-8000-000000000001', 'seller', 'b6111000-0000-7000-8000-0000000000a1', 'other', 'web', 'closed ticket', 'closed');

-- ============================================================================
-- C. Authentication, input and permission
-- ============================================================================
set local role anon;
select throws_ok($$select api.admin_sellers_list()$$, '42501', null, 'C. anon cannot call the list');
select throws_ok($$select api.admin_seller_detail('b6111000-0000-7000-8000-0000000000a1')$$, '42501', null, 'C. anon cannot call the detail');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_sellers_list()$$, 'P0001', 'not_authenticated', 'C. list without a subject: not_authenticated');
select throws_ok($$select api.admin_seller_detail('b6111000-0000-7000-8000-0000000000a1')$$, 'P0001', 'not_authenticated', 'C. detail without a subject: not_authenticated');
-- roles that must be refused
select set_config('request.jwt.claims', '{"sub":"b6111000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_sellers_list()$$, 'P0001', 'forbidden', 'C. support_agent (no sellers.view): list forbidden');
select throws_ok($$select api.admin_seller_detail('b6111000-0000-7000-8000-0000000000a1')$$, 'P0001', 'forbidden', 'C. support_agent: detail forbidden');
select set_config('request.jwt.claims', '{"sub":"b6111000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_sellers_list()$$, 'P0001', 'forbidden', 'C. a seller owner: list forbidden');
select throws_ok($$select api.admin_seller_detail('b6111000-0000-7000-8000-0000000000a1')$$, 'P0001', 'forbidden', 'C. a seller owner: detail forbidden, even for their own shop');
select set_config('request.jwt.claims', '{"sub":"b6111000-0000-7000-8000-000000000009","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_sellers_list()$$, 'P0001', 'forbidden', 'C. a customer: list forbidden');
-- the right role, but a token below AAL2 (0040)
select set_config('request.jwt.claims', '{"sub":"b6111000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_sellers_list()$$, 'P0001', 'forbidden', 'C. super_admin with an AAL1 token: list forbidden');
select throws_ok($$select api.admin_seller_detail('b6111000-0000-7000-8000-0000000000a1')$$, 'P0001', 'forbidden', 'C. super_admin with an AAL1 token: detail forbidden');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'parties.seller.directory_view'
            and target_id like 'b6111000-%'), 0, 'C. no audit row was written by any refused call');

-- input checks, as ops_admin
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b6111000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_sellers_list(null, 'kyc_pending')$$, 'P0001', 'invalid_input', 'C. a status outside the directory subset: invalid_input');
select throws_ok($$select api.admin_sellers_list(null, null, 'Z')$$, 'P0001', 'invalid_input', 'C. a bad segment: invalid_input');
select throws_ok($$select api.admin_sellers_list(null, null, null, 'oldest')$$, 'P0001', 'invalid_input', 'C. a bad sort: invalid_input');
select throws_ok($$select api.admin_sellers_list(null, null, null, 'newest', 0)$$, 'P0001', 'invalid_input', 'C. limit 0: invalid_input');
select throws_ok($$select api.admin_sellers_list(null, null, null, 'newest', 51)$$, 'P0001', 'invalid_input', 'C. limit 51: invalid_input');
select throws_ok($$select api.admin_sellers_list(repeat('x', 81))$$, 'P0001', 'invalid_input', 'C. a search longer than 80 characters: invalid_input');
select throws_ok($$select api.admin_sellers_list(null, null, null, 'newest', 5, '{"k":"nope","id":"nope"}')$$, 'P0001', 'invalid_input', 'C. a malformed cursor: invalid_input');
select throws_ok($$select api.admin_sellers_list(null, null, null, 'newest', 5, '{"id":"b6111000-0000-7000-8000-0000000000a1"}')$$, 'P0001', 'invalid_input', 'C. a cursor without a key: invalid_input');
select throws_ok($$select api.admin_seller_detail(null)$$, 'P0001', 'invalid_input', 'C. a null seller id: invalid_input');
select throws_ok($$select api.admin_seller_detail('b6111000-0000-7000-8000-0000000000ee')$$, 'P0001', 'not_found', 'C. an unknown seller id: not_found');
select throws_ok($$select api.admin_seller_detail('b6111000-0000-7000-8000-0000000000a5')$$, 'P0001', 'not_found', 'C. a seller still in KYC: not_found (like an unknown id)');
reset role;

-- ============================================================================
-- D. List: search, filters, sort, paging, total
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b6111000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
insert into res select 'all',  api.admin_sellers_list('zz0111');
insert into res select 'p1',   api.admin_sellers_list('zz0111', null, null, 'newest', 2);
insert into res select 'p2',   api.admin_sellers_list('zz0111', null, null, 'newest', 2, (select r -> 'next' from res where tag = 'p1'));
insert into res select 'p3',   api.admin_sellers_list('zz0111', null, null, 'newest', 2, (select r -> 'next' from res where tag = 'p2'));
insert into res select 'n1',   api.admin_sellers_list('zz0111', null, null, 'name', 2);
insert into res select 'n2',   api.admin_sellers_list('zz0111', null, null, 'name', 2, (select r -> 'next' from res where tag = 'n1'));
insert into res select 'n3',   api.admin_sellers_list('zz0111', null, null, 'name', 2, (select r -> 'next' from res where tag = 'n2'));
insert into res select 'slug', api.admin_sellers_list('ZZ0111-ALPHA');
insert into res select 'city', api.admin_sellers_list('udaipur');
insert into res select 'hold', api.admin_sellers_list('zz0111', 'on_hold');
insert into res select 'segC', api.admin_sellers_list('zz0111', null, 'C');
insert into res select 'pct',  api.admin_sellers_list('100%');
insert into res select 'lone', api.admin_sellers_list('%');
insert into res select 'none', api.admin_sellers_list('zz0111-no-such-seller');
reset role;

select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'all')) k),
          array['items', 'next', 'total', 'total_capped'], 'D. list top-level keys are exactly the contract keys');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'items' -> 0 from res where tag = 'all')) k),
          array['city', 'created_at', 'display_name', 'seller_id', 'slug', 'status', 'tax_segment', 'verified_maker'],
          'D. list item keys are exactly the contract keys (no tax identifier, no legal name)');
select is((select r ->> 'total' from res where tag = 'all'), '5', 'D. five sellers match: the KYC applicant is outside the directory');
select is((select r ->> 'total_capped' from res where tag = 'all'), 'false', 'D. the total is not capped');
select is((select r -> 'next' from res where tag = 'all'), 'null'::jsonb, 'D. a page that holds everything has no next cursor');
select is((select string_agg(i ->> 'display_name', '|' order by o) from res, jsonb_array_elements(r -> 'items') with ordinality t(i, o) where tag = 'all'),
          'Zz0111 Gamma|Zz0111 Beta|Zz0111 Alpha|Zz0111 Delta|Zz0111 100% Cotton', 'D. newest first');
select is((select string_agg(i ->> 'display_name', '|' order by o) from res, jsonb_array_elements(r -> 'items') with ordinality t(i, o) where tag = 'p1'),
          'Zz0111 Gamma|Zz0111 Beta', 'D. newest, page 1');
select is((select string_agg(i ->> 'display_name', '|' order by o) from res, jsonb_array_elements(r -> 'items') with ordinality t(i, o) where tag = 'p2'),
          'Zz0111 Alpha|Zz0111 Delta', 'D. newest, page 2: no repeat, no gap');
select is((select string_agg(i ->> 'display_name', '|' order by o) from res, jsonb_array_elements(r -> 'items') with ordinality t(i, o) where tag = 'p3'),
          'Zz0111 100% Cotton', 'D. newest, page 3');
select is((select r -> 'next' from res where tag = 'p3'), 'null'::jsonb, 'D. the last page has no next cursor');
select is((select r ->> 'total' from res where tag = 'p2'), '5', 'D. the total stays the same on a later page');
select is((select string_agg(i ->> 'display_name', '|' order by o) from res, jsonb_array_elements(r -> 'items') with ordinality t(i, o) where tag = 'n1'),
          'Zz0111 100% Cotton|Zz0111 Alpha', 'D. by name, page 1');
select is((select string_agg(i ->> 'display_name', '|' order by o) from res, jsonb_array_elements(r -> 'items') with ordinality t(i, o) where tag = 'n2'),
          'Zz0111 Beta|Zz0111 Delta', 'D. by name, page 2');
select is((select string_agg(i ->> 'display_name', '|' order by o) from res, jsonb_array_elements(r -> 'items') with ordinality t(i, o) where tag = 'n3'),
          'Zz0111 Gamma', 'D. by name, page 3');
select is((select r -> 'next' from res where tag = 'n3'), 'null'::jsonb, 'D. by name, the last page has no next cursor');
select is((select jsonb_array_length(r -> 'items') from res where tag = 'slug'), 1, 'D. search by slug, case-insensitive');
select is((select coalesce(array_agg(x ->> 'display_name' order by x ->> 'display_name'), '{}') from res, jsonb_array_elements(r -> 'items') x where tag = 'city' and x ->> 'display_name' like 'Zz0111%'), array['Zz0111 Beta'], 'D. search by city finds the seller of that warehouse (among this file''s sellers; a real seller in the same city may appear too)');
select is((select x ->> 'city' from res, jsonb_array_elements(r -> 'items') x where tag = 'city' and x ->> 'display_name' = 'Zz0111 Beta'), 'Udaipur', 'D. the city comes from the active pickup warehouse');
select is((select r -> 'items' -> 0 ->> 'status' from res where tag = 'hold'), 'on_hold', 'D. status filter: on_hold');
select is((select r ->> 'total' from res where tag = 'hold'), '1', 'D. status filter total');
select is((select r -> 'items' -> 0 ->> 'display_name' from res where tag = 'segC'), 'Zz0111 Gamma', 'D. segment filter: C');
select is((select r ->> 'total' from res where tag = 'segC'), '1', 'D. segment filter total');
select is((select coalesce(array_agg(x ->> 'display_name' order by x ->> 'display_name'), '{}') from res, jsonb_array_elements(r -> 'items') x where tag = 'pct' and x ->> 'display_name' like 'Zz0111%'), array['Zz0111 100% Cotton'], 'D. a search with a percent sign matches the text');
select is((select coalesce(array_agg(x ->> 'display_name' order by x ->> 'display_name'), '{}') from res, jsonb_array_elements(r -> 'items') x where tag = 'lone' and x ->> 'display_name' like 'Zz0111%'), array['Zz0111 100% Cotton'], 'D. a lone percent sign is a literal, not a wildcard: of this file''s sellers only the name that holds it');
select is((select r ->> 'total' from res where tag = 'none'), '0', 'D. no match: total 0');
select is((select r -> 'items' from res where tag = 'none'), '[]'::jsonb, 'D. no match: empty items');
select is((select (i ->> 'verified_maker')::boolean from res, jsonb_array_elements(r -> 'items') i where tag = 'all' and i ->> 'display_name' = 'Zz0111 Alpha'),
          true, 'D. a valid badge shows as verified_maker');
select is((select (i ->> 'verified_maker')::boolean from res, jsonb_array_elements(r -> 'items') i where tag = 'all' and i ->> 'display_name' = 'Zz0111 Delta'),
          false, 'D. an expired badge does not');
select is((select (i ->> 'verified_maker')::boolean from res, jsonb_array_elements(r -> 'items') i where tag = 'all' and i ->> 'display_name' = 'Zz0111 Beta'),
          false, 'D. a pending request is not a badge');
select is((select i -> 'city' from res, jsonb_array_elements(r -> 'items') i where tag = 'all' and i ->> 'display_name' = 'Zz0111 Delta'),
          'null'::jsonb, 'D. a seller without a warehouse has a null city');
select is((select count(*)::int from audit.audit_log where action = 'parties.seller.directory_view' and target_id like 'b6111000-%'), 0,
          'D. the list wrote no audit row');

-- ============================================================================
-- E. Detail
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b6111000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
insert into res select 'd1', api.admin_seller_detail('b6111000-0000-7000-8000-0000000000a1');
insert into res select 'd1b', api.admin_seller_detail('b6111000-0000-7000-8000-0000000000a1');
insert into res select 'd2', api.admin_seller_detail('b6111000-0000-7000-8000-0000000000a2');
insert into res select 'd3', api.admin_seller_detail('b6111000-0000-7000-8000-0000000000a3');
reset role;

select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'd1')) k),
          array['application_events', 'approved_at', 'bank', 'city', 'counts', 'created_at', 'display_name', 'home_state_code', 'legal_name',
                'maker', 'maker_history', 'seller_id', 'slug', 'status', 'store', 'tax_ids', 'tax_segment'],
          'E. detail top-level keys are exactly the contract keys');
select is((select r ->> 'display_name' || '|' || (r ->> 'legal_name') || '|' || (r ->> 'slug') || '|' || (r ->> 'city') || '|' || (r ->> 'tax_segment') || '|' || (r ->> 'status')
             from res where tag = 'd1'),
          'Zz0111 Alpha|Zz0111 Alpha Pvt Ltd|zz0111-alpha|Jaipur|A|approved', 'E. identity');
select is((select r -> 'tax_ids' ->> 'gstin_last4' from res where tag = 'd1'), 'A1Z5', 'E. GSTIN: last four only');
select is((select r -> 'tax_ids' ->> 'udyam_last4' from res where tag = 'd1'), '1155', 'E. Udyam: last four only');
select is((select r -> 'tax_ids' ->> 'pan_last4' from res where tag = 'd1'), 'K12Z', 'E. PAN: the stored last four');
select is((select r -> 'tax_ids' ->> 'enrolment_last4' from res where tag = 'd3'), '7788', 'E. enrolment number: last four only');
select is((select r -> 'tax_ids' -> 'gstin_last4' from res where tag = 'd2'), 'null'::jsonb, 'E. a missing identifier is null, not an empty string');
select is((select r -> 'bank' from res where tag = 'd1'), '{"status":"verified","last4":"4321","is_primary":true}'::jsonb,
          'E. bank: the verified primary account, status and last four only (not the pending or retired one)');
select is((select r -> 'bank' from res where tag = 'd2'), 'null'::jsonb, 'E. no bank account: null');
select is((select r -> 'maker' ->> 'verified' || '|' || (r -> 'maker' ->> 'open_request') from res where tag = 'd1'), 'true|false', 'E. maker: badge on, no open request');
select is((select r -> 'maker' ->> 'verified' || '|' || (r -> 'maker' ->> 'open_request') from res where tag = 'd2'), 'false|true', 'E. maker: no badge, one open request');
select is((select r -> 'maker' ->> 'badge_valid_to' from res where tag = 'd1'), ((now() at time zone 'Asia/Kolkata')::date + 100)::text, 'E. maker: validity date');
select is((select r -> 'store' ->> 'logo_path' from res where tag = 'd1'), 'store-logos/sellers/b6111000-0000-7000-8000-0000000000a1/logo/b6111000-0000-7000-8000-0000000000e1.webp',
          'E. store: public logo path');
select is((select r -> 'store' ->> 'description' || '|' || (r -> 'store' ->> 'maker_story') from res where tag = 'd1'), 'Zz0111 shop text|Zz0111 story text', 'E. store: description and story');
select is((select r -> 'store' ->> 'saved' from res where tag = 'd2'), 'false', 'E. store: never saved');
select is((select r -> 'counts' -> 'products' from res where tag = 'd1'),
          '{"draft":1,"in_review":0,"published":1,"paused":0,"rejected":0,"archived":0}'::jsonb, 'E. products by status, zero for the empty ones');
select is((select r -> 'counts' ->> 'orders_30d' from res where tag = 'd1'), '1', 'E. one order in the last 30 days');
select is((select r -> 'counts' ->> 'orders_30d' from res where tag = 'd2'), '0', 'E. no orders: 0');
select is((select (select sum(v::int) from jsonb_each_text(r -> 'counts' -> 'shipments_30d') e(k, v)) from res where tag = 'd1'), 1::bigint, 'E. one shipment in the last 30 days');
select is((select r -> 'counts' ->> 'grievances_open' from res where tag = 'd1'), '1', 'E. one open grievance (the resolved one is not counted)');
select is((select r -> 'counts' ->> 'tickets_open_raised_by_seller' from res where tag = 'd1'), '1', 'E. one open ticket raised by the seller (the closed one is not counted)');
select is((select r -> 'counts' ->> 'grievances_open' from res where tag = 'd2'), '0', 'E. no grievances: 0');
select is((select r -> 'application_events' -> 0 ->> 'kind' from res where tag = 'd1'), 'approved', 'E. application events, newest first');
select is((select r -> 'application_events' -> 0 ->> 'reason' from res where tag = 'd1'), 'Zz0111 looks fine', 'E. the decision reason is shown');
select is((select jsonb_array_length(r -> 'application_events') from res where tag = 'd1'), 2, 'E. both application events');
select is((select r -> 'maker_history' -> 0 ->> 'status' from res where tag = 'd1'), 'passed', 'E. maker history');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'application_events' -> 0 from res where tag = 'd1')) k),
          array['at', 'from_status', 'kind', 'reason', 'to_status'], 'E. an application event carries no actor and no internal detail');
select is((select r ->> 'status' from res where tag = 'd3'), 'on_hold', 'E. a seller on hold can be opened');

-- no secret and no contact anywhere in the output
select is((select bool_or(r::text ~* '(pan_enc|account_no|ifsc|holder|phone|email|grievance_|\+9199)') from res where tag in ('d1', 'd2', 'd3')), false,
          'E. no PAN ciphertext, account number, IFSC, holder, phone, email or grievance contact appears in any detail output');
select is((select bool_or(r::text like '%08AAAAA0111A1Z5%' or r::text like '%UDYAM-RJ-17-0011155%' or r::text like '%ENR-0111-7788%'
                          or r::text like '%HDFC0001111%' or r::text like '%Holder Zz0111%') from res where tag in ('d1', 'd3')), false,
          'E. no full GSTIN, Udyam, enrolment number, IFSC or holder name appears');
select is((select bool_or(r::text ~* '(pan_enc|gstin"|udyam_number|account_no|phone|email)') from res where tag = 'all'), false, 'E. the list carries none of them either');

-- audit: one row per open, none for refused or not-found calls, no personal values
select is((select count(*)::int from audit.audit_log where action = 'parties.seller.directory_view' and target_id = 'b6111000-0000-7000-8000-0000000000a1'), 2,
          'E. two opens of Alpha wrote two audit rows');
select is((select count(*)::int from audit.audit_log where action = 'parties.seller.directory_view' and target_id like 'b6111000-%'), 4,
          'E. four opens in all (Alpha twice, Beta, Gamma); the refused, not-found and KYC-applicant calls wrote none');
select is((select count(*)::int from audit.audit_log where action = 'parties.seller.directory_view' and target_id like 'b6111000-%'
            and actor_id = 'b6111000-0000-7000-8000-0000000000a1' and actor_role = 'staff' and target_type = 'parties.seller'
            and before is null and after is null), 4, 'E. each audit row names the actor and the seller and stores no before / after value');

select * from finish();
rollback;
