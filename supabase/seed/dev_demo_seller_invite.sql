-- DEV ONLY. Makes the result of an admin's seller invite (migration 0304) for test number 9999900090: the seller's own phone-login account and a
-- draft store application "Invited Demo Store" (status applied) created by the demo admin 9999900003 (ops_admin) through the REAL api.create_seller_application
-- (so the permission, the 2FA level, the owner role and the audit row are the real ones). NEVER run in production (refuses without the env.name=dev marker).
-- Needs migrations 0275 and 0304, and the demo admin 9999900003 linked by supabase/seed/dev_demo.sql (sign in once at the admin login, then run dev_demo.sql).
-- Try it as the invited seller: seller app (5174) > sign in with 9999900090 and code 123456 (the account carries the dev_otp flag, so the dev sign-in
-- works only where the seller app has VITE_DEV_OTP=1 and the Edge Function dev-otp-signin is deployed); it opens the existing application at /onboarding/status
-- (details, bank, pickup, documents, consent, submit). Then as the admin: Seller applications (/kyc) lists it after submit; the admin who invited it gets
-- maker_checker if they try to approve it, so approve with another reviewer (a super_admin).
-- Idempotent: a second run finds the account and the store and changes nothing (the idempotency key is new on every run, so a run after a cleanup makes the store again). To start again run supabase/seed/dev_demo_seller_invite_cleanup.sql, or delete the seller with the admin Delete seller button
-- (no product, order or money exists for it), then run this again.
begin;
select 1 / (case when exists (select 1 from platform.config_value c where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()) then 1 else 0 end) as dev_marker_missing;

do $$
begin
  if not exists (select 1 from identity.permission p join identity.role r on r.id = p.role_id where r.code = 'ops_admin' and p.code = 'sellers.onboard_assisted') then
    raise exception 'apply migration 0304 first (ops_admin may invite a seller)';
  end if;
  if not exists (
    select 1 from auth.users u join identity.staff_membership m on m.user_id = u.id and m.status = 'active' and m.org_scope = 'platform'
      join identity.role r on r.id = m.role_id and r.code = 'ops_admin'
     where u.phone = '919999900003') then
    raise exception 'the demo admin 9999900003 is not an active ops_admin: sign in once at the admin login, then run supabase/seed/dev_demo.sql';
  end if;
end $$;

do $$
begin
  if exists (select 1 from auth.users u join parties.seller s on s.owner_user_id = u.id where u.phone = '919999900090' and s.display_name <> 'Invited Demo Store') then
    raise exception 'test number 9999900090 already owns another store: pick another number';
  end if;
end $$;

-- the seller's own account, as the Edge Function create-seller-auth-user makes it (phone confirmed), plus the dev_otp flag so that the dev sign-in accepts 123456
-- The token columns are set to '' and instance_id to the all-zero id, as Auth itself does: a row with NULL there makes Auth's own admin calls fail
-- ("converting NULL to string is unsupported"), and the dev sign-in answers 502 upstream_error.
insert into auth.users (instance_id, id, aud, role, phone, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                        confirmation_token, recovery_token, email_change_token_new, email_change)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', '919999900090', now(),
       '{"provider":"phone","providers":["phone"],"dev_otp":true}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', ''
 where not exists (select 1 from auth.users where phone = '919999900090');

update auth.users set instance_id = coalesce(instance_id, '00000000-0000-0000-0000-000000000000'), confirmation_token = coalesce(confirmation_token, ''),
       recovery_token = coalesce(recovery_token, ''), email_change_token_new = coalesce(email_change_token_new, ''), email_change = coalesce(email_change, '')
 where phone = '919999900090';

create temp table fx as
select (select id from auth.users where phone = '919999900003') as admin_id, (select id from auth.users where phone = '919999900090') as seller_user_id;
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
grant select on fx to authenticated;

do $$
declare v_admin uuid := (select admin_id from fx); v_owner uuid := (select seller_user_id from fx);
begin
  if exists (select 1 from parties.seller where owner_user_id = v_owner) then return; end if;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  insert into res select 'c', api.create_seller_application('Invited Demo Store', 'B', '08', 'devinvite-demo-' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS'), v_owner);
  execute 'reset role';
end $$;

select s.id as seller_id, s.display_name, s.status, (s.created_by = (select admin_id from fx)) as created_by_demo_admin,
       (s.owner_user_id = (select seller_user_id from fx)) as owned_by_invited_seller, s.home_state_code
  from parties.seller s where s.owner_user_id = (select seller_user_id from fx);
commit;
