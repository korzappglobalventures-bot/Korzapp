-- 0241_admin_config_desk
-- Source: docs/03-PRD.md 3.5 (`config.edit`; maker and checker are different people for every `*.approve`), docs/DBSCHEMA.md 21.1
-- (platform.config_value), 29.1 (C-244 is this entry), docs/runbooks/search-ranking-weights.md (the manual two-person procedure this replaces),
-- tools/ui-audit/WAVE3-BRIEF.md lane 3C item 2.
-- Depends on 0002 (platform.config_value, audit.audit_log), 0003 (identity.user_profile), 0004 (api.has_permission, AAL2 rule), 0005 (roles).
--
-- WHAT THIS ADDS: a staff desk for the approved config rows that the rest of the system reads ("an approved global row in force": approved_by
-- not null and valid @> now()). Until now a row could only be written by raw SQL.
--   platform.config_proposal                a staging table: one proposal = set a new value, or end the value in force, for one key (global scope)
--   platform.config_key_map()               the static map of keys the desk may touch: kind (number | boolean | text | list), the table's value_type,
--                                           and for some text keys the allowed words. A key that is not in the map is REFUSED (unknown_key)
--   platform.config_check_value(key, value) validates a value against that map (a technical check against typos, never a business range)
--   api.admin_config_keys(), admin_config_list(search, status, limit, after), admin_config_proposals(state, limit),
--   admin_config_history(key), admin_config_propose(key, action, value, reason), admin_config_decide(id, approve, reason), admin_config_withdraw(id)
--
-- WHY A STAGING TABLE. platform.config_value has an exclusion constraint on (key, scope, valid): a pending change cannot sit in it as a second row
-- for a key that already has an open-ended value. A proposal waits in config_proposal; approving it closes the row in force (valid upper bound = now)
-- and inserts the new row (valid from now, open ended) with created_by = the proposer and approved_by = the approver in one transaction, so the table
-- check approved_by <> created_by keeps holding.
--
-- RULES. Permission: NEW key config.manage (draft: super_admin only; AAL2 through has_permission; CLIENT-DECISIONS to record). One proposal per key at a
-- time (already_pending). The approver must be a DIFFERENT person than the proposer (maker_checker); a proposal is never auto-approved. A proposal whose
-- key changed since it was written is refused (stale) so an old answer cannot overwrite a newer one. Reasons are required (10 to 500 characters);
-- a rejection needs one too. Global scope only. One audit row per proposal and per decision (action config.propose | config.approve | config.reject |
-- config.withdraw, target platform.config_value, target_id = the key, before and after values). NO ROW IS SEEDED and nothing here reads a business value.
-- Not in the map on purpose: env.name (the dev marker), payments.model and payments.pa_provider (their own DB guards and go-live runbook), and every key
-- whose value is an object or a list of objects (courier.weight_bands, kyc.required_documents, returns.reason_codes, payments.checkout.methods,
-- returns.photos_required): those stay with the migration or runbook that defines them. `list` is part of the type vocabulary (a list of short words);
-- no key in the map uses it yet.
-- Rows written by SQL with approved_by null are listed as not_approved (read only here; the desk does not approve rows it did not stage).
-- Error codes (SQLSTATE P0001, message = code): not_authenticated, forbidden, invalid_input, unknown_key, not_found, invalid_state, maker_checker,
--   already_pending, same_value, nothing_to_end, stale, conflict.
set lock_timeout = '5s';

-- ===== permission =====
insert into identity.permission (role_id, code) values ('00000000-0000-7000-9000-000000000005', 'config.manage') on conflict do nothing;

-- ===== the key map =====
create function platform.config_key_map()
returns table (key text, kind text, value_type text, allowed text[], is_prefix boolean)
language sql immutable parallel safe set search_path = '' as $$
  select * from (values
    ('cart.guest_create_per_minute', 'number', 'int', null::text[], false),
    ('cart.guest_max_lines', 'number', 'int', null::text[], false),
    ('cart.guest_retention_days', 'number', 'int', null::text[], false),
    ('catalog.brand_max_per_seller', 'number', 'int', null::text[], false),
    ('catalog.customisation_max_fields', 'number', 'int', null::text[], false),
    ('catalog.customisation_max_options', 'number', 'int', null::text[], false),
    ('catalog.customisation_text_max_len', 'number', 'int', null::text[], false),
    ('commission.bulk_max_rows', 'number', 'int', null::text[], false),
    ('commission.notice_days', 'number', 'int', null::text[], false),
    ('commission.request_max_pending', 'number', 'int', null::text[], false),
    ('commission.request_rate_per_hour', 'number', 'int', null::text[], false),
    ('compliance.erasure_cooling_off_days', 'number', 'int', null::text[], false),
    ('compliance.export_link_seconds', 'number', 'int', null::text[], false),
    ('compliance.export_min_interval_hours', 'number', 'int', null::text[], false),
    ('compliance.export_retention_days', 'number', 'int', null::text[], false),
    ('coupons.seller_max_auto', 'number', 'int', null::text[], false),
    ('coupons.seller_max_days', 'number', 'int', null::text[], false),
    ('coupons.seller_max_open', 'number', 'int', null::text[], false),
    ('coupons.signal_burst_per_hour', 'number', 'int', null::text[], false),
    ('courier.mock_eta_days', 'number', 'int', null::text[], false),
    ('courier.mock_step_seconds', 'number', 'int', null::text[], false),
    ('courier.ndr_max_attempts', 'number', 'int', null::text[], false),
    ('courier.ndr_reply_hours', 'number', 'int', null::text[], false),
    ('customers.lookup_rate_per_hour', 'number', 'int', null::text[], false),
    ('delivery.code_lock_minutes', 'number', 'int', null::text[], false),
    ('delivery.code_max_attempts', 'number', 'int', null::text[], false),
    ('delivery.proof_radius_m', 'number', 'int', null::text[], false),
    ('delivery.slot_window_days', 'number', 'int', null::text[], false),
    ('hyperlocal.max_book_attempts', 'number', 'int', null::text[], false),
    ('hyperlocal.poll_interval_seconds', 'number', 'int', null::text[], false),
    ('hyperlocal.quote_max_age_minutes', 'number', 'int', null::text[], false),
    ('hyperlocal.quote_requests_per_minute', 'number', 'int', null::text[], false),
    ('hyperlocal.raw_event_retention_days', 'number', 'int', null::text[], false),
    ('hyperlocal.request_timeout_seconds', 'number', 'int', null::text[], false),
    ('hyperlocal.webhook.max_body_bytes', 'number', 'int', null::text[], false),
    ('kyc.decrypt_max_per_minute', 'number', 'int', null::text[], false),
    ('maker.badge_validity_months', 'number', 'int', null::text[], false),
    ('maker.renewal_window_days', 'number', 'int', null::text[], false),
    ('notify.backoff_base_seconds', 'number', 'int', null::text[], false),
    ('notify.backoff_max_seconds', 'number', 'int', null::text[], false),
    ('notify.job_retention_days', 'number', 'int', null::text[], false),
    ('notify.lease_seconds', 'number', 'int', null::text[], false),
    ('notify.max_attempts', 'number', 'int', null::text[], false),
    ('notify.rate_per_recipient_hour', 'number', 'int', null::text[], false),
    ('payments.checkout.timeout_margin_seconds', 'number', 'int', null::text[], false),
    ('payments.dispute.alert_hours', 'number', 'int', null::text[], false),
    ('payments.fastpath.max_per_minute', 'number', 'int', null::text[], false),
    ('payments.fastpath.max_per_order_per_minute', 'number', 'int', null::text[], false),
    ('payments.hold_alert_days', 'number', 'int', null::text[], false),
    ('payments.linked_account.cooling_hours', 'number', 'int', null::text[], false),
    ('payments.linked_account.max_attempts', 'number', 'int', null::text[], false),
    ('payments.linked_account.poll_minutes', 'number', 'int', null::text[], false),
    ('payments.max_transfers_per_order', 'number', 'int', null::text[], false),
    ('payments.recon.backfill_days', 'number', 'int', null::text[], false),
    ('payments.recon.daily_after_ist_hour', 'number', 'int', null::text[], false),
    ('payments.recon.intraday_minutes', 'number', 'int', null::text[], false),
    ('payments.recon.lookback_days', 'number', 'int', null::text[], false),
    ('payments.recon.settlement_lag_days', 'number', 'int', null::text[], false),
    ('payments.recon.stale_hours', 'number', 'int', null::text[], false),
    ('payments.release.rejected_return_max_days', 'number', 'int', null::text[], false),
    ('payments.release.stuck_days', 'number', 'int', null::text[], false),
    ('payments.transfer.planned_cancel_days', 'number', 'int', null::text[], false),
    ('payments.webhook.max_body_bytes', 'number', 'int', null::text[], false),
    ('recently_viewed.max_items', 'number', 'int', null::text[], false),
    ('reservation.hold_minutes', 'number', 'int', null::text[], false),
    ('returns.refund_sla_hours', 'number', 'int', null::text[], false),
    ('returns.request_rate_per_hour', 'number', 'int', null::text[], false),
    ('returns.window_days.default', 'number', 'int', null::text[], false),
    ('reviews.edit_window_days', 'number', 'int', null::text[], false),
    ('reviews.report_rate_per_hour', 'number', 'int', null::text[], false),
    ('reviews.window_days', 'number', 'int', null::text[], false),
    ('reviews.write_rate_per_hour', 'number', 'int', null::text[], false),
    ('search.query_log.dedupe_seconds', 'number', 'int', null::text[], false),
    ('search.query_log.max_per_minute', 'number', 'int', null::text[], false),
    ('search.sort.rating_min_reviews', 'number', 'int', null::text[], false),
    ('staff.invite_expiry_days', 'number', 'int', null::text[], false),
    ('staff.lookup_rate_per_hour', 'number', 'int', null::text[], false),
    ('staff.request_expiry_days', 'number', 'int', null::text[], false),
    ('storage.orphan_grace_days', 'number', 'int', null::text[], false),
    ('storage.orphan_sweep.dry_run_max_age_days', 'number', 'int', null::text[], false),
    ('storage.orphan_sweep.interval_hours', 'number', 'int', null::text[], false),
    ('storage.orphan_sweep.max_delete_per_run', 'number', 'int', null::text[], false),
    ('storage.orphan_sweep.max_orphan_pct', 'number', 'int', null::text[], false),
    ('storage.orphan_sweep.min_files_floor', 'number', 'int', null::text[], false),
    ('support.grievance.dedupe_seconds', 'number', 'int', null::text[], false),
    ('support.grievance.max_per_minute', 'number', 'int', null::text[], false),
    ('support.ticket.first_response_hours', 'number', 'int', null::text[], false),
    ('support.ticket.resolve_hours', 'number', 'int', null::text[], false),
    ('wishlist.max_items', 'number', 'int', null::text[], false),
    ('cod.max_order_paise', 'number', 'paise', null::text[], false),
    ('delivery.self_fee_cap_paise', 'number', 'paise', null::text[], false),
    ('coupons.approval_threshold_paise', 'number', 'paise', null::text[], false),
    ('coupons.seller_max_budget_paise', 'number', 'paise', null::text[], false),
    ('hyperlocal.fee_cap_paise', 'number', 'paise', null::text[], false),
    ('hyperlocal.fee_buffer_paise', 'number', 'paise', null::text[], false),
    ('catalog.customisation_max_delta_paise', 'number', 'paise', null::text[], false),
    ('payments.transfer.min_paise', 'number', 'paise', null::text[], false),
    ('commission.min_bps', 'number', 'bps', null::text[], false),
    ('commission.max_bps', 'number', 'bps', null::text[], false),
    ('hyperlocal.fee_buffer_bps', 'number', 'bps', null::text[], false),
    ('hyperlocal.price_tolerance_bps', 'number', 'bps', null::text[], false),
    ('coupons.seller_max_percent_bps', 'number', 'bps', null::text[], false),
    ('courier.mock_cost_bps', 'number', 'bps', null::text[], false),
    ('returns.enabled', 'boolean', 'bool', null::text[], false),
    ('returns.fault_ignores_window', 'boolean', 'bool', null::text[], false),
    ('hyperlocal.enabled', 'boolean', 'bool', null::text[], false),
    ('hyperlocal.return_pickup_enabled', 'boolean', 'bool', null::text[], false),
    ('courier.enabled', 'boolean', 'bool', null::text[], false),
    ('coupons.seller_self_serve', 'boolean', 'bool', null::text[], false),
    ('notify.send_enabled', 'boolean', 'bool', null::text[], false),
    ('payments.release.enabled', 'boolean', 'bool', null::text[], false),
    ('payments.release.block_on_grievance', 'boolean', 'bool', null::text[], false),
    ('payments.linked_account.enabled', 'boolean', 'bool', null::text[], false),
    ('payments.refund.provider_disabled', 'boolean', 'bool', null::text[], false),
    ('returns.refund_trigger', 'text', 'text', array['pickup','qc']::text[], false),
    ('storage.orphan_sweep.mode', 'text', 'text', array['dry_run','delete']::text[], false),
    ('commission.rounding', 'text', 'text', array['floor','half_up']::text[], false),
    ('hyperlocal.fee_model', 'text', 'text', array['fare_plus_buffer']::text[], false),
    ('hyperlocal.raw_event_purge_mode', 'text', 'text', array['blank']::text[], false),
    ('payments.refund.speed', 'text', 'text', array['normal','optimum']::text[], false),
    ('notify.quiet_hours', 'text', 'text', null::text[], false),
    ('support.grievance_officer.name', 'text', 'text', null::text[], false),
    ('support.grievance_officer.contact', 'text', 'text', null::text[], false),
    ('payments.linked_account.business_type', 'text', 'text', null::text[], false),
    ('payments.linked_account.profile_category', 'text', 'text', null::text[], false),
    ('payments.linked_account.profile_subcategory', 'text', 'text', null::text[], false),
    ('notify.provider.', 'text', 'text', null::text[], true),
    ('hyperlocal.return_pickup_stuck.', 'number', 'int', null::text[], true)
  ) m(key, kind, value_type, allowed, is_prefix)
$$;

create function platform.config_key_info(p_key text)
returns table (key text, kind text, value_type text, allowed text[], is_prefix boolean)
language sql stable set search_path = '' as $$
  select m.* from platform.config_key_map() m
   where p_key is not null
     and ((not m.is_prefix and m.key = p_key)
          or (m.is_prefix and p_key ~ ('^' || replace(m.key, '.', '\.') || '[a-z0-9_]{1,60}$')))
   limit 1
$$;

-- null = fine, otherwise a short reason code
create function platform.config_check_value(p_key text, p_value jsonb) returns text
language plpgsql stable set search_path = '' as $$
declare
  i record;
  v text;
begin
  select * into i from platform.config_key_info(p_key);
  if not found then return 'unknown_key'; end if;
  if p_value is null then return 'invalid_input'; end if;
  if i.kind = 'number' then
    if jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}') !~ '^[0-9]{1,12}$' then return 'invalid_input'; end if;
    if i.value_type = 'bps' and (p_value #>> '{}')::bigint > 10000 then return 'invalid_input'; end if;
    if i.value_type = 'paise' and (p_value #>> '{}')::bigint > 100000000000 then return 'invalid_input'; end if;
    if i.value_type = 'int' and (p_value #>> '{}')::bigint > 1000000000 then return 'invalid_input'; end if;
  elsif i.kind = 'boolean' then
    if jsonb_typeof(p_value) <> 'boolean' then return 'invalid_input'; end if;
  elsif i.kind = 'text' then
    if jsonb_typeof(p_value) <> 'string' then return 'invalid_input'; end if;
    v := btrim(p_value #>> '{}');
    if char_length(v) not between 1 and 200 or v <> (p_value #>> '{}') then return 'invalid_input'; end if;
    if i.allowed is not null and not (v = any (i.allowed)) then return 'invalid_input'; end if;
    if p_key = 'notify.quiet_hours' and v !~ '^([01][0-9]|2[0-3]):[0-5][0-9]-([01][0-9]|2[0-3]):[0-5][0-9]$' then return 'invalid_input'; end if;
  elsif i.kind = 'list' then
    if jsonb_typeof(p_value) <> 'array' or jsonb_array_length(p_value) > 200
       or exists (select 1 from jsonb_array_elements(p_value) e where jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') not between 1 and 100) then
      return 'invalid_input';
    end if;
  else
    return 'invalid_input';
  end if;
  return null;
end $$;

-- ===== proposals =====
create table platform.config_proposal (
  id            bigint generated always as identity primary key,
  key           text not null,
  action        text not null check (action in ('set', 'end')),
  value         jsonb,
  value_type    text,
  base_row_id   bigint,                                  -- the row in force when the proposal was written (null = none): the stale check
  reason        text not null check (char_length(reason) between 10 and 500),
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  proposed_by   uuid not null,
  proposed_at   timestamptz not null default now(),
  decided_by    uuid,
  decided_at    timestamptz,
  decision_reason text check (decision_reason is null or char_length(decision_reason) between 1 and 500),
  applied_row_id bigint,
  check ((action = 'set' and value is not null and value_type is not null) or (action = 'end' and value is null)),
  check (status = 'pending' or decided_by is not null),
  check (decided_by is null or decided_by <> proposed_by or status = 'withdrawn')
);
create unique index config_proposal_one_pending on platform.config_proposal (key) where status = 'pending';
create index config_proposal_key_idx on platform.config_proposal (key, id desc);
alter table platform.config_proposal enable row level security;       -- no policy and no grant: only the definer functions below read or write it
alter table platform.config_proposal owner to r_platform;
revoke all on platform.config_proposal from public, anon, authenticated, service_role;

-- who: a staff member's display name (staff are internal; here the name is the point of the desk)
create function platform.config_staff_name(p_uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select nullif(btrim(p.display_name), '') from identity.user_profile p where p.user_id = p_uid), 'Staff')
$$;

-- the row in force for a key (global scope): approved and valid now
create function platform.config_row_in_force(p_key text) returns bigint
language sql stable security definer set search_path = '' as $$
  select c.id from platform.config_value c
   where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
   order by lower(c.valid) desc, c.id desc limit 1
$$;

-- ===== api.admin_config_keys =====
create function api.admin_config_keys() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('config.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('key', m.key, 'kind', m.kind, 'value_type', m.value_type, 'allowed', to_jsonb(m.allowed), 'is_prefix', m.is_prefix)
                                    order by m.key) from platform.config_key_map() m), '[]'::jsonb);
end $$;

-- ===== api.admin_config_list: the rows of platform.config_value, newest first, keyset on id =====
create function api.admin_config_list(p_search text default null, p_status text default null, p_limit int default 50, p_after bigint default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_search text := lower(btrim(coalesce(p_search, '')));
  v_limit  int := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_items  jsonb;
  v_total  int;
  v_next   bigint;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('config.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if char_length(v_search) > 100 or (p_status is not null and p_status not in ('in_force', 'ended', 'not_approved')) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  with r as (
    select c.id, c.key, c.scope, c.value, c.value_type, c.valid, c.reason, c.created_at, c.created_by, c.approved_by,
           case when c.approved_by is null then 'not_approved' when c.valid @> now() then 'in_force' else 'ended' end as st
      from platform.config_value c
     where (v_search = '' or position(v_search in lower(c.key)) > 0)
       and (p_after is null or c.id < p_after)
  ), f as (
    select r.*, row_number() over (order by r.id desc) as rn from r where p_status is null or r.st = p_status order by r.id desc limit v_limit + 1
  )
  select (select jsonb_agg(jsonb_build_object(
            'id', f.id, 'key', f.key, 'scope', f.scope, 'value', f.value, 'value_type', f.value_type, 'status', f.st,
            'valid_from', lower(f.valid), 'valid_to', upper(f.valid), 'reason', f.reason, 'created_at', f.created_at,
            'created_by_name', platform.config_staff_name(f.created_by),
            'approved_by_name', case when f.approved_by is null then null else platform.config_staff_name(f.approved_by) end,
            'known', exists (select 1 from platform.config_key_info(f.key))) order by f.id desc) from f where f.rn <= v_limit),
         count(*)::int,
         (select f2.id from f f2 where f2.rn = v_limit)
    into v_items, v_total, v_next
    from f;
  return jsonb_build_object('items', coalesce(v_items, '[]'::jsonb), 'next', case when v_total > v_limit then v_next end);
end $$;

-- ===== the proposal shape =====
create function platform.config_proposal_json(p platform.config_proposal, p_uid uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'key', p.key, 'action', p.action, 'value', p.value, 'value_type', p.value_type, 'reason', p.reason, 'status', p.status,
    'proposed_by_name', platform.config_staff_name(p.proposed_by), 'proposed_at', p.proposed_at,
    'decided_by_name', case when p.decided_by is null then null else platform.config_staff_name(p.decided_by) end,
    'decided_at', p.decided_at, 'decision_reason', p.decision_reason,
    'mine', p.proposed_by = p_uid,
    'can_decide', p.status = 'pending' and p.proposed_by <> p_uid,
    'can_withdraw', p.status = 'pending' and p.proposed_by = p_uid,
    'current_value', (select c.value from platform.config_value c where c.id = platform.config_row_in_force(p.key)),
    'stale', p.status = 'pending' and platform.config_row_in_force(p.key) is distinct from p.base_row_id)
$$;

-- ===== api.admin_config_proposals =====
create function api.admin_config_proposals(p_state text default 'pending', p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 100);
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('config.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_state is null or p_state not in ('pending', 'decided', 'all') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(platform.config_proposal_json(p, v_uid) order by p.id desc)
      from (select * from platform.config_proposal x
             where (p_state = 'all' or (p_state = 'pending' and x.status = 'pending') or (p_state = 'decided' and x.status <> 'pending'))
             order by x.id desc limit v_limit) p), '[]'::jsonb));
end $$;

-- ===== api.admin_config_history =====
create function api.admin_config_history(p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('config.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_key is null or char_length(p_key) not between 1 and 120 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'key', p_key,
    'known', exists (select 1 from platform.config_key_info(p_key)),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'scope', c.scope, 'value', c.value, 'value_type', c.value_type,
        'status', case when c.approved_by is null then 'not_approved' when c.valid @> now() then 'in_force' else 'ended' end,
        'valid_from', lower(c.valid), 'valid_to', upper(c.valid), 'reason', c.reason, 'created_at', c.created_at,
        'created_by_name', platform.config_staff_name(c.created_by),
        'approved_by_name', case when c.approved_by is null then null else platform.config_staff_name(c.approved_by) end) order by c.id desc)
        from (select * from platform.config_value x where x.key = p_key order by x.id desc limit 50) c), '[]'::jsonb),
    'proposals', coalesce((select jsonb_agg(platform.config_proposal_json(p, v_uid) order by p.id desc)
        from (select * from platform.config_proposal x where x.key = p_key order by x.id desc limit 50) p), '[]'::jsonb));
end $$;

-- ===== api.admin_config_propose =====
create function api.admin_config_propose(p_key text, p_action text, p_value jsonb, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  i        record;
  v_cur    platform.config_value%rowtype;
  v_id     bigint;
  v_chk    text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('config.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_key is null or p_action is null or p_action not in ('set', 'end') or char_length(v_reason) not between 10 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into i from platform.config_key_info(p_key);
  if not found then raise exception 'unknown_key' using errcode = 'P0001'; end if;
  if (p_action = 'set' and p_value is null) or (p_action = 'end' and p_value is not null) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if p_action = 'set' then
    v_chk := platform.config_check_value(p_key, p_value);
    if v_chk is not null then raise exception '%', v_chk using errcode = 'P0001'; end if;
  end if;
  if exists (select 1 from platform.config_proposal x where x.key = p_key and x.status = 'pending') then
    raise exception 'already_pending' using errcode = 'P0001';
  end if;

  select * into v_cur from platform.config_value c where c.id = platform.config_row_in_force(p_key);
  if p_action = 'end' and v_cur.id is null then raise exception 'nothing_to_end' using errcode = 'P0001'; end if;
  if p_action = 'set' and v_cur.id is not null and v_cur.value = p_value then raise exception 'same_value' using errcode = 'P0001'; end if;

  insert into platform.config_proposal (key, action, value, value_type, base_row_id, reason, proposed_by)
  values (p_key, p_action, case when p_action = 'set' then p_value end, case when p_action = 'set' then i.value_type end, v_cur.id, v_reason, v_uid)
  returning id into v_id;

  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, before, after, request_id)
  values (v_uid, 'staff', 'config.propose', 'platform.config_value', p_key, v_reason,
          jsonb_build_object('value', v_cur.value, 'row_id', v_cur.id),
          jsonb_build_object('proposal_id', v_id, 'action', p_action, 'value', case when p_action = 'set' then p_value end),
          nullif(current_setting('app.request_id', true), ''));
  return jsonb_build_object('id', v_id, 'status', 'pending');
end $$;

-- ===== api.admin_config_decide =====
create function api.admin_config_decide(p_id bigint, p_approve boolean, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  p        platform.config_proposal%rowtype;
  v_cur    platform.config_value%rowtype;
  v_new    bigint;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('config.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_id is null or p_approve is null or (v_reason is not null and char_length(v_reason) > 500)
     or (not p_approve and (v_reason is null or char_length(v_reason) < 10)) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into p from platform.config_proposal x where x.id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if p.proposed_by = v_uid then raise exception 'maker_checker' using errcode = 'P0001'; end if;

  if not p_approve then
    update platform.config_proposal set status = 'rejected', decided_by = v_uid, decided_at = now(), decision_reason = v_reason where id = p.id;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, before, after, request_id)
    values (v_uid, 'staff', 'config.reject', 'platform.config_value', p.key, v_reason,
            jsonb_build_object('proposal_id', p.id, 'action', p.action), jsonb_build_object('status', 'rejected'),
            nullif(current_setting('app.request_id', true), ''));
    return jsonb_build_object('id', p.id, 'status', 'rejected');
  end if;

  -- approve: the row in force must still be the one the proposal was written against
  perform 1 from platform.config_value c where c.key = p.key and c.scope = 'global' for update;
  select * into v_cur from platform.config_value c where c.id = platform.config_row_in_force(p.key);
  if v_cur.id is distinct from p.base_row_id then raise exception 'stale' using errcode = 'P0001'; end if;
  if p.action = 'end' and v_cur.id is null then raise exception 'stale' using errcode = 'P0001'; end if;

  begin
    if v_cur.id is not null then
      update platform.config_value set valid = tstzrange(lower(valid), now(), '[)') where id = v_cur.id;
    end if;
    if p.action = 'set' then
      insert into platform.config_value (key, scope, value, value_type, valid, notice_days, created_by, approved_by, reason)
      values (p.key, 'global', p.value, p.value_type, tstzrange(now(), null, '[)'), 0, p.proposed_by, v_uid, p.reason)
      returning id into v_new;
    end if;
  exception when exclusion_violation or check_violation then
    raise exception 'conflict' using errcode = 'P0001';
  end;

  update platform.config_proposal set status = 'approved', decided_by = v_uid, decided_at = now(), decision_reason = v_reason, applied_row_id = v_new where id = p.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, before, after, request_id)
  values (v_uid, 'staff', 'config.approve', 'platform.config_value', p.key, coalesce(v_reason, p.reason),
          jsonb_build_object('proposal_id', p.id, 'value', v_cur.value, 'row_id', v_cur.id),
          jsonb_build_object('action', p.action, 'value', p.value, 'row_id', v_new),
          nullif(current_setting('app.request_id', true), ''));
  return jsonb_build_object('id', p.id, 'status', 'approved', 'row_id', v_new);
end $$;

-- ===== api.admin_config_withdraw =====
create function api.admin_config_withdraw(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid uuid := (select auth.uid());
  p     platform.config_proposal%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('config.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into p from platform.config_proposal x where x.id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if p.proposed_by <> v_uid then raise exception 'forbidden' using errcode = 'P0001'; end if;
  update platform.config_proposal set status = 'withdrawn', decided_by = v_uid, decided_at = now() where id = p.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, before, after, request_id)
  values (v_uid, 'staff', 'config.withdraw', 'platform.config_value', p.key, null, jsonb_build_object('proposal_id', p.id), jsonb_build_object('status', 'withdrawn'),
          nullif(current_setting('app.request_id', true), ''));
  return jsonb_build_object('id', p.id, 'status', 'withdrawn');
end $$;

-- ===== ownership and grants =====
alter function platform.config_key_map()                         owner to postgres;
alter function platform.config_key_info(text)                    owner to postgres;
alter function platform.config_check_value(text, jsonb)          owner to postgres;
alter function platform.config_staff_name(uuid)                  owner to postgres;
alter function platform.config_row_in_force(text)                owner to postgres;
alter function platform.config_proposal_json(platform.config_proposal, uuid) owner to postgres;
revoke all on function platform.config_key_map(), platform.config_key_info(text), platform.config_check_value(text, jsonb), platform.config_staff_name(uuid),
  platform.config_row_in_force(text), platform.config_proposal_json(platform.config_proposal, uuid) from public, anon, authenticated, service_role;
alter function api.admin_config_keys()                           owner to postgres;
alter function api.admin_config_list(text, text, int, bigint)    owner to postgres;
alter function api.admin_config_proposals(text, int)             owner to postgres;
alter function api.admin_config_history(text)                    owner to postgres;
alter function api.admin_config_propose(text, text, jsonb, text) owner to postgres;
alter function api.admin_config_decide(bigint, boolean, text)    owner to postgres;
alter function api.admin_config_withdraw(bigint)                 owner to postgres;
revoke all on function api.admin_config_keys(), api.admin_config_list(text, text, int, bigint), api.admin_config_proposals(text, int),
  api.admin_config_history(text), api.admin_config_propose(text, text, jsonb, text), api.admin_config_decide(bigint, boolean, text),
  api.admin_config_withdraw(bigint) from public, anon, authenticated, service_role;
grant execute on function api.admin_config_keys(), api.admin_config_list(text, text, int, bigint), api.admin_config_proposals(text, int),
  api.admin_config_history(text), api.admin_config_propose(text, text, jsonb, text), api.admin_config_decide(bigint, boolean, text),
  api.admin_config_withdraw(bigint) to authenticated;
