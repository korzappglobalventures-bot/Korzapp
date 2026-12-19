-- 0216_dev_otp_signin.sql
-- DEV ONLY support for the Edge Function dev-otp-signin (any Indian number signs in with the test code 123456 on the dev project).
-- DBSCHEMA C-216. Two functions for the service role ONLY (the Edge Function). Neither is granted to anon or authenticated.
--
--   api.dev_otp_marker()        -> boolean; true only where the dev marker row platform.config_value env.name = "dev" exists
--   api.dev_otp_user(p_phone)   -> jsonb {exists, dev_otp, id}; looks up auth.users by phone; dev_otp is true only for an account the
--                                  function created itself (raw_app_meta_data.dev_otp = true). Refuses (dev_only) without the marker.
-- Nothing else changes. On a database without the marker both are harmless: the first answers false, the second raises dev_only.

create function api.dev_otp_marker() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from platform.config_value c
                  where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now())
$$;

create function api.dev_otp_user(p_phone text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'); u record;
begin
  if not api.dev_otp_marker() then raise exception 'dev_only' using errcode = 'P0001'; end if;
  if v_phone !~ '^91[6-9][0-9]{9}$' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select x.id, coalesce((x.raw_app_meta_data ->> 'dev_otp') = 'true', false) as dev_otp into u
    from auth.users x where regexp_replace(coalesce(x.phone, ''), '\D', '', 'g') = v_phone limit 1;
  if not found then return jsonb_build_object('exists', false, 'dev_otp', false, 'id', null); end if;
  return jsonb_build_object('exists', true, 'dev_otp', u.dev_otp, 'id', u.id);
end $$;

revoke all on function api.dev_otp_marker(), api.dev_otp_user(text) from public, anon, authenticated;
grant execute on function api.dev_otp_marker(), api.dev_otp_user(text) to service_role;
