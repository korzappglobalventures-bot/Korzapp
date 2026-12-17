-- pgTAP: Razorpay slice S4, linked accounts (migration 0197, DBSCHEMA C-197, docs/RAZORPAY-PLAN.md F1 to F4 and J "S4").
-- NO Razorpay call and no key exists here. Provider ids are fake strings that the Edge Function would have stored. The ciphertext columns are not touched.
-- Ids: 'f1970000-...' users and sellers; carts, addresses and orders follow the pattern of 007. Everything rolls back.
-- WRITTEN WITHOUT A LOCAL DATABASE (no psql or docker on the author's machine): the first CI run is the first run. Run: supabase test db.
-- Users: 01 customer 1 .. 04 customer 4 (carts), 05 owner of S1, 06 owner of S2, 07 super_admin, 08 ops_admin, 09 finance_maker (no linked-account key).
-- Sellers: S1 (11) approved + verified bank, S2 (12) approved, no bank, S3 (13) kyc_pending (never eligible), S4 (14) approved (closed later), S5 (15) only for the guard tests of section C (a row can never be deleted).
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

create temp table res (tag text primary key, r jsonb);
grant all on res to anon, authenticated, r_worker, service_role;

-- ============================================================================
-- A. Fixtures
-- ============================================================================
insert into auth.users (id, email, phone)
select ('f1970000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-s4-' || n || '@korza.internal', '+9199919700' || lpad(n::text, 2, '0')
  from generate_series(1, 9) n;
insert into identity.user_profile (user_id, display_name, email, phone_e164)
select ('f1970000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'S4 User ' || n,
       case when n = 6 then null else 'owner' || n || '@example.test' end, '+9199919700' || lpad(n::text, 2, '0')
  from generate_series(1, 9) n;
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by, pan_enc, pan_last4, pan_key_id)
values ('f1970000-0000-7000-8000-000000000011', 'f1970000-0000-7000-8000-000000000005', 'S4 Shop One', 'S4 Shop One Traders', 'pgt-s4-s1', 'A', '08AAAAA0197A1Z5', '08', 'approved', 'enabled', now(), '00000000-0000-7000-8000-0000000000ff', '\x0102'::bytea, '234F', 'kms-test-1'),
       ('f1970000-0000-7000-8000-000000000012', 'f1970000-0000-7000-8000-000000000006', 'S4 Shop Two', 'S4 Shop Two', 'pgt-s4-s2', 'B', null, '08', 'approved', 'disabled', now(), '00000000-0000-7000-8000-0000000000ff', null, null, null),
       ('f1970000-0000-7000-8000-000000000013', 'f1970000-0000-7000-8000-000000000005', 'S4 Shop Three', null, 'pgt-s4-s3', 'B', null, '08', 'kyc_pending', 'disabled', null, null, null, null, null),
       ('f1970000-0000-7000-8000-000000000014', 'f1970000-0000-7000-8000-000000000005', 'S4 Shop Four', 'S4 Shop Four', 'pgt-s4-s4', 'B', null, '08', 'approved', 'disabled', now(), '00000000-0000-7000-8000-0000000000ff', null, null, null),
       ('f1970000-0000-7000-8000-000000000015', 'f1970000-0000-7000-8000-000000000005', 'S4 Shop Five', 'S4 Shop Five', 'pgt-s4-s5', 'B', null, '08', 'approved', 'disabled', now(), '00000000-0000-7000-8000-0000000000ff', null, null, null);
insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, account_key_id, status, is_primary, verified_at)
values ('f1970000-0000-7000-8000-000000000021', 'f1970000-0000-7000-8000-000000000011', 'S4 Shop One', 'HDFC0001234', '\xaabb'::bytea, '9012', 'kms-test-1', 'verified', true, now());
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
values ('f1970000-0000-7000-8000-000000000031', 'f1970000-0000-7000-8000-000000000011', 'W1', '{"line1":"1 Main Road","city":"Jaipur","state_code":"08","state":"Rajasthan"}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('f1970000-0000-7000-8000-000000000011', '{SELF}');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('f1970000-0000-7000-8000-000000000005', 'seller_owner', 'f1970000-0000-7000-8000-000000000011'),
               ('f1970000-0000-7000-8000-000000000006', 'seller_owner', 'f1970000-0000-7000-8000-000000000012')) u(uid, code, sid)
  join identity.role r on r.code = u.code;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('f1970000-0000-7000-8000-000000000007', 'super_admin'), ('f1970000-0000-7000-8000-000000000008', 'ops_admin'),
               ('f1970000-0000-7000-8000-000000000009', 'finance_maker')) u(uid, code)
  join identity.role r on r.code = u.code;

-- a product, a cart and an address for customers 1 to 4 (the pattern of 007)
insert into catalog.category (id, slug, name, path) values ('f1970000-0000-7000-8000-000000000041', 'pgt-s4-cat', 'S4 Category', 'pgt-s4-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values ('f1970000-0000-7000-8000-0000000000d1', 'f1970000-0000-7000-8000-000000000011', 'f1970000-0000-7000-8000-000000000041', 'S4 vase', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
values ('f1970000-0000-7000-8000-0000000000a1', 'f1970000-0000-7000-8000-0000000000d1', 'S4', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status)
values ('f1970000-0000-7000-8000-0000000000e1', 'f1970000-0000-7000-8000-0000000000d1', 'f1970000-0000-7000-8000-000000000011', 'pgt-s4-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
values ('f1970000-0000-7000-8000-0000000000a1', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-0000000000ff');
select inventory.receive_stock('f1970000-0000-7000-8000-0000000000a1', 'f1970000-0000-7000-8000-000000000031', 'f1970000-0000-7000-8000-000000000011', 100, '00000000-0000-7000-8000-0000000000ff');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('f1970000-0000-7000-8000-00000000006' || n)::uuid, ('f1970000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       'U' || n || ' Home', '+91999197100' || n, n || ' Main Road', 'Jaipur', '08', '302001'
  from generate_series(1, 4) n;
insert into cart.cart (id, user_id, pincode)
select ('f1970000-0000-7000-8000-00000000007' || n)::uuid, ('f1970000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, '302001'
  from generate_series(1, 4) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('f1970000-0000-7000-8000-00000000008' || n)::uuid, ('f1970000-0000-7000-8000-00000000007' || n)::uuid,
       'f1970000-0000-7000-8000-0000000000a1', 'f1970000-0000-7000-8000-000000000011', 1, '{}', 50000
  from generate_series(1, 4) n;

-- ============================================================================
-- B. Structure, ownership and privileges
-- ============================================================================
select has_table('payments', 'linked_account', 'B. payments.linked_account exists');
select has_table('payments', 'linked_account_event', 'B. payments.linked_account_event exists');
select ok((select relrowsecurity from pg_class where oid = 'payments.linked_account'::regclass), 'B. RLS is on (account)');
select ok((select relrowsecurity from pg_class where oid = 'payments.linked_account_event'::regclass), 'B. RLS is on (event)');
select policies_are('payments', 'linked_account', array[]::name[], 'B. no client policy on the account (deny-all)');
select policies_are('payments', 'linked_account_event', array[]::name[], 'B. no client policy on the events (deny-all)');
select is(pg_get_userbyid((select relowner from pg_class where oid = 'payments.linked_account'::regclass)), 'r_payments'::name, 'B. account table owned by r_payments');
select is(pg_get_userbyid((select relowner from pg_class where oid = 'payments.linked_account_event'::regclass)), 'r_payments'::name, 'B. event table owned by r_payments');
select is((select count(*)::int from pg_constraint k where k.contype = 'f' and k.conrelid in ('payments.linked_account'::regclass, 'payments.linked_account_event'::regclass)),
          0, 'B. no foreign key leaves the schema');
select ok(not has_table_privilege('anon', 'payments.linked_account', 'select') and not has_table_privilege('authenticated', 'payments.linked_account', 'select')
      and not has_table_privilege('service_role', 'payments.linked_account', 'select'), 'B. no client privilege on the account table');
select ok(not has_table_privilege('authenticated', 'payments.linked_account_event', 'select') and not has_table_privilege('service_role', 'payments.linked_account_event', 'select'),
          'B. no client privilege on the event table');
-- no column of the table can hold a PAN, a bank value, a name or an address by its NAME
select is((select count(*)::int from information_schema.columns where table_schema = 'payments' and table_name = 'linked_account'
            and column_name ~ '(^pan|account_no|account_number|ifsc|holder|email|phone|name$|address|enc$)'), 0, 'B. no column is named like a personal or bank value');
-- grants: EF functions are service role only, worker functions r_worker only, staff and seller functions signed in only
select ok(has_function_privilege('service_role', 'api.linked_account_begin(uuid,text)', 'execute') and has_function_privilege('service_role', 'api.linked_account_action(uuid,text,uuid,text)', 'execute')
      and has_function_privilege('service_role', 'api.linked_account_record(uuid,text,text,text,text,uuid)', 'execute')
      and has_function_privilege('service_role', 'api.linked_account_finish(uuid,text,text,jsonb,text,int)', 'execute')
      and not has_function_privilege('authenticated', 'api.linked_account_begin(uuid,text)', 'execute') and not has_function_privilege('anon', 'api.linked_account_begin(uuid,text)', 'execute')
      and not has_function_privilege('r_worker', 'api.linked_account_begin(uuid,text)', 'execute'), 'B. the Edge Function functions: service role only');
select ok(has_function_privilege('r_worker', 'api.linked_account_claim(int,text,int)', 'execute') and has_function_privilege('r_worker', 'api.linked_account_apply_event(text,text,text,text,text,timestamptz,jsonb,text)', 'execute')
      and has_function_privilege('r_worker', 'api.linked_account_poll_candidates(int)', 'execute') and has_function_privilege('r_worker', 'api.linked_account_polled(uuid)', 'execute')
      and not has_function_privilege('service_role', 'api.linked_account_claim(int,text,int)', 'execute') and not has_function_privilege('authenticated', 'api.linked_account_claim(int,text,int)', 'execute')
      and not has_function_privilege('anon', 'api.linked_account_apply_event(text,text,text,text,text,timestamptz,jsonb,text)', 'execute'), 'B. the worker functions: r_worker only');
select ok(has_function_privilege('authenticated', 'api.admin_linked_accounts_list(text,int,jsonb)', 'execute') and has_function_privilege('authenticated', 'api.seller_linked_account_notice(uuid)', 'execute')
      and has_function_privilege('authenticated', 'api.admin_linked_account_retry(uuid,text,int,boolean)', 'execute')
      and not has_function_privilege('anon', 'api.admin_linked_accounts_list(text,int,jsonb)', 'execute') and not has_function_privilege('service_role', 'api.admin_linked_accounts_list(text,int,jsonb)', 'execute'),
          'B. staff and seller functions: signed in only');
select ok(not has_function_privilege('authenticated', 'parties.shop_prepaid_state(uuid)', 'execute') and not has_function_privilege('service_role', 'parties.shop_prepaid_state(uuid)', 'execute')
      and not has_function_privilege('authenticated', 'parties.linked_account_set_state(uuid,text,text,jsonb,timestamptz)', 'execute'), 'B. the rule and the state setter have no client grant');
select ok(not exists (select 1 from pg_proc p where p.pronamespace in ('api'::regnamespace, 'parties'::regnamespace) and p.proname like 'linked_account%' || '' and not p.prosecdef
                         and p.proname not in ('linked_account_transition_ok', 'linked_account_clean_requirements', 'linked_account_action_key', 'linked_account_enabled', 'linked_account_cooling_hours', 'linked_account_cfg_text')
                         and p.proname not in ('tg_linked_account_guard', 'tg_linked_account_event_guard')),
          'B. every linked-account function that does work is a security definer');
select ok(not exists (select 1 from pg_proc p where p.pronamespace in ('api'::regnamespace, 'parties'::regnamespace)
                         and (p.proname like 'linked_account%' or p.proname like 'admin_linked_account%' or p.proname = 'seller_linked_account_notice'
                              or p.proname in ('shop_prepaid_state', 'prepaid_blocked_sellers', 'route_in_force'))
                         and p.prosecdef and not coalesce(p.proconfig @> array['search_path=""'], false)), 'B. every one of them has an empty search_path');
select is((select count(*)::int from identity.permission where code = 'payments.linked_account.manage'), 2, 'B. the draft key is held by two roles');
select is((select string_agg(r.code, ',' order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'payments.linked_account.manage'),
          'ops_admin,super_admin', 'B. super_admin and ops_admin');
select ok(not exists (select 1 from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'payments.linked_account.manage' and r.code like 'seller%'), 'B. no seller role holds it');

-- the new wire kind
select is(payments.provider_action_intend('la:account:pgt:1', 'la', 'razorpay')->>'created', 'true', 'B. provider_action accepts the wire kind la');
select is(length(payments.provider_action_intend('la:account:pgt:1', 'la', 'razorpay')->>'wire_key'), 34, 'B. its wire key is 34 characters');
select throws_ok($$select payments.provider_action_intend('x', 'zz', 'razorpay')$$, 'P0001', 'invalid_input', 'B. an unknown kind is still refused');

-- ============================================================================
-- C. The transition guard and the set-once ids
-- ============================================================================
select is(parties.linked_account_transition_ok('not_created', 'creating'), true, 'C. not_created to creating');
select is(parties.linked_account_transition_ok('not_created', 'activated'), false, 'C. not_created to activated is refused');
select is(parties.linked_account_transition_ok('activated', 'rejected'), false, 'C. activated to rejected is refused');
select is(parties.linked_account_transition_ok('activated', 'activated'), true, 'C. the same state is not a move');
select is(parties.linked_account_transition_ok('failed', 'activated'), false, 'C. failed to activated is refused');
select is(parties.linked_account_transition_ok('rejected', 'creating'), true, 'C. a rejected account may be retried by staff');
select is((select count(*)::int from unnest(array['not_created','creating','awaiting_bank','needs_clarification','under_review','activated','suspended','rejected','failed']) a
             cross join unnest(array['not_created','creating','awaiting_bank','needs_clarification','under_review','activated','suspended','rejected','failed']) b
            where a <> b and parties.linked_account_transition_ok(a, b)), 34, 'C. exactly 34 legal moves between different states');

insert into payments.linked_account (seller_id) values ('f1970000-0000-7000-8000-000000000015');
select throws_ok($$insert into payments.linked_account (seller_id) values ('f1970000-0000-7000-8000-000000000015')$$, '23505', null, 'C. one row per seller');
select throws_ok($$update payments.linked_account set state = 'activated' where seller_id = 'f1970000-0000-7000-8000-000000000015'$$, 'P0001', null, 'C. a direct jump to activated is refused by the table');
select throws_ok($$update payments.linked_account set state = 'bogus' where seller_id = 'f1970000-0000-7000-8000-000000000015'$$, 'P0001', null, 'C. an unknown state is refused');
select throws_ok($$update payments.linked_account set reason = 'Not A Code' where seller_id = 'f1970000-0000-7000-8000-000000000015'$$, '23514', null, 'C. a reason must be a fixed code, not text');
select throws_ok($$update payments.linked_account set seller_id = 'f1970000-0000-7000-8000-000000000012' where seller_id = 'f1970000-0000-7000-8000-000000000015'$$, 'P0001', null, 'C. the seller id never changes');
select throws_ok($$delete from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000015'$$, 'P0001', null, 'C. a row is never deleted');
update payments.linked_account set pa_account_id = 'acc_PGTAcct0001' where seller_id = 'f1970000-0000-7000-8000-000000000015';
select throws_ok($$update payments.linked_account set pa_account_id = 'acc_PGTAcct0002' where seller_id = 'f1970000-0000-7000-8000-000000000015'$$, 'P0001', null, 'C. the account id is set once');
select throws_ok($$insert into payments.linked_account (seller_id, pa_account_id) values ('f1970000-0000-7000-8000-000000000012', 'bad id!')$$, '23514', null, 'C. an id must look like a provider id');
select throws_ok($$insert into payments.linked_account (seller_id, pa_account_id) values ('f1970000-0000-7000-8000-000000000012', 'acc_PGTAcct0001')$$, '23505', null, 'C. two sellers cannot share one provider account');

-- ============================================================================
-- D. The rule while the Route model is NOT in force: nothing changes
-- ============================================================================
create function pg_temp.cfg(p_key text, p_value jsonb, p_type text) returns void language sql as $$
  insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
  values (p_key, 'global', p_value, p_type, tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP')
$$;
create function pg_temp.uncfg(p_key text) returns void language sql as $$ delete from platform.config_value where key = p_key $$;

select is(parties.route_in_force(), false, 'D. no config: the Route model is not in force');
select is(parties.shop_prepaid_state('f1970000-0000-7000-8000-000000000011')->>'available', 'true', 'D. every shop may take prepaid (provider mock)');
select is(parties.shop_prepaid_state('f1970000-0000-7000-8000-000000000011')->>'enforced', 'false', 'D. and the rule says it is not enforced');
select is(parties.linked_account_enabled(), false, 'D. the job is off without the approved rows');
select pg_temp.cfg('payments.model', '"route"'::jsonb, 'text');
select is(parties.route_in_force(), false, 'D. the model row alone is not enough: the provider is still mock');
select pg_temp.uncfg('payments.model');
select pg_temp.cfg('payments.pa_provider', '"razorpay"'::jsonb, 'text');
select is(parties.route_in_force(), false, 'D. the provider alone is not enough: no model row');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('payments.model', 'global', '"route"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', 'pgTAP draft');
select is(parties.route_in_force(), false, 'D. a draft model row does not count');
select pg_temp.uncfg('payments.model');
select pg_temp.cfg('payments.model', '"two_step"'::jsonb, 'text');
select is(parties.route_in_force(), false, 'D. two_step is not the Route model: nothing is enforced');
select pg_temp.uncfg('payments.model');
select pg_temp.uncfg('payments.pa_provider');

-- a prepaid order is placed exactly as before while the model is not Route
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'o1', api.place_order('k-s4-1', 'prepaid', 'f1970000-0000-7000-8000-000000000061');
reset role;
select is((select r ->> 'status' from res where tag = 'o1'), 'pending_payment', 'D. a prepaid order is placed with no linked account when the model is not Route');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is((select api.checkout_preview('f1970000-0000-7000-8000-000000000063') -> 'switches' -> 'prepaid_blocked_sellers')::text, '[]', 'D. the preview blocks nothing when the model is not Route');
reset role;

-- ============================================================================
-- E. The rule in force: provider razorpay AND an approved model row = route
-- ============================================================================
select pg_temp.cfg('payments.pa_provider', '"razorpay"'::jsonb, 'text');
select pg_temp.cfg('payments.model', '"route"'::jsonb, 'text');
select is(parties.route_in_force(), true, 'E. razorpay + an approved route row: the model is in force');

insert into payments.linked_account (seller_id) values ('f1970000-0000-7000-8000-000000000011');
select is(parties.shop_prepaid_state('f1970000-0000-7000-8000-000000000012')->>'reason', 'not_created', 'E. a seller with no row: not_created');
select is(parties.shop_prepaid_state('f1970000-0000-7000-8000-000000000012')->>'available', 'false', 'E. and not available');
select is(parties.shop_prepaid_state('f1970000-0000-7000-8000-000000000011')->>'reason', 'not_created', 'E. a not_created row: not available');
update payments.linked_account set state = 'creating' where seller_id = 'f1970000-0000-7000-8000-000000000011';
select is(parties.shop_prepaid_state('f1970000-0000-7000-8000-000000000011')->>'reason', 'creating', 'E. creating: not available');
update payments.linked_account set state = 'under_review' where seller_id = 'f1970000-0000-7000-8000-000000000011';
select is(parties.shop_prepaid_state('f1970000-0000-7000-8000-000000000011')->>'reason', 'under_review', 'E. under_review: not available');
update payments.linked_account set state = 'needs_clarification' where seller_id = 'f1970000-0000-7000-8000-000000000011';
select is(parties.shop_prepaid_state('f1970000-0000-7000-8000-000000000011')->>'reason', 'needs_clarification', 'E. needs_clarification: not available');
update payments.linked_account set state = 'activated', account_created_at = now(), activated_at = now() where seller_id = 'f1970000-0000-7000-8000-000000000011';
select is(parties.shop_prepaid_state('f1970000-0000-7000-8000-000000000011')->>'reason', 'cooling', 'E. activated but younger than 24 hours: cooling');
select ok((parties.shop_prepaid_state('f1970000-0000-7000-8000-000000000011')->>'until')::timestamptz > now() + interval '23 hours', 'E. the cooling ends about 24 hours after creation');

-- the order is refused, naming the shop (customer 3)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-s4-3', 'prepaid', 'f1970000-0000-7000-8000-000000000063')$$, 'P0001', 'prepaid_unavailable_shop',
                 'E. a cooling shop: prepaid_unavailable_shop');
reset role;
select is((select count(*)::int from oms."order" where customer_id = 'f1970000-0000-7000-8000-000000000003'), 0, 'E. and no order was created');
select is((select count(*)::int from cart.cart_item where cart_id = 'f1970000-0000-7000-8000-000000000073'), 1, 'E. the cart is kept');
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000003","role":"authenticated"}', true);
do $$
declare v_detail text; v_hint text;
begin
  begin
    perform api.place_order('k-s4-3b', 'prepaid', 'f1970000-0000-7000-8000-000000000063');
  exception when others then
    get stacked diagnostics v_detail = pg_exception_detail, v_hint = pg_exception_hint;
  end;
  insert into res values ('refusal', jsonb_build_object('detail', v_detail, 'hint', v_hint));
end $$;
select is((select r ->> 'detail' from res where tag = 'refusal'), 'seller f1970000-0000-7000-8000-000000000011', 'E. the detail names the seller id');
select is((select r ->> 'hint' from res where tag = 'refusal'), 'S4 Shop One', 'E. the hint names the shop');

-- the preview says it too
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is((select api.checkout_preview('f1970000-0000-7000-8000-000000000063') -> 'switches' -> 'prepaid_blocked_sellers' -> 0 ->> 'seller_name'), 'S4 Shop One', 'E. checkout_preview lists the blocked shop');
select is((select api.checkout_preview('f1970000-0000-7000-8000-000000000063') -> 'switches' -> 'prepaid_blocked_sellers' -> 0 ->> 'reason'), 'cooling', 'E. with the reason');
reset role;

-- cash on delivery is never touched by the rule
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select lives_ok($$select api.place_order('k-s4-4', 'cod', 'f1970000-0000-7000-8000-000000000064')$$, 'E. cash on delivery is placed for a shop with no usable linked account');
reset role;

-- cooled and activated: available; the order is placed
update payments.linked_account set account_created_at = now() - interval '2 days' where seller_id = 'f1970000-0000-7000-8000-000000000011';
select is(parties.shop_prepaid_state('f1970000-0000-7000-8000-000000000011')->>'available', 'true', 'E. activated and older than 24 hours: available');
select pg_temp.cfg('payments.linked_account.cooling_hours', '72'::jsonb, 'int');
select is(parties.shop_prepaid_state('f1970000-0000-7000-8000-000000000011')->>'reason', 'cooling', 'E. the cooling hours come from the approved row (72)');
select pg_temp.uncfg('payments.linked_account.cooling_hours');
select pg_temp.cfg('payments.linked_account.cooling_hours', '99999'::jsonb, 'int');
select is(parties.linked_account_cooling_hours(), 24, 'E. an out-of-range value falls back to the default 24');
select pg_temp.uncfg('payments.linked_account.cooling_hours');
update payments.linked_account set bank_synced_at = now() where seller_id = 'f1970000-0000-7000-8000-000000000011';
select is(parties.shop_prepaid_state('f1970000-0000-7000-8000-000000000011')->>'reason', 'cooling', 'E. a bank change restarts the cooling');
update payments.linked_account set bank_synced_at = now() - interval '2 days' where seller_id = 'f1970000-0000-7000-8000-000000000011';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'o2', api.place_order('k-s4-2', 'prepaid', 'f1970000-0000-7000-8000-000000000062');
reset role;
select is((select r ->> 'status' from res where tag = 'o2'), 'pending_payment', 'E. an activated and cooled shop takes the prepaid order');

-- suspended between the order and the payment: the intent is refused, the order stays pending_payment
update payments.linked_account set state = 'suspended' where seller_id = 'f1970000-0000-7000-8000-000000000011';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok(format($$select api.create_payment_intent(%L, 'k-s4-pi-2')$$, (select r ->> 'order_id' from res where tag = 'o2')),
                 'P0001', 'prepaid_unavailable_shop', 'E. a suspended shop refuses the payment intent');
reset role;
select is((select status from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'o2')), 'pending_payment', 'E. the order stays pending_payment');
select is((select count(*)::int from payments.payment_intent where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o2')), 0, 'E. no intent was created');
update payments.linked_account set state = 'activated' where seller_id = 'f1970000-0000-7000-8000-000000000011';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select lives_ok(format($$select api.create_payment_intent(%L, 'k-s4-pi-2b')$$, (select r ->> 'order_id' from res where tag = 'o2')), 'E. reactivated: the intent is created');
reset role;
update payments.linked_account set state = 'suspended' where seller_id = 'f1970000-0000-7000-8000-000000000011';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok(format($$select api.create_payment_intent(%L, 'k-s4-pi-2d')$$, (select r ->> 'order_id' from res where tag = 'o2')),
                 'P0001', 'prepaid_unavailable_shop', 'E. a suspension after the intent exists refuses the next call too (the rule runs on every call)');
reset role;
update payments.linked_account set state = 'activated' where seller_id = 'f1970000-0000-7000-8000-000000000011';

-- switching the model off makes every shop available again
select pg_temp.uncfg('payments.model');
select is(parties.route_in_force(), false, 'E. model row removed: not in force again');
select is(parties.shop_prepaid_state('f1970000-0000-7000-8000-000000000012')->>'available', 'true', 'E. every shop is available again');
select pg_temp.cfg('payments.model', '"route"'::jsonb, 'text');

-- ============================================================================
-- F. The job: claim, lease, resume, backoff
-- ============================================================================
select is((select jsonb_array_length(api.linked_account_claim(20, 'worker:test-job', 300))), 0, 'F. no enabled row: the claim is empty (fail closed)');
select pg_temp.cfg('payments.linked_account.enabled', 'false'::jsonb, 'bool');
select is((select jsonb_array_length(api.linked_account_claim(20, 'worker:test-job', 300))), 0, 'F. an approved row saying false keeps it idle');
select pg_temp.uncfg('payments.linked_account.enabled');
select pg_temp.cfg('payments.linked_account.enabled', 'true'::jsonb, 'bool');
select is(parties.linked_account_enabled(), true, 'F. razorpay + enabled = true: the job may run');
select throws_ok($$select api.linked_account_claim(5, 'Bad Owner', 300)$$, 'P0001', 'invalid_input', 'F. a bad owner name is refused');

insert into res select 'c1', api.linked_account_claim(20, 'worker:test-job', 300);
select ok((select exists (select 1 from jsonb_array_elements(r) e where e ->> 'seller_id' = 'f1970000-0000-7000-8000-000000000012') from res where tag = 'c1'), 'F. an approved seller with no row is seeded and claimed (S2)');
select ok((select exists (select 1 from jsonb_array_elements(r) e where e ->> 'seller_id' = 'f1970000-0000-7000-8000-000000000014') from res where tag = 'c1'), 'F. S4 is claimed too');
select ok((select not exists (select 1 from jsonb_array_elements(r) e where e ->> 'seller_id' = 'f1970000-0000-7000-8000-000000000013') from res where tag = 'c1'), 'F. a seller whose KYC is not approved is never claimed (S3)');
select ok((select not exists (select 1 from jsonb_array_elements(r) e where e ->> 'seller_id' = 'f1970000-0000-7000-8000-000000000011') from res where tag = 'c1'), 'F. a settled activated account with nothing to send is not claimed (S1)');
select is((select count(*)::int from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000013'), 0, 'F. and no row exists for S3');
select ok((select lease_until > now() and lease_owner = 'worker:test-job' from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'F. a claimed row carries a lease');
insert into res select 'c2', api.linked_account_claim(20, 'worker:other', 300);
select ok((select not exists (select 1 from jsonb_array_elements(r) e where e ->> 'seller_id' in ('f1970000-0000-7000-8000-000000000012', 'f1970000-0000-7000-8000-000000000014')) from res where tag = 'c2'),
          'F. a leased row is not handed to a second worker');

select throws_ok($$select api.linked_account_begin('f1970000-0000-7000-8000-000000000013', 'req-s4-000001')$$, 'P0001', 'not_found', 'F. begin for a seller with no row: not_found');
select throws_ok($$select api.linked_account_begin('f1970000-0000-7000-8000-000000000012', 'bad')$$, 'P0001', 'invalid_input', 'F. a bad request id is refused');
set local role service_role;
insert into res select 'b2', api.linked_account_begin('f1970000-0000-7000-8000-000000000012', 'req-s4-000002');
reset role;
select is((select r ->> 'state' from res where tag = 'b2'), 'creating', 'F. begin moves a not_created account to creating');
select is((select r ->> 'attempts' from res where tag = 'b2'), '1', 'F. and counts the attempt');
select ok((select r -> 'bank' = 'null'::jsonb from res where tag = 'b2'), 'F. S2 has no verified bank: bank is null');
select ok((select (r -> 'owner' -> 'email') = 'null'::jsonb from res where tag = 'b2'), 'F. the owner contact is the profile value (this owner has no email)');
select ok((select r ->> 'pan_present' = 'false' from res where tag = 'b2'), 'F. no PAN stored: pan_present is false');
set local role service_role;
select lives_ok($$select api.linked_account_finish('f1970000-0000-7000-8000-000000000012', 'awaiting_bank', 'bank_missing', null, null, null)$$, 'F. finish: awaiting_bank');
reset role;
select is((select state || '|' || coalesce(reason, '') || '|' || (lease_until is null)::text from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'awaiting_bank|bank_missing|true', 'F. state, reason and the lease are cleared');
insert into res select 'c3', api.linked_account_claim(20, 'worker:test-job', 300);
select ok((select not exists (select 1 from jsonb_array_elements(r) e where e ->> 'seller_id' = 'f1970000-0000-7000-8000-000000000012') from res where tag = 'c3'),
          'F. awaiting_bank without a verified bank is not claimed again');
insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, account_key_id, status, is_primary, verified_at)
values ('f1970000-0000-7000-8000-000000000022', 'f1970000-0000-7000-8000-000000000012', 'S4 Shop Two', 'HDFC0001234', '\xccdd'::bytea, '3456', 'kms-test-1', 'verified', true, now());
insert into res select 'c4', api.linked_account_claim(20, 'worker:test-job', 300);
select ok((select exists (select 1 from jsonb_array_elements(r) e where e ->> 'seller_id' = 'f1970000-0000-7000-8000-000000000012') from res where tag = 'c4'),
          'F. once a verified bank exists, the awaiting_bank account is claimed again');
set local role service_role;
insert into res select 'b3', api.linked_account_begin('f1970000-0000-7000-8000-000000000012', 'req-s4-000003');
reset role;
select is((select r ->> 'attempts' from res where tag = 'b3'), '2', 'F. the second begin counts the second attempt');
select is((select r -> 'bank' ->> 'last4' from res where tag = 'b3'), '3456', 'F. the verified bank is described by its last four only');
select ok((select r::text !~ 'account_no|ccdd|aabb' from res where tag = 'b3'), 'F. the context carries no account number and no ciphertext');
update payments.linked_account set lease_until = now() - interval '1 minute' where seller_id = 'f1970000-0000-7000-8000-000000000012';
select throws_ok($$select api.linked_account_begin('f1970000-0000-7000-8000-000000000012', 'req-s4-000004')$$, 'P0001', 'invalid_state', 'F. begin without a live lease is refused');
insert into res select 'c5', api.linked_account_claim(20, 'worker:test-job', 300);
select ok((select exists (select 1 from jsonb_array_elements(r) e where e ->> 'seller_id' = 'f1970000-0000-7000-8000-000000000012' and e ->> 'state' = 'creating') from res where tag = 'c5'),
          'F. a creating account with an expired lease is resumed (partial failure is resumable)');
update payments.linked_account set lease_until = now() - interval '1 minute', attempts = 5 where seller_id = 'f1970000-0000-7000-8000-000000000012';
insert into res select 'c6', api.linked_account_claim(20, 'worker:test-job', 300);
select is((select state || '|' || last_error_code from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'failed|too_many_attempts', 'F. a creating account out of attempts becomes failed');
select ok((select not exists (select 1 from jsonb_array_elements(r) e where e ->> 'seller_id' = 'f1970000-0000-7000-8000-000000000012') from res where tag = 'c6'), 'F. and is not claimed again');
-- a seller who is no longer approved after the lease was taken
update parties.seller set status = 'suspended' where id = 'f1970000-0000-7000-8000-000000000014';
update payments.linked_account set lease_until = now() + interval '5 minutes' where seller_id = 'f1970000-0000-7000-8000-000000000014';
select throws_ok($$select api.linked_account_begin('f1970000-0000-7000-8000-000000000014', 'req-s4-000005')$$, 'P0001', 'invalid_state', 'F. a seller who is no longer approved is refused at begin');
update payments.linked_account set lease_until = null where seller_id = 'f1970000-0000-7000-8000-000000000014';
insert into res select 'c8', api.linked_account_claim(20, 'worker:test-job', 300);
select ok((select not exists (select 1 from jsonb_array_elements(r) e where e ->> 'seller_id' = 'f1970000-0000-7000-8000-000000000014') from res where tag = 'c8'), 'F. a closed or suspended seller is never claimed');
update parties.seller set status = 'approved' where id = 'f1970000-0000-7000-8000-000000000014';

-- ============================================================================
-- G. Steps: the action row, the resume and the unknown outcome
-- ============================================================================
update payments.linked_account set state = 'creating', lease_until = now() + interval '5 minutes', attempts = 1, last_error_code = null where seller_id = 'f1970000-0000-7000-8000-000000000012';
set local role service_role;
insert into res select 'a1', api.linked_account_action('f1970000-0000-7000-8000-000000000012', 'account', null, repeat('a', 64));
insert into res select 'a1b', api.linked_account_action('f1970000-0000-7000-8000-000000000012', 'account', null, repeat('a', 64));
reset role;
select is((select r ->> 'created' from res where tag = 'a1'), 'true', 'G. the first action call writes the intent row BEFORE the provider call');
select is((select r ->> 'status' from res where tag = 'a1'), 'intended', 'G. its status is intended');
select is((select r ->> 'created' from res where tag = 'a1b'), 'false', 'G. a repeat finds the same row (a crashed step is detected, never blindly repeated)');
select is((select r ->> 'status' from res where tag = 'a1b'), 'intended', 'G. and it is still intended');
select is((select r ->> 'wire_key' from res where tag = 'a1'), (select r ->> 'wire_key' from res where tag = 'a1b'), 'G. one wire key per step and epoch');
select is((select a.kind from payments.provider_action a where a.wire_key = (select r ->> 'wire_key' from res where tag = 'a1')), 'la', 'G. kind la');
select throws_ok($$select api.linked_account_action('f1970000-0000-7000-8000-000000000012', 'bogus', null, null)$$, 'P0001', 'invalid_input', 'G. an unknown step is refused');
select throws_ok($$select api.linked_account_action('f1970000-0000-7000-8000-000000000012', 'bank', null, null)$$, 'P0001', 'invalid_input', 'G. the bank step names the bank account');
select throws_ok($$select api.linked_account_record('f1970000-0000-7000-8000-000000000012', 'account', 'done', 'bad id!', null, null)$$, 'P0001', 'invalid_input', 'G. a done account step needs a provider-shaped id');
set local role service_role;
select lives_ok($$select api.linked_account_record('f1970000-0000-7000-8000-000000000012', 'account', 'done', 'acc_PGTAcct0012', null, null)$$, 'G. record done: the account id');
select lives_ok($$select api.linked_account_record('f1970000-0000-7000-8000-000000000012', 'account', 'done', 'acc_PGTAcct0012', null, null)$$, 'G. a repeated record of the same step is a no-op');
reset role;
select is((select pa_account_id from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'acc_PGTAcct0012', 'G. the account id is stored');
select ok((select account_created_at is not null from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'G. and the creation time');
select is((select status from payments.provider_action where wire_key = (select r ->> 'wire_key' from res where tag = 'a1')), 'done', 'G. the action row is done');
set local role service_role;
insert into res select 'a2', api.linked_account_action('f1970000-0000-7000-8000-000000000012', 'stakeholder', null, repeat('b', 64));
select lives_ok($$select api.linked_account_record('f1970000-0000-7000-8000-000000000012', 'stakeholder', 'failed', null, 'email_conflict', null)$$, 'G. a definite refusal is recorded');
insert into res select 'a3', api.linked_account_action('f1970000-0000-7000-8000-000000000012', 'stakeholder', null, repeat('b', 64));
reset role;
select is((select epoch from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 2, 'G. a definite failure starts a new epoch');
select is((select r ->> 'created' from res where tag = 'a3'), 'true', 'G. so the next try is a NEW action (the first one is final)');
select isnt((select r ->> 'wire_key' from res where tag = 'a2'), (select r ->> 'wire_key' from res where tag = 'a3'), 'G. with a different wire key');
select is((select result_code from payments.provider_action where wire_key = (select r ->> 'wire_key' from res where tag = 'a2')), 'email_conflict', 'G. the failure code is kept on the old action');
set local role service_role;
select lives_ok($$select api.linked_account_record('f1970000-0000-7000-8000-000000000012', 'stakeholder', 'unknown', null, 'network_error', null)$$, 'G. an unknown outcome (a timeout) is recorded');
reset role;
select is((select status from payments.provider_action where wire_key = (select r ->> 'wire_key' from res where tag = 'a3')), 'unknown', 'G. the action is unknown, never retried blindly');
set local role service_role;
insert into res select 'a4', api.linked_account_action('f1970000-0000-7000-8000-000000000012', 'stakeholder', null, repeat('b', 64));
reset role;
select is((select r ->> 'status' from res where tag = 'a4'), 'unknown', 'G. the same step in the same epoch reports unknown again (the function stops and asks a person)');
select throws_ok($$select api.linked_account_action('f1970000-0000-7000-8000-000000000012', 'stakeholder', null, repeat('c', 64))$$, 'P0001', 'idempotency_conflict', 'G. a changed request body under the same key is refused');
set local role service_role;
insert into res select 'a5', api.linked_account_action('f1970000-0000-7000-8000-000000000012', 'product', null, repeat('e', 64));
insert into res select 'a6', api.linked_account_action('f1970000-0000-7000-8000-000000000012', 'bank', 'f1970000-0000-7000-8000-000000000022', repeat('d', 64));
select lives_ok($$select api.linked_account_record('f1970000-0000-7000-8000-000000000012', 'product', 'done', 'acc_PGTProd0012', null, null)$$, 'G. record the product step');
select lives_ok($$select api.linked_account_record('f1970000-0000-7000-8000-000000000012', 'bank', 'done', null, null, 'f1970000-0000-7000-8000-000000000022')$$, 'G. record the bank step: our bank row id, never a value');
reset role;
select is((select bank_account_id from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'f1970000-0000-7000-8000-000000000022'::uuid, 'G. the bank row sent is remembered');
select ok((select bank_synced_at is not null and pa_product_id = 'acc_PGTProd0012' from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'G. with its time, and the product id');
update payments.linked_account set attempts = 2 where seller_id = 'f1970000-0000-7000-8000-000000000012';
set local role service_role;
select lives_ok($$select api.linked_account_finish('f1970000-0000-7000-8000-000000000012', 'failed', 'outcome_unknown', null, 'outcome_unknown', null)$$, 'G. finish failed with an error code');
reset role;
select ok((select next_attempt_at > now() + interval '3 minutes' and attempts = 2 and last_error_code = 'outcome_unknown' from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'),
          'G. a backoff is set and the attempts are kept');
insert into res select 'c9', api.linked_account_claim(20, 'worker:test-job', 300);
select ok((select not exists (select 1 from jsonb_array_elements(r) e where e ->> 'seller_id' = 'f1970000-0000-7000-8000-000000000012') from res where tag = 'c9'), 'G. an outcome_unknown run is never retried by the job');
select throws_ok($$select api.linked_account_finish('f1970000-0000-7000-8000-000000000012', 'activated', 'Bad Reason', null, null, null)$$, 'P0001', 'invalid_input', 'G. a reason must be a fixed code');
select throws_ok($$select api.linked_account_finish('f1970000-0000-7000-8000-000000000012', 'not_created', null, null, null, null)$$, 'P0001', 'invalid_input', 'G. finish cannot send an account back to not_created');

-- ============================================================================
-- H. Webhook and poll events: idempotent, out of order safe, unknown accounts
-- ============================================================================
update payments.linked_account set state = 'creating', last_error_code = null, lease_until = null where seller_id = 'f1970000-0000-7000-8000-000000000012';
set local role r_worker;
insert into res select 'e1', api.linked_account_apply_event('razorpay', 'evt-s4-1', 'product.route.under_review', 'acc_PGTAcct0012', 'under_review', '2026-12-17 10:00:00+00');
insert into res select 'e1b', api.linked_account_apply_event('razorpay', 'evt-s4-1', 'product.route.under_review', 'acc_PGTAcct0012', 'under_review', '2026-12-17 10:00:00+00');
reset role;
select is((select r ->> 'result' from res where tag = 'e1'), 'applied', 'H. an under_review event moves creating to under_review');
select is((select r ->> 'result' from res where tag = 'e1b'), 'duplicate', 'H. the same event key again is a duplicate');
select is((select count(*)::int from payments.linked_account_event where event_key = 'evt-s4-1'), 1, 'H. one evidence row per event');
set local role r_worker;
insert into res select 'e2', api.linked_account_apply_event('razorpay', 'evt-s4-2', 'product.route.needs_clarification', 'acc_PGTAcct0012', 'needs_clarification', '2026-12-17 11:00:00+00',
  '[{"field":"settlements.account_number","code":"field_missing","description":"Account 123456789012 of A. Person is wrong"},{"field":"BAD FIELD","code":"x"},{"field":"kyc.pan","code":"document_missing","url":"https://x"}]');
reset role;
select is((select r ->> 'result' from res where tag = 'e2'), 'applied', 'H. needs_clarification is applied');
select is((select requirements from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'),
          '[{"code":"field_missing","field":"settlements.account_number"},{"code":"document_missing","field":"kyc.pan"}]'::jsonb,
          'H. only field codes are kept: free text, urls and malformed items are dropped');
select ok((select not (requirements::text ~ '123456789012|Person|http') from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'H. no provider text reaches the row');
select is((select reason from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'provider_needs_info', 'H. a fixed reason code');
set local role r_worker;
insert into res select 'e3', api.linked_account_apply_event('razorpay', 'evt-s4-3', 'product.route.under_review', 'acc_PGTAcct0012', 'under_review', '2026-12-17 10:30:00+00');
reset role;
select is((select r ->> 'result' from res where tag = 'e3'), 'stale', 'H. an event older than the newest applied one is stale');
select is((select state from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'needs_clarification', 'H. and changes nothing');
set local role r_worker;
insert into res select 'e4', api.linked_account_apply_event('razorpay', 'evt-s4-4', 'product.route.under_review', 'acc_PGTAcct0012', 'under_review', '2026-12-17 12:00:00+00');
insert into res select 'e5', api.linked_account_apply_event('razorpay', 'evt-s4-5', 'product.route.activated', 'acc_PGTAcct0012', 'activated', '2026-12-17 13:00:00+00');
reset role;
select is((select r ->> 'result' from res where tag = 'e4'), 'applied', 'H. resubmission: needs_clarification to under_review');
select is((select state from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'activated', 'H. then activated');
select ok((select activated_at is not null and requirements = '[]'::jsonb from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'H. activated_at is set and the requirements are cleared');
set local role r_worker;
insert into res select 'e6', api.linked_account_apply_event('razorpay', 'evt-s4-6', 'product.route.rejected', 'acc_PGTAcct0012', 'rejected', '2026-12-17 14:00:00+00');
reset role;
select is((select r ->> 'result' from res where tag = 'e6'), 'illegal_move', 'H. activated to rejected is not a legal move');
select is((select state from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'activated', 'H. the state is unchanged');
select is((select outcome from payments.linked_account_event where event_key = 'evt-s4-6'), 'illegal_move', 'H. and the evidence row says so');
set local role r_worker;
insert into res select 'e7', api.linked_account_apply_event('razorpay', 'evt-s4-7', 'poll', 'acc_PGTAcct0012', 'activated', '2026-12-17 15:00:00+00', null, 'poll');
reset role;
select is((select r ->> 'result' from res where tag = 'e7'), 'no_change', 'H. a poll that confirms the same state is no_change');
set local role r_worker;
insert into res select 'e8', api.linked_account_apply_event('razorpay', 'evt-s4-8', 'account.suspended', 'acc_PGTAcct0012', 'suspended', '2026-12-17 16:00:00+00');
reset role;
select is((select state || '|' || reason from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'suspended|provider_suspended', 'H. a suspension is applied with its fixed reason');
select is((select count(*)::int from platform.outbox_event where event_type = 'payments.linked_account_changed' and aggregate_id = 'f1970000-0000-7000-8000-000000000012'), 3, 'H. needs_clarification, activated and suspended each raised one outbox event');
set local role r_worker;
insert into res select 'e9', api.linked_account_apply_event('razorpay', 'evt-s4-9', 'product.route.activated', 'acc_NoSuchAccount', 'activated', now());
insert into res select 'e9b', api.linked_account_apply_event('razorpay', 'evt-s4-9', 'product.route.activated', 'acc_NoSuchAccount', 'activated', now());
reset role;
select is((select r ->> 'result' from res where tag = 'e9'), 'unknown_account', 'H. an event for an account we do not know is recorded, never applied');
select is((select r ->> 'result' from res where tag = 'e9b'), 'duplicate', 'H. and is deduplicated');
select is((select count(*)::int from payments.linked_account where pa_account_id = 'acc_NoSuchAccount'), 0, 'H. no account was created from it');
select throws_ok($$select api.linked_account_apply_event('cashfree', 'k', 't', 'acc_PGTAcct0012', 'activated', now())$$, 'P0001', 'invalid_input', 'H. only the razorpay provider');
select throws_ok($$select api.linked_account_apply_event('razorpay', 'k', 't', 'acc_PGTAcct0012', 'failed', now())$$, 'P0001', 'invalid_input', 'H. a provider cannot set failed');
select throws_ok($$select api.linked_account_apply_event('razorpay', 'k', 't', 'bad id', 'activated', now())$$, 'P0001', 'invalid_input', 'H. a malformed account id');
select throws_ok($$update payments.linked_account_event set outcome = 'applied' where event_key = 'evt-s4-1'$$, 'P0001', null, 'H. event rows are insert-only');
select throws_ok($$delete from payments.linked_account_event where event_key = 'evt-s4-1'$$, 'P0001', null, 'H. and never deleted');
set local role r_worker;
insert into res select 'p1', api.linked_account_poll_candidates(50);
reset role;
select ok((select exists (select 1 from jsonb_array_elements(r) e where e ->> 'seller_id' = 'f1970000-0000-7000-8000-000000000012') from res where tag = 'p1'), 'H. an account with ids that was never polled is a poll candidate');
select ok((select not exists (select 1 from jsonb_array_elements(r) e where e ->> 'pa_account_id' is null) from res where tag = 'p1'), 'H. only accounts that exist at the provider are polled');
set local role r_worker;
select api.linked_account_polled('f1970000-0000-7000-8000-000000000012');
insert into res select 'p2', api.linked_account_poll_candidates(50);
reset role;
select ok((select not exists (select 1 from jsonb_array_elements(r) e where e ->> 'seller_id' = 'f1970000-0000-7000-8000-000000000012') from res where tag = 'p2'), 'H. a just-polled account waits for the interval');

-- ============================================================================
-- I. Staff screens: permission, version check, outcome_unknown confirmation, attach, notes
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000009","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_linked_accounts_list()$$, 'P0001', 'forbidden', 'I. a finance maker without the key is refused');
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000008","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_linked_accounts_list()$$, 'P0001', 'forbidden', 'I. the key needs a second factor (aal2)');
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_linked_accounts_list()$$, 'P0001', 'forbidden', 'I. a seller owner is refused');
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000008","role":"authenticated","aal":"aal2"}', true);
insert into res select 'l1', api.admin_linked_accounts_list(null, 50, null);
select throws_ok($$select api.admin_linked_accounts_list('bogus')$$, 'P0001', 'invalid_input', 'I. an unknown state filter is refused');
insert into res select 'l2', api.admin_linked_accounts_list('suspended', 50, null);
reset role;
select ok((select (r ->> 'route_in_force')::boolean from res where tag = 'l1'), 'I. the list says the Route model is in force');
select ok((select jsonb_array_length(r -> 'items') >= 2 from res where tag = 'l1'), 'I. the list shows the accounts');
select ok((select r::text !~ 'acc_PGT|owner6@|9012|3456|HDFC' from res where tag = 'l1'), 'I. no provider id, contact or bank value in the list');
select ok((select (e ->> 'has_account')::boolean from res, jsonb_array_elements(r -> 'items') e where tag = 'l1' and e ->> 'seller_id' = 'f1970000-0000-7000-8000-000000000012'), 'I. it says only whether an account exists');
select ok((select jsonb_array_length(r -> 'items') >= 1 and not exists (select 1 from jsonb_array_elements(r -> 'items') e where e ->> 'state' <> 'suspended') from res where tag = 'l2'), 'I. the state filter filters');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000008","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_linked_account_retry('f1970000-0000-7000-8000-000000000012', 'looked at it', %s)$$, (select version from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012')),
                 'P0001', 'invalid_state', 'I. a suspended account cannot be retried (the provider decides)');
reset role;
update payments.linked_account set state = 'needs_clarification', last_error_code = 'outcome_unknown', reason = 'staff_marked' where seller_id = 'f1970000-0000-7000-8000-000000000012';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000008","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_linked_account_retry('f1970000-0000-7000-8000-000000000012', 'ok reason', 1)$$, 'P0001', 'stale_version', 'I. a stale version is refused');
select throws_ok(format($$select api.admin_linked_account_retry('f1970000-0000-7000-8000-000000000012', 'xx', %s)$$, (select version from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012')),
                 'P0001', 'invalid_input', 'I. a reason of at least 3 characters is required');
select throws_ok(format($$select api.admin_linked_account_retry('f1970000-0000-7000-8000-000000000012', 'checked the dashboard', %s)$$, (select version from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012')),
                 'P0001', 'confirm_required', 'I. after an unknown outcome a retry needs the confirmation that nothing exists at the provider');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'payments.linked_account.retry' and target_id = 'f1970000-0000-7000-8000-000000000012'), 0, 'I. a refused retry leaves no audit row');
insert into payments.provider_action (key, kind, provider, wire_key, status)
values ('la:stakeholder:f1970000-0000-7000-8000-000000000012:7', 'la', 'razorpay', 'la' || left(encode(sha256(convert_to('la:stakeholder:f1970000-0000-7000-8000-000000000012:7', 'UTF8')), 'hex'), 32), 'unknown');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000008","role":"authenticated","aal":"aal2"}', true);
select lives_ok(format($$select api.admin_linked_account_retry('f1970000-0000-7000-8000-000000000012', 'checked the dashboard', %s, true)$$, (select version from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012')),
                'I. with the confirmation the retry is accepted');
reset role;
select is((select status || '|' || result_code from payments.provider_action where key = 'la:stakeholder:f1970000-0000-7000-8000-000000000012:7'), 'failed|staff_confirmed_absent', 'I. the open unknown action is closed as absent');
select ok((select retry_requested and attempts = 0 and last_error_code is null and epoch > 2 from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'I. the retry resets the attempts, clears the error and bumps the epoch');
select is((select count(*)::int from audit.audit_log where action = 'payments.linked_account.retry' and target_id = 'f1970000-0000-7000-8000-000000000012' and actor_id = 'f1970000-0000-7000-8000-000000000008'), 1, 'I. one audit row names the staff member');
insert into res select 'c10', api.linked_account_claim(20, 'worker:test-job', 300);
select ok((select exists (select 1 from jsonb_array_elements(r) e where e ->> 'seller_id' = 'f1970000-0000-7000-8000-000000000012' and (e ->> 'retry_requested')::boolean) from res where tag = 'c10'), 'I. the job claims a retried needs_clarification account (resubmission)');

update payments.linked_account set lease_until = null where seller_id = 'f1970000-0000-7000-8000-000000000012';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000008","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_linked_account_note('f1970000-0000-7000-8000-000000000012', 'x', false, %s)$$, (select version from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012')),
                 'P0001', 'invalid_input', 'I. a note under 3 characters is refused');
select throws_ok(format($$select api.admin_linked_account_note('f1970000-0000-7000-8000-000000000012', null, true, %s)$$, (select version from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012')),
                 'P0001', 'invalid_input', 'I. marking needs a note');
select throws_ok(format($$select api.admin_linked_account_note('f1970000-0000-7000-8000-000000000012', %L, false, %s)$$, repeat('n', 301), (select version from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012')),
                 'P0001', 'invalid_input', 'I. a note over 300 characters is refused');
select lives_ok(format($$select api.admin_linked_account_note('f1970000-0000-7000-8000-000000000012', 'Please send a clearer PAN card photo', false, %s)$$, (select version from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012')),
                'I. a note is stored');
reset role;
select is((select staff_note from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'Please send a clearer PAN card photo', 'I. the note is on the row');
select ok((select (before::text || after::text) !~ 'clearer PAN' from audit.audit_log where action = 'payments.linked_account.note' and target_id = 'f1970000-0000-7000-8000-000000000012' order by id desc limit 1), 'I. the audit row keeps the length, not the text');
update payments.linked_account set state = 'activated' where seller_id = 'f1970000-0000-7000-8000-000000000012';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000008","role":"authenticated","aal":"aal2"}', true);
select lives_ok(format($$select api.admin_linked_account_note('f1970000-0000-7000-8000-000000000012', 'Name on the bank account does not match', true, %s)$$, (select version from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012')),
                'I. staff can put an activated account into needs_clarification with a note');
reset role;
select is((select state || '|' || reason from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012'), 'needs_clarification|staff_marked', 'I. state and fixed reason');
select is(parties.shop_prepaid_state('f1970000-0000-7000-8000-000000000012')->>'available', 'false', 'I. and prepaid is off for that shop');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000008","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_linked_account_attach('f1970000-0000-7000-8000-000000000012', 'acc_PGTAttach001', 'found in dashboard', %s)$$, (select version from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000012')),
                 'P0001', 'invalid_state', 'I. attach is only for an account that has no provider id yet');
reset role;
update payments.linked_account set state = 'creating' where seller_id = 'f1970000-0000-7000-8000-000000000014' and state = 'not_created';
update payments.linked_account set state = 'failed', last_error_code = 'outcome_unknown', lease_until = null where seller_id = 'f1970000-0000-7000-8000-000000000014';
insert into payments.provider_action (key, kind, provider, wire_key, status)
values ('la:account:f1970000-0000-7000-8000-000000000014:1', 'la', 'razorpay', 'la' || left(encode(sha256(convert_to('la:account:f1970000-0000-7000-8000-000000000014:1', 'UTF8')), 'hex'), 32), 'unknown');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000008","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_linked_account_attach('f1970000-0000-7000-8000-000000000014', 'acc_PGTAcct0012', 'found in dashboard', %s)$$, (select version from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000014')),
                 'P0001', 'duplicate_account', 'I. an account id already tied to another seller is refused');
select throws_ok($$select api.admin_linked_account_attach('f1970000-0000-7000-8000-000000000014', 'bad id', 'found in dashboard', 1)$$, 'P0001', 'invalid_input', 'I. a malformed account id is refused');
select lives_ok(format($$select api.admin_linked_account_attach('f1970000-0000-7000-8000-000000000014', 'acc_PGTAttach001', 'found in dashboard', %s)$$, (select version from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000014')),
                'I. an account found in the dashboard is attached');
reset role;
select is((select state || '|' || pa_account_id from payments.linked_account where seller_id = 'f1970000-0000-7000-8000-000000000014'), 'creating|acc_PGTAttach001', 'I. the seller continues from creating with that account');
select is((select status || '|' || provider_id from payments.provider_action where key = 'la:account:f1970000-0000-7000-8000-000000000014:1'), 'done|acc_PGTAttach001', 'I. the open account action is closed as done');

-- ============================================================================
-- J. The seller sees plain codes; no secret anywhere
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000006","role":"authenticated"}', true);
insert into res select 'n1', api.seller_linked_account_notice(null);
select throws_ok($$select api.seller_linked_account_notice('f1970000-0000-7000-8000-000000000011')$$, 'P0001', 'invalid_input', 'J. a seller cannot read another shop''s notice');
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.seller_linked_account_notice(null)$$, 'P0001', 'not_found', 'J. a customer has no shop');
reset role;
select is((select r ->> 'applies' from res where tag = 'n1'), 'true', 'J. the notice applies when the Route model is in force');
select is((select r ->> 'state' from res where tag = 'n1'), 'needs_clarification', 'J. the state');
select is((select r ->> 'note' from res where tag = 'n1'), 'Name on the bank account does not match', 'J. the staff note is shown to the owner');
select is((select r ->> 'prepaid_available' from res where tag = 'n1'), 'false', 'J. prepaid is not available');
select ok((select r::text !~ 'acc_|PGT|9012|3456' from res where tag = 'n1'), 'J. no provider id and no bank value');
select pg_temp.uncfg('payments.model');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1970000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select is((api.seller_linked_account_notice(null))->>'applies', 'false', 'J. nothing is shown when the Route model is not in force');
reset role;
select ok((select not exists (select 1 from audit.audit_log a where a.action like 'payments.linked_account.%' and a.target_id like 'f1970000-%'
                                and to_jsonb(a)::text ~* '(@example\.test|\+9199919700|HDFC0001234|aabb|ccdd|S4 Shop One Traders)')),
          'J. no email, phone, IFSC, ciphertext or legal name in any linked-account audit row');
select ok((select not exists (select 1 from audit.audit_log a where a.action like 'payments.linked_account.%' and a.target_id like 'f1970000-%'
                                and to_jsonb(a)::text ~ '[A-Z]{5}[0-9]{4}[A-Z]')), 'J. no PAN-shaped value in any linked-account audit row');
select ok((select not exists (select 1 from platform.outbox_event o where o.event_type = 'payments.linked_account_changed' and o.payload::text ~* '(@example\.test|\+9199919700|HDFC|acc_PGT)')),
          'J. nor in the outbox events');
select ok((select not exists (select 1 from payments.linked_account_event e where to_jsonb(e)::text ~* '(@example\.test|\+9199919700|HDFC)')), 'J. nor in the event rows');

select * from finish();
rollback;
