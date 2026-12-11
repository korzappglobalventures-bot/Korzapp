-- 0040_aal2_platform_permissions
-- Source: docs/DBSCHEMA.md 5 (identity), 29.1 C-29 (admin login = phone OTP + mandatory TOTP, "enforce aal2 in admin permission
-- checks and RLS") and C-33 (this file); docs/RULES.md section 6; docs/05-system-design.md section 18.
-- Depends on 0004 (identity, api.has_permission), 0005 (role scopes).
--
-- WHAT THIS DOES
--   1. api.has_permission(p_key) now counts a permission granted through a PLATFORM-scope role only when the caller's JWT is at
--      assurance level 2:  (auth.jwt() ->> 'aal') = 'aal2'.  A missing or 'aal1' claim means no platform permission (fails closed).
--      Seller-scope and customer paths are unchanged (their roles are not 'platform'). Every admin RPC and RLS policy already goes
--      through this one function (0011 orders.view, 0012 finance.read, 0013 tax.read, 0036 order reads), so none of them is edited.
--      Callers with no JWT at all (the worker and pg_cron connect as the migrating role, service_role bypasses RLS) never relied on
--      has_permission: auth.uid() is null for them, so it was always false. The worker-only RPCs (0039) do not call it. Nothing is
--      relaxed for any user, and no service-role carve-out exists in the function.
--   2. api.holds_permission(p_key) is new: the same lookup WITHOUT the aal2 condition. It exists only so the admin app's role gate can
--      learn "does this signed-in user hold an admin role at all?" at AAL1, which it must know before it can send the user to
--      /mfa/enroll or /mfa/verify (with has_permission alone an admin at AAL1 would be told "no access" and never reach the TOTP step).
--      It returns a boolean and authorises nothing: no RLS policy or RPC may use it (RULES.md section 6).
--   3. identity.staff_membership.mfa_enrolled is dropped. Nothing read it; the JWT aal claim is the proof (Auth issues aal2 only after
--      a verified factor), and a stored flag could only drift from it.
-- Written to apply once, in one transaction. Dropping a column nothing reads needs no expand/migrate/contract split.
set lock_timeout = '5s';

alter table identity.staff_membership drop column mfa_enrolled;

create or replace function api.has_permission(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from identity.user_role ur
      join identity.role r on r.id = ur.role_id
      join identity.permission p on p.role_id = ur.role_id
     where ur.user_id = (select auth.uid()) and ur.revoked_at is null and p.code = p_key
       and (r.scope <> 'platform' or (select auth.jwt() ->> 'aal') = 'aal2'))
  or exists (
    select 1 from identity.staff_membership sm
      join identity.role r on r.id = sm.role_id
      join identity.permission p on p.role_id = sm.role_id
     where sm.user_id = (select auth.uid()) and sm.status = 'active' and p.code = p_key
       and (r.scope <> 'platform' or (select auth.jwt() ->> 'aal') = 'aal2'))
$$;
revoke all on function api.has_permission(text) from public, anon;
grant execute on function api.has_permission(text) to authenticated;

-- UI routing only. NEVER use in an RLS policy or an RPC: it ignores the assurance level on purpose.
create function api.holds_permission(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from identity.user_role ur
      join identity.permission p on p.role_id = ur.role_id
     where ur.user_id = (select auth.uid()) and ur.revoked_at is null and p.code = p_key)
  or exists (
    select 1 from identity.staff_membership sm
      join identity.permission p on p.role_id = sm.role_id
     where sm.user_id = (select auth.uid()) and sm.status = 'active' and p.code = p_key)
$$;
revoke all on function api.holds_permission(text) from public, anon;
grant execute on function api.holds_permission(text) to authenticated;
