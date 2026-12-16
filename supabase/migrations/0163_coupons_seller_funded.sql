-- 0163_coupons_seller_funded.sql
-- Coupons, slice 3 (DBSCHEMA C-163): a shop owner makes and runs their OWN discount coupons. The shop pays 100% (seller_share_bps = 10000, funded_by = 'seller').
--   * Seller RPCs api.seller_coupon_* : list, get, save (draft), submit, withdraw, pause, resume, end, duplicate, delete a draft, redemptions.
--   * OWNER only (the coupon spends the shop's money). A manager, a delivery agent or another shop's owner gets not_found. A person owning several shops passes
--     p_seller_id, else seller_selection_required.
--   * A submitted coupon waits for a second person (coupons.approve) unless the approved config row coupons.seller_self_serve = true exists. No row = approval.
--   * Staff may pause or end a seller coupon (reason required). A staff pause sets held_by_staff: the seller cannot resume it until staff release the hold.
--     Staff cannot edit, activate, duplicate or delete a seller coupon (they stay forbidden, as in 0160).
--   * Guardrails are approved config rows, NONE seeded (no row = no limit): coupons.seller_max_percent_bps, seller_max_budget_paise, seller_max_days.
--     Two technical limits with developer defaults (not business rules): coupons.seller_max_open 50 and coupons.seller_max_auto 5, each overridable by a row.
--   * Auto-apply search now looks only at coupons of no shop or of a shop in the cart (a shop with many auto coupons cannot crowd out the others).
--   * Seller notification kind coupon_decided (approved, rejected, paused, ended, released).
-- Nothing is seeded. Replaced from their latest text: pricing.coupon_json (0160), pricing.coupon_move (0160), api.coupon_approve / reject / resume (0160),
-- pricing.coupon_quote (0161).

-- ===== schema =====
alter table pricing.coupon add column if not exists held_by_staff boolean not null default false;
alter table pricing.coupon drop constraint if exists coupon_seller_created_has_shop;
alter table pricing.coupon add constraint coupon_seller_created_has_shop check (created_via <> 'seller' or seller_id is not null);   -- the 100% funding is set by the RPCs
alter table pricing.coupon drop constraint if exists coupon_hold_only_when_paused;
alter table pricing.coupon add constraint coupon_hold_only_when_paused check (not held_by_staff or (created_via = 'seller' and status = 'paused'));
create index if not exists coupon_auto_active_idx on pricing.coupon (id) where auto_apply and status = 'active';
create index if not exists coupon_seller_idx on pricing.coupon (seller_id, created_at desc, id desc) where seller_id is not null;

do $$
declare v_name text; v_def text; v_kinds text[];
begin
  select c.conname, pg_get_constraintdef(c.oid) into v_name, v_def from pg_constraint c
   where c.conrelid = 'notify.seller_notification'::regclass and c.contype = 'c'
     and pg_get_constraintdef(c.oid) like '%kind%' and pg_get_constraintdef(c.oid) like '%order_new%';
  if v_name is null then raise exception 'seller_notification kind check not found'; end if;
  if v_def ~ '\{[a-z_,]+\}' then
    select array_agg(distinct k order by k) into v_kinds from unnest(string_to_array((regexp_match(v_def, '\{([a-z_,]+)\}'))[1], ',')) k;
  else
    select array_agg(distinct m[1] order by m[1]) into v_kinds from regexp_matches(v_def, '''([a-z_]+)''::text', 'g') m;
  end if;
  if v_kinds is null or not (v_kinds @> array['order_new', 'kyc_approved']) then raise exception 'seller_notification kinds not read: %', v_def; end if;
  v_kinds := (select array_agg(distinct k order by k) from unnest(v_kinds || array['coupon_decided']) k);
  execute format('alter table notify.seller_notification drop constraint %I', v_name);
  execute format('alter table notify.seller_notification add constraint seller_notification_kind_check check (kind = any (%L::text[]))', v_kinds);
end $$;

-- ===== config readers (approved global rows only) =====
create function pricing.coupon_cfg_num(p_key text) returns bigint
language sql stable security definer set search_path = '' as $$
  select (c.value #>> '{}')::bigint from platform.config_value c
   where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,15}$'
   order by lower(c.valid) desc, c.id desc limit 1
$$;
create function pricing.coupon_cfg_true(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select c.value = 'true'::jsonb from platform.config_value c
   where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
   order by lower(c.valid) desc, c.id desc limit 1), false)
$$;
revoke all on function pricing.coupon_cfg_num(text), pricing.coupon_cfg_true(text) from public, anon, authenticated, service_role;

-- ===== the one JSON shape for the desk (0160 text + held_by_staff and the shop name) =====
create or replace function pricing.coupon_json(c pricing.coupon, p_uid uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_state text;
  v_red   jsonb;
begin
  v_state := case when c.status = 'active' and upper(c.valid) is not null and upper(c.valid) <= now() then 'expired'
                  when c.status = 'active' and lower(c.valid) > now() then 'scheduled'
                  else c.status end;
  select jsonb_build_object('held', count(*) filter (where r.status = 'held'), 'applied', count(*) filter (where r.status = 'applied'),
                            'released', count(*) filter (where r.status = 'released'))
    into v_red from pricing.coupon_redemption r where r.coupon_id = c.id;
  return jsonb_build_object(
    'id', c.id, 'code', c.code, 'title', c.title, 'kind', c.kind, 'value_bps', c.value_bps, 'value_paise', c.value_paise,
    'max_discount_paise', c.max_discount_paise, 'min_order_paise', c.min_order_paise, 'budget_paise', c.budget_paise, 'used_paise', c.used_paise,
    'per_user_limit', c.per_user_limit, 'first_order_only', c.first_order_only, 'auto_apply', c.auto_apply,
    'seller_share_bps', c.seller_share_bps, 'funded_by', c.funded_by, 'seller_id', c.seller_id, 'held_by_staff', c.held_by_staff,
    'seller_name', (select s.display_name from parties.seller s where s.id = c.seller_id),
    'category_ids', to_jsonb(c.category_ids), 'product_ids', to_jsonb(c.product_ids),
    'valid_from', lower(c.valid), 'valid_to', upper(c.valid), 'status', c.status, 'state', v_state, 'created_via', c.created_via,
    'missing', to_jsonb(pricing.coupon_missing(c)),
    'needs_approval', case when c.budget_paise is null then null else pricing.coupon_needs_approval(c) end,
    'created_by_me', c.created_by = p_uid, 'requested_by_me', c.requested_by = p_uid,
    'created_at', c.created_at, 'updated_at', c.updated_at, 'version', c.version, 'redemptions', v_red);
end $$;

-- what a coupon of a shop breaks in the approved limits (empty = fine). Shown to the seller before submit and checked again at submit.
create function pricing.seller_coupon_limits(c pricing.coupon) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare
  v text[] := '{}';
  n bigint;
begin
  n := pricing.coupon_cfg_num('coupons.seller_max_percent_bps');
  if n is not null and c.kind = 'percent' and c.value_bps > n then v := array_append(v, 'percent_over_limit'); end if;
  n := pricing.coupon_cfg_num('coupons.seller_max_budget_paise');
  if n is not null and c.budget_paise > n then v := array_append(v, 'budget_over_limit'); end if;
  n := pricing.coupon_cfg_num('coupons.seller_max_days');
  if n is not null and not upper_inf(c.valid) and upper(c.valid) - lower(c.valid) > make_interval(days => least(n, 36500)::int) then v := array_append(v, 'duration_over_limit'); end if;
  if c.auto_apply and (select count(*) from pricing.coupon x
                        where x.seller_id = c.seller_id and x.id <> c.id and x.auto_apply and x.status in ('pending_approval', 'active', 'paused'))
                      >= coalesce(pricing.coupon_cfg_num('coupons.seller_max_auto'), 5) then
    v := array_append(v, 'too_many_auto');
  end if;
  return v;
end $$;
revoke all on function pricing.seller_coupon_limits(pricing.coupon) from public, anon, authenticated, service_role;

-- the shop this call is about: OWNER only. p_seller_id null = the only shop; several shops need p_seller_id.
create function pricing.seller_coupon_shop(p_seller_id uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_owned uuid[];
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_owned := pricing.owner_seller_ids();
  if p_seller_id is not null then
    if not (p_seller_id = any (v_owned)) then raise exception 'not_found' using errcode = 'P0001'; end if;
    return p_seller_id;
  end if;
  if cardinality(v_owned) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  if cardinality(v_owned) > 1 then raise exception 'seller_selection_required' using errcode = 'P0001'; end if;
  return v_owned[1];
end $$;
revoke all on function pricing.seller_coupon_shop(uuid) from public, anon, authenticated, service_role;

create function pricing.seller_coupon_audit(p_uid uuid, p_action text, p_id uuid, p_reason text, p_before jsonb, p_after jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, before, after, request_id)
  values (p_uid, 'seller', p_action, 'coupon', p_id::text, p_reason, p_before, p_after, nullif(current_setting('app.request_id', true), ''))
$$;
revoke all on function pricing.seller_coupon_audit(uuid, text, uuid, text, jsonb, jsonb) from public, anon, authenticated, service_role;

-- the seller's view of one coupon: the desk JSON plus what limits it breaks and the rules in force
create function pricing.seller_coupon_json(c pricing.coupon, p_uid uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pricing.coupon_json(c, p_uid) || jsonb_build_object('limits', to_jsonb(pricing.seller_coupon_limits(c)))
$$;
revoke all on function pricing.seller_coupon_json(pricing.coupon, uuid) from public, anon, authenticated, service_role;

create function pricing.seller_coupon_rules() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'self_serve', pricing.coupon_cfg_true('coupons.seller_self_serve'),
    'max_percent_bps', pricing.coupon_cfg_num('coupons.seller_max_percent_bps'),
    'max_budget_paise', pricing.coupon_cfg_num('coupons.seller_max_budget_paise'),
    'max_days', pricing.coupon_cfg_num('coupons.seller_max_days'),
    'max_open', coalesce(pricing.coupon_cfg_num('coupons.seller_max_open'), 50),
    'max_auto', coalesce(pricing.coupon_cfg_num('coupons.seller_max_auto'), 5))
$$;
revoke all on function pricing.seller_coupon_rules() from public, anon, authenticated, service_role;

-- tell the shop about a decision (a failure here never fails the decision: add_seller_notification only warns)
create function pricing.seller_coupon_notify(c pricing.coupon, p_decision text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if c.created_via = 'seller' and c.seller_id is not null then
    perform notify.add_seller_notification(c.seller_id, 'coupon_decided', 'seller', c.seller_id,
              jsonb_build_object('decision', p_decision, 'code', c.code, 'coupon_id', c.id, 'reason', left(p_reason, 200)),
              'coupon:' || c.id::text || ':' || p_decision || ':' || c.version::text);
  end if;
end $$;
revoke all on function pricing.seller_coupon_notify(pricing.coupon, text, text) from public, anon, authenticated, service_role;

-- ===== staff: approve / reject tell the shop (0160 text + a notice) =====
create or replace function api.coupon_approve(p_id uuid, p_expected_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := pricing.coupon_actor(true);
  c     pricing.coupon%rowtype;
  n     pricing.coupon%rowtype;
begin
  select * into c from pricing.coupon where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.version <> p_expected_version then raise exception 'version_conflict' using errcode = 'P0001'; end if;
  if c.status <> 'pending_approval' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'nothing to approve'; end if;
  if v_uid = c.created_by or v_uid = c.requested_by then raise exception 'same_person' using errcode = 'P0001'; end if;
  if upper(c.valid) <= now() then raise exception 'not_complete' using errcode = 'P0001', detail = 'valid_to_past'; end if;   -- it lapsed while waiting
  update pricing.coupon set status = 'active', approved_by = v_uid, updated_at = now(), version = c.version + 1 where id = p_id returning * into n;
  perform pricing.coupon_audit(v_uid, 'coupon.approve', p_id, null, jsonb_build_object('status', 'pending_approval'), jsonb_build_object('status', 'active'));
  perform pricing.seller_coupon_notify(n, 'approved', null);
  return pricing.coupon_json(n, v_uid);
end $$;
create or replace function api.coupon_reject(p_id uuid, p_expected_version int, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := pricing.coupon_actor(true);
  v_reason text := btrim(coalesce(p_reason, ''));
  c        pricing.coupon%rowtype;
  n        pricing.coupon%rowtype;
begin
  if char_length(v_reason) not between 1 and 500 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'reason'; end if;
  select * into c from pricing.coupon where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.version <> p_expected_version then raise exception 'version_conflict' using errcode = 'P0001'; end if;
  if c.status <> 'pending_approval' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'nothing to reject'; end if;
  if v_uid = c.created_by or v_uid = c.requested_by then raise exception 'same_person' using errcode = 'P0001'; end if;
  update pricing.coupon set status = 'draft', requested_by = null, updated_at = now(), version = c.version + 1 where id = p_id returning * into n;
  perform pricing.coupon_audit(v_uid, 'coupon.reject', p_id, v_reason, jsonb_build_object('status', 'pending_approval'), jsonb_build_object('status', 'draft'));
  perform pricing.seller_coupon_notify(n, 'rejected', v_reason);
  return pricing.coupon_json(n, v_uid);
end $$;

-- ===== staff: pause and end work on a seller coupon too (only those two moves); a staff pause is a hold =====
create or replace function pricing.coupon_move(p_id uuid, p_expected_version int, p_from text[], p_to text, p_action text, p_reason text, p_end boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := pricing.coupon_actor(false);
  v_reason text := btrim(coalesce(p_reason, ''));
  c        pricing.coupon%rowtype;
  n        pricing.coupon%rowtype;
begin
  if char_length(v_reason) not between 1 and 500 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'reason'; end if;
  select * into c from pricing.coupon where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.created_via <> 'staff' and p_to not in ('paused', 'expired') then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if c.version <> p_expected_version then raise exception 'version_conflict' using errcode = 'P0001'; end if;
  if not (c.status = any (p_from)) then raise exception 'invalid_state' using errcode = 'P0001', detail = 'coupon is ' || c.status; end if;
  if p_to = 'active' and (not upper_inf(c.valid)) and upper(c.valid) <= now() then raise exception 'not_complete' using errcode = 'P0001', detail = 'valid_to_past'; end if;   -- a lapsed coupon is not resumed
  update pricing.coupon set status = p_to, updated_at = now(), version = c.version + 1,
         held_by_staff = (c.created_via = 'seller' and p_to = 'paused'),
         valid = case when p_end and lower(valid) < now() and (upper_inf(valid) or upper(valid) > now()) then tstzrange(lower(valid), now(), '[)') else valid end
   where id = p_id returning * into n;
  perform pricing.coupon_audit(v_uid, p_action, p_id, v_reason, jsonb_build_object('status', c.status), jsonb_build_object('status', p_to));
  perform pricing.seller_coupon_notify(n, case when p_to = 'paused' then 'paused' else 'ended' end, v_reason);
  return pricing.coupon_json(n, v_uid);
end $$;

-- staff "resume" of a SELLER coupon only lifts the hold (it stays paused; the shop decides when to resume)
create function pricing.coupon_release_hold(p_id uuid, p_expected_version int, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := pricing.coupon_actor(false);
  v_reason text := btrim(coalesce(p_reason, ''));
  c        pricing.coupon%rowtype;
  n        pricing.coupon%rowtype;
begin
  if char_length(v_reason) not between 1 and 500 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'reason'; end if;
  select * into c from pricing.coupon where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.version <> p_expected_version then raise exception 'version_conflict' using errcode = 'P0001'; end if;
  if c.status <> 'paused' or not c.held_by_staff then raise exception 'invalid_state' using errcode = 'P0001', detail = 'no staff hold on this coupon'; end if;
  update pricing.coupon set held_by_staff = false, updated_at = now(), version = c.version + 1 where id = p_id returning * into n;
  perform pricing.coupon_audit(v_uid, 'coupon.release_hold', p_id, v_reason, jsonb_build_object('held_by_staff', true), jsonb_build_object('held_by_staff', false));
  perform pricing.seller_coupon_notify(n, 'released', v_reason);
  return pricing.coupon_json(n, v_uid);
end $$;
revoke all on function pricing.coupon_release_hold(uuid, int, text) from public, anon, authenticated, service_role;

create or replace function api.coupon_resume(p_id uuid, p_expected_version int, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from pricing.coupon x where x.id = p_id and x.created_via = 'seller') then
    return pricing.coupon_release_hold(p_id, p_expected_version, p_reason);
  end if;
  return pricing.coupon_move(p_id, p_expected_version, array['paused'], 'active', 'coupon.resume', p_reason);
end $$;

-- ===== seller: list / get =====
create function api.seller_coupon_list(p_seller_id uuid default null, p_state text default 'all', p_limit int default 25,
                                       p_after_at timestamptz default null, p_after_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_seller uuid := pricing.seller_coupon_shop(p_seller_id);
  v_limit  int := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_rows   jsonb;
  v_more   boolean;
begin
  if p_state is null or p_state not in ('all', 'draft', 'pending_approval', 'active', 'paused', 'expired') then raise exception 'invalid_input' using errcode = 'P0001', detail = 'state'; end if;
  if (p_after_at is null) <> (p_after_id is null) then raise exception 'invalid_input' using errcode = 'P0001', detail = 'cursor'; end if;
  with page as (
    select c as cr, c.created_at, c.id from pricing.coupon c
     where c.seller_id = v_seller and c.created_via = 'seller'
       and (p_state = 'all' or c.status = p_state
            or (p_state = 'expired' and c.status = 'active' and not upper_inf(c.valid) and upper(c.valid) <= now()))
       and (p_state <> 'active' or upper_inf(c.valid) or upper(c.valid) > now())
       and (p_after_at is null or (c.created_at, c.id) < (p_after_at, p_after_id))
     order by c.created_at desc, c.id desc
     limit v_limit + 1),
  numbered as (select p.cr, p.created_at, p.id, row_number() over (order by p.created_at desc, p.id desc) rn from page p)
  select coalesce(jsonb_agg(pricing.seller_coupon_json(n.cr, v_uid) order by n.created_at desc, n.id desc) filter (where n.rn <= v_limit), '[]'::jsonb),
         coalesce(bool_or(n.rn > v_limit), false)
    into v_rows, v_more from numbered n;
  return jsonb_build_object('seller_id', v_seller, 'items', v_rows, 'has_more', v_more, 'rules', pricing.seller_coupon_rules(),
    'counts', (select jsonb_build_object('draft', count(*) filter (where status = 'draft'), 'pending_approval', count(*) filter (where status = 'pending_approval'),
                                         'active', count(*) filter (where status = 'active'), 'paused', count(*) filter (where status = 'paused'),
                                         'expired', count(*) filter (where status = 'expired'))
                 from pricing.coupon where seller_id = v_seller and created_via = 'seller'));
end $$;

create function api.seller_coupon_get(p_seller_id uuid, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_seller uuid := pricing.seller_coupon_shop(p_seller_id);
  c        pricing.coupon%rowtype;
begin
  select * into c from pricing.coupon where id = p_id and seller_id = v_seller and created_via = 'seller';
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  return pricing.seller_coupon_json(c, (select auth.uid()))
    || jsonb_build_object('rules', pricing.seller_coupon_rules(),
         'history', (select coalesce(jsonb_agg(jsonb_build_object('at', a.at, 'action', a.action, 'reason', a.reason, 'by_staff', a.actor_role = 'staff') order by a.id desc), '[]'::jsonb)
                       from (select * from audit.audit_log where target_type = 'coupon' and target_id = p_id::text order by id desc limit 30) a));
end $$;

-- ===== seller: save a draft (create when p_id is null) =====
-- Keys: code, title, kind, value_bps, value_paise, max_discount_paise, min_order_paise, budget_paise, per_user_limit, first_order_only, auto_apply,
--       category_ids, product_ids (the shop's own), valid_from, valid_to. The shop, the funding and the status are never taken from the caller.
create function api.seller_coupon_save(p_seller_id uuid, p_id uuid, p_expected_version int, p_input jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_seller uuid := pricing.seller_coupon_shop(p_seller_id);
  c        pricing.coupon%rowtype;
  o        pricing.coupon%rowtype;
  i        jsonb := p_input;
  v_from   timestamptz;
  v_to     timestamptz;
  v_code   text;
  k        text;
begin
  if i is null or jsonb_typeof(i) <> 'object' then raise exception 'invalid_input' using errcode = 'P0001', detail = 'input'; end if;
  for k in select jsonb_object_keys(i) loop
    if k not in ('code', 'title', 'kind', 'value_bps', 'value_paise', 'max_discount_paise', 'min_order_paise', 'budget_paise', 'per_user_limit', 'first_order_only',
                 'auto_apply', 'category_ids', 'product_ids', 'valid_from', 'valid_to') then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'unknown field ' || left(k, 30);
    end if;
  end loop;

  if p_id is null then
    perform 1 from parties.seller where id = v_seller for update;      -- serialises two creates of one shop so the open-coupon cap holds
    if (select count(*) from pricing.coupon x where x.seller_id = v_seller and x.created_via = 'seller' and x.status in ('draft', 'pending_approval', 'active', 'paused'))
         >= coalesce(pricing.coupon_cfg_num('coupons.seller_max_open'), 50) then
      raise exception 'too_many_coupons' using errcode = 'P0001';
    end if;
    c.id := gen_random_uuid(); c.status := 'draft'; c.created_via := 'seller'; c.created_by := v_uid; c.version := 0; c.min_order_paise := 0;
    c.category_ids := '{}'; c.product_ids := '{}'; c.auto_apply := false; c.first_order_only := false; c.used_paise := 0; c.seller_id := v_seller;
  else
    select * into o from pricing.coupon where id = p_id and seller_id = v_seller and created_via = 'seller' for update;
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
    if o.status <> 'draft' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'only a draft can be edited'; end if;
    if p_expected_version is distinct from o.version then raise exception 'version_conflict' using errcode = 'P0001'; end if;
    c := o;
  end if;

  begin
    if i ? 'code' then
      v_code := upper(btrim(coalesce(i ->> 'code', '')));
      if v_code !~ '^[A-Z0-9]{4,20}$' then raise exception 'invalid_code' using errcode = 'P0001'; end if;
      c.code := v_code;
    end if;
    if i ? 'title' then c.title := nullif(btrim(i ->> 'title'), ''); end if;
    if i ? 'kind' then c.kind := i ->> 'kind'; end if;
    if i ? 'value_bps' then c.value_bps := (i ->> 'value_bps')::int; end if;
    if i ? 'value_paise' then c.value_paise := (i ->> 'value_paise')::bigint; end if;
    if i ? 'max_discount_paise' then c.max_discount_paise := (i ->> 'max_discount_paise')::bigint; end if;
    if i ? 'min_order_paise' then c.min_order_paise := coalesce((i ->> 'min_order_paise')::bigint, 0); end if;
    if i ? 'budget_paise' then c.budget_paise := (i ->> 'budget_paise')::bigint; end if;
    if i ? 'per_user_limit' then c.per_user_limit := (i ->> 'per_user_limit')::int; end if;
    if i ? 'first_order_only' then c.first_order_only := (i ->> 'first_order_only')::boolean; end if;
    if i ? 'auto_apply' then c.auto_apply := (i ->> 'auto_apply')::boolean; end if;
    if i ? 'category_ids' then
      c.category_ids := coalesce((select array_agg(distinct x::uuid) from jsonb_array_elements_text(i -> 'category_ids') x), '{}');
    end if;
    if i ? 'product_ids' then
      c.product_ids := coalesce((select array_agg(distinct x::uuid) from jsonb_array_elements_text(i -> 'product_ids') x), '{}');
    end if;
    v_from := case when i ? 'valid_from' then (i ->> 'valid_from')::timestamptz when p_id is null then now() else lower(c.valid) end;
    v_to   := case when i ? 'valid_to' then (i ->> 'valid_to')::timestamptz else upper(c.valid) end;
  exception when data_exception or cannot_coerce then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'a value has the wrong type';
  end;

  if c.code is null then raise exception 'invalid_input' using errcode = 'P0001', detail = 'code'; end if;
  if c.kind is null or c.kind not in ('percent', 'flat') then raise exception 'invalid_input' using errcode = 'P0001', detail = 'kind'; end if;
  if c.kind = 'percent' and not (i ? 'value_paise') then c.value_paise := null; end if;
  if c.kind = 'flat' and not (i ? 'value_bps') then c.value_bps := null; end if;
  if c.kind = 'percent' then
    if c.value_bps is null or c.value_bps not between 1 and 10000 or c.value_paise is not null then raise exception 'invalid_input' using errcode = 'P0001', detail = 'value'; end if;
  else
    if c.value_paise is null or c.value_paise <= 0 or c.value_bps is not null then raise exception 'invalid_input' using errcode = 'P0001', detail = 'value'; end if;
    if c.max_discount_paise is not null and i ? 'max_discount_paise' then raise exception 'invalid_input' using errcode = 'P0001', detail = 'max_discount (flat has none)'; end if;
    c.max_discount_paise := null;
  end if;
  if c.max_discount_paise is not null and c.max_discount_paise <= 0 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'max_discount'; end if;
  if c.min_order_paise < 0 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'min_order'; end if;
  if c.budget_paise is not null and c.budget_paise <= 0 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'budget'; end if;
  if c.per_user_limit is not null and c.per_user_limit not between 1 and 1000 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'per_user_limit'; end if;
  if v_from is null or (v_to is not null and v_to <= v_from) then raise exception 'invalid_input' using errcode = 'P0001', detail = 'valid'; end if;
  if cardinality(c.category_ids) > 50 or cardinality(c.product_ids) > 50 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'scope (at most 50 each)'; end if;
  -- the shop's own products only, and active categories: said at save time so the form can point at the field
  if exists (select 1 from unnest(c.product_ids) x where not exists (select 1 from catalog.product p where p.id = x and p.seller_id = v_seller)) then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'product';
  end if;
  if exists (select 1 from unnest(c.category_ids) x where not exists (select 1 from catalog.category k where k.id = x and k.active)) then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'category';
  end if;
  c.valid := tstzrange(v_from, v_to, '[)');
  c.seller_share_bps := 10000;       -- the shop pays all of it
  c.funded_by := 'seller';
  c.updated_at := now();

  begin
    if p_id is null then
      insert into pricing.coupon (id, code, title, kind, value_bps, value_paise, max_discount_paise, min_order_paise, funded_by, seller_share_bps, seller_id, category_ids,
                                  product_ids, budget_paise, used_paise, per_user_limit, valid, status, auto_apply, first_order_only, created_via, created_by,
                                  created_at, updated_at, version)
      values (c.id, c.code, c.title, c.kind, c.value_bps, c.value_paise, c.max_discount_paise, c.min_order_paise, c.funded_by, c.seller_share_bps, c.seller_id,
              c.category_ids, c.product_ids, c.budget_paise, 0, c.per_user_limit, c.valid, 'draft', c.auto_apply, c.first_order_only, 'seller', v_uid, now(), now(), 0);
      perform pricing.seller_coupon_audit(v_uid, 'coupon.create', c.id, null, null, jsonb_build_object('code', c.code, 'kind', c.kind, 'seller_id', v_seller));
    else
      update pricing.coupon set code = c.code, title = c.title, kind = c.kind, value_bps = c.value_bps, value_paise = c.value_paise,
             max_discount_paise = c.max_discount_paise, min_order_paise = c.min_order_paise, category_ids = c.category_ids, product_ids = c.product_ids,
             budget_paise = c.budget_paise, per_user_limit = c.per_user_limit, valid = c.valid, auto_apply = c.auto_apply, first_order_only = c.first_order_only,
             updated_at = now(), version = o.version + 1
       where id = p_id;
      perform pricing.seller_coupon_audit(v_uid, 'coupon.update', p_id, null, jsonb_build_object('version', o.version), jsonb_build_object('version', o.version + 1, 'code', c.code));
    end if;
  exception
    when unique_violation then raise exception 'code_taken' using errcode = 'P0001';
    when check_violation then raise exception 'invalid_input' using errcode = 'P0001', detail = 'a value is outside its allowed range';
  end;
  return pricing.seller_coupon_json((select x from pricing.coupon x where x.id = coalesce(p_id, c.id)), v_uid);
end $$;

-- ===== seller: submit (draft -> waits for staff, or live when the self-serve row exists) =====
create function api.seller_coupon_submit(p_seller_id uuid, p_id uuid, p_expected_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_seller  uuid := pricing.seller_coupon_shop(p_seller_id);
  c         pricing.coupon%rowtype;
  v_missing text[];
  v_limits  text[];
  v_live    boolean;
begin
  select * into c from pricing.coupon where id = p_id and seller_id = v_seller and created_via = 'seller' for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.version <> p_expected_version then raise exception 'version_conflict' using errcode = 'P0001'; end if;
  if c.status <> 'draft' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'only a draft can be submitted'; end if;
  v_missing := pricing.coupon_missing(c);
  if cardinality(v_missing) > 0 then raise exception 'not_complete' using errcode = 'P0001', detail = array_to_string(v_missing, ','); end if;
  v_limits := pricing.seller_coupon_limits(c);
  if cardinality(v_limits) > 0 then raise exception 'over_limit' using errcode = 'P0001', detail = array_to_string(v_limits, ','); end if;
  v_live := pricing.coupon_cfg_true('coupons.seller_self_serve');
  update pricing.coupon set status = case when v_live then 'active' else 'pending_approval' end, requested_by = v_uid, approved_by = null,
         updated_at = now(), version = c.version + 1
   where id = p_id;
  perform pricing.seller_coupon_audit(v_uid, case when v_live then 'coupon.activate' else 'coupon.request_approval' end, p_id, null,
                                      jsonb_build_object('status', 'draft'), jsonb_build_object('status', case when v_live then 'active' else 'pending_approval' end));
  return pricing.seller_coupon_json((select x from pricing.coupon x where x.id = p_id), v_uid);
end $$;

-- ===== seller: pause / resume / end / withdraw =====
create function pricing.seller_coupon_move(p_seller_id uuid, p_id uuid, p_expected_version int, p_from text[], p_to text, p_action text, p_reason text, p_end boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_seller uuid := pricing.seller_coupon_shop(p_seller_id);
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  c        pricing.coupon%rowtype;
begin
  if v_reason is not null and char_length(v_reason) > 500 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'reason'; end if;
  select * into c from pricing.coupon where id = p_id and seller_id = v_seller and created_via = 'seller' for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.version <> p_expected_version then raise exception 'version_conflict' using errcode = 'P0001'; end if;
  if not (c.status = any (p_from)) then raise exception 'invalid_state' using errcode = 'P0001', detail = 'coupon is ' || c.status; end if;
  if p_action = 'coupon.resume' then
    if c.held_by_staff then raise exception 'held_by_staff' using errcode = 'P0001'; end if;
    if (not upper_inf(c.valid)) and upper(c.valid) <= now() then raise exception 'not_complete' using errcode = 'P0001', detail = 'valid_to_past'; end if;
    if cardinality(pricing.seller_coupon_limits(c)) > 0 then raise exception 'over_limit' using errcode = 'P0001', detail = array_to_string(pricing.seller_coupon_limits(c), ','); end if;
  end if;
  update pricing.coupon set status = p_to, updated_at = now(), version = c.version + 1, held_by_staff = false,
         requested_by = case when p_action = 'coupon.withdraw' then null else requested_by end,
         valid = case when p_end and lower(valid) < now() and (upper_inf(valid) or upper(valid) > now()) then tstzrange(lower(valid), now(), '[)') else valid end
   where id = p_id;
  perform pricing.seller_coupon_audit(v_uid, p_action, p_id, v_reason, jsonb_build_object('status', c.status), jsonb_build_object('status', p_to));
  return pricing.seller_coupon_json((select x from pricing.coupon x where x.id = p_id), v_uid);
end $$;
revoke all on function pricing.seller_coupon_move(uuid, uuid, int, text[], text, text, text, boolean) from public, anon, authenticated, service_role;

create function api.seller_coupon_pause(p_seller_id uuid, p_id uuid, p_expected_version int, p_reason text default null) returns jsonb
language sql security definer set search_path = '' as $$
  select pricing.seller_coupon_move(p_seller_id, p_id, p_expected_version, array['active'], 'paused', 'coupon.pause', p_reason) $$;
create function api.seller_coupon_resume(p_seller_id uuid, p_id uuid, p_expected_version int) returns jsonb
language sql security definer set search_path = '' as $$
  select pricing.seller_coupon_move(p_seller_id, p_id, p_expected_version, array['paused'], 'active', 'coupon.resume', null) $$;
create function api.seller_coupon_end(p_seller_id uuid, p_id uuid, p_expected_version int, p_reason text default null) returns jsonb
language sql security definer set search_path = '' as $$
  select pricing.seller_coupon_move(p_seller_id, p_id, p_expected_version, array['active', 'paused'], 'expired', 'coupon.end', p_reason, true) $$;
create function api.seller_coupon_withdraw(p_seller_id uuid, p_id uuid, p_expected_version int) returns jsonb
language sql security definer set search_path = '' as $$
  select pricing.seller_coupon_move(p_seller_id, p_id, p_expected_version, array['pending_approval'], 'draft', 'coupon.withdraw', null) $$;

-- ===== seller: duplicate (the only way to raise a budget or extend a date) and delete a draft =====
create function api.seller_coupon_duplicate(p_seller_id uuid, p_id uuid, p_new_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_seller uuid := pricing.seller_coupon_shop(p_seller_id);
  c        pricing.coupon%rowtype;
  v_code   text := upper(btrim(coalesce(p_new_code, '')));
  v_id     uuid := gen_random_uuid();
begin
  if v_code !~ '^[A-Z0-9]{4,20}$' then raise exception 'invalid_code' using errcode = 'P0001'; end if;
  select * into c from pricing.coupon where id = p_id and seller_id = v_seller and created_via = 'seller';
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  perform 1 from parties.seller where id = v_seller for update;
  if (select count(*) from pricing.coupon x where x.seller_id = v_seller and x.created_via = 'seller' and x.status in ('draft', 'pending_approval', 'active', 'paused'))
       >= coalesce(pricing.coupon_cfg_num('coupons.seller_max_open'), 50) then
    raise exception 'too_many_coupons' using errcode = 'P0001';
  end if;
  begin
    insert into pricing.coupon (id, code, title, kind, value_bps, value_paise, max_discount_paise, min_order_paise, funded_by, seller_share_bps, seller_id, category_ids,
                                product_ids, budget_paise, used_paise, per_user_limit, valid, status, auto_apply, first_order_only, created_via, created_by, version)
    values (v_id, v_code, c.title, c.kind, c.value_bps, c.value_paise, c.max_discount_paise, c.min_order_paise, 'seller', 10000, v_seller, c.category_ids, c.product_ids,
            c.budget_paise, 0, c.per_user_limit, tstzrange(now(), null, '[)'), 'draft', c.auto_apply, c.first_order_only, 'seller', v_uid, 0);
  exception when unique_violation then raise exception 'code_taken' using errcode = 'P0001';
  end;
  perform pricing.seller_coupon_audit(v_uid, 'coupon.duplicate', v_id, null, jsonb_build_object('from', p_id), jsonb_build_object('code', v_code));
  return pricing.seller_coupon_json((select x from pricing.coupon x where x.id = v_id), v_uid);
end $$;

create function api.seller_coupon_delete_draft(p_seller_id uuid, p_id uuid, p_expected_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_seller uuid := pricing.seller_coupon_shop(p_seller_id);
  c        pricing.coupon%rowtype;
begin
  select * into c from pricing.coupon where id = p_id and seller_id = v_seller and created_via = 'seller' for update;
  if not found then return jsonb_build_object('deleted', false); end if;   -- already gone: idempotent
  if c.version <> p_expected_version then raise exception 'version_conflict' using errcode = 'P0001'; end if;
  if c.status <> 'draft' or exists (select 1 from pricing.coupon_redemption r where r.coupon_id = p_id) then raise exception 'invalid_state' using errcode = 'P0001', detail = 'only a draft that was never used'; end if;
  delete from pricing.coupon where id = p_id;
  perform pricing.seller_coupon_audit(v_uid, 'coupon.delete_draft', p_id, null, jsonb_build_object('code', c.code), null);
  return jsonb_build_object('deleted', true);
end $$;

-- ===== seller: redemptions of one's own coupon (order number, amount, state; no customer) =====
create function api.seller_coupon_redemptions(p_seller_id uuid, p_id uuid, p_limit int default 25, p_after bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_seller uuid := pricing.seller_coupon_shop(p_seller_id);
  v_limit  int := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_rows   jsonb;
  v_more   boolean;
begin
  if not exists (select 1 from pricing.coupon where id = p_id and seller_id = v_seller and created_via = 'seller') then raise exception 'not_found' using errcode = 'P0001'; end if;
  with page as (
    select r.id, r.status, r.discount_paise, r.created_at, o.order_no
      from pricing.coupon_redemption r left join oms."order" o on o.id = r.order_id
     where r.coupon_id = p_id and (p_after is null or r.id < p_after)
     order by r.id desc limit v_limit + 1)
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'status', x.status, 'discount_paise', x.discount_paise, 'at', x.created_at, 'order_no', x.order_no)
                            order by x.id desc) filter (where x.rn <= v_limit), '[]'::jsonb), coalesce(bool_or(x.rn > v_limit), false)
    into v_rows, v_more from (select p.*, row_number() over (order by p.id desc) rn from page p) x;
  return jsonb_build_object('items', v_rows, 'has_more', v_more);
end $$;

-- ===== the one pricing rule: automatic coupons only of no shop or of a shop in the cart =====
create or replace function pricing.coupon_quote(p_user uuid, p_code text, p_lines jsonb, p_at timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_code  text := nullif(upper(btrim(coalesce(p_code, ''))), '');
  c       pricing.coupon;
  e       jsonb;
  best    jsonb;
  v_bestc text;
  v_sellers uuid[];
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 or p_user is null then
    return jsonb_build_object('applied', false, 'code', v_code, 'auto', false, 'reason', case when v_code is not null and p_user is null then 'sign_in' end);
  end if;
  if platform.flag_on('coupons.disabled') then
    return jsonb_build_object('applied', false, 'code', v_code, 'auto', false, 'reason', case when v_code is not null then 'coupons_off' end);
  end if;

  if v_code is not null then
    select * into c from pricing.coupon x where x.code = v_code;
    if not found then
      return jsonb_build_object('applied', false, 'code', v_code, 'auto', false, 'reason', 'invalid');
    end if;
    e := pricing.coupon_eval(p_user, c, p_lines, p_at);
    if (e ->> 'ok')::boolean then
      return e || jsonb_build_object('applied', true, 'auto', false);
    end if;
    return jsonb_build_object('applied', false, 'code', v_code, 'auto', false, 'reason', e ->> 'reason', 'min_order_paise', e -> 'min_order_paise');
  end if;

  -- no code: the best automatic coupon (at most 50 candidates, never more work than that per cart); a shop's own coupon only counts when that shop is in the cart
  select coalesce(array_agg(distinct (l ->> 'seller_id')::uuid), '{}') into v_sellers from jsonb_array_elements(p_lines) l;
  for c in
    select x.* from pricing.coupon x
     where x.auto_apply and x.status = 'active' and x.valid @> p_at and (x.budget_paise is null or x.used_paise < x.budget_paise)
       and (x.seller_id is null or x.seller_id = any (v_sellers))
     order by x.id limit 50
  loop
    e := pricing.coupon_eval(p_user, c, p_lines, p_at);
    if (e ->> 'ok')::boolean
       and (best is null or (e ->> 'discount_paise')::bigint > (best ->> 'discount_paise')::bigint
            or ((e ->> 'discount_paise')::bigint = (best ->> 'discount_paise')::bigint and c.code < v_bestc)) then
      best := e; v_bestc := c.code;
    end if;
  end loop;
  if best is null then
    return jsonb_build_object('applied', false, 'code', null, 'auto', false, 'reason', null);
  end if;
  return best || jsonb_build_object('applied', true, 'auto', true);
end $$;

-- ===== grants: authenticated only =====
revoke all on function api.seller_coupon_list(uuid, text, int, timestamptz, uuid), api.seller_coupon_get(uuid, uuid), api.seller_coupon_save(uuid, uuid, int, jsonb),
  api.seller_coupon_submit(uuid, uuid, int), api.seller_coupon_pause(uuid, uuid, int, text), api.seller_coupon_resume(uuid, uuid, int), api.seller_coupon_end(uuid, uuid, int, text),
  api.seller_coupon_withdraw(uuid, uuid, int), api.seller_coupon_duplicate(uuid, uuid, text), api.seller_coupon_delete_draft(uuid, uuid, int),
  api.seller_coupon_redemptions(uuid, uuid, int, bigint) from public, anon;
grant execute on function api.seller_coupon_list(uuid, text, int, timestamptz, uuid), api.seller_coupon_get(uuid, uuid), api.seller_coupon_save(uuid, uuid, int, jsonb),
  api.seller_coupon_submit(uuid, uuid, int), api.seller_coupon_pause(uuid, uuid, int, text), api.seller_coupon_resume(uuid, uuid, int), api.seller_coupon_end(uuid, uuid, int, text),
  api.seller_coupon_withdraw(uuid, uuid, int), api.seller_coupon_duplicate(uuid, uuid, text), api.seller_coupon_delete_draft(uuid, uuid, int),
  api.seller_coupon_redemptions(uuid, uuid, int, bigint) to authenticated;
