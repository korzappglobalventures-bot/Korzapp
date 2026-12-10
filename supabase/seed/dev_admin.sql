-- DEV ONLY. Never run in production. Not a migration.
-- Admin test login: links the sandbox test phone 9999900001 (E.164 919999900001, the same number the seller seed
-- uses; the hosted test-number list only accepts ...0001 and ...0002) to a PLATFORM membership with role ops_admin
-- (holds orders.view, the permission the admin role gate checks). This is a dev convenience, not a checker flow.
-- The number is linked only if its auth user already exists: sign in once at the admin app (OTP 123456), then run this.
-- Idempotent. mfa_enrolled stays false: the admin app enrols TOTP on the next sign-in.
begin;

insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by, mfa_enrolled)
select gen_random_uuid(), u.id, 'platform', null,
       '00000000-0000-7000-9000-000000000006'::uuid, 'active', '00000000-0000-7000-8000-000000000001'::uuid, false
  from auth.users u
 where u.phone = '919999900001'
   and not exists (
     select 1 from identity.staff_membership m
      where m.user_id = u.id and m.org_scope = 'platform'
        and m.role_id = '00000000-0000-7000-9000-000000000006'::uuid and m.status in ('invited', 'active'));

-- TOTP enrolment needs an email on the auth user: Supabase builds the authenticator label from user.email, and for
-- a phone-only user QR generation fails with "500 Error generating QR Code" (DBSCHEMA C-32). Dev placeholder only.
update auth.users
   set email = 'dev-admin@korza.invalid', email_confirmed_at = coalesce(email_confirmed_at, now())
 where phone = '919999900001' and email is null;

commit;
