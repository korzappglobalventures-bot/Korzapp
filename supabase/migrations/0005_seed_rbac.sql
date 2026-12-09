-- 0005_seed_rbac
-- Source: docs/DBSCHEMA.md section 25.1 (system actors), 25.2 (roles), 25.3 (permissions).
-- Depends on 0004. Idempotent (on conflict do nothing).
--
-- IMPORTANT: the role list and the role -> permission mapping below are a DRAFT, explicitly
-- marked [U] / [TBD -- client] in docs/DBSCHEMA.md section 25.2-25.3. PRD 3.5 defines the
-- permission keys, not which admin role holds which key. This mapping exists so the system is
-- functionally testable (M0/M1); it must be reviewed and confirmed with the client before any
-- real admin account is granted one of these roles in a non-local environment.
set lock_timeout = '5s';

-- ===== 25.1 System actors =====
-- identity.user_profile.user_id has an FK to auth.users(id); seed the matching auth.users rows
-- first (DBSCHEMA.md conflict C10). These are NOT real logins: no password, not confirmed for
-- interactive sign-in, used only as created_by/actor_id placeholders for system-initiated writes.
insert into auth.users (id, email, aud, role, created_at, updated_at) values
  ('00000000-0000-7000-8000-000000000001', 'system@korza.internal', 'authenticated', 'authenticated', now(), now()),
  ('00000000-0000-7000-8000-000000000002', 'worker@korza.internal', 'authenticated', 'authenticated', now(), now()),
  ('00000000-0000-7000-8000-000000000003', 'cron@korza.internal',   'authenticated', 'authenticated', now(), now())
on conflict (id) do nothing;

insert into identity.user_profile (user_id, kind, display_name, status) values
  ('00000000-0000-7000-8000-000000000001', 'system', 'system', 'active'),
  ('00000000-0000-7000-8000-000000000002', 'system', 'worker', 'active'),
  ('00000000-0000-7000-8000-000000000003', 'system', 'cron',   'active')
on conflict (user_id) do nothing;

-- ===== 25.2 Roles (DRAFT names, [U]) =====
insert into identity.role (id, code, scope, description, is_system) values
  ('00000000-0000-7000-9000-000000000001', 'customer',              'customer', 'Buyer on the storefront',                         true),
  ('00000000-0000-7000-9000-000000000002', 'seller_owner',          'seller',   'Owns the seller account, full seller permissions', true),
  ('00000000-0000-7000-9000-000000000003', 'seller_staff',          'seller',   'Seller-side staff, owner-granted module access',  true),
  ('00000000-0000-7000-9000-000000000004', 'seller_delivery_agent', 'seller',   'Delivery module only: no prices, no payouts',     true),
  ('00000000-0000-7000-9000-000000000005', 'super_admin',           'platform', 'Full platform access, incl. admins.manage',       true),
  ('00000000-0000-7000-9000-000000000006', 'ops_admin',             'platform', 'Orders, delivery exceptions, seller KYC review, fraud review', true),
  ('00000000-0000-7000-9000-000000000007', 'catalog_moderator',     'platform', 'Listing moderation',                              true),
  ('00000000-0000-7000-9000-000000000008', 'finance_maker',         'platform', 'Prepares settlement, fees, deposits, wallet adjustments (maker side)', true),
  ('00000000-0000-7000-9000-000000000009', 'finance_checker',       'platform', 'Approves settlement and level-2 refunds (checker side; created_by <> approved_by enforced in SQL)', true),
  ('00000000-0000-7000-9000-00000000000a', 'support_agent',         'platform', 'Support tickets, level-1 refund approval',        true),
  ('00000000-0000-7000-9000-00000000000b', 'grievance_officer',     'platform', 'Statutory grievance handling',                    true),
  ('00000000-0000-7000-9000-00000000000c', 'compliance_officer',    'platform', 'Audit log, dark-pattern audit, policy/consent review', true),
  ('00000000-0000-7000-9000-00000000000d', 'field_agent',           'platform', 'Assisted seller onboarding and Verified Maker field visits', true)
on conflict (id) do nothing;

-- ===== 25.3 Permissions (PRD 3.5 keys) -> role mapping (DRAFT, review before production use) =====
insert into identity.permission (role_id, code) values
  -- super_admin: every key.
  ('00000000-0000-7000-9000-000000000005', 'sellers.kyc.review'),
  ('00000000-0000-7000-9000-000000000005', 'sellers.suspend'),
  ('00000000-0000-7000-9000-000000000005', 'listings.moderate'),
  ('00000000-0000-7000-9000-000000000005', 'orders.view'),
  ('00000000-0000-7000-9000-000000000005', 'orders.override_status'),
  ('00000000-0000-7000-9000-000000000005', 'refunds.approve.l1'),
  ('00000000-0000-7000-9000-000000000005', 'refunds.approve.l2'),
  ('00000000-0000-7000-9000-000000000005', 'wallet.adjust'),
  ('00000000-0000-7000-9000-000000000005', 'fees.edit'),
  ('00000000-0000-7000-9000-000000000005', 'settlement.prepare'),
  ('00000000-0000-7000-9000-000000000005', 'settlement.approve'),
  ('00000000-0000-7000-9000-000000000005', 'config.edit'),
  ('00000000-0000-7000-9000-000000000005', 'grievance.manage'),
  ('00000000-0000-7000-9000-000000000005', 'fraud.review'),
  ('00000000-0000-7000-9000-000000000005', 'cms.edit'),
  ('00000000-0000-7000-9000-000000000005', 'admins.manage'),
  ('00000000-0000-7000-9000-000000000005', 'audit.view'),
  ('00000000-0000-7000-9000-000000000005', 'sellers.onboard_assisted'),
  ('00000000-0000-7000-9000-000000000005', 'sellers.verify_maker'),
  ('00000000-0000-7000-9000-000000000005', 'delivery.exceptions'),
  ('00000000-0000-7000-9000-000000000005', 'delivery.mode_override'),
  ('00000000-0000-7000-9000-000000000005', 'deposits.manage'),
  ('00000000-0000-7000-9000-000000000005', 'deposits.refund.approve'),
  ('00000000-0000-7000-9000-000000000005', 'cod.limit.edit'),
  -- ops_admin
  ('00000000-0000-7000-9000-000000000006', 'sellers.kyc.review'),
  ('00000000-0000-7000-9000-000000000006', 'sellers.suspend'),
  ('00000000-0000-7000-9000-000000000006', 'orders.view'),
  ('00000000-0000-7000-9000-000000000006', 'orders.override_status'),
  ('00000000-0000-7000-9000-000000000006', 'delivery.exceptions'),
  ('00000000-0000-7000-9000-000000000006', 'delivery.mode_override'),
  ('00000000-0000-7000-9000-000000000006', 'fraud.review'),
  -- catalog_moderator
  ('00000000-0000-7000-9000-000000000007', 'listings.moderate'),
  ('00000000-0000-7000-9000-000000000007', 'cms.edit'),
  -- finance_maker
  ('00000000-0000-7000-9000-000000000008', 'fees.edit'),
  ('00000000-0000-7000-9000-000000000008', 'settlement.prepare'),
  ('00000000-0000-7000-9000-000000000008', 'deposits.manage'),
  ('00000000-0000-7000-9000-000000000008', 'cod.limit.edit'),
  ('00000000-0000-7000-9000-000000000008', 'wallet.adjust'),
  -- finance_checker (must differ from the maker on the approved row; enforced in RPC, not here)
  ('00000000-0000-7000-9000-000000000009', 'settlement.approve'),
  ('00000000-0000-7000-9000-000000000009', 'refunds.approve.l2'),
  ('00000000-0000-7000-9000-000000000009', 'deposits.refund.approve'),
  -- support_agent
  ('00000000-0000-7000-9000-00000000000a', 'orders.view'),
  ('00000000-0000-7000-9000-00000000000a', 'refunds.approve.l1'),
  -- grievance_officer
  ('00000000-0000-7000-9000-00000000000b', 'grievance.manage'),
  -- compliance_officer
  ('00000000-0000-7000-9000-00000000000c', 'audit.view'),
  -- field_agent
  ('00000000-0000-7000-9000-00000000000d', 'sellers.onboard_assisted'),
  ('00000000-0000-7000-9000-00000000000d', 'sellers.verify_maker')
on conflict do nothing;

-- Seller-staff module permissions (PRD 3.6) are not in the PRD 3.5 key list; the owner role gets
-- everything implicitly inside seller-scoped RPCs (checked via api.current_seller_ids(), not via
-- identity.permission). seller_staff's exact module grants are [TBD -- client], left unseeded.
