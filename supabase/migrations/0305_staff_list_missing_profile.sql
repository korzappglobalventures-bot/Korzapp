-- 0305_staff_list_missing_profile.sql
-- DBSCHEMA C-305. Fixes the admin "Staff access" tab showing "Could not load the staff list".
--
-- CAUSE: api.admin_staff_list (0112) left-joins identity.user_profile, so a person who holds a platform role but has no profile row
-- (found on hosted dev: one super_admin + finance_checker) came back with profile_status = null. The admin app validates the page with
-- z.string() and rejected the WHOLE page for that one row. api.admin_staff_detail (0112) also raised not_found for such a person.
--
-- WHAT CHANGES (both functions replaced from their 0112 text, the latest; nothing else replaced them):
--   * list:   profile_status is coalesce(up.status, 'no_profile'), never null.
--   * detail: a person with a staff grant or a request is found even without a profile row; profile_status is 'no_profile',
--             display_name and masked_phone are null (masked_phone already returns null for a missing profile).
-- NOT changed on purpose: no profile row is created (a read must not invent a person; grant and restore still need an ACTIVE profile,
-- see staff_usable_super_admins and staff_apply_change), permissions, audit row, shapes of every other key.
-- 'no_profile' is not a user_profile.status value (active | suspended | deletion_requested | erased), so it cannot clash.

create or replace function api.admin_staff_list(p_status text default null, p_role text default null, p_limit int default 25, p_after jsonb default null)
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
      'user_id', pe.user_id, 'display_name', up.display_name, 'masked_phone', identity.staff_masked_phone(pe.user_id),
      'profile_status', coalesce(up.status, 'no_profile'),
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

create or replace function api.admin_staff_detail(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_name text; v_status text; v_has_email boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('admins.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_user_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if not exists (select 1 from identity.staff_role_rows() x where x.user_id = p_user_id)
     and not exists (select 1 from identity.staff_access_request q where q.target_user_id = p_user_id) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select p.display_name, p.status into v_name, v_status from identity.user_profile p where p.user_id = p_user_id;
  select (u.email is not null and btrim(u.email) <> '') into v_has_email from auth.users u where u.id = p_user_id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff_admin', 'identity.staff.view', 'identity.staff', p_user_id::text, nullif(current_setting('app.request_id', true), ''), null, null);
  return jsonb_build_object(
    'user_id', p_user_id, 'display_name', v_name, 'masked_phone', identity.staff_masked_phone(p_user_id), 'profile_status', coalesce(v_status, 'no_profile'),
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

-- create or replace keeps the owner and grants from 0112; restated so the file is self-checking.
revoke all on function api.admin_staff_list(text, text, int, jsonb) from public, anon, service_role;
revoke all on function api.admin_staff_detail(uuid) from public, anon, service_role;
grant execute on function api.admin_staff_list(text, text, int, jsonb) to authenticated;
grant execute on function api.admin_staff_detail(uuid) to authenticated;
