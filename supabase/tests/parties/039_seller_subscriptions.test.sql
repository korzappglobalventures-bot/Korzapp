-- pgTAP: seller subscription plans and the manual maker-checker subscription flow (migration 0296, DBSCHEMA C-296).
-- Ids are hex uuids prefixed b2960000. Staff: e1 super_admin, e2 ops_admin, e3 support_agent (no access),
-- e4 finance_maker, e5 finance_checker. Sellers: a01 owned by f01 (approved, one published product d01, one draft d02),
-- a02 owned by f02 (a stranger, used to prove cross-seller refusals). All rolled back.
-- Ids created by RPC calls (plans, subscriptions) are carried across role switches via session-local
-- set_config/current_setting text, because the authenticated role has no direct grant on growth.* or
-- parties.* tables (and a temp table created under the privileged role is not readable as authenticated).
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure ----------
select has_table('growth', 'subscription_plan', 'plan table exists');
select has_table('parties', 'seller_subscription', 'subscription table exists');
select has_function('api', 'list_subscription_plans', array[]::name[], 'exists');
select has_function('api', 'admin_subscription_plans', array[]::name[], 'exists');
select has_function('api', 'admin_save_subscription_plan', array['uuid', 'text', 'bigint', 'text', 'boolean', 'int'], 'exists');
select has_function('api', 'seller_my_subscription', array['uuid'], 'exists');
select has_function('api', 'seller_request_subscription', array['uuid', 'uuid', 'text'], 'exists');
select has_function('api', 'seller_set_sponsored_product', array['uuid', 'uuid', 'uuid'], 'exists');
select has_function('api', 'admin_subscription_queue', array['text', 'int', 'jsonb'], 'exists');
select has_function('api', 'admin_subscription_record_payment', array['uuid', 'text', 'text'], 'exists');
select has_function('api', 'admin_subscription_decide', array['uuid', 'text', 'text', 'int'], 'exists');
select is(has_function_privilege(r.n, 'api.seller_request_subscription(uuid,uuid,text)', 'EXECUTE'), r.e, r.n)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(n, e);

-- ---------- permission key ----------
select ok(exists (select 1 from identity.permission where code = 'subscriptions.manage'), 'subscriptions.manage is seeded');
select is((select count(distinct code)::int from identity.permission), 50, '49 -> 50 distinct permission keys');

-- ---------- fixtures ----------
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), ('b2960000-0000-7000-8000-0000000000' || u.k)::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('e1', 'super_admin'), ('e2', 'ops_admin'), ('e3', 'support_agent'),
               ('e4', 'finance_maker'), ('e5', 'finance_checker')) u(k, code)
  join identity.role r on r.code = u.code;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('b2960000-0000-7000-8000-000000000a01', 'b2960000-0000-7000-8000-000000000f01', 'Sub One', 'Sub One Pvt Ltd', 'pgt-sub-one', 'A', '08AAAAA0296A1Z5', '08', 'approved', 'enabled', now(), 'b2960000-0000-7000-8000-0000000000e1'),
  ('b2960000-0000-7000-8000-000000000a02', 'b2960000-0000-7000-8000-000000000f02', 'Sub Two', 'Sub Two Pvt Ltd', 'pgt-sub-two', 'A', '08AAAAA0297A1Z5', '08', 'approved', 'enabled', now(), 'b2960000-0000-7000-8000-0000000000e1');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('b2960000-0000-7000-8000-000000000f01', 'b2960000-0000-7000-8000-000000000a01'),
               ('b2960000-0000-7000-8000-000000000f02', 'b2960000-0000-7000-8000-000000000a02')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into catalog.category (id, slug, name, path) values ('b2960000-0000-7000-8000-00000000caf1', 'pgt-sub-cat', 'PGT Sub Cat', 'pgt-sub-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('b2960000-0000-7000-8000-000000000d01', 'b2960000-0000-7000-8000-000000000a01', 'b2960000-0000-7000-8000-00000000caf1', 'Sub item one', '6913', 'published'),
  ('b2960000-0000-7000-8000-000000000d02', 'b2960000-0000-7000-8000-000000000a01', 'b2960000-0000-7000-8000-00000000caf1', 'Sub item draft', '6913', 'draft'),
  ('b2960000-0000-7000-8000-000000000d03', 'b2960000-0000-7000-8000-000000000a02', 'b2960000-0000-7000-8000-00000000caf1', 'Other seller item', '6913', 'published');

-- ---------- admin: plan management ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-0000000000e3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_save_subscription_plan(null, 'Starter', 50000, 'monthly', true, null)$$,
  'P0001', 'forbidden', 'support_agent cannot create a plan');
select throws_ok($$select api.admin_subscription_plans()$$, 'P0001', 'forbidden', 'support_agent cannot list plans for admin');

select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-0000000000e2","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_save_subscription_plan(null, 'Starter', 50000, 'monthly', true, null)$$,
  'P0001', 'forbidden', 'without 2FA refused');

select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-0000000000e2","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_save_subscription_plan(null, 'x', 50000, 'monthly', true, null)$$,
  'P0001', 'invalid_input', 'name too short');
select throws_ok($$select api.admin_save_subscription_plan(null, 'Starter', 0, 'monthly', true, null)$$,
  'P0001', 'invalid_input', 'price must be positive');
select set_config('test.starter', (api.admin_save_subscription_plan(null, 'Starter', 50000, 'monthly', true, null))::text, true);
select is(current_setting('test.starter')::jsonb ->> 'name', 'Starter', 'ops_admin creates a plan');
select set_config('test.pro', (api.admin_save_subscription_plan(null, 'Pro', 500000, 'yearly', true, null))::text, true);
select is(current_setting('test.pro')::jsonb ->> 'name', 'Pro', 'and a second one');
select is(api.admin_save_subscription_plan(null, 'Hidden', 1, 'monthly', false, null) ->> 'active', 'false', 'an inactive plan can be made');

-- a plan the inactive one is never offered
reset role;
select is((select count(*)::int from growth.subscription_plan), 3, 'three plans exist');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-000000000f01","role":"authenticated"}', true);
select is((select count(*)::int from jsonb_array_elements(api.list_subscription_plans())), 2, 'only the two active plans are listed to anyone');

-- update the Starter plan, with a stale version refused first
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-0000000000e2","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_save_subscription_plan('%s', 'Starter+', 60000, 'monthly', true, 99)$$, (current_setting('test.starter')::jsonb ->> 'id')::uuid),
  'P0001', 'stale_version', 'wrong expected_version refused');
select set_config('test.starter', (api.admin_save_subscription_plan((current_setting('test.starter')::jsonb ->> 'id')::uuid, 'Starter+', 60000, 'monthly', true, (current_setting('test.starter')::jsonb ->> 'version')::int))::text, true);
select is(current_setting('test.starter')::jsonb ->> 'price_paise', '60000', 'price updated');

-- ---------- seller: request a subscription ----------
select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-000000000f02","role":"authenticated"}', true);
select throws_ok(format($$select api.seller_request_subscription('b2960000-0000-7000-8000-000000000a01', '%s', 'k-sub-01')$$, (current_setting('test.starter')::jsonb ->> 'id')::uuid),
  'P0001', 'not_found', 'a stranger cannot subscribe another shop');

select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-000000000f01","role":"authenticated"}', true);
select set_config('test.sub01', (api.seller_request_subscription('b2960000-0000-7000-8000-000000000a01', (current_setting('test.starter')::jsonb ->> 'id')::uuid, 'k-sub-02'))::text, true);
select is(current_setting('test.sub01')::jsonb ->> 'status', 'pending_payment', 'owner requests the Starter plan');
select set_config('test.sub01', (api.seller_request_subscription('b2960000-0000-7000-8000-000000000a01', (current_setting('test.starter')::jsonb ->> 'id')::uuid, 'k-sub-02'))::text, true);
select is(current_setting('test.sub01')::jsonb ->> 'status', 'pending_payment', 'same idempotency key replays, not a second row');
reset role;
select is((select count(*)::int from parties.seller_subscription where seller_id = 'b2960000-0000-7000-8000-000000000a01'), 1, 'only one row was created');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-000000000f01","role":"authenticated"}', true);
select throws_ok(format($$select api.seller_request_subscription('b2960000-0000-7000-8000-000000000a01', '%s', 'k-sub-03')$$, (current_setting('test.pro')::jsonb ->> 'id')::uuid),
  'P0001', 'invalid_state', 'a second subscription cannot be requested while one is open');

-- ---------- seller: pick a sponsored product ----------
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-000000000f01","role":"authenticated"}', true);
select throws_ok(format($$select api.seller_set_sponsored_product('b2960000-0000-7000-8000-000000000a01', '%s', 'b2960000-0000-7000-8000-000000000d02')$$, (current_setting('test.sub01')::jsonb ->> 'id')::uuid),
  'P0001', 'invalid_input', 'a draft product is refused');
select throws_ok(format($$select api.seller_set_sponsored_product('b2960000-0000-7000-8000-000000000a01', '%s', 'b2960000-0000-7000-8000-000000000d03')$$, (current_setting('test.sub01')::jsonb ->> 'id')::uuid),
  'P0001', 'invalid_input', 'another sellers product is refused');
select set_config('test.sub01', (api.seller_set_sponsored_product('b2960000-0000-7000-8000-000000000a01', (current_setting('test.sub01')::jsonb ->> 'id')::uuid, 'b2960000-0000-7000-8000-000000000d01'))::text, true);
select is(current_setting('test.sub01')::jsonb ->> 'featured_product_id', 'b2960000-0000-7000-8000-000000000d01', 'the owners own published product is accepted');

-- ---------- admin: record the payment (maker), then approve (checker) ----------
select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-0000000000e3","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_subscription_record_payment('%s', 'UPI123456', 'Paid by UPI')$$, (current_setting('test.sub01')::jsonb ->> 'id')::uuid),
  'P0001', 'forbidden', 'support_agent cannot record a payment');

select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-0000000000e4","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_subscription_record_payment('%s', 'bad', 'Paid by UPI')$$, (current_setting('test.sub01')::jsonb ->> 'id')::uuid),
  'P0001', 'invalid_input', 'reference too short');

-- recorded by e1 (super_admin), who holds both settlement.prepare and settlement.approve, so the next
-- step proves the maker_checker rule itself (a finance_maker alone would merely lack settlement.approve).
select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select set_config('test.sub01', (api.admin_subscription_record_payment((current_setting('test.sub01')::jsonb ->> 'id')::uuid, 'UPI123456', 'Paid by UPI, verified on bank statement'))::text, true);
select is(current_setting('test.sub01')::jsonb ->> 'status', 'awaiting_approval', 'super_admin (maker) records the payment');
select throws_ok(format($$select api.admin_subscription_record_payment('%s', 'UPI123457', 'again')$$, (current_setting('test.sub01')::jsonb ->> 'id')::uuid),
  'P0001', 'invalid_state', 'cannot record payment twice');

-- the same person cannot also approve (version by now: 1 insert, 2 after setting the sponsored product, 3 after recording payment)
select throws_ok(format($$select api.admin_subscription_decide('%s', 'approve', null, 3)$$, (current_setting('test.sub01')::jsonb ->> 'id')::uuid),
  'P0001', 'maker_checker', 'the recorder cannot also approve');

select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-0000000000e5","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_subscription_decide('%s', 'approve', null, 99)$$, (current_setting('test.sub01')::jsonb ->> 'id')::uuid),
  'P0001', 'stale_version', 'wrong expected_version refused');
select set_config('test.sub01', (api.admin_subscription_decide((current_setting('test.sub01')::jsonb ->> 'id')::uuid, 'approve', null, 3))::text, true);
select is(current_setting('test.sub01')::jsonb ->> 'status', 'active', 'finance_checker approves: active');
reset role;
-- a calendar month is 28 to 31 days; the window is wide on purpose so the test does not depend on which month it runs in
select ok((select period_end from parties.seller_subscription where seller_id = 'b2960000-0000-7000-8000-000000000a01') > now() + interval '27 days', 'monthly period is about a month');
select ok((select period_end from parties.seller_subscription where seller_id = 'b2960000-0000-7000-8000-000000000a01') < now() + interval '32 days', 'and not much more than a month');

-- ---------- the seller now sees it as active ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-000000000f01","role":"authenticated"}', true);
select is(api.seller_my_subscription('b2960000-0000-7000-8000-000000000a01') -> 'current' ->> 'status', 'active', 'owner sees the active subscription');

-- ---------- a rejected one, by a different pair (the second seller's attempt) ----------
select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-000000000f02","role":"authenticated"}', true);
select set_config('test.sub02', (api.seller_request_subscription('b2960000-0000-7000-8000-000000000a02', (current_setting('test.pro')::jsonb ->> 'id')::uuid, 'k-sub-04'))::text, true);
select is(current_setting('test.sub02')::jsonb ->> 'status', 'pending_payment', 'the second seller requests Pro');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-0000000000e4","role":"authenticated","aal":"aal2"}', true);
-- sub02 is still pending_payment here, so this really reaches the UPDATE and hits the unique constraint (sub01 already used UPI123456)
select throws_ok(format($$select api.admin_subscription_record_payment('%s', 'UPI123456', 'Paid by UPI, same reference as sub01')$$, (current_setting('test.sub02')::jsonb ->> 'id')::uuid),
  'P0001', 'duplicate_reference', 'a reference already used by another subscription is refused');
select set_config('test.sub02', (api.admin_subscription_record_payment((current_setting('test.sub02')::jsonb ->> 'id')::uuid, 'UPI999999', 'Paid by bank transfer'))::text, true);
select is(current_setting('test.sub02')::jsonb ->> 'status', 'awaiting_approval', 'recorded with a fresh reference');
select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-0000000000e5","role":"authenticated","aal":"aal2"}', true);
select set_config('test.sub02', (api.admin_subscription_decide((current_setting('test.sub02')::jsonb ->> 'id')::uuid, 'reject', 'Payment could not be verified', 2))::text, true);
select is(current_setting('test.sub02')::jsonb ->> 'status', 'rejected', 'checker rejects with a reason');
reset role;

-- ---------- the queue is visible to subscriptions.manage, settlement.prepare and settlement.approve, not to support ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-0000000000e3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_subscription_queue()$$, 'P0001', 'forbidden', 'support_agent cannot read the queue');
select set_config('request.jwt.claims', '{"sub":"b2960000-0000-7000-8000-0000000000e2","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from jsonb_array_elements(api.admin_subscription_queue() -> 'items')), 2, 'ops_admin sees both subscriptions');
select is((select count(*)::int from jsonb_array_elements(api.admin_subscription_queue('active') -> 'items')), 1, 'status filter: one active');
reset role;

-- ---------- the hourly sweep expires a subscription whose period has passed ----------
update parties.seller_subscription set period_end = now() - interval '1 minute' where seller_id = 'b2960000-0000-7000-8000-000000000a01';
select is(parties.expire_seller_subscriptions(), 1, 'the sweep expires exactly the one overdue row');
select is((select status from parties.seller_subscription where seller_id = 'b2960000-0000-7000-8000-000000000a01'), 'expired', 'row is now expired');
select is(parties.expire_seller_subscriptions(), 0, 'running it again expires nothing more');

select * from finish();
rollback;
