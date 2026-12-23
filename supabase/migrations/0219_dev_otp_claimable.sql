-- 0219_dev_otp_claimable.sql
-- DEV ONLY. DBSCHEMA C-222. Replaces api.dev_otp_user (0216 text) so it also says whether an account is CLAIMABLE.
--
-- Why: a number that tried the normal SMS login before test mode existed (or while the function was off) left an empty account
-- behind (signInWithOtp creates the user at once). It was never confirmed and nobody ever signed in, but it carried no dev_otp flag, so
-- dev-otp-signin treated it as a real account and sent the person to the SMS flow, whose random code nobody can read.
--
-- claimable = the account exists, its phone was never confirmed, it never signed in, and it holds nothing: no staff membership and no role
-- (seller ownership is a role row with a seller_id). A confirmed account (a real seller, the fixed test numbers, an agent-made seller) is never claimable.
-- Same answer shape plus one key; same grants (service role only); dev marker still required.

create or replace function api.dev_otp_user(p_phone text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'); u record; v_claimable boolean;
begin
  if not api.dev_otp_marker() then raise exception 'dev_only' using errcode = 'P0001'; end if;
  if v_phone !~ '^91[6-9][0-9]{9}$' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select x.id, coalesce((x.raw_app_meta_data ->> 'dev_otp') = 'true', false) as dev_otp,
         (x.phone_confirmed_at is null and x.confirmed_at is null and x.last_sign_in_at is null) as never_used into u
    from auth.users x where regexp_replace(coalesce(x.phone, ''), '\D', '', 'g') = v_phone limit 1;
  if not found then return jsonb_build_object('exists', false, 'dev_otp', false, 'claimable', false, 'id', null); end if;
  v_claimable := u.never_used
    and not exists (select 1 from identity.staff_membership m where m.user_id = u.id)
    and not exists (select 1 from identity.user_role r where r.user_id = u.id);
  return jsonb_build_object('exists', true, 'dev_otp', u.dev_otp, 'claimable', coalesce(v_claimable, false), 'id', u.id);
end $$;

revoke all on function api.dev_otp_user(text) from public, anon, authenticated;
grant execute on function api.dev_otp_user(text) to service_role;
