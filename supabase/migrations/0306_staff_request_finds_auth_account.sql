-- 0306_staff_request_finds_auth_account.sql
-- DBSCHEMA C-306. Fixes admin "Request access": "No account that can receive this role was found for that number" for a person who HAS signed in.
--
-- CAUSE: api.staff_request_grant (0112) looks a person up only by identity.user_profile.phone_e164, but nothing in the app ever writes that
-- column (on hosted dev no profile row had a phone, and 14 of 17 phone accounts had no profile row at all; profiles are made lazily by some
-- customer actions, with no phone). So nobody could be found.
--
-- WHAT CHANGES
--   1. api.staff_request_grant is replaced from its 0112 text (the latest): when no profile has the phone, it finds the Auth account with that
--      phone and makes the profile (or fills the empty phone of the existing ACTIVE, non-system profile). An erased, suspended or system profile
--      is never touched, so an erased person's phone stays empty. The attempt is still audited; the audit row now says 'profile_linked'.
--   2. One-off backfill: active, non-system profiles with no phone get the phone of their Auth account (skipped when another profile already
--      holds that number, or the number is not a valid Indian mobile). This also fills the masked phone in the staff list.
-- NOT changed: permissions, two-person rule, rate limit, idempotency, every other key of the answer.

create or replace function api.staff_request_grant(p_phone text, p_role_code text, p_reason text, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_phone text; v_role identity.role%rowtype; v_p identity.user_profile%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_scope text; v_hash bytea; v_replay jsonb; v_id uuid; v_body jsonb;
  v_found boolean; v_auth uuid; v_created boolean := false; v_limit int := identity.staff_config_int('staff.lookup_rate_per_hour', 1, 1000, 60);
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('admins.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  v_phone := identity.staff_normalise_phone(p_phone);
  if v_phone is null or p_role_code is null or (v_reason is not null and char_length(v_reason) > 1000) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into v_role from identity.role where code = p_role_code and scope = 'platform' and is_system;
  if not found then raise exception 'invalid_input' using errcode = 'P0001'; end if;

  if (select count(*) from audit.audit_log a where a.actor_id = v_uid and a.action = 'identity.staff.lookup' and a.at > now() - interval '1 hour') >= v_limit then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  select * into v_p from identity.user_profile where phone_e164 = v_phone;
  if not found then
    -- 0306: nothing in the app writes user_profile.phone_e164, so the profile may be missing or have no phone. The Auth account is the
    -- source of truth for the phone (stored without the plus). Make or complete the profile for THAT account, never for an erased,
    -- suspended or system profile (an erased profile must keep its phone empty).
    select u.id into v_auth from auth.users u where u.phone in (substr(v_phone, 2), v_phone) order by u.created_at limit 1;
    if v_auth is not null then
      insert into identity.user_profile (user_id, phone_e164) values (v_auth, v_phone)
      on conflict (user_id) do update set phone_e164 = excluded.phone_e164, version = identity.user_profile.version + 1, updated_at = now()
       where identity.user_profile.phone_e164 is null and identity.user_profile.status = 'active' and identity.user_profile.kind <> 'system';
      select * into v_p from identity.user_profile where phone_e164 = v_phone;
      v_created := found;
    end if;
  end if;
  v_found := coalesce(found and v_p.status = 'active' and v_p.kind <> 'system', false);
  -- The attempt is recorded either way (last four digits only), which is why a miss is an answer and not an exception.
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff_admin', 'identity.staff.lookup', 'identity.staff', case when v_found then v_p.user_id::text end,
          nullif(current_setting('app.request_id', true), ''), null,
          jsonb_build_object('phone_last4', right(v_phone, 4), 'found', v_found, 'role', v_role.code, 'profile_linked', v_created));
  if not v_found then return jsonb_build_object('found', false); end if;
  if v_p.user_id = v_uid then raise exception 'forbidden_self' using errcode = 'P0001'; end if;

  v_scope := 'staff_request:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('t', v_p.user_id, 'r', v_role.code, 'x', v_reason)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  -- tidy this person and role: an unanswered request or an unanswered invitation past its time no longer blocks a new one
  update identity.staff_access_request set status = 'expired', version = version + 1
   where target_user_id = v_p.user_id and role_id = v_role.id and status = 'requested' and expires_at <= now();
  update identity.staff_membership
     set status = 'removed', version = version + 1, status_reason = 'invite_expired', status_changed_at = now()
   where user_id = v_p.user_id and role_id = v_role.id and org_scope = 'platform' and status = 'invited'
     and invite_expires_at is not null and invite_expires_at <= now();
  if exists (select 1 from identity.staff_membership m where m.user_id = v_p.user_id and m.role_id = v_role.id and m.org_scope = 'platform'
                and m.status in ('invited', 'active', 'suspended'))
     or exists (select 1 from identity.user_role ur where ur.user_id = v_p.user_id and ur.role_id = v_role.id and ur.seller_id is null and ur.revoked_at is null) then
    raise exception 'already_holds' using errcode = 'P0001';
  end if;
  v_id := identity.staff_create_request('grant', v_p.user_id, v_role.id, null, null, v_uid, v_reason);
  v_body := jsonb_build_object('found', true, 'request', identity.staff_request_json(v_id, v_uid),
                               'invite_expiry_days', identity.staff_config_int('staff.invite_expiry_days', 1, 30, 3));
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- create or replace keeps the owner and grants; restated so the file is self-checking.
revoke all on function api.staff_request_grant(text, text, text, text) from public, anon, service_role;
grant execute on function api.staff_request_grant(text, text, text, text) to authenticated;

-- One-off backfill of the phone on existing profiles.
update identity.user_profile p
   set phone_e164 = n.phone, version = p.version + 1, updated_at = now()
  from (select u.id, identity.staff_normalise_phone(u.phone) as phone from auth.users u where u.phone is not null) n
 where n.id = p.user_id and n.phone is not null and p.phone_e164 is null and p.status = 'active' and p.kind <> 'system'
   and not exists (select 1 from identity.user_profile o where o.phone_e164 = n.phone);
