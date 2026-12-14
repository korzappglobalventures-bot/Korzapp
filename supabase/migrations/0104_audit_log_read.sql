-- 0104_audit_log_read
-- Source: docs/DBSCHEMA.md section 21.4 / 21.5 (audit), section 29.1 C-108 (this entry). 0002's own comment on
-- audit.audit_log already named the read path: "deny-all: read via api.get_audit_log() permission-checked RPC".
-- Depends on 0002 (audit.audit_log, audit.masked_key, audit.mask_pii), 0004 (api.has_permission).
--
-- api.get_audit_log(actor_role, action, target_type, limit, offset)  platform staff with 'audit.view': a page of
--   audit rows, newest first, each row complete (including before/after) -- there is no separate detail RPC,
--   because every audit row is already small and already masked at write time (audit.trg_row_change and every
--   hand-written insert.into audit.audit_log call build a deliberately small jsonb, never a raw table dump; see
--   0002 and e.g. 0047's kyc_document.view row). before/after are re-run through audit.mask_pii() here anyway as
--   a defensive second layer, in case a future insert ever forgets to mask (cheap: it is STABLE SQL over a short
--   static list, and idempotent on an already-masked "***" value).
-- api.audit_log_filters()  platform staff with 'audit.view': the distinct actor_role, action and target_type
--   values seen in the table, for the admin screen's three filter dropdowns (replaces the mock's
--   Array.from(new Set(...))). actor_role is read from real data rather than a fixed list because the column is
--   plain text with no check constraint: the generic safety-net trigger (0002's audit.trg_row_change) writes the
--   raw PostgREST JWT role claim ("authenticated"), while hand-written call sites write a computed business label
--   (e.g. "seller", "field_agent", "reviewer", or an identity.role code like "ops_admin") -- there is no one fixed
--   enum to hardcode.
--
-- Error codes (SQLSTATE P0001, message = stable code): not_authenticated, invalid_input, forbidden.
-- Paging: limit is clamped to 50 (echoed as `limit`); limit < 1, null, or offset < 0 / null is invalid_input.
--
-- Performance note: audit.audit_log is partitioned monthly by `at` and partitions are never dropped (0002); this
-- RPC takes no date range, so a query with no actor_role/action/target_type filter scans every partition. Fine at
-- M1 volume (the table is near empty on hosted dev today); if it becomes slow, add an optional p_from/p_to the
-- way api.admin_finance_audit (0080) already does for the finance-scoped reader, CONCURRENTLY add the supporting
-- index, and keep this note until it is done.
set lock_timeout = '5s';

create function api.get_audit_log(
  p_actor_role  text default null,
  p_action      text default null,
  p_target_type text default null,
  p_limit       int  default 20,
  p_offset      int  default 0
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_limit int;
  v_total bigint;
  v_items jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if not (select api.has_permission('audit.view')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_limit is null or p_limit < 1 or p_offset is null or p_offset < 0
     or (p_actor_role is not null and length(btrim(p_actor_role)) = 0)
     or (p_action is not null and length(btrim(p_action)) = 0)
     or (p_target_type is not null and length(btrim(p_target_type)) = 0) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, 50);

  select count(*) into v_total
    from audit.audit_log a
   where (p_actor_role is null or a.actor_role = p_actor_role)
     and (p_action is null or a.action = p_action)
     and (p_target_type is null or a.target_type = p_target_type);

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'at', p.at, 'actor_id', p.actor_id, 'actor_role', p.actor_role,
           'action', p.action, 'target_type', p.target_type, 'target_id', p.target_id,
           'reason', p.reason, 'request_id', p.request_id,
           'before', audit.mask_pii(coalesce(p.before, '{}'::jsonb)),
           'after', audit.mask_pii(coalesce(p.after, '{}'::jsonb)),
           'row_hash', encode(p.row_hash, 'hex'))
         order by p.at desc, p.id desc), '[]'::jsonb)
    into v_items
    from (select a.id, a.at, a.actor_id, a.actor_role, a.action, a.target_type, a.target_id, a.reason,
                 a.request_id, a.before, a.after, a.row_hash
            from audit.audit_log a
           where (p_actor_role is null or a.actor_role = p_actor_role)
             and (p_action is null or a.action = p_action)
             and (p_target_type is null or a.target_type = p_target_type)
           order by a.at desc, a.id desc
           limit v_limit offset p_offset) p;

  return jsonb_build_object('total', v_total, 'limit', v_limit, 'offset', p_offset, 'items', v_items);
end $$;

create function api.audit_log_filters() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_roles   jsonb;
  v_actions jsonb;
  v_types   jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if not (select api.has_permission('audit.view')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(x.actor_role order by x.actor_role), '[]'::jsonb) into v_roles
    from (select distinct actor_role from audit.audit_log where actor_role is not null limit 500) x;
  select coalesce(jsonb_agg(x.action order by x.action), '[]'::jsonb) into v_actions
    from (select distinct action from audit.audit_log limit 500) x;
  select coalesce(jsonb_agg(x.target_type order by x.target_type), '[]'::jsonb) into v_types
    from (select distinct target_type from audit.audit_log where target_type is not null limit 500) x;

  return jsonb_build_object('actor_roles', v_roles, 'actions', v_actions, 'target_types', v_types);
end $$;

revoke all on function api.get_audit_log(text, text, text, int, int) from public, anon, authenticated, service_role;
revoke all on function api.audit_log_filters() from public, anon, authenticated, service_role;
grant execute on function api.get_audit_log(text, text, text, int, int) to authenticated;
grant execute on function api.audit_log_filters() to authenticated;
