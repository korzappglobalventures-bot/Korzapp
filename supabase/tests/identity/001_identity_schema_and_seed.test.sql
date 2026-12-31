-- pgTAP: identity schema, constraints and RBAC seed (migrations 0004, 0005).
-- docs/DBSCHEMA.md sections 5 and 25; maker/checker separation per docs/RULES.md.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure ----------
select has_schema('identity', 'schema identity exists');
select has_table('identity', t, 'identity.' || t || ' exists')
  from unnest(array['user_profile','role','permission','user_role','device','staff_membership']) as t;

select ok(c.relrowsecurity, c.oid::regclass::text || ' has row level security enabled')
  from pg_class c
 where c.oid in ('identity.user_profile'::regclass, 'identity.role'::regclass, 'identity.permission'::regclass,
                 'identity.user_role'::regclass, 'identity.device'::regclass, 'identity.staff_membership'::regclass);

select col_is_pk('identity', 'user_profile', 'user_id', 'user_profile is keyed by user_id (FK target for every module)');
select col_is_pk('identity', 'permission', array['role_id', 'code']::name[], 'permission is the role -> code mapping, keyed by (role_id, code)');

-- ---------- seed: system actors ----------
select is((select count(*)::int from identity.user_profile where kind = 'system'), 3, 'three system actors are seeded');
select is((select count(*)::int from auth.users where email like '%@korza.internal'), 3, 'their auth.users rows exist (FK target)');

-- ---------- seed: roles and permissions ----------
select is((select count(*)::int from identity.role where is_system), 13, '13 system roles are seeded');
select is((select count(distinct code)::int from identity.permission), 50, '50 distinct permission keys are seeded (24 from PRD 3.5, plus search.synonyms.manage C-181, plus tickets.manage C-76, sellers.view C-115, compliance.view and compliance.audit_manage C-120, customers.view C-131, reports.view C-129, catalog.govern C-132, hsn.edit and hsn.approve C-133, flags.manage C-123, returns.view and returns.manage C-125, fees.approve C-134, claims.decide C-138, notifications.view C-153, coupons.manage and coupons.approve C-160, payments.payout_mode.manage C-170, payments.linked_account.manage C-197, orders.override C-243, config.manage C-244, sellers.field_visit C-247, licences.view C-281, subscriptions.manage C-296)');
select is((select count(*)::int from identity.permission p join identity.role r on r.id = p.role_id where r.code = 'super_admin'),
          50, 'super_admin holds every key');
select ok(exists (select 1 from identity.permission where code = 'sellers.kyc.review'), 'three-segment keys such as sellers.kyc.review are accepted');
select ok(exists (select 1 from identity.permission where code = 'refunds.approve.l1'), 'keys with digits such as refunds.approve.l1 are accepted');

-- maker/checker separation: only super_admin may both prepare and approve a settlement
select is(
  (select array_agg(r.code order by r.code)
     from identity.role r
    where exists (select 1 from identity.permission p where p.role_id = r.id and p.code = 'settlement.prepare')
      and exists (select 1 from identity.permission p where p.role_id = r.id and p.code = 'settlement.approve')),
  array['super_admin']::text[],
  'only super_admin holds both settlement.prepare and settlement.approve');

-- ---------- constraints ----------
select throws_ok(
  $$insert into identity.permission (role_id, code) select id, 'Bad Code' from identity.role where code = 'customer'$$,
  '23514', null, 'permission codes must be dotted lowercase keys');
select lives_ok(
  $$insert into identity.permission (role_id, code) select id, 'refunds.approve.l3' from identity.role where code = 'customer'$$,
  'multi-segment keys with digits are allowed');
select throws_ok(
  $$insert into identity.role (id, code, scope) values (gen_random_uuid(), 'X', 'platform')$$,
  '23514', null, 'role code format is enforced');
select throws_ok(
  $$insert into identity.role (id, code, scope) values (gen_random_uuid(), 'valid_code', 'nonsense')$$,
  '23514', null, 'role scope is restricted to platform/seller/customer');
select throws_ok(
  $$insert into identity.user_profile (user_id, display_name) values (gen_random_uuid(), 'no auth user')$$,
  '23503', null, 'a profile cannot exist without an auth.users row');
select throws_ok(
  $$insert into identity.device (id, user_id, platform) values (gen_random_uuid(), gen_random_uuid(), 'toaster')$$,
  '23514', null, 'device platform is restricted');
select throws_ok(
  $$insert into identity.staff_membership (id, user_id, org_scope, role_id, invited_by)
    select gen_random_uuid(), gen_random_uuid(), 'seller', id, gen_random_uuid() from identity.role where code = 'seller_staff'$$,
  '23514', null, 'seller-scope staff must carry a seller_id');

-- a user cannot hold the same active role grant twice, but can be re-granted after revocation
insert into identity.user_role (user_id, role_id, granted_by)
select '11111111-1111-7111-8111-111111111111'::uuid, id, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'support_agent';

select throws_ok(
  $$insert into identity.user_role (user_id, role_id, granted_by)
    select '11111111-1111-7111-8111-111111111111'::uuid, id, '00000000-0000-7000-8000-000000000001'::uuid
      from identity.role where code = 'support_agent'$$,
  '23505', null, 'a user cannot hold the same active role grant twice');

update identity.user_role set revoked_at = now() where user_id = '11111111-1111-7111-8111-111111111111'::uuid;

select lives_ok(
  $$insert into identity.user_role (user_id, role_id, granted_by)
    select '11111111-1111-7111-8111-111111111111'::uuid, id, '00000000-0000-7000-8000-000000000001'::uuid
      from identity.role where code = 'support_agent'$$,
  'a revoked grant can be granted again');

select * from finish();
rollback;
