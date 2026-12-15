-- 0112_staff_access
-- Source: docs/03-PRD.md 3.5 (permission key admins.manage; maker and checker are different people), docs/DBSCHEMA.md section 5 (identity),
-- C-33 (AAL2), C-116 (this file), docs/RULES.md section 6; owner decisions of 2026-12-15 (see PHASES section 15 #43 to #45).
-- Depends on 0004 (identity), 0005 (roles), 0040 (has_permission needs aal2), 0053 (parties.idem_claim / idem_done), 0002 (audit.audit_log).
--
-- WHAT THIS ADDS: real platform-staff access management for the admin "Admin users" desk (privileged access management).
--   Read  (admins.manage, AAL2):  api.admin_staff_list, api.admin_staff_detail, api.admin_roles_list, api.admin_staff_requests
--   Write (admins.manage, AAL2):  api.staff_request_grant, api.staff_decide_request, api.staff_cancel_request,
--                                 api.staff_suspend, api.staff_restore, api.staff_remove
--   The invited person:           api.my_staff_invitation (read, any signed-in user, own data only), api.activate_staff_membership (AAL2 token)
--   NO existing function is replaced: api.has_permission, api.holds_permission and the AAL2 rule are untouched.
--
-- SOURCE OF TRUTH FOR NEW GRANTS: identity.staff_membership (it has invited/active/suspended/removed, a version and invited_by; user_role has only
--   revoked_at). api.has_permission already reads staff_membership with status = 'active', so nothing there changes. Grants made by hand in
--   identity.user_role before this migration ("legacy" grants) are shown read-only and can only be REMOVED (revoked_at set); they are not migrated.
--
-- LIFE OF A GRANT: request (grant) -> a DIFFERENT admins.manage holder approves -> a staff_membership row is created as 'invited' (has_permission ignores
--   it) -> the person signs in, completes TOTP, and calls api.activate_staff_membership() with an aal2 token -> 'active'. The invite expires
--   (config staff.invite_expiry_days, default 3, 1..30) so the SIM-swap window (a stranger who controls the phone number enrolling the first factor) is short.
--   A request expires (config staff.request_expiry_days, default 7, 1..90). Expiry is LAZY: reads compute it, approve refuses it, the next request for
--   the same person and role tidies old rows. There is no sweeper job.
--
-- RULES THAT NEED A SECOND PERSON (decision 2026-12-15): every grant, every restore, and suspend or remove of an ACTIVE super_admin. Suspend and remove
--   of anybody else is one step with a mandatory reason. The requester is never the approver, and nobody is ever the approver of a request about themselves.
--   Nobody can request, suspend, restore or remove their own access. The last usable super_admin (active, profile active, a verified MFA factor) can never be
--   suspended or removed (advisory lock, so two at once cannot both pass).
--
-- A MISS ON THE PHONE LOOKUP is returned as a normal answer {"found": false} (not an exception), because an exception would roll back the audit row and the
--   rate-limit count that record the attempt. Unknown, erased, inactive and system accounts all give the same answer.
--
-- Errors (SQLSTATE P0001, message = code): not_authenticated, forbidden, forbidden_self, invalid_input, not_found, already_holds, request_open,
--   maker_checker, not_reviewable, stale_version, expired, reason_required, last_super_admin, invalid_state, rate_limited, aal2_required,
--   idempotency_conflict, request_in_progress.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Columns and indexes on staff_membership (additive)
-- ---------------------------------------------------------------------------------------------------------------------
alter table identity.staff_membership
  add column request_id         uuid,
  add column invite_expires_at  timestamptz,
  add column status_reason      text check (status_reason is null or char_length(status_reason) <= 1000),
  add column status_changed_by  uuid,
  add column status_changed_at  timestamptz;

-- The 0004 index covers invited and active only, so a suspended row would let a second grant of the same role in and "restore" would then collide.
create unique index staff_membership_platform_live on identity.staff_membership (user_id, role_id)
  where org_scope = 'platform' and status in ('invited', 'active', 'suspended');

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The request table (RLS on, no client policy: read and write only through the RPCs)
-- ---------------------------------------------------------------------------------------------------------------------
create table identity.staff_access_request (
  id                  uuid primary key default gen_random_uuid(),
  kind                text not null check (kind in ('grant', 'restore', 'suspend', 'remove')),
  target_user_id      uuid not null references identity.user_profile (user_id),
  role_id             uuid not null references identity.role (id),
  membership_id       uuid references identity.staff_membership (id),
  legacy_user_role_id bigint references identity.user_role (id),
  status              text not null default 'requested' check (status in ('requested', 'approved', 'rejected', 'cancelled', 'expired')),
  reason              text check (reason is null or char_length(reason) <= 1000),
  requested_by        uuid not null,
  requested_at        timestamptz not null default now(),
  expires_at          timestamptz not null,
  decided_by          uuid,
  decided_at          timestamptz,
  decision_reason     text check (decision_reason is null or char_length(decision_reason) <= 1000),
  version             int not null default 1,
  check ((kind = 'grant' and membership_id is null and legacy_user_role_id is null)
      or (kind <> 'grant' and num_nonnulls(membership_id, legacy_user_role_id) = 1)),
  check (requested_by <> target_user_id),
  check (status = 'cancelled' or decided_by is null or (decided_by <> requested_by and decided_by <> target_user_id))
);
create unique index staff_access_request_one_open on identity.staff_access_request (target_user_id, role_id) where status = 'requested';
create index staff_access_request_list on identity.staff_access_request (status, requested_at desc, id);
alter table identity.staff_access_request enable row level security;
alter table identity.staff_access_request owner to r_identity;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Helpers (clients cannot call them)
-- ---------------------------------------------------------------------------------------------------------------------
-- An approved global config row in force as an integer in range, else the technical default (these are safety values, not business rules).
create function identity.staff_config_int(p_key text, p_min int, p_max int, p_default int) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select (c.value #>> '{}')::int
       from platform.config_value c
      where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
        and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,6}$'
        and (c.value #>> '{}')::int between p_min and p_max
      order by c.id desc limit 1),
    p_default)
$$;

-- The same shape the login accepts (packages/shared toNationalDigits + toE164India): 10 digits starting 6-9, optionally with 91 or a leading 0.
create function identity.staff_normalise_phone(p text) returns text
language sql immutable set search_path = '' as $$
  select case when x.d ~ '^[6-9][0-9]{9}$'    then '+91' || x.d
              when x.d ~ '^91[6-9][0-9]{9}$'  then '+' || x.d
              when x.d ~ '^0[6-9][0-9]{9}$'   then '+91' || substr(x.d, 2)
              else null end
    from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) x
$$;

-- Every platform grant, from both tables, as one list. status: invited | active | suspended | removed.
create function identity.staff_role_rows() returns table (
  user_id uuid, source text, ref text, role_code text, status text, granted_at timestamptz, granted_by uuid, version int,
  invite_expires_at timestamptz, invite_expired boolean)
language sql stable security definer set search_path = '' as $$
  select sm.user_id, 'membership'::text, sm.id::text, r.code, sm.status, sm.created_at, sm.invited_by, sm.version,
         case when sm.status = 'invited' then sm.invite_expires_at end,
         (sm.status = 'invited' and sm.invite_expires_at is not null and sm.invite_expires_at <= now())
    from identity.staff_membership sm join identity.role r on r.id = sm.role_id
   where sm.org_scope = 'platform'
  union all
  select ur.user_id, 'legacy'::text, ur.id::text, r.code, case when ur.revoked_at is null then 'active' else 'removed' end,
         ur.granted_at, ur.granted_by, 1, null::timestamptz, false
    from identity.user_role ur join identity.role r on r.id = ur.role_id
   where r.scope = 'platform' and ur.seller_id is null
$$;

-- Active, profile active and a verified MFA factor: someone who can actually act as a super_admin. p_exclude is left out of the count.
create function identity.staff_usable_super_admins(p_exclude uuid) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from (
    select sm.user_id from identity.staff_membership sm join identity.role r on r.id = sm.role_id
     where sm.org_scope = 'platform' and sm.status = 'active' and r.code = 'super_admin'
    union
    select ur.user_id from identity.user_role ur join identity.role r on r.id = ur.role_id
     where ur.revoked_at is null and ur.seller_id is null and r.code = 'super_admin') s
   where s.user_id is distinct from p_exclude
     and exists (select 1 from identity.user_profile p where p.user_id = s.user_id and p.status = 'active')
     and exists (select 1 from auth.mfa_factors f where f.user_id = s.user_id and f.status = 'verified')
$$;

create function identity.staff_masked_phone(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when p.phone_e164 is null then null else left(p.phone_e164, 3) || ' ******' || right(p.phone_e164, 4) end
    from identity.user_profile p where p.user_id = p_user
$$;

-- One request as the screens show it. effective status: a 'requested' row past its expiry reads as 'expired'.
create function identity.staff_request_json(p_id uuid, p_viewer uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', q.id, 'kind', q.kind, 'version', q.version,
    'status', case when q.status = 'requested' and q.expires_at <= now() then 'expired' else q.status end,
    'role_code', r.code,
    'target', jsonb_build_object('user_id', q.target_user_id, 'display_name', tp.display_name, 'masked_phone', identity.staff_masked_phone(q.target_user_id)),
    'requested_by', jsonb_build_object('user_id', q.requested_by, 'display_name', rp.display_name),
    'requested_at', q.requested_at, 'expires_at', q.expires_at, 'reason', q.reason,
    'decided_at', q.decided_at, 'decision_reason', q.decision_reason,
    'decided_by', case when q.decided_by is null then null
                       else jsonb_build_object('user_id', q.decided_by, 'display_name', dp.display_name) end,
    'can_decide', q.status = 'requested' and q.expires_at > now() and p_viewer is not null
                  and p_viewer <> q.requested_by and p_viewer <> q.target_user_id,
    'can_cancel', q.status = 'requested' and q.expires_at > now() and p_viewer = q.requested_by)
    from identity.staff_access_request q
    join identity.role r on r.id = q.role_id
    left join identity.user_profile tp on tp.user_id = q.target_user_id
    left join identity.user_profile rp on rp.user_id = q.requested_by
    left join identity.user_profile dp on dp.user_id = q.decided_by
   where q.id = p_id
$$;

-- Opens a two-person request for suspend, remove or restore. Used by the RPCs below.
create function identity.staff_create_request(
  p_kind text, p_target uuid, p_role uuid, p_membership uuid, p_legacy bigint, p_actor uuid, p_reason text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := gen_random_uuid(); v_days int := identity.staff_config_int('staff.request_expiry_days', 1, 90, 7);
begin
  update identity.staff_access_request
     set status = 'expired', version = version + 1
   where target_user_id = p_target and role_id = p_role and status = 'requested' and expires_at <= now();
  begin
    insert into identity.staff_access_request (id, kind, target_user_id, role_id, membership_id, legacy_user_role_id, reason, requested_by, expires_at)
    values (v_id, p_kind, p_target, p_role, p_membership, p_legacy, p_reason, p_actor, now() + make_interval(days => v_days));
  exception when unique_violation then raise exception 'request_open' using errcode = 'P0001';
  end;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (p_actor, 'staff_admin', 'identity.staff.request', 'identity.staff', p_target::text, nullif(current_setting('app.request_id', true), ''), p_reason,
          null, jsonb_build_object('kind', p_kind, 'role', (select r.code from identity.role r where r.id = p_role), 'staff_request_id', v_id));
  return v_id;
end $$;

-- The one place that changes an existing grant (suspend, restore, remove). Called directly for one-step cases and from the approval of a request.
create function identity.staff_apply_change(
  p_kind text, p_membership_id uuid, p_legacy_id bigint, p_actor uuid, p_reason text, p_request_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m identity.staff_membership%rowtype; u identity.user_role%rowtype;
  v_target uuid; v_role uuid; v_code text; v_active boolean; v_before text; v_after text;
begin
  if p_kind not in ('suspend', 'restore', 'remove') or num_nonnulls(p_membership_id, p_legacy_id) <> 1 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_membership_id is not null then
    select * into m from identity.staff_membership where id = p_membership_id and org_scope = 'platform' for update;
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
    v_target := m.user_id; v_role := m.role_id; v_active := m.status = 'active'; v_before := m.status;
  else
    select * into u from identity.user_role ur
     where ur.id = p_legacy_id and ur.seller_id is null
       and exists (select 1 from identity.role r where r.id = ur.role_id and r.scope = 'platform') for update;
    if not found or u.revoked_at is not null then raise exception 'not_found' using errcode = 'P0001'; end if;
    v_target := u.user_id; v_role := u.role_id; v_active := true; v_before := 'active';
  end if;
  if v_target = p_actor then raise exception 'forbidden_self' using errcode = 'P0001'; end if;
  select code into v_code from identity.role where id = v_role;

  if v_code = 'super_admin' and v_active and p_kind in ('suspend', 'remove') then
    perform pg_advisory_xact_lock(hashtext('identity.staff.super_admin'));
    if identity.staff_usable_super_admins(v_target) < 1 then raise exception 'last_super_admin' using errcode = 'P0001'; end if;
  end if;

  if p_kind = 'suspend' then
    if p_membership_id is null or m.status <> 'active' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
    update identity.staff_membership
       set status = 'suspended', version = version + 1, status_reason = p_reason, status_changed_by = p_actor, status_changed_at = now()
     where id = m.id;
    v_after := 'suspended';
  elsif p_kind = 'restore' then
    if p_membership_id is null or m.status <> 'suspended'
       or not exists (select 1 from identity.user_profile p where p.user_id = m.user_id and p.status = 'active') then
      raise exception 'invalid_state' using errcode = 'P0001';
    end if;
    update identity.staff_membership
       set status = 'active', version = version + 1, status_reason = p_reason, status_changed_by = p_actor, status_changed_at = now()
     where id = m.id;
    v_after := 'active';
  else
    if p_membership_id is not null then
      if m.status = 'removed' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
      update identity.staff_membership
         set status = 'removed', version = version + 1, status_reason = p_reason, status_changed_by = p_actor, status_changed_at = now()
       where id = m.id;
    else
      update identity.user_role set revoked_at = now() where id = u.id;
    end if;
    v_after := 'removed';
  end if;

  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (p_actor, 'staff_admin', 'identity.staff.' || p_kind, 'identity.staff', v_target::text, nullif(current_setting('app.request_id', true), ''), p_reason,
          jsonb_build_object('role', v_code, 'status', v_before),
          jsonb_build_object('role', v_code, 'status', v_after, 'source', case when p_membership_id is null then 'legacy' else 'membership' end,
                             'staff_request_id', p_request_id));
  return jsonb_build_object('kind', p_kind, 'user_id', v_target, 'role_code', v_code, 'status', v_after);
end $$;

revoke all on function identity.staff_config_int(text, int, int, int) from public, anon, authenticated, service_role;
revoke all on function identity.staff_normalise_phone(text) from public, anon, authenticated, service_role;
revoke all on function identity.staff_role_rows() from public, anon, authenticated, service_role;
revoke all on function identity.staff_usable_super_admins(uuid) from public, anon, authenticated, service_role;
revoke all on function identity.staff_masked_phone(uuid) from public, anon, authenticated, service_role;
revoke all on function identity.staff_request_json(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function identity.staff_create_request(text, uuid, uuid, uuid, bigint, uuid, text) from public, anon, authenticated, service_role;
revoke all on function identity.staff_apply_change(text, uuid, bigint, uuid, text, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Reads (admins.manage)
-- ---------------------------------------------------------------------------------------------------------------------
-- A page of people who hold or held a platform role. p_status filters on any of the person's grants (invited | active | suspended | removed).
create function api.admin_staff_list(p_status text default null, p_role text default null, p_limit int default 25, p_after jsonb default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_limit int := coalesce(p_limit, 25); v_after uuid; v_rows jsonb; v_n int; v_next jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('admins.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if v_limit not between 1 and 50 or (p_status is not null and p_status not in ('invited', 'active', 'suspended', 'removed'))
     or (p_role is not null and p_role !~ '^[a-z][a-z0-9_]{2,40}$') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_after is not null then
    begin v_after := (p_after ->> 'user_id')::uuid; exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
    if v_after is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  select coalesce(jsonb_agg(e.item order by e.user_id), '[]'::jsonb) into v_rows from (
    select pe.user_id, jsonb_build_object(
      'user_id', pe.user_id, 'display_name', up.display_name, 'masked_phone', identity.staff_masked_phone(pe.user_id), 'profile_status', up.status,
      'mfa_verified', exists (select 1 from auth.mfa_factors f where f.user_id = pe.user_id and f.status = 'verified'),
      'open_request', exists (select 1 from identity.staff_access_request q where q.target_user_id = pe.user_id and q.status = 'requested' and q.expires_at > now()),
      'roles', (select jsonb_agg(jsonb_build_object('source', rr.source, 'id', rr.ref, 'role_code', rr.role_code, 'status', rr.status,
                                                    'granted_at', rr.granted_at, 'version', rr.version,
                                                    'invite_expires_at', rr.invite_expires_at, 'invite_expired', rr.invite_expired)
                                 order by rr.granted_at, rr.ref)
                  from identity.staff_role_rows() rr where rr.user_id = pe.user_id)) as item
      from (select distinct x.user_id from identity.staff_role_rows() x
             where (p_status is null or x.status = p_status) and (p_role is null or x.role_code = p_role)
               and (v_after is null or x.user_id > v_after)
             order by x.user_id limit v_limit + 1) pe
      left join identity.user_profile up on up.user_id = pe.user_id) e;
  v_n := jsonb_array_length(v_rows);
  if v_n > v_limit then v_next := jsonb_build_object('user_id', v_rows -> (v_limit - 1) ->> 'user_id'); end if;
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(x.item order by x.n) from jsonb_array_elements(v_rows) with ordinality x(item, n) where x.n <= v_limit), '[]'::jsonb),
    'next', v_next);
end $$;

-- One person. Opening it writes an audit row.
create function api.admin_staff_detail(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_p identity.user_profile%rowtype; v_has_email boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('admins.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_user_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into v_p from identity.user_profile where user_id = p_user_id;
  if not found or not exists (select 1 from identity.staff_role_rows() x where x.user_id = p_user_id)
     and not exists (select 1 from identity.staff_access_request q where q.target_user_id = p_user_id) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select (u.email is not null and btrim(u.email) <> '') into v_has_email from auth.users u where u.id = p_user_id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff_admin', 'identity.staff.view', 'identity.staff', p_user_id::text, nullif(current_setting('app.request_id', true), ''), null, null);
  return jsonb_build_object(
    'user_id', v_p.user_id, 'display_name', v_p.display_name, 'masked_phone', identity.staff_masked_phone(v_p.user_id), 'profile_status', v_p.status,
    'mfa_verified', exists (select 1 from auth.mfa_factors f where f.user_id = p_user_id and f.status = 'verified'),
    'can_enrol', coalesce(v_has_email, false),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('source', rr.source, 'id', rr.ref, 'role_code', rr.role_code, 'status', rr.status,
                                                           'granted_at', rr.granted_at, 'version', rr.version,
                                                           'invite_expires_at', rr.invite_expires_at, 'invite_expired', rr.invite_expired,
                                                           'granted_by', case when rr.granted_by is null then null
                                                                              else jsonb_build_object('user_id', rr.granted_by, 'display_name', gp.display_name) end)
                                        order by rr.granted_at, rr.ref)
                         from identity.staff_role_rows() rr left join identity.user_profile gp on gp.user_id = rr.granted_by
                        where rr.user_id = p_user_id), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(identity.staff_request_json(q.id, v_uid) order by q.requested_at desc, q.id desc)
                            from (select q0.id, q0.requested_at from identity.staff_access_request q0
                                   where q0.target_user_id = p_user_id order by q0.requested_at desc, q0.id desc limit 20) q), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('at', h.at, 'action', h.action, 'reason', h.reason,
                                                             'role_code', h.after ->> 'role',
                                                             'actor', jsonb_build_object('user_id', h.actor_id, 'display_name', hp.display_name))
                                          order by h.at desc, h.id desc)
                           from (select a.id, a.at, a.action, a.reason, a.after, a.actor_id from audit.audit_log a
                                  where a.target_type = 'identity.staff' and a.target_id = p_user_id::text
                                    and a.action <> 'identity.staff.view'
                                  order by a.at desc, a.id desc limit 20) h
                           left join identity.user_profile hp on hp.user_id = h.actor_id), '[]'::jsonb));
end $$;

-- The platform roles and their permission keys, as the database holds them (read only: the matrix is a DRAFT the client has not signed off).
create function api.admin_roles_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('admins.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'roles', coalesce((select jsonb_agg(jsonb_build_object(
                'code', r.code, 'description', r.description, 'is_system', r.is_system,
                'permissions', coalesce((select jsonb_agg(p.code order by p.code) from identity.permission p where p.role_id = r.id), '[]'::jsonb),
                'holders', (select count(distinct x.user_id) from identity.staff_role_rows() x where x.role_code = r.code and x.status = 'active'))
                order by r.code)
                from identity.role r where r.scope = 'platform'), '[]'::jsonb),
    'permission_keys', coalesce((select jsonb_agg(k.code order by k.code)
                                   from (select distinct p.code from identity.permission p join identity.role r on r.id = p.role_id where r.scope = 'platform') k), '[]'::jsonb),
    'draft', true,
    'invite_expiry_days', identity.staff_config_int('staff.invite_expiry_days', 1, 30, 3),
    'request_expiry_days', identity.staff_config_int('staff.request_expiry_days', 1, 90, 7));
end $$;

-- Requests. p_status 'open' (waiting, not expired) or 'closed' (decided, cancelled or expired).
create function api.admin_staff_requests(p_status text default 'open', p_limit int default 25, p_after jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_limit int := coalesce(p_limit, 25); v_at timestamptz; v_aid uuid; v_rows jsonb; v_n int; v_next jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('admins.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_status is null or p_status not in ('open', 'closed') or v_limit not between 1 and 50 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if p_after is not null then
    begin v_at := (p_after ->> 'at')::timestamptz; v_aid := (p_after ->> 'id')::uuid; exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
    if v_at is null or v_aid is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  select coalesce(jsonb_agg(identity.staff_request_json(q.id, v_uid) order by q.requested_at desc, q.id desc), '[]'::jsonb) into v_rows from (
    select s.id, s.requested_at from identity.staff_access_request s
     where ((p_status = 'open' and s.status = 'requested' and s.expires_at > now())
         or (p_status = 'closed' and (s.status <> 'requested' or s.expires_at <= now())))
       and (p_after is null or (s.requested_at, s.id) < (v_at, v_aid))
     order by s.requested_at desc, s.id desc limit v_limit + 1) q;
  v_n := jsonb_array_length(v_rows);
  if v_n > v_limit then v_next := jsonb_build_object('at', v_rows -> (v_limit - 1) ->> 'requested_at', 'id', v_rows -> (v_limit - 1) ->> 'id'); end if;
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(x.item order by x.n) from jsonb_array_elements(v_rows) with ordinality x(item, n) where x.n <= v_limit), '[]'::jsonb),
    'next', v_next);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Writes
-- ---------------------------------------------------------------------------------------------------------------------
-- Ask for a platform role for an EXISTING person, found by exact phone number.
create function api.staff_request_grant(p_phone text, p_role_code text, p_reason text, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_phone text; v_role identity.role%rowtype; v_p identity.user_profile%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_scope text; v_hash bytea; v_replay jsonb; v_id uuid; v_body jsonb;
  v_found boolean; v_limit int := identity.staff_config_int('staff.lookup_rate_per_hour', 1, 1000, 60);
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
  v_found := coalesce(found and v_p.status = 'active' and v_p.kind <> 'system', false);
  -- The attempt is recorded either way (last four digits only), which is why a miss is an answer and not an exception.
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff_admin', 'identity.staff.lookup', 'identity.staff', case when v_found then v_p.user_id::text end,
          nullif(current_setting('app.request_id', true), ''), null,
          jsonb_build_object('phone_last4', right(v_phone, 4), 'found', v_found, 'role', v_role.code));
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

-- Approve or reject. The approver is never the requester and never the person the request is about.
create function api.staff_decide_request(p_request_id uuid, p_decision text, p_reason text, p_expected_version int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_scope text; v_hash bytea; v_replay jsonb;
  q identity.staff_access_request%rowtype; v_days int; v_code text; v_body jsonb; v_mid uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('admins.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_request_id is null or p_expected_version is null or p_expected_version < 1 or p_decision is null or p_decision not in ('approve', 'reject')
     or (v_reason is not null and char_length(v_reason) > 1000) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_decision = 'reject' and v_reason is null then raise exception 'reason_required' using errcode = 'P0001'; end if;
  v_scope := 'staff_decide:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('id', p_request_id, 'x', p_decision, 'r', v_reason, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  select * into q from identity.staff_access_request where id = p_request_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_uid = q.requested_by or v_uid = q.target_user_id then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  if q.status <> 'requested' then raise exception 'not_reviewable' using errcode = 'P0001'; end if;
  if q.expires_at <= now() then raise exception 'expired' using errcode = 'P0001'; end if;
  if q.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;

  if p_decision = 'reject' then
    update identity.staff_access_request
       set status = 'rejected', decided_by = v_uid, decided_at = now(), decision_reason = v_reason, version = version + 1
     where id = q.id;
  else
    select r.code into v_code from identity.role r where r.id = q.role_id;
    if q.kind = 'grant' then
      if not exists (select 1 from identity.user_profile p where p.user_id = q.target_user_id and p.status = 'active' and p.kind <> 'system') then
        raise exception 'not_found' using errcode = 'P0001';
      end if;
      -- tidy a stale invitation of this person and role, then refuse if they hold or are about to hold the role
      update identity.staff_membership
         set status = 'removed', version = version + 1, status_reason = 'invite_expired', status_changed_at = now()
       where user_id = q.target_user_id and role_id = q.role_id and org_scope = 'platform' and status = 'invited'
         and invite_expires_at is not null and invite_expires_at <= now();
      if exists (select 1 from identity.staff_membership m where m.user_id = q.target_user_id and m.role_id = q.role_id and m.org_scope = 'platform'
                    and m.status in ('invited', 'active', 'suspended'))
         or exists (select 1 from identity.user_role ur where ur.user_id = q.target_user_id and ur.role_id = q.role_id and ur.seller_id is null and ur.revoked_at is null) then
        raise exception 'already_holds' using errcode = 'P0001';
      end if;
      v_days := identity.staff_config_int('staff.invite_expiry_days', 1, 30, 3);
      v_mid := gen_random_uuid();
      insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by, request_id, invite_expires_at)
      values (v_mid, q.target_user_id, 'platform', q.role_id, 'invited', q.requested_by, q.id, now() + make_interval(days => v_days));
      insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
      values (v_uid, 'staff_admin', 'identity.staff.grant', 'identity.staff', q.target_user_id::text, nullif(current_setting('app.request_id', true), ''), v_reason,
              null, jsonb_build_object('role', v_code, 'status', 'invited', 'staff_request_id', q.id, 'requested_by', q.requested_by, 'invite_days', v_days));
    else
      perform identity.staff_apply_change(q.kind, q.membership_id, q.legacy_user_role_id, v_uid, coalesce(v_reason, q.reason), q.id);
    end if;
    update identity.staff_access_request
       set status = 'approved', decided_by = v_uid, decided_at = now(), decision_reason = v_reason, version = version + 1
     where id = q.id;
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'staff_admin', 'identity.staff.decide', 'identity.staff', q.target_user_id::text, nullif(current_setting('app.request_id', true), ''), v_reason,
          jsonb_build_object('status', 'requested'),
          jsonb_build_object('status', case when p_decision = 'approve' then 'approved' else 'rejected' end, 'kind', q.kind, 'staff_request_id', q.id));
  v_body := identity.staff_request_json(q.id, v_uid);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- Only the requester withdraws a request.
create function api.staff_cancel_request(p_request_id uuid, p_expected_version int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; q identity.staff_access_request%rowtype; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('admins.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_request_id is null or p_expected_version is null or p_expected_version < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_scope := 'staff_cancel:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('id', p_request_id, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  select * into q from identity.staff_access_request where id = p_request_id for update;
  if not found or q.requested_by <> v_uid then raise exception 'not_found' using errcode = 'P0001'; end if;
  if q.status <> 'requested' then raise exception 'not_reviewable' using errcode = 'P0001'; end if;
  if q.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  update identity.staff_access_request set status = 'cancelled', decided_at = now(), version = version + 1 where id = q.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff_admin', 'identity.staff.cancel', 'identity.staff', q.target_user_id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', 'requested'), jsonb_build_object('status', 'cancelled', 'kind', q.kind, 'staff_request_id', q.id));
  v_body := identity.staff_request_json(q.id, v_uid);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- Suspend. One step with a reason; an ACTIVE super_admin needs a second person, so that call opens a request instead.
create function api.staff_suspend(p_membership_id uuid, p_reason text, p_expected_version int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_scope text; v_hash bytea; v_replay jsonb;
  m identity.staff_membership%rowtype; v_code text; v_body jsonb; v_rid uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('admins.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_membership_id is null or p_expected_version is null or p_expected_version < 1 or (v_reason is not null and char_length(v_reason) > 1000) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if v_reason is null then raise exception 'reason_required' using errcode = 'P0001'; end if;
  v_scope := 'staff_suspend:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('id', p_membership_id, 'r', v_reason, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  select * into m from identity.staff_membership where id = p_membership_id and org_scope = 'platform' for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if m.user_id = v_uid then raise exception 'forbidden_self' using errcode = 'P0001'; end if;
  if m.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if m.status <> 'active' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  select r.code into v_code from identity.role r where r.id = m.role_id;
  if v_code = 'super_admin' then
    v_rid := identity.staff_create_request('suspend', m.user_id, m.role_id, m.id, null, v_uid, v_reason);
    v_body := jsonb_build_object('executed', false, 'request', identity.staff_request_json(v_rid, v_uid));
  else
    v_body := jsonb_build_object('executed', true, 'result', identity.staff_apply_change('suspend', m.id, null, v_uid, v_reason, null));
  end if;
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- Restore a suspended grant. Always two people.
create function api.staff_restore(p_membership_id uuid, p_reason text, p_expected_version int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_scope text; v_hash bytea; v_replay jsonb;
  m identity.staff_membership%rowtype; v_rid uuid; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('admins.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_membership_id is null or p_expected_version is null or p_expected_version < 1 or (v_reason is not null and char_length(v_reason) > 1000) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'staff_restore:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('id', p_membership_id, 'r', v_reason, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  select * into m from identity.staff_membership where id = p_membership_id and org_scope = 'platform' for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if m.user_id = v_uid then raise exception 'forbidden_self' using errcode = 'P0001'; end if;
  if m.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if m.status <> 'suspended' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  v_rid := identity.staff_create_request('restore', m.user_id, m.role_id, m.id, null, v_uid, v_reason);
  v_body := jsonb_build_object('executed', false, 'request', identity.staff_request_json(v_rid, v_uid));
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- Remove. Give exactly one of p_membership_id (a grant made here) or p_legacy_id (a grant made by hand in user_role).
-- One step with a reason; an ACTIVE super_admin needs a second person, so that call opens a request instead.
create function api.staff_remove(p_membership_id uuid, p_legacy_id bigint, p_reason text, p_expected_version int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_scope text; v_hash bytea; v_replay jsonb;
  m identity.staff_membership%rowtype; u identity.user_role%rowtype; v_target uuid; v_role uuid; v_code text; v_active boolean; v_rid uuid; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('admins.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if num_nonnulls(p_membership_id, p_legacy_id) <> 1 or (p_membership_id is not null and (p_expected_version is null or p_expected_version < 1))
     or (v_reason is not null and char_length(v_reason) > 1000) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if v_reason is null then raise exception 'reason_required' using errcode = 'P0001'; end if;
  v_scope := 'staff_remove:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('m', p_membership_id, 'l', p_legacy_id, 'r', v_reason, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  if p_membership_id is not null then
    select * into m from identity.staff_membership where id = p_membership_id and org_scope = 'platform' for update;
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
    v_target := m.user_id; v_role := m.role_id; v_active := m.status = 'active';
    if m.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
    if m.status = 'removed' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  else
    select * into u from identity.user_role ur
     where ur.id = p_legacy_id and ur.seller_id is null and ur.revoked_at is null
       and exists (select 1 from identity.role r where r.id = ur.role_id and r.scope = 'platform') for update;
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
    v_target := u.user_id; v_role := u.role_id; v_active := true;
  end if;
  if v_target = v_uid then raise exception 'forbidden_self' using errcode = 'P0001'; end if;
  select r.code into v_code from identity.role r where r.id = v_role;
  if v_code = 'super_admin' and v_active then
    v_rid := identity.staff_create_request('remove', v_target, v_role, p_membership_id, p_legacy_id, v_uid, v_reason);
    v_body := jsonb_build_object('executed', false, 'request', identity.staff_request_json(v_rid, v_uid));
  else
    v_body := jsonb_build_object('executed', true, 'result', identity.staff_apply_change('remove', p_membership_id, p_legacy_id, v_uid, v_reason, null));
  end if;
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The invited person
-- ---------------------------------------------------------------------------------------------------------------------
-- Read only, own data: is an approved, unexpired invitation waiting for me? The admin app's gate asks this when holds_permission says no.
create function api.my_staff_invitation() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_n int; v_exp timestamptz;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select count(*), min(m.invite_expires_at) into v_n, v_exp
    from identity.staff_membership m
   where m.user_id = v_uid and m.org_scope = 'platform' and m.status = 'invited' and m.request_id is not null
     and m.invite_expires_at is not null and m.invite_expires_at > now();
  return jsonb_build_object('pending', v_n > 0, 'expires_at', case when v_n > 0 then v_exp end);
end $$;

-- Turn my own approved invitation(s) into active access. Needs a token at assurance level 2 (a verified second factor in this session).
-- It can only flip rows an approved request created for the caller; it cannot pick a role.
create function api.activate_staff_membership() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r record; v_n int := 0;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then raise exception 'aal2_required' using errcode = 'P0001'; end if;
  if not exists (select 1 from identity.user_profile p where p.user_id = v_uid and p.status = 'active') then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  for r in
    select m.id, m.role_id, m.request_id from identity.staff_membership m
      join identity.staff_access_request q on q.id = m.request_id and q.status = 'approved' and q.kind = 'grant' and q.target_user_id = m.user_id
     where m.user_id = v_uid and m.org_scope = 'platform' and m.status = 'invited'
       and m.invite_expires_at is not null and m.invite_expires_at > now()
     for update of m
  loop
    update identity.staff_membership
       set status = 'active', version = version + 1, status_changed_by = v_uid, status_changed_at = now()
     where id = r.id;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (v_uid, 'staff_admin', 'identity.staff.activate', 'identity.staff', v_uid::text, nullif(current_setting('app.request_id', true), ''),
            jsonb_build_object('status', 'invited'),
            jsonb_build_object('status', 'active', 'role', (select c.code from identity.role c where c.id = r.role_id), 'staff_request_id', r.request_id));
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  return jsonb_build_object('activated', v_n);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function api.admin_staff_list(text, text, int, jsonb) from public, anon, service_role;
revoke all on function api.admin_staff_detail(uuid) from public, anon, service_role;
revoke all on function api.admin_roles_list() from public, anon, service_role;
revoke all on function api.admin_staff_requests(text, int, jsonb) from public, anon, service_role;
revoke all on function api.staff_request_grant(text, text, text, text) from public, anon, service_role;
revoke all on function api.staff_decide_request(uuid, text, text, int, text) from public, anon, service_role;
revoke all on function api.staff_cancel_request(uuid, int, text) from public, anon, service_role;
revoke all on function api.staff_suspend(uuid, text, int, text) from public, anon, service_role;
revoke all on function api.staff_restore(uuid, text, int, text) from public, anon, service_role;
revoke all on function api.staff_remove(uuid, bigint, text, int, text) from public, anon, service_role;
revoke all on function api.my_staff_invitation() from public, anon, service_role;
revoke all on function api.activate_staff_membership() from public, anon, service_role;
grant execute on function api.admin_staff_list(text, text, int, jsonb) to authenticated;
grant execute on function api.admin_staff_detail(uuid) to authenticated;
grant execute on function api.admin_roles_list() to authenticated;
grant execute on function api.admin_staff_requests(text, int, jsonb) to authenticated;
grant execute on function api.staff_request_grant(text, text, text, text) to authenticated;
grant execute on function api.staff_decide_request(uuid, text, text, int, text) to authenticated;
grant execute on function api.staff_cancel_request(uuid, int, text) to authenticated;
grant execute on function api.staff_suspend(uuid, text, int, text) to authenticated;
grant execute on function api.staff_restore(uuid, text, int, text) to authenticated;
grant execute on function api.staff_remove(uuid, bigint, text, int, text) to authenticated;
grant execute on function api.my_staff_invitation() to authenticated;
grant execute on function api.activate_staff_membership() to authenticated;
