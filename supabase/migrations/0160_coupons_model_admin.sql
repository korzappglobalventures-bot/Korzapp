-- 0160_coupons_model_admin
-- Source: docs/03-PRD.md "Promotions" (coupons: Launch), "Pricing and offers", "Trust and safety" (coupon abuse); docs/05-system-design.md section 24;
-- docs/DBSCHEMA.md 8.5 / 8.6 (pricing.coupon, coupon_redemption), 29.1 C-160 (this entry). Depends on 0002 (config_value, audit_log), 0004 (api.has_permission,
-- AAL2), 0005 (roles), 0007 (catalog.category / product), 0008 (the two coupon tables), 0131 (pricing.cfg_int).
--
-- SLICE 1 OF 4 (plan: coupons and promotions, owner-approved 2026-12-16). WHAT THIS MAKES REAL: the coupon MODEL and the admin desk. Nothing here changes a
-- price: no function reads a coupon yet (cart, checkout and place_order get the pricing rule in 0161), so a coupon made here cannot be redeemed.
--
-- THE MODEL (0008 plus):
--   code, kind (percent | flat), value_bps | value_paise, max_discount_paise (the cap; REQUIRED for percent to activate), min_order_paise,
--   budget_paise (REQUIRED to activate: an uncapped coupon is an unbounded liability), per_user_limit (REQUIRED, no default), valid (REQUIRED finite to activate),
--   first_order_only, auto_apply, scope = seller_id AND category_ids AND product_ids (every list given must match; empty list = no limit),
--   seller_share_bps = who funds each rupee (0 = platform, 10000 = the seller, between = split; null until set, REQUIRED to activate).
-- WHO MAY CREATE WHAT. A coupon made by STAFF (created_via = 'staff') is 100% platform-funded: staff must never spend a seller's money without that
-- seller's consent. A seller funds a coupon only through the seller app (created_via = 'seller', slice 3). A split needs the seller's opt-in, which belongs to
-- the later first-sale programme / sale events; the column stays so that feature needs no migration. DB check coupon_staff_platform_funded.
-- ACTIVATION. A draft can be activated only when pricing.coupon_missing() is empty. Approval: when the platform's share of the budget is above the approved config
-- row coupons.approval_threshold_paise, OR that row does not exist (no row = every platform-funded coupon needs a second person), activation goes to
-- pending_approval and a different person with coupons.approve decides (not the creator, not the requester). Below the threshold one coupons.manage holder
-- activates. The threshold is [TBD, client] and is NOT seeded.
-- AFTER ACTIVATION money fields never change. An active or paused coupon can only be paused, resumed, ended, or duplicated into a new draft (to raise a budget or
-- extend a date, duplicate it: that goes through the same approval, so a small approved budget can never be raised around the checker).
-- Concurrency: every change takes the row lock and a version check (version_conflict). Every change writes one audit row.
-- Privacy: no staff or customer id is ever returned; redemptions show order numbers and amounts only.
--
-- RPCs (security definer, search_path '', AAL2 via has_permission; anon has no execute): api.coupon_list, coupon_get, coupon_save, coupon_activate,
--   coupon_approve, coupon_reject, coupon_pause, coupon_resume, coupon_end, coupon_duplicate, coupon_delete_draft, coupon_redemptions.
-- Permissions: NEW coupons.manage (super_admin, ops_admin) and coupons.approve (super_admin, finance_checker). Draft mapping, CLIENT-DECISIONS A 54. Not entry keys.
-- Error codes (P0001): not_authenticated, forbidden, invalid_input (detail names the field), invalid_code, code_taken, not_found, version_conflict,
--   invalid_state, not_complete (detail lists what is missing), approval_required, same_person.
set lock_timeout = '5s';

-- ===== permissions =====
insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-000000000005', 'coupons.manage'),
  ('00000000-0000-7000-9000-000000000006', 'coupons.manage'),
  ('00000000-0000-7000-9000-000000000005', 'coupons.approve'),
  ('00000000-0000-7000-9000-000000000009', 'coupons.approve')
on conflict do nothing;

-- ===== the table: new columns =====
-- (the table is empty on every environment: nothing ever wrote to it)
alter table pricing.coupon
  add column if not exists title             text check (title is null or char_length(title) between 1 and 80),
  add column if not exists auto_apply        boolean not null default false,
  add column if not exists first_order_only  boolean not null default false,
  add column if not exists seller_share_bps  int check (seller_share_bps between 0 and 10000),
  add column if not exists category_ids      uuid[] not null default '{}' check (cardinality(category_ids) <= 50),
  add column if not exists product_ids       uuid[] not null default '{}' check (cardinality(product_ids) <= 50),
  add column if not exists created_via       text not null default 'staff' check (created_via in ('staff', 'seller')),
  add column if not exists created_by        uuid,
  add column if not exists requested_by      uuid,
  add column if not exists approved_by       uuid,
  add column if not exists created_at        timestamptz not null default now(),
  add column if not exists updated_at        timestamptz not null default now(),
  add column if not exists version           int not null default 0;

-- nothing is defaulted on behalf of the client: these are filled in explicitly before activation
alter table pricing.coupon alter column per_user_limit drop not null;
alter table pricing.coupon alter column per_user_limit drop default;
alter table pricing.coupon alter column funded_by drop not null;

alter table pricing.coupon drop constraint if exists coupon_funded_by_check;
alter table pricing.coupon add constraint coupon_funded_by_check check (funded_by is null or funded_by in ('platform', 'seller', 'split'));
alter table pricing.coupon drop constraint if exists coupon_status_check;
alter table pricing.coupon add constraint coupon_status_check check (status in ('draft', 'pending_approval', 'active', 'paused', 'expired'));
alter table pricing.coupon alter column status set default 'draft';   -- a new coupon is never live by default

alter table pricing.coupon add constraint coupon_code_format check (code ~ '^[A-Z0-9]{4,20}$');
alter table pricing.coupon add constraint coupon_share_needs_seller check (seller_share_bps is null or seller_share_bps = 0 or seller_id is not null);
alter table pricing.coupon add constraint coupon_staff_platform_funded check (created_via <> 'staff' or coalesce(seller_share_bps, 0) = 0);
alter table pricing.coupon add constraint coupon_funded_by_matches_share check
  (seller_share_bps is null or funded_by = case when seller_share_bps = 0 then 'platform' when seller_share_bps = 10000 then 'seller' else 'split' end);
alter table pricing.coupon add constraint coupon_live_is_complete check
  (status not in ('active', 'pending_approval', 'paused')
   or (budget_paise is not null and per_user_limit is not null and seller_share_bps is not null and not upper_inf(valid)
       and (kind <> 'percent' or max_discount_paise is not null)));
create index if not exists coupon_created_idx on pricing.coupon (created_at desc, id desc);

-- one place for "what is still missing", used by activation and by the desk (so the desk never guesses)
create function pricing.coupon_missing(c pricing.coupon) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare
  v text[] := '{}';
begin
  if c.budget_paise is null then v := array_append(v, 'budget'); end if;
  if c.per_user_limit is null then v := array_append(v, 'per_user_limit'); end if;
  if c.seller_share_bps is null then v := array_append(v, 'funding'); end if;
  if c.kind = 'percent' and c.max_discount_paise is null then v := array_append(v, 'max_discount'); end if;
  if upper_inf(c.valid) then v := array_append(v, 'valid_to');
  elsif upper(c.valid) <= now() then v := array_append(v, 'valid_to_past'); end if;
  if c.kind = 'flat' and c.budget_paise is not null and c.value_paise > c.budget_paise then v := array_append(v, 'budget_below_value'); end if;
  if c.seller_id is not null and not exists (select 1 from parties.seller s where s.id = c.seller_id and s.status = 'approved') then v := array_append(v, 'seller_invalid'); end if;
  if exists (select 1 from unnest(c.category_ids) x where not exists (select 1 from catalog.category k where k.id = x and k.active)) then v := array_append(v, 'category_invalid'); end if;
  if exists (select 1 from unnest(c.product_ids) x where not exists (select 1 from catalog.product p where p.id = x and (c.seller_id is null or p.seller_id = c.seller_id)))
    then v := array_append(v, 'product_invalid'); end if;
  return v;
end $$;
revoke all on function pricing.coupon_missing(pricing.coupon) from public, anon, authenticated, service_role;

-- does the platform's share of this coupon's budget need a second person? (no config row = yes)
create function pricing.coupon_needs_approval(c pricing.coupon) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_thr   bigint;
  v_plat  bigint;
begin
  v_plat := c.budget_paise - ((c.budget_paise * coalesce(c.seller_share_bps, 0)) / 10000);   -- the seller's part rounds down, the platform's up (never under-count the platform)
  if v_plat <= 0 then return false; end if;
  select (x.value #>> '{}')::bigint into v_thr from platform.config_value x
   where x.key = 'coupons.approval_threshold_paise' and x.scope = 'global' and x.approved_by is not null and x.valid @> now()
     and jsonb_typeof(x.value) = 'number' and (x.value #>> '{}') ~ '^[0-9]{1,15}$'
   order by lower(x.valid) desc, x.id desc limit 1;
  return v_thr is null or v_plat > v_thr;
end $$;
revoke all on function pricing.coupon_needs_approval(pricing.coupon) from public, anon, authenticated, service_role;

-- the one JSON shape of a coupon for the desk (no staff id, no customer id)
create function pricing.coupon_json(c pricing.coupon, p_uid uuid) returns jsonb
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
    'seller_share_bps', c.seller_share_bps, 'funded_by', c.funded_by, 'seller_id', c.seller_id,
    'category_ids', to_jsonb(c.category_ids), 'product_ids', to_jsonb(c.product_ids),
    'valid_from', lower(c.valid), 'valid_to', upper(c.valid), 'status', c.status, 'state', v_state, 'created_via', c.created_via,
    'missing', to_jsonb(pricing.coupon_missing(c)),
    'needs_approval', case when c.budget_paise is null then null else pricing.coupon_needs_approval(c) end,
    'created_by_me', c.created_by = p_uid, 'requested_by_me', c.requested_by = p_uid,
    'created_at', c.created_at, 'updated_at', c.updated_at, 'version', c.version, 'redemptions', v_red);
end $$;
revoke all on function pricing.coupon_json(pricing.coupon, uuid) from public, anon, authenticated, service_role;

create function pricing.coupon_audit(p_uid uuid, p_action text, p_id uuid, p_reason text, p_before jsonb, p_after jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, before, after, request_id)
  values (p_uid, 'staff', p_action, 'coupon', p_id::text, p_reason, p_before, p_after, nullif(current_setting('app.request_id', true), ''))
$$;
revoke all on function pricing.coupon_audit(uuid, text, uuid, text, jsonb, jsonb) from public, anon, authenticated, service_role;

-- shared gate: who is calling
create function pricing.coupon_actor(p_approver boolean default false) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission(case when p_approver then 'coupons.approve' else 'coupons.manage' end)) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  return v_uid;
end $$;
revoke all on function pricing.coupon_actor(boolean) from public, anon, authenticated, service_role;

-- ===== api.coupon_list =====
create function api.coupon_list(p_state text default 'all', p_search text default null, p_limit int default 25,
                                p_after_at timestamptz default null, p_after_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid;
  v_limit int := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_q     text := nullif(btrim(coalesce(p_search, '')), '');
  v_rows  jsonb;
  v_more  boolean;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not ((select api.has_permission('coupons.manage')) or (select api.has_permission('coupons.approve'))) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  v_uid := (select auth.uid());
  if p_state is null or p_state not in ('all', 'draft', 'pending_approval', 'active', 'paused', 'expired') then raise exception 'invalid_input' using errcode = 'P0001', detail = 'state'; end if;
  if v_q is not null and char_length(v_q) > 40 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'search'; end if;
  if (p_after_at is null) <> (p_after_id is null) then raise exception 'invalid_input' using errcode = 'P0001', detail = 'cursor'; end if;
  with page as (
    select c as cr, c.created_at, c.id from pricing.coupon c
     where (p_state = 'all' or c.status = p_state
            or (p_state = 'expired' and c.status = 'active' and not upper_inf(c.valid) and upper(c.valid) <= now()))
       and (p_state <> 'active' or upper_inf(c.valid) or upper(c.valid) > now())
       and (v_q is null or c.code like upper(replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_')) || '%'
            or lower(c.title) like lower(replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_')) || '%')
       and (p_after_at is null or (c.created_at, c.id) < (p_after_at, p_after_id))
     order by c.created_at desc, c.id desc
     limit v_limit + 1),
  numbered as (select p.cr, p.created_at, p.id, row_number() over (order by p.created_at desc, p.id desc) rn from page p)
  select coalesce(jsonb_agg(pricing.coupon_json(n.cr, v_uid) order by n.created_at desc, n.id desc) filter (where n.rn <= v_limit), '[]'::jsonb),
         coalesce(bool_or(n.rn > v_limit), false)
    into v_rows, v_more from numbered n;
  return jsonb_build_object('items', v_rows, 'has_more', v_more,
    'counts', (select jsonb_build_object('draft', count(*) filter (where status = 'draft'), 'pending_approval', count(*) filter (where status = 'pending_approval'),
                                         'active', count(*) filter (where status = 'active'), 'paused', count(*) filter (where status = 'paused'),
                                         'expired', count(*) filter (where status = 'expired')) from pricing.coupon));
end $$;

-- ===== api.coupon_get =====
create function api.coupon_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c pricing.coupon%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not ((select api.has_permission('coupons.manage')) or (select api.has_permission('coupons.approve'))) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  select * into c from pricing.coupon where id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  return pricing.coupon_json(c, (select auth.uid()))
    || jsonb_build_object('history', (select coalesce(jsonb_agg(jsonb_build_object('at', a.at, 'action', a.action, 'reason', a.reason, 'by_me', a.actor_id = (select auth.uid()))
                                                                order by a.id desc), '[]'::jsonb)
                                        from (select * from audit.audit_log where target_type = 'coupon' and target_id = p_id::text order by id desc limit 30) a));
end $$;

-- ===== api.coupon_save =====
-- p_id null = create, otherwise update a DRAFT. p_expected_version is required on update. Missing keys keep the stored value on update; on create they stay null.
-- Keys: code, title, kind, value_bps, value_paise, max_discount_paise, min_order_paise, budget_paise, per_user_limit, first_order_only, auto_apply,
--       seller_id, category_ids, product_ids, valid_from, valid_to. Money is integer paise; dates carry an offset (the desk sends IST).
create function api.coupon_save(p_id uuid, p_expected_version int, p_input jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := pricing.coupon_actor(false);
  c      pricing.coupon%rowtype;
  o      pricing.coupon%rowtype;
  i      jsonb := p_input;
  v_from timestamptz;
  v_to   timestamptz;
  v_code text;
  k      text;
begin
  if i is null or jsonb_typeof(i) <> 'object' then raise exception 'invalid_input' using errcode = 'P0001', detail = 'input'; end if;
  for k in select jsonb_object_keys(i) loop
    if k not in ('code', 'title', 'kind', 'value_bps', 'value_paise', 'max_discount_paise', 'min_order_paise', 'budget_paise', 'per_user_limit', 'first_order_only',
                 'auto_apply', 'seller_id', 'category_ids', 'product_ids', 'valid_from', 'valid_to') then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'unknown field ' || left(k, 30);
    end if;
  end loop;

  if p_id is null then
    c.id := gen_random_uuid(); c.status := 'draft'; c.created_via := 'staff'; c.created_by := v_uid; c.version := 0; c.min_order_paise := 0;
    c.category_ids := '{}'; c.product_ids := '{}'; c.auto_apply := false; c.first_order_only := false; c.used_paise := 0;
  else
    select * into o from pricing.coupon where id = p_id for update;
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
    if o.created_via <> 'staff' then raise exception 'forbidden' using errcode = 'P0001'; end if;   -- a seller's own coupon is the seller's to edit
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
    if i ? 'seller_id' then c.seller_id := nullif(i ->> 'seller_id', '')::uuid; end if;
    if i ? 'category_ids' then
      c.category_ids := coalesce((select array_agg(distinct x::uuid) from jsonb_array_elements_text(i -> 'category_ids') x), '{}');
    end if;
    if i ? 'product_ids' then
      c.product_ids := coalesce((select array_agg(distinct x::uuid) from jsonb_array_elements_text(i -> 'product_ids') x), '{}');
    end if;
    v_from := case when i ? 'valid_from' then (i ->> 'valid_from')::timestamptz else lower(c.valid) end;
    v_to   := case when i ? 'valid_to' then (i ->> 'valid_to')::timestamptz else upper(c.valid) end;
  exception when data_exception or cannot_coerce then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'a value has the wrong type';
  end;

  -- shape checks with the field named, so the desk can show the message at the right place
  if c.code is null then raise exception 'invalid_input' using errcode = 'P0001', detail = 'code'; end if;
  if c.kind is null or c.kind not in ('percent', 'flat') then raise exception 'invalid_input' using errcode = 'P0001', detail = 'kind'; end if;
  -- changing the kind clears the other kind's value unless the caller sent it (so a flat coupon can become a percent one in one save)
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
  c.valid := tstzrange(v_from, v_to, '[)');
  c.seller_share_bps := 0;          -- staff coupons are 100% platform-funded (see the header)
  c.funded_by := 'platform';
  c.updated_at := now();

  begin
    if p_id is null then
      insert into pricing.coupon (id, code, title, kind, value_bps, value_paise, max_discount_paise, min_order_paise, funded_by, seller_share_bps, seller_id, category_ids,
                                  product_ids, budget_paise, used_paise, per_user_limit, valid, status, auto_apply, first_order_only, created_via, created_by,
                                  created_at, updated_at, version)
      values (c.id, c.code, c.title, c.kind, c.value_bps, c.value_paise, c.max_discount_paise, c.min_order_paise, c.funded_by, c.seller_share_bps, c.seller_id,
              c.category_ids, c.product_ids, c.budget_paise, 0, c.per_user_limit, c.valid, 'draft', c.auto_apply, c.first_order_only, 'staff', v_uid, now(), now(), 0);
      perform pricing.coupon_audit(v_uid, 'coupon.create', c.id, null, null, jsonb_build_object('code', c.code, 'kind', c.kind));
    else
      update pricing.coupon set code = c.code, title = c.title, kind = c.kind, value_bps = c.value_bps, value_paise = c.value_paise,
             max_discount_paise = c.max_discount_paise, min_order_paise = c.min_order_paise, funded_by = c.funded_by, seller_share_bps = c.seller_share_bps,
             seller_id = c.seller_id, category_ids = c.category_ids, product_ids = c.product_ids, budget_paise = c.budget_paise, per_user_limit = c.per_user_limit,
             valid = c.valid, auto_apply = c.auto_apply, first_order_only = c.first_order_only, updated_at = now(), version = o.version + 1
       where id = p_id;
      perform pricing.coupon_audit(v_uid, 'coupon.update', p_id, null, jsonb_build_object('version', o.version), jsonb_build_object('version', o.version + 1, 'code', c.code));
    end if;
  exception
    when unique_violation then raise exception 'code_taken' using errcode = 'P0001';
    when check_violation then raise exception 'invalid_input' using errcode = 'P0001', detail = 'a value is outside its allowed range';
  end;
  return pricing.coupon_json((select x from pricing.coupon x where x.id = coalesce(p_id, c.id)), v_uid);
end $$;

-- ===== api.coupon_activate =====
-- Draft -> active (below the threshold, one person) or pending_approval (a second person decides).
create function api.coupon_activate(p_id uuid, p_expected_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := pricing.coupon_actor(false);
  c         pricing.coupon%rowtype;
  v_missing text[];
  v_need    boolean;
begin
  select * into c from pricing.coupon where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.created_via <> 'staff' then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if c.version <> p_expected_version then raise exception 'version_conflict' using errcode = 'P0001'; end if;
  if c.status <> 'draft' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'only a draft can be activated'; end if;
  v_missing := pricing.coupon_missing(c);
  if cardinality(v_missing) > 0 then raise exception 'not_complete' using errcode = 'P0001', detail = array_to_string(v_missing, ','); end if;
  v_need := pricing.coupon_needs_approval(c);
  update pricing.coupon set status = case when v_need then 'pending_approval' else 'active' end, requested_by = v_uid, updated_at = now(), version = c.version + 1,
         approved_by = case when v_need then null else v_uid end
   where id = p_id;
  perform pricing.coupon_audit(v_uid, case when v_need then 'coupon.request_approval' else 'coupon.activate' end, p_id, null,
                               jsonb_build_object('status', 'draft'), jsonb_build_object('status', case when v_need then 'pending_approval' else 'active' end));
  return pricing.coupon_json((select x from pricing.coupon x where x.id = p_id), v_uid);
end $$;

-- ===== api.coupon_approve / reject =====
create function api.coupon_approve(p_id uuid, p_expected_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := pricing.coupon_actor(true);
  c     pricing.coupon%rowtype;
begin
  select * into c from pricing.coupon where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.version <> p_expected_version then raise exception 'version_conflict' using errcode = 'P0001'; end if;
  if c.status <> 'pending_approval' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'nothing to approve'; end if;
  if v_uid = c.created_by or v_uid = c.requested_by then raise exception 'same_person' using errcode = 'P0001'; end if;
  if upper(c.valid) <= now() then raise exception 'not_complete' using errcode = 'P0001', detail = 'valid_to_past'; end if;   -- it lapsed while waiting
  update pricing.coupon set status = 'active', approved_by = v_uid, updated_at = now(), version = c.version + 1 where id = p_id;
  perform pricing.coupon_audit(v_uid, 'coupon.approve', p_id, null, jsonb_build_object('status', 'pending_approval'), jsonb_build_object('status', 'active'));
  return pricing.coupon_json((select x from pricing.coupon x where x.id = p_id), v_uid);
end $$;

create function api.coupon_reject(p_id uuid, p_expected_version int, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := pricing.coupon_actor(true);
  v_reason text := btrim(coalesce(p_reason, ''));
  c        pricing.coupon%rowtype;
begin
  if char_length(v_reason) not between 1 and 500 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'reason'; end if;
  select * into c from pricing.coupon where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.version <> p_expected_version then raise exception 'version_conflict' using errcode = 'P0001'; end if;
  if c.status <> 'pending_approval' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'nothing to reject'; end if;
  if v_uid = c.created_by or v_uid = c.requested_by then raise exception 'same_person' using errcode = 'P0001'; end if;
  update pricing.coupon set status = 'draft', requested_by = null, updated_at = now(), version = c.version + 1 where id = p_id;
  perform pricing.coupon_audit(v_uid, 'coupon.reject', p_id, v_reason, jsonb_build_object('status', 'pending_approval'), jsonb_build_object('status', 'draft'));
  return pricing.coupon_json((select x from pricing.coupon x where x.id = p_id), v_uid);
end $$;

-- ===== pause / resume / end (one reason, idempotent in effect, version checked) =====
create function pricing.coupon_move(p_id uuid, p_expected_version int, p_from text[], p_to text, p_action text, p_reason text, p_end boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := pricing.coupon_actor(false);
  v_reason text := btrim(coalesce(p_reason, ''));
  c        pricing.coupon%rowtype;
begin
  if char_length(v_reason) not between 1 and 500 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'reason'; end if;
  select * into c from pricing.coupon where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.created_via <> 'staff' then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if c.version <> p_expected_version then raise exception 'version_conflict' using errcode = 'P0001'; end if;
  if not (c.status = any (p_from)) then raise exception 'invalid_state' using errcode = 'P0001', detail = 'coupon is ' || c.status; end if;
  if p_to = 'active' and (not upper_inf(c.valid)) and upper(c.valid) <= now() then raise exception 'not_complete' using errcode = 'P0001', detail = 'valid_to_past'; end if;   -- a lapsed coupon is not resumed
  update pricing.coupon set status = p_to, updated_at = now(), version = c.version + 1,
         valid = case when p_end and lower(valid) <= now() and (upper_inf(valid) or upper(valid) > now()) then tstzrange(lower(valid), now(), '[)') else valid end
   where id = p_id;
  perform pricing.coupon_audit(v_uid, p_action, p_id, v_reason, jsonb_build_object('status', c.status), jsonb_build_object('status', p_to));
  return pricing.coupon_json((select x from pricing.coupon x where x.id = p_id), v_uid);
end $$;
revoke all on function pricing.coupon_move(uuid, int, text[], text, text, text, boolean) from public, anon, authenticated, service_role;

create function api.coupon_pause(p_id uuid, p_expected_version int, p_reason text) returns jsonb
language sql security definer set search_path = '' as $$
  select pricing.coupon_move(p_id, p_expected_version, array['active'], 'paused', 'coupon.pause', p_reason) $$;
create function api.coupon_resume(p_id uuid, p_expected_version int, p_reason text) returns jsonb
language sql security definer set search_path = '' as $$
  select pricing.coupon_move(p_id, p_expected_version, array['paused'], 'active', 'coupon.resume', p_reason) $$;
-- end: stops it for good (a redemption already held is untouched); the date is cut to now when it was running
create function api.coupon_end(p_id uuid, p_expected_version int, p_reason text) returns jsonb
language sql security definer set search_path = '' as $$
  select pricing.coupon_move(p_id, p_expected_version, array['active', 'paused'], 'expired', 'coupon.end', p_reason, true) $$;

-- ===== duplicate (the only way to raise a budget or extend a date) =====
create function api.coupon_duplicate(p_id uuid, p_new_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := pricing.coupon_actor(false);
  c      pricing.coupon%rowtype;
  v_code text := upper(btrim(coalesce(p_new_code, '')));
  v_id   uuid := gen_random_uuid();
begin
  if v_code !~ '^[A-Z0-9]{4,20}$' then raise exception 'invalid_code' using errcode = 'P0001'; end if;
  select * into c from pricing.coupon where id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.created_via <> 'staff' then raise exception 'forbidden' using errcode = 'P0001'; end if;
  begin
    insert into pricing.coupon (id, code, title, kind, value_bps, value_paise, max_discount_paise, min_order_paise, funded_by, seller_share_bps, seller_id, category_ids,
                                product_ids, budget_paise, used_paise, per_user_limit, valid, status, auto_apply, first_order_only, created_via, created_by, version)
    values (v_id, v_code, c.title, c.kind, c.value_bps, c.value_paise, c.max_discount_paise, c.min_order_paise, 'platform', 0, c.seller_id, c.category_ids, c.product_ids,
            c.budget_paise, 0, c.per_user_limit, tstzrange(greatest(now(), lower(c.valid)), null, '[)'), 'draft', c.auto_apply, c.first_order_only, 'staff', v_uid, 0);
  exception when unique_violation then raise exception 'code_taken' using errcode = 'P0001';
  end;
  perform pricing.coupon_audit(v_uid, 'coupon.duplicate', v_id, null, jsonb_build_object('from', p_id), jsonb_build_object('code', v_code));
  return pricing.coupon_json((select x from pricing.coupon x where x.id = v_id), v_uid);
end $$;

-- ===== delete a draft that never went live =====
create function api.coupon_delete_draft(p_id uuid, p_expected_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := pricing.coupon_actor(false);
  c     pricing.coupon%rowtype;
begin
  select * into c from pricing.coupon where id = p_id for update;
  if not found then return jsonb_build_object('deleted', false); end if;   -- already gone: idempotent
  if c.created_via <> 'staff' then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if c.version <> p_expected_version then raise exception 'version_conflict' using errcode = 'P0001'; end if;
  if c.status <> 'draft' or exists (select 1 from pricing.coupon_redemption r where r.coupon_id = p_id) then raise exception 'invalid_state' using errcode = 'P0001', detail = 'only a draft that was never used'; end if;
  delete from pricing.coupon where id = p_id;
  perform pricing.coupon_audit(v_uid, 'coupon.delete_draft', p_id, null, jsonb_build_object('code', c.code), null);
  return jsonb_build_object('deleted', true);
end $$;

-- ===== api.coupon_redemptions: order number, amount and state only =====
create function api.coupon_redemptions(p_id uuid, p_limit int default 25, p_after bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_rows  jsonb;
  v_more  boolean;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not ((select api.has_permission('coupons.manage')) or (select api.has_permission('coupons.approve'))) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if not exists (select 1 from pricing.coupon where id = p_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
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

-- ===== grants: authenticated only; helpers have none =====
revoke all on function api.coupon_list(text, text, int, timestamptz, uuid), api.coupon_get(uuid), api.coupon_save(uuid, int, jsonb), api.coupon_activate(uuid, int),
  api.coupon_approve(uuid, int), api.coupon_reject(uuid, int, text), api.coupon_pause(uuid, int, text), api.coupon_resume(uuid, int, text), api.coupon_end(uuid, int, text),
  api.coupon_duplicate(uuid, text), api.coupon_delete_draft(uuid, int), api.coupon_redemptions(uuid, int, bigint) from public, anon;
grant execute on function api.coupon_list(text, text, int, timestamptz, uuid), api.coupon_get(uuid), api.coupon_save(uuid, int, jsonb), api.coupon_activate(uuid, int),
  api.coupon_approve(uuid, int), api.coupon_reject(uuid, int, text), api.coupon_pause(uuid, int, text), api.coupon_resume(uuid, int, text), api.coupon_end(uuid, int, text),
  api.coupon_duplicate(uuid, text), api.coupon_delete_draft(uuid, int), api.coupon_redemptions(uuid, int, bigint) to authenticated;
