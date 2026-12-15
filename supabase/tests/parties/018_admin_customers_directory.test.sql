-- pgTAP: admin Customers directory (migration 0127, DBSCHEMA C-131): api.admin_customers_list and api.admin_customer_detail, permission customers.view.
-- Real callers: `authenticated` plus request.jwt.claims. Ids are hex uuids prefixed c0127000 (c0127000-0000-7000-8000-0000000000XX). All rolled back.
--   Customers: 01 Asha (active, default address, 3 orders, tickets, grievance, review, wishlist, consents), 02 Bina (deletion_requested, pending erasure),
--              03 erased (no name, no phone), 04 no user_profile row (profile only), 07 Ashok (suspended), 08 Both (a customer who also owns a seller).
--   Not customers: 05 (seller owner, no customer_profile), a1 super_admin (staff only, no customer_profile).
--   Staff: a1 super_admin, a2 ops_admin, a3 support_agent, a4 catalog_moderator (no customers.view).
-- Named customers all carry the marker "Zz0127", so a dev database holding other customers does not disturb the scoped checks.
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure, privileges, seed
-- ============================================================================
select has_function('api'::name, 'admin_customers_list'::name, array['text', 'text', 'text', 'integer', 'jsonb'], 'api.admin_customers_list exists');
select has_function('api'::name, 'admin_customer_detail'::name, array['uuid'], 'api.admin_customer_detail exists');
select ok(p.prosecdef and p.provolatile = 'v' and coalesce(p.proconfig @> array['search_path=""'], false),
          'the list is VOLATILE SECURITY DEFINER with an empty search_path (a lookup writes an audit row)')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = 'admin_customers_list';
select ok(p.prosecdef and p.provolatile = 'v' and coalesce(p.proconfig @> array['search_path=""'], false),
          'the detail is VOLATILE SECURITY DEFINER with an empty search_path (it writes the audit row)')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = 'admin_customer_detail';
select is(has_function_privilege(r.rname, f.sig, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.sig)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected),
       (values ('api.admin_customers_list(text, text, text, int, jsonb)'), ('api.admin_customer_detail(uuid)')) f(sig);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'api'::regnamespace and a.grantee = 0 and p.proname in ('admin_customers_list', 'admin_customer_detail')),
          0, 'neither function is executable by PUBLIC');
select is(has_function_privilege('authenticated', 'parties.mask_phone(text)', 'EXECUTE'), false, 'the helper has no client grant');
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'customers.view'),
          array['ops_admin', 'super_admin', 'support_agent']::text[], 'customers.view is seeded to super_admin, ops_admin and support_agent only');
select has_index('parties', 'customer_profile', 'customer_profile_created_idx', 'newest-first paging has its index');
select has_index('identity', 'user_profile', 'user_profile_name_prefix_idx', 'the name-prefix search has its index');
select is(parties.mask_phone('919900127001'), '********01', 'mask_phone keeps the last two digits only, fixed width');
select is(parties.mask_phone('+91 99001 27001'), '********01', 'mask_phone ignores punctuation');
select is(parties.mask_phone(null), null, 'mask_phone of null is null');
select is(parties.mask_phone('5'), null, 'mask_phone of fewer than two digits is null');

-- ============================================================================
-- B. Fixtures (as the migrating role)
-- ============================================================================
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into auth.users (id, email, phone)
select u.id::uuid, 'pgt-0127-' || right(u.id, 2) || '@korza.internal', u.phone
  from (values ('c0127000-0000-7000-8000-000000000001', '919900127001'), ('c0127000-0000-7000-8000-000000000002', '919900127002'),
               ('c0127000-0000-7000-8000-000000000003', null), ('c0127000-0000-7000-8000-000000000004', '919900127004'),
               ('c0127000-0000-7000-8000-000000000005', '919900127005'), ('c0127000-0000-7000-8000-000000000007', '919900127007'),
               ('c0127000-0000-7000-8000-000000000008', '919900127008'), ('c0127000-0000-7000-8000-0000000000a1', '919900127091'),
               ('c0127000-0000-7000-8000-0000000000a2', null), ('c0127000-0000-7000-8000-0000000000a3', null),
               ('c0127000-0000-7000-8000-0000000000a4', null), ('c0127000-0000-7000-8000-0000000000ff', null)) u(id, phone);
insert into identity.user_profile (user_id, display_name, status, email) values
  ('c0127000-0000-7000-8000-000000000001', 'Zz0127 Asha',  'active',             'asha-0127@example.test'),
  ('c0127000-0000-7000-8000-000000000002', 'Zz0127 Bina',  'deletion_requested', 'bina-0127@example.test'),
  ('c0127000-0000-7000-8000-000000000003', null,           'erased',             null),
  ('c0127000-0000-7000-8000-000000000007', 'Zz0127 Ashok', 'suspended',          null),
  ('c0127000-0000-7000-8000-000000000008', 'Zz0127 Both',  'active',             null),
  ('c0127000-0000-7000-8000-000000000005', 'Zz0127 Seller Only', 'active',       null)
on conflict (user_id) do nothing;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('c0127000-0000-7000-8000-0000000000a1', 'super_admin'), ('c0127000-0000-7000-8000-0000000000a2', 'ops_admin'),
               ('c0127000-0000-7000-8000-0000000000a3', 'support_agent'), ('c0127000-0000-7000-8000-0000000000a4', 'catalog_moderator')) as u(uid, code)
  join identity.role r on r.code = u.code;

-- addresses and the customer profile (the directory marker), with a default address for 01 only
insert into parties.customer_address (id, user_id, name, phone_e164, line1, line2, landmark, city, state_code, pincode) values
  ('c0127000-0000-7000-8000-0000000000e7', 'c0127000-0000-7000-8000-000000000001', 'Asha Full Name', '+919900127001', '116 Secret Road', 'Flat 9', 'Near the Zz0127 temple', 'Jaipur', '08', '302116'),
  ('c0127000-0000-7000-8000-0000000000e8', 'c0127000-0000-7000-8000-000000000007', 'Ashok', '+919900127007', '7 Other Lane', null, null, 'Udaipur', '08', '313001');
insert into parties.customer_profile (user_id, default_address_id, created_at) values
  ('c0127000-0000-7000-8000-000000000001', 'c0127000-0000-7000-8000-0000000000e7', now() - interval '1 day'),
  ('c0127000-0000-7000-8000-000000000002', null, now() - interval '2 days'),
  ('c0127000-0000-7000-8000-000000000003', null, now() - interval '3 days'),
  ('c0127000-0000-7000-8000-000000000004', null, now() - interval '4 days'),
  ('c0127000-0000-7000-8000-000000000007', 'c0127000-0000-7000-8000-0000000000e8', now() - interval '5 days'),
  ('c0127000-0000-7000-8000-000000000008', null, now() - interval '6 days');

-- a seller owned by 05 (not a customer) and by 08 (a customer too); a product for the wishlist and the review
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by, created_by) values
  ('c0127000-0000-7000-8000-0000000000b1', 'c0127000-0000-7000-8000-000000000005', 'Zz0127 Shop One', 'zz0127-one', 'B', '08', 'approved', now(), 'c0127000-0000-7000-8000-0000000000ff', 'c0127000-0000-7000-8000-000000000005'),
  ('c0127000-0000-7000-8000-0000000000b2', 'c0127000-0000-7000-8000-000000000008', 'Zz0127 Shop Two', 'zz0127-two', 'B', '08', 'approved', now(), 'c0127000-0000-7000-8000-0000000000ff', 'c0127000-0000-7000-8000-000000000008');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('c0127000-0000-7000-8000-000000000005', 'c0127000-0000-7000-8000-0000000000b1'),
               ('c0127000-0000-7000-8000-000000000008', 'c0127000-0000-7000-8000-0000000000b2')) u(uid, sid), identity.role r where r.code = 'seller_owner';
insert into catalog.category (id, slug, name, path) values ('c0127000-0000-7000-8000-0000000000c1', 'zz0127-cat', 'Zz0127 Category', 'zz0127-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('c0127000-0000-7000-8000-0000000000c2', 'c0127000-0000-7000-8000-0000000000b1', 'c0127000-0000-7000-8000-0000000000c1', 'Zz0127 Stool', '9403', 'published');
insert into growth.wishlist_item (user_id, product_id) values ('c0127000-0000-7000-8000-000000000001', 'c0127000-0000-7000-8000-0000000000c2');

-- orders of 01 (confirmed + delivered, cancelled, pending_payment) and one of 02
create function pg_temp.ins_order(p_id uuid, p_no text, p_cust uuid, p_status text, p_total bigint, p_at timestamptz) returns void language sql as $$
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to,
                           items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at, placed_at)
  values (p_id, p_no, p_cust, p_status, 'cod', '08', '{"line1":"116 Secret Road","pincode":"302116","phone_e164":"+919900127001"}', p_total, p_total,
          '{}', 'pgt0127-' || p_no, now() + interval '15 minutes', p_at)
$$;
select pg_temp.ins_order('c0127000-0000-7000-8000-0000000000d1', 'KZ-C0127A0001', 'c0127000-0000-7000-8000-000000000001', 'confirmed', 80000, now() - interval '10 days');
select pg_temp.ins_order('c0127000-0000-7000-8000-0000000000d2', 'KZ-C0127A0002', 'c0127000-0000-7000-8000-000000000001', 'cancelled', 5000, now() - interval '9 days');
select pg_temp.ins_order('c0127000-0000-7000-8000-0000000000d3', 'KZ-C0127A0003', 'c0127000-0000-7000-8000-000000000001', 'pending_payment', 7000, now() - interval '1 hour');
select pg_temp.ins_order('c0127000-0000-7000-8000-0000000000d4', 'KZ-C0127A0004', 'c0127000-0000-7000-8000-000000000002', 'confirmed', 9000, now() - interval '3 days');
insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method)
values ('c0127000-0000-7000-8000-0000000000d5', 'c0127000-0000-7000-8000-0000000000d1', 'c0127000-0000-7000-8000-0000000000b1', 'SELF', 'delivered', 'prepaid');
insert into oms.order_item (id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, seller_legal_name, seller_tax_id, tax_segment, hsn,
                            gst_rate_bps, place_of_supply_state, mrp_paise, unit_price_paise, taxable_value_paise, cgst_paise, sgst_paise, igst_paise,
                            line_total_paise, commission_rate_bps, commission_rate_id, fee_config_version, stock_type, return_policy, delivery_mode)
values ('c0127000-0000-7000-8000-0000000000d6', 'c0127000-0000-7000-8000-0000000000d1', 1, 'c0127000-0000-7000-8000-0000000000b1',
        'c0127000-0000-7000-8000-0000000000c2', gen_random_uuid(), 1, '{"en":"Item","hi":"Item"}', 'pgtap seller', '08AAAAA0000A1Z5', 'B', '9403',
        0, '08', 80000, 80000, 80000, 0, 0, 0, 80000, 100, 1, 'v1', 'ready', '{"window_days":7,"returnable":true,"reasons":[]}', 'SELF');
insert into reviews.review (id, order_item_id, product_id, seller_id, customer_id, rating, title, body, status) values
  ('c0127000-0000-7000-8000-0000000000d7', 'c0127000-0000-7000-8000-0000000000d6', 'c0127000-0000-7000-8000-0000000000c2',
   'c0127000-0000-7000-8000-0000000000b1', 'c0127000-0000-7000-8000-000000000001', 5, 'Zz0127 review title', 'Zz0127 review body text', 'published');

-- tickets: 01 has one open and one closed (customer), 05 raised one as a seller
insert into support.ticket (id, ticket_no, requester_id, requester_type, category, channel, subject, status) values
  ('c0127000-0000-7000-8000-0000000000f1', 'T-0127-900001', 'c0127000-0000-7000-8000-000000000001', 'customer', 'order_issue', 'web', 'Zz0127 secret subject one', 'open'),
  ('c0127000-0000-7000-8000-0000000000f2', 'T-0127-900003', 'c0127000-0000-7000-8000-000000000001', 'customer', 'payment', 'web', 'Zz0127 secret subject two', 'closed');
insert into support.ticket (id, ticket_no, requester_id, requester_type, seller_id, category, channel, subject, status) values
  ('c0127000-0000-7000-8000-0000000000f3', 'T-0127-900002', 'c0127000-0000-7000-8000-000000000005', 'seller', 'c0127000-0000-7000-8000-0000000000b1', 'other', 'web', 'seller ticket', 'open');
alter table support.grievance disable trigger grievance_rate_guard;
insert into support.grievance (id, grievance_no, complainant_id, complainant_name, complainant_contact, against_type, description,
                               status, received_at, acknowledge_due_at, resolve_due_at) values
  ('c0127000-0000-7000-8000-0000000000f4', 'GRV-0127-900001', 'c0127000-0000-7000-8000-000000000001', 'Zz0127 Person', '+919900127001', 'platform', 'Zz0127 grievance text',
   'received', now(), now() + interval '2 days', now() + interval '29 days'),
  ('c0127000-0000-7000-8000-0000000000f5', 'GRV-0127-900002', null, 'Zz0127 Guest', 'guest-0127@example.test', 'platform', 'guest grievance',
   'received', now(), now() + interval '2 days', now() + interval '29 days');
alter table support.grievance enable trigger grievance_rate_guard;

-- consent ledger of 01 and the erasure requests
insert into compliance.consent_record (user_id, purpose, status, channel, source, recorded_at, proof) values
  ('c0127000-0000-7000-8000-000000000001', 'marketing_sms',      'granted',   'account_page', 'user', now() - interval '30 days', '{"screen":"zz0127-proof"}'),
  ('c0127000-0000-7000-8000-000000000001', 'marketing_sms',      'withdrawn', 'account_page', 'user', now() - interval '20 days', null),
  ('c0127000-0000-7000-8000-000000000001', 'marketing_whatsapp', 'granted',   'zz0127-channel', 'assisted', now() - interval '10 days', null),
  ('c0127000-0000-7000-8000-000000000001', 'analytics',          'withdrawn', 'account_page', 'user', now() - interval '5 days', null),
  ('c0127000-0000-7000-8000-000000000008', 'marketing_email',    'withdrawn', 'account_page', 'user', now() - interval '5 days', null);
insert into compliance.erasure_request (id, user_id, status, requested_at, due_at, cancelled_at) values
  ('c0127000-0000-7000-8000-0000000000aa', 'c0127000-0000-7000-8000-000000000001', 'cancelled', now() - interval '40 days', now() - interval '33 days', now() - interval '39 days');
insert into compliance.erasure_request (id, user_id, status, requested_at, due_at) values
  ('c0127000-0000-7000-8000-0000000000ab', 'c0127000-0000-7000-8000-000000000002', 'pending', now() - interval '2 days', now() + interval '5 days');
insert into compliance.erasure_request (id, user_id, status, requested_at, due_at, completed_at) values
  ('c0127000-0000-7000-8000-0000000000ac', 'c0127000-0000-7000-8000-000000000003', 'completed', now() - interval '20 days', now() - interval '13 days', now() - interval '13 days');

-- ============================================================================
-- C. Authentication, input and permission
-- ============================================================================
set local role anon;
select throws_ok($$select api.admin_customers_list()$$, '42501', null, 'C. anon cannot call the list');
select throws_ok($$select api.admin_customer_detail('c0127000-0000-7000-8000-000000000001')$$, '42501', null, 'C. anon cannot call the detail');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_customers_list()$$, 'P0001', 'not_authenticated', 'C. list without a subject: not_authenticated');
select throws_ok($$select api.admin_customer_detail('c0127000-0000-7000-8000-000000000001')$$, 'P0001', 'not_authenticated', 'C. detail without a subject: not_authenticated');
-- the role that lacks the key, a customer and a seller owner
select set_config('request.jwt.claims', '{"sub":"c0127000-0000-7000-8000-0000000000a4","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_customers_list()$$, 'P0001', 'forbidden', 'C. catalog_moderator (no customers.view): list forbidden');
select throws_ok($$select api.admin_customer_detail('c0127000-0000-7000-8000-000000000001')$$, 'P0001', 'forbidden', 'C. catalog_moderator: detail forbidden');
select set_config('request.jwt.claims', '{"sub":"c0127000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_customers_list()$$, 'P0001', 'forbidden', 'C. a customer: list forbidden');
select throws_ok($$select api.admin_customer_detail('c0127000-0000-7000-8000-000000000001')$$, 'P0001', 'forbidden', 'C. a customer: detail forbidden, even for their own id');
select set_config('request.jwt.claims', '{"sub":"c0127000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_customers_list()$$, 'P0001', 'forbidden', 'C. a seller owner: list forbidden');
-- each of the three roles with the key but a token below AAL2 (0040)
select set_config('request.jwt.claims', '{"sub":"c0127000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_customers_list()$$, 'P0001', 'forbidden', 'C. super_admin with an AAL1 token: list forbidden');
select throws_ok($$select api.admin_customer_detail('c0127000-0000-7000-8000-000000000001')$$, 'P0001', 'forbidden', 'C. super_admin with an AAL1 token: detail forbidden');
select set_config('request.jwt.claims', '{"sub":"c0127000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_customers_list()$$, 'P0001', 'forbidden', 'C. ops_admin with an AAL1 token: list forbidden');
select set_config('request.jwt.claims', '{"sub":"c0127000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_customers_list()$$, 'P0001', 'forbidden', 'C. support_agent with an AAL1 token: list forbidden');
select throws_ok($$select api.admin_customer_detail('c0127000-0000-7000-8000-000000000001')$$, 'P0001', 'forbidden', 'C. support_agent with an AAL1 token: detail forbidden');
select set_config('request.jwt.claims', '{"sub":"c0127000-0000-7000-8000-0000000000a3","role":"authenticated"}', true);
select throws_ok($$select api.admin_customers_list()$$, 'P0001', 'forbidden', 'C. a token with no aal claim fails closed');
reset role;
select is((select count(*)::int from audit.audit_log where action in ('customers.directory_view', 'customers.directory_lookup')
            and actor_id::text like 'c0127000-%'), 0, 'C. no audit row was written by any refused call');

-- input checks, as ops_admin
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0127000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_customers_list(null, 'blocked')$$, 'P0001', 'invalid_input', 'C. an unknown status: invalid_input');
select throws_ok($$select api.admin_customers_list(null, null, 'oldest')$$, 'P0001', 'invalid_input', 'C. a bad sort: invalid_input');
select throws_ok($$select api.admin_customers_list(null, null, null, 0)$$, 'P0001', 'invalid_input', 'C. limit 0: invalid_input');
select throws_ok($$select api.admin_customers_list(null, null, null, 51)$$, 'P0001', 'invalid_input', 'C. limit 51: invalid_input');
select throws_ok($$select api.admin_customers_list(null, null, null, null)$$, 'P0001', 'invalid_input', 'C. a null limit: invalid_input');
select throws_ok($$select api.admin_customers_list(repeat('x', 81))$$, 'P0001', 'invalid_input', 'C. a search longer than 80 characters: invalid_input');
select throws_ok($$select api.admin_customers_list('zz')$$, 'P0001', 'invalid_input', 'C. a name prefix shorter than 3 characters: invalid_input');
select throws_ok($$select api.admin_customers_list('99001')$$, 'P0001', 'invalid_input', 'C. a partial phone number is refused, never matched as a fragment');
select throws_ok($$select api.admin_customers_list('99001270011')$$, 'P0001', 'invalid_input', 'C. a phone number with too many digits is refused');
select throws_ok($$select api.admin_customers_list('5900127001')$$, 'P0001', 'invalid_input', 'C. a number that cannot be an Indian mobile is refused');
select throws_ok($$select api.admin_customers_list(null, null, 'newest', 5, '{"k":"nope","id":"nope"}')$$, 'P0001', 'invalid_input', 'C. a malformed cursor: invalid_input');
select throws_ok($$select api.admin_customers_list(null, null, 'newest', 5, '{"id":"c0127000-0000-7000-8000-000000000001"}')$$, 'P0001', 'invalid_input', 'C. a cursor without a key: invalid_input');
select throws_ok($$select api.admin_customers_list(null, null, 'name', 5, '{"k":null,"id":"c0127000-0000-7000-8000-000000000001"}')$$, 'P0001', 'invalid_input', 'C. a name cursor with a null key: invalid_input');
select throws_ok($$select api.admin_customer_detail(null)$$, 'P0001', 'invalid_input', 'C. a null customer id: invalid_input');
select throws_ok($$select api.admin_customer_detail('c0127000-0000-7000-8000-0000000000ee')$$, 'P0001', 'not_found', 'C. an unknown customer id: not_found');
select throws_ok($$select api.admin_customer_detail('c0127000-0000-7000-8000-000000000005')$$, 'P0001', 'not_found', 'C. a seller-only account: not_found');
select throws_ok($$select api.admin_customer_detail('c0127000-0000-7000-8000-0000000000a1')$$, 'P0001', 'not_found', 'C. a staff-only account: not_found');
reset role;
select is((select count(*)::int from audit.audit_log where action in ('customers.directory_view', 'customers.directory_lookup')
            and actor_id::text like 'c0127000-%'), 0, 'C. invalid input and not_found wrote no audit row either');

-- ============================================================================
-- D. List: search, filters, sort, paging, total
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0127000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
insert into res select 'all',  api.admin_customers_list('zz0127');
insert into res select 'p1',   api.admin_customers_list('zz0127', null, 'newest', 2);
insert into res select 'p2',   api.admin_customers_list('zz0127', null, 'newest', 2, (select r -> 'next' from res where tag = 'p1'));
insert into res select 'n1',   api.admin_customers_list('zz0127', null, 'name', 3);
insert into res select 'n2',   api.admin_customers_list('zz0127', null, 'name', 3, (select r -> 'next' from res where tag = 'n1'));
insert into res select 'pfx',  api.admin_customers_list('ZZ0127 AS');
insert into res select 'pct',  api.admin_customers_list('zz0127 a%');
insert into res select 'us',   api.admin_customers_list('zz0127_asha');
insert into res select 'susp', api.admin_customers_list('zz0127', 'suspended');
insert into res select 'delr', api.admin_customers_list('zz0127', 'deletion_requested');
insert into res select 'erased', api.admin_customers_list(null, 'erased');
insert into res select 'none', api.admin_customers_list('zz0127 no such person');
insert into res select 'mid',  api.admin_customers_list('substring asha');
reset role;

select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'all')) k),
          array['items', 'next', 'total', 'total_capped'], 'D. list top-level keys are exactly the contract keys');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'items' -> 0 from res where tag = 'all')) k),
          array['city', 'created_at', 'customer_id', 'display_name', 'orders', 'phone_masked', 'state_code', 'status'],
          'D. list item keys are exactly the contract keys (no full phone, no email, no street, no pincode)');
select is((select r ->> 'total' from res where tag = 'all'), '4', 'D. four named customers match (seller-only and staff-only accounts are outside)');
select is((select string_agg(i ->> 'display_name', '|' order by o) from res, jsonb_array_elements(r -> 'items') with ordinality t(i, o) where tag = 'all'),
          'Zz0127 Asha|Zz0127 Bina|Zz0127 Ashok|Zz0127 Both', 'D. newest first');
select is((select string_agg(i ->> 'display_name', '|' order by o) from res, jsonb_array_elements(r -> 'items') with ordinality t(i, o) where tag = 'p1'),
          'Zz0127 Asha|Zz0127 Bina', 'D. newest, page 1');
select is((select string_agg(i ->> 'display_name', '|' order by o) from res, jsonb_array_elements(r -> 'items') with ordinality t(i, o) where tag = 'p2'),
          'Zz0127 Ashok|Zz0127 Both', 'D. newest, page 2: no repeat, no gap');
select is((select r -> 'next' from res where tag = 'p2'), 'null'::jsonb, 'D. the last page has no next cursor');
select is((select r ->> 'total' from res where tag = 'p2'), '4', 'D. the total stays the same on a later page');
select is((select string_agg(i ->> 'display_name', '|' order by o) from res, jsonb_array_elements(r -> 'items') with ordinality t(i, o) where tag = 'n1'),
          'Zz0127 Asha|Zz0127 Ashok|Zz0127 Bina', 'D. by name, page 1');
select is((select string_agg(i ->> 'display_name', '|' order by o) from res, jsonb_array_elements(r -> 'items') with ordinality t(i, o) where tag = 'n2'),
          'Zz0127 Both', 'D. by name, page 2');
select is((select r -> 'next' from res where tag = 'n2'), 'null'::jsonb, 'D. by name, the last page has no next cursor');
select is((select r ->> 'total' from res where tag = 'pfx'), '2', 'D. a name prefix is case-insensitive and finds both people starting with it');
select is((select r ->> 'total' from res where tag = 'pct'), '0', 'D. a percent sign in the search is a literal, not a wildcard');
select is((select r ->> 'total' from res where tag = 'us'), '0', 'D. an underscore in the search is a literal, not a wildcard');
select is((select r ->> 'total' from res where tag = 'mid'), '0', 'D. a name search matches the START of the name only (no substring scan)');
select is((select r -> 'items' -> 0 ->> 'display_name' from res where tag = 'susp'), 'Zz0127 Ashok', 'D. status filter: suspended');
select is((select r ->> 'total' from res where tag = 'susp'), '1', 'D. status filter total');
select is((select r -> 'items' -> 0 ->> 'display_name' from res where tag = 'delr'), 'Zz0127 Bina', 'D. status filter: deletion_requested');
select ok((select (r ->> 'total')::int >= 1 from res where tag = 'erased'), 'D. status filter: erased finds the erased account');
select is((select r ->> 'total' from res where tag = 'none'), '0', 'D. no match: total 0');
select is((select r -> 'items' from res where tag = 'none'), '[]'::jsonb, 'D. no match: empty items');
select is((select i ->> 'phone_masked' from res, jsonb_array_elements(r -> 'items') i where tag = 'all' and i ->> 'display_name' = 'Zz0127 Asha'),
          '********01', 'D. the phone is masked to its last two digits');
select is((select i ->> 'city' || '/' || (i ->> 'state_code') from res, jsonb_array_elements(r -> 'items') i where tag = 'all' and i ->> 'display_name' = 'Zz0127 Asha'),
          'Jaipur/08', 'D. city and state come from the default address');
select is((select i -> 'city' from res, jsonb_array_elements(r -> 'items') i where tag = 'all' and i ->> 'display_name' = 'Zz0127 Bina'),
          'null'::jsonb, 'D. no default address: null city');
select is((select (i ->> 'orders')::int from res, jsonb_array_elements(r -> 'items') i where tag = 'all' and i ->> 'display_name' = 'Zz0127 Asha'),
          2, 'D. the order count leaves out the unpaid pending_payment order');
select is((select i ->> 'status' from res, jsonb_array_elements(r -> 'items') i where tag = 'all' and i ->> 'display_name' = 'Zz0127 Bina'),
          'deletion_requested', 'D. the account status is shown');
select is((select count(*)::int from audit.audit_log where action in ('customers.directory_view', 'customers.directory_lookup')
            and actor_id = 'c0127000-0000-7000-8000-0000000000a2'), 0,
          'D. name-prefix searches, filters and paging wrote no audit row');

-- the nameless and the phone-less accounts: an account with no user_profile row is active, an erased one has no phone and no name
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0127000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
insert into res select 'id4', api.admin_customers_list('c0127000-0000-7000-8000-000000000004');
insert into res select 'id3', api.admin_customers_list('C0127000-0000-7000-8000-000000000003');
insert into res select 'id5', api.admin_customers_list('c0127000-0000-7000-8000-000000000005');
reset role;
select is((select r -> 'items' -> 0 ->> 'status' from res where tag = 'id4'), 'active', 'D. a customer with no user_profile row is active');
select is((select r -> 'items' -> 0 ->> 'phone_masked' from res where tag = 'id4'), '********04', 'D. their phone comes from the sign-in record and is masked');
select is((select r -> 'items' -> 0 -> 'display_name' from res where tag = 'id4'), 'null'::jsonb, 'D. no stored name: null');
select is((select r -> 'items' -> 0 ->> 'status' from res where tag = 'id3'), 'erased', 'D. an id lookup (any letter case) finds the erased account');
select is((select r -> 'items' -> 0 -> 'phone_masked' from res where tag = 'id3'), 'null'::jsonb, 'D. an erased account has no phone');
select is((select r ->> 'total' from res where tag = 'id5'), '0', 'D. a seller-only id is not in the directory');

-- ============================================================================
-- E. Lookups: phone, order, ticket and grievance numbers
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0127000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
insert into res select 'ph1', api.admin_customers_list('9900127001');
insert into res select 'ph2', api.admin_customers_list('+91 99001 27001');
insert into res select 'ph3', api.admin_customers_list('09900127001');
insert into res select 'ph4', api.admin_customers_list('919900127001');
insert into res select 'ph5', api.admin_customers_list('9900127999');
insert into res select 'ph6', api.admin_customers_list('9900127091');
insert into res select 'ph7', api.admin_customers_list('9900127003');
insert into res select 'or1', api.admin_customers_list('KZ-C0127A0001');
insert into res select 'or2', api.admin_customers_list('kz-c0127a0004');
insert into res select 'or3', api.admin_customers_list('KZ-C0127AFFFF');
insert into res select 'tk1', api.admin_customers_list('T-0127-900001');
insert into res select 'tk2', api.admin_customers_list('T-0127-900002');
insert into res select 'gr1', api.admin_customers_list('GRV-0127-900001');
insert into res select 'gr2', api.admin_customers_list('GRV-0127-900002');
reset role;
select is((select r -> 'items' -> 0 ->> 'display_name' from res where tag = 'ph1'), 'Zz0127 Asha', 'E. a full phone number finds the customer');
select is((select (r ->> 'total')::int from res where tag = 'ph1'), 1, 'E. a lookup returns exactly one row');
select ok((select r = (select r from res where tag = 'ph1') from res where tag = 'ph2'), 'E. +91 with spaces gives the same answer');
select ok((select r = (select r from res where tag = 'ph1') from res where tag = 'ph3'), 'E. a leading 0 gives the same answer');
select ok((select r = (select r from res where tag = 'ph1') from res where tag = 'ph4'), 'E. 91 in front gives the same answer');
select is((select r -> 'items' from res where tag = 'ph5'), '[]'::jsonb, 'E. an unknown phone number: an empty list, not an error');
select is((select r ->> 'total' from res where tag = 'ph6'), '0', 'E. the phone of a staff-only account is not found');
select is((select r ->> 'total' from res where tag = 'ph7'), '0', 'E. the erased account has no phone to find');
select is((select r -> 'items' -> 0 ->> 'display_name' from res where tag = 'or1'), 'Zz0127 Asha', 'E. an exact order number finds the customer');
select is((select r -> 'items' -> 0 ->> 'display_name' from res where tag = 'or2'), 'Zz0127 Bina', 'E. an order number in lower case finds the customer');
select is((select r ->> 'total' from res where tag = 'or3'), '0', 'E. an unknown order number: empty list');
select is((select r -> 'items' -> 0 ->> 'display_name' from res where tag = 'tk1'), 'Zz0127 Asha', 'E. an exact ticket number finds the customer');
select is((select r ->> 'total' from res where tag = 'tk2'), '0', 'E. a ticket raised by a seller does not lead to a customer');
select is((select r -> 'items' -> 0 ->> 'display_name' from res where tag = 'gr1'), 'Zz0127 Asha', 'E. an exact grievance number finds the complainant');
select is((select r ->> 'total' from res where tag = 'gr2'), '0', 'E. a grievance with no signed-in complainant leads nowhere');
select is((select count(*)::int from audit.audit_log where action = 'customers.directory_lookup' and actor_id = 'c0127000-0000-7000-8000-0000000000a1'),
          14, 'E. every phone, order, ticket and grievance lookup wrote one audit row, hits and misses alike');
select is((select count(distinct after)::int from audit.audit_log where action = 'customers.directory_lookup' and actor_id = 'c0127000-0000-7000-8000-0000000000a1'),
          4, 'E. the audit rows hold only the kind (phone, order, ticket, grievance)');
select is((select string_agg(distinct after ->> 'kind', ',' order by after ->> 'kind') from audit.audit_log
            where action = 'customers.directory_lookup' and actor_id = 'c0127000-0000-7000-8000-0000000000a1'),
          'grievance,order,phone,ticket', 'E. the kinds are named');
select is((select count(*)::int from audit.audit_log where action = 'customers.directory_lookup' and actor_id = 'c0127000-0000-7000-8000-0000000000a1'
              and (after::text ~ '99001' or after::text ~* 'KZ-' or after::text ~* 'T-0127' or after::text ~* 'GRV' or before is not null
                   or coalesce(reason, '') <> '' or target_id <> actor_id::text)), 0,
          'E. no audit row holds a phone, a number, a hash or the customer that was found');

-- the hourly limit: 60 by default, counted per staff member (support_agent has made none yet)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0127000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from (select api.admin_customers_list('KZ-C0127A0001') from generate_series(1, 60)) q), 60,
          'E. sixty lookups in an hour are allowed');
select throws_ok($$select api.admin_customers_list('KZ-C0127A0001')$$, 'P0001', 'rate_limited', 'E. the sixty-first lookup is refused: rate_limited');
select throws_ok($$select api.admin_customers_list('9900127001')$$, 'P0001', 'rate_limited', 'E. the limit covers every lookup kind');
select lives_ok($$select api.admin_customers_list('zz0127')$$, 'E. a name-prefix search is not a lookup and is not limited');
select lives_ok($$select api.admin_customer_detail('c0127000-0000-7000-8000-000000000008')$$, 'E. opening a customer is not a lookup and is not limited');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'customers.directory_lookup' and actor_id = 'c0127000-0000-7000-8000-0000000000a3'),
          60, 'E. the refused lookups wrote no audit row');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0127000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select lives_ok($$select api.admin_customers_list('KZ-C0127A0001')$$, 'E. the limit is per staff member: another person is not affected');
reset role;

-- ============================================================================
-- F. Detail
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0127000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
insert into res select 'd1', api.admin_customer_detail('c0127000-0000-7000-8000-000000000001');
insert into res select 'd1b', api.admin_customer_detail('c0127000-0000-7000-8000-000000000001');
insert into res select 'd2', api.admin_customer_detail('c0127000-0000-7000-8000-000000000002');
insert into res select 'd3', api.admin_customer_detail('c0127000-0000-7000-8000-000000000003');
insert into res select 'd4', api.admin_customer_detail('c0127000-0000-7000-8000-000000000004');
insert into res select 'd7', api.admin_customer_detail('c0127000-0000-7000-8000-000000000007');
insert into res select 'd8', api.admin_customer_detail('c0127000-0000-7000-8000-000000000008');
reset role;

select is((select count(*)::int from audit.audit_log where action = 'customers.directory_view' and target_id = 'c0127000-0000-7000-8000-000000000001'),
          2, 'F. every open of a customer writes one audit row (two opens, two rows)');
select is((select count(*)::int from audit.audit_log where action = 'customers.directory_view' and target_id = 'c0127000-0000-7000-8000-000000000003'),
          1, 'F. opening an erased account is audited too');
select is((select count(*)::int from audit.audit_log where action = 'customers.directory_view' and target_id = 'c0127000-0000-7000-8000-000000000001'
              and actor_id = 'c0127000-0000-7000-8000-0000000000a1' and actor_role = 'staff' and target_type = 'parties.customer'
              and before is null and after is null and reason is null), 2,
          'F. the audit row names the actor and the customer id and stores nothing else');
select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'd1')) k),
          array['consents', 'counts', 'created_at', 'customer_id', 'default_address', 'display_name', 'erasure', 'marketing_consent',
                'phone_masked', 'recent_orders', 'recent_tickets', 'status'],
          'F. detail keys are exactly the contract keys');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'counts' from res where tag = 'd1')) k),
          array['cancelled', 'delivered', 'grievances_open', 'orders', 'reviews', 'tickets_open', 'wishlist'], 'F. counts keys');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'recent_orders' -> 0 from res where tag = 'd1')) k),
          array['order_id', 'order_no', 'placed_at', 'status', 'total_paise'], 'F. an order row holds only the number, date, status, total and id');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'recent_tickets' -> 0 from res where tag = 'd1')) k),
          array['category', 'created_at', 'status', 'ticket_id', 'ticket_no'], 'F. a ticket row holds the category, not the subject or the messages');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'consents' -> 0 from res where tag = 'd1')) k),
          array['at', 'granted', 'purpose'], 'F. a consent line holds purpose, granted and date only (no channel, source, proof or IP)');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'default_address' from res where tag = 'd1')) k),
          array['city', 'state_code'], 'F. the default address is city and state only');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'erasure' from res where tag = 'd1')) k),
          array['completed_at', 'requested_at', 'runs_at', 'state'], 'F. erasure keys');
select is((select r ->> 'phone_masked' from res where tag = 'd1'), '********01', 'F. the phone is masked');
select is((select r ->> 'display_name' from res where tag = 'd1'), 'Zz0127 Asha', 'F. the stored name is shown');
select is((select r -> 'counts' from res where tag = 'd1'),
          '{"orders":2,"delivered":1,"cancelled":1,"tickets_open":1,"grievances_open":1,"reviews":1,"wishlist":1}'::jsonb,
          'F. counts: 2 orders (not the unpaid one), 1 delivered, 1 cancelled, 1 open ticket (the closed one and the seller one do not count), 1 open grievance, 1 review, 1 wishlist item');
select is((select string_agg(o ->> 'order_no', '|' order by n) from res, jsonb_array_elements(r -> 'recent_orders') with ordinality t(o, n) where tag = 'd1'),
          'KZ-C0127A0003|KZ-C0127A0002|KZ-C0127A0001', 'F. recent orders, newest first, every status (an unpaid order is visible as such)');
select is((select (r -> 'recent_orders' -> 2 ->> 'total_paise')::int from res where tag = 'd1'), 80000, 'F. the order total is in paise');
select is((select string_agg(t ->> 'ticket_no', '|' order by n) from res, jsonb_array_elements(r -> 'recent_tickets') with ordinality x(t, n) where tag = 'd1'),
          'T-0127-900003|T-0127-900001', 'F. recent tickets are the customer''s own (the seller ticket of another person is not here)');
select is((select r -> 'marketing_consent' from res where tag = 'd1'), 'true'::jsonb, 'F. marketing consent is on when any marketing purpose is currently granted (whatsapp)');
select is((select r -> 'marketing_consent' from res where tag = 'd8'), 'false'::jsonb, 'F. marketing consent is off when the latest line is a withdrawal');
select is((select jsonb_array_length(r -> 'consents') from res where tag = 'd1'), 4, 'F. all ledger lines are listed');
select is((select r -> 'consents' -> 0 ->> 'purpose' from res where tag = 'd1'), 'analytics', 'F. newest ledger line first');
select is((select r -> 'erasure' ->> 'state' from res where tag = 'd1'), 'none', 'F. a cancelled erasure request is no erasure');
select is((select r -> 'default_address' ->> 'city' from res where tag = 'd1'), 'Jaipur', 'F. default address city');
select is((select r -> 'default_address' from res where tag = 'd2'), 'null'::jsonb, 'F. no default address: null');
-- cooling-off
select is((select r ->> 'status' from res where tag = 'd2'), 'deletion_requested', 'F. deletion_requested account: status');
select is((select r -> 'erasure' ->> 'state' from res where tag = 'd2'), 'requested', 'F. deletion_requested: the erasure is requested');
select ok((select (r -> 'erasure' ->> 'runs_at')::timestamptz > now() + interval '4 days' from res where tag = 'd2'), 'F. deletion_requested: the cooling-off end date is shown');
-- erased
select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'd3')) k),
          array['created_at', 'customer_id', 'erasure', 'status'], 'F. an erased account returns only its id, status, created date and the erasure dates');
select is((select r ->> 'status' from res where tag = 'd3'), 'erased', 'F. erased: status');
select is((select r -> 'erasure' ->> 'state' from res where tag = 'd3'), 'erased', 'F. erased: erasure state');
select ok((select (r -> 'erasure' ->> 'completed_at') is not null from res where tag = 'd3'), 'F. erased: the completion date is shown');
-- no user_profile row, suspended, both seller and customer
select is((select r ->> 'status' from res where tag = 'd4'), 'active', 'F. no user_profile row: active');
select is((select r ->> 'phone_masked' from res where tag = 'd4'), '********04', 'F. no user_profile row: phone masked from the sign-in record');
select is((select r -> 'counts' ->> 'orders' from res where tag = 'd4'), '0', 'F. a customer with no orders: zero');
select is((select r -> 'recent_orders' from res where tag = 'd4'), '[]'::jsonb, 'F. a customer with no orders: empty list');
select is((select r ->> 'status' from res where tag = 'd7'), 'suspended', 'F. suspended: status');
select is((select r ->> 'display_name' from res where tag = 'd8'), 'Zz0127 Both', 'F. a person who is also a seller owner appears as a customer');
select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'd8')) k),
          array['consents', 'counts', 'created_at', 'customer_id', 'default_address', 'display_name', 'erasure', 'marketing_consent',
                'phone_masked', 'recent_orders', 'recent_tickets', 'status'], 'F. ... with customer data only (no seller key)');

-- ============================================================================
-- G. The NEVER list: nothing personal outside the allowed fields, by value
-- ============================================================================
select is((select count(*)::int from res
            where tag in ('all', 'p1', 'p2', 'n1', 'n2', 'ph1', 'or1', 'tk1', 'gr1', 'd1', 'd1b', 'd2', 'd3', 'd4', 'd7', 'd8')
              and (r::text ~ '9900127001' or r::text ~ '9900127002' or r::text ~ '9900127004' or r::text ~ '9900127007' or r::text ~ '9900127008')), 0,
          'G. no full phone number appears in any answer');
select is((select count(*)::int from res
            where tag in ('all', 'p1', 'p2', 'n1', 'n2', 'ph1', 'or1', 'tk1', 'gr1', 'd1', 'd1b', 'd2', 'd3', 'd4', 'd7', 'd8')
              and (r::text ~* '@' or r::text ~* 'example\.test' or r::text ~* 'korza\.internal')), 0, 'G. no email address appears in any answer');
select is((select count(*)::int from res
            where tag in ('all', 'ph1', 'or1', 'd1', 'd1b', 'd7')
              and (r::text ~* 'Secret Road' or r::text ~* 'Flat 9' or r::text ~* 'temple' or r::text ~ '302116' or r::text ~ '313001'
                   or r::text ~* 'Other Lane' or r::text ~* 'Asha Full Name' or r::text ~* 'pincode' or r::text ~* 'line1' or r::text ~* '"geo')), 0,
          'G. no street address, landmark, pincode, address name or GPS pin appears');
select is((select count(*)::int from res where tag in ('d1', 'd1b')
              and (r::text ~* 'secret subject' or r::text ~* 'grievance text' or r::text ~* 'review body' or r::text ~* 'review title')), 0,
          'G. no ticket subject, grievance text or review text appears');
select is((select count(*)::int from res where tag in ('d1', 'd1b')
              and (r::text ~* 'zz0127-channel' or r::text ~* 'zz0127-proof' or r::text ~* 'assisted' or r::text ~* 'account_page' or r::text ~* '"proof"'
                   or r::text ~* '"channel"' or r::text ~* '"source"' or r::text ~* 'ip_address' or r::text ~* 'device')), 0,
          'G. no consent channel, source, proof, IP or device appears');
select is((select count(*)::int from res where tag in ('d1', 'd1b')
              and (r::text ~* 'Zz0127 Stool' or r::text ~* 'c0127000-0000-7000-8000-0000000000c2' or r::text ~* 'payment_method' or r::text ~* 'delivery_code'
                   or r::text ~* 'card' or r::text ~* 'upi')), 0, 'G. no wishlist content, payment detail or delivery code appears');

-- ============================================================================
-- H. Total cap
-- ============================================================================
insert into parties.customer_profile (user_id, created_at)
select gen_random_uuid(), now() - interval '100 days' - (g || ' seconds')::interval from generate_series(1, 1001) g;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0127000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
insert into res select 'cap', api.admin_customers_list(null, null, 'newest', 50);
insert into res select 'capn', api.admin_customers_list(null, null, 'name', 50);
reset role;
select is((select r ->> 'total' from res where tag = 'cap'), '1000', 'H. the total is capped at 1000');
select is((select r ->> 'total_capped' from res where tag = 'cap'), 'true', 'H. total_capped says the real number is larger');
select is((select jsonb_array_length(r -> 'items') from res where tag = 'cap'), 50, 'H. a page is as long as asked');
select ok((select r -> 'next' is not null and r -> 'next' <> 'null'::jsonb from res where tag = 'cap'), 'H. there is a next cursor');
select is((select r ->> 'total_capped' from res where tag = 'capn'), 'true', 'H. the cap applies to the name sort too');

select * from finish();
rollback;
