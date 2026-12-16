-- 0131_fee_requests_bulk
-- Source: docs/03-PRD.md 6.2 (seller rate-change requests, bulk rate tools, min and max guardrails), docs/DBSCHEMA.md C-135 (this entry), C-134 (slice 1).
-- Depends on 0130 (pricing.commission_rate_for, fee_effect, fee_check_*, the proposal table, api.fees_*), 0070 / 0121 (notify.seller_notification kinds),
-- 0089 (parties.seller_ids_full).
--
-- SLICE 2 of the fee engine. What this migration does, and what it deliberately does not:
--   * ONE approve core, pricing.fee_apply_rate (check, close the open row, insert the approved row). api.fees_decide (slice 1 text), the bulk decision and the
--     seller-request decision all go through it, so there is one place where a rate row is ever written.
--   * Guardrails: config keys commission.min_bps and commission.max_bps, scope 'category:{uuid}' or 'global', NO seeded rows (no number is invented here). A
--     change is checked at proposal and again at approval against the product's category, then its ancestors (nearest wins), then global. Not retroactive:
--     a rate already outside a new guardrail stays until someone changes it. min above max raises guardrail_misconfigured instead of letting anything through.
--   * Seller rate requests: the SHOP OWNER asks for a LOWER product rate with a reason; one staff member with fees.approve decides. The seller is the maker,
--     the approver the checker; the approved row is a product-scope rate from the moment of approval. A request for the same or a higher rate on any SKU is
--     refused (not_a_decrease), because a seller never needs to ask to pay more and a rise needs the notice period.
--   * Bulk: staff pick a category (with its sub-categories), a seller or a brand; every live product in it gets a product-scope proposal in ONE batch that
--     one person approves or rejects for all of it (all or nothing). The preview classifies every product with the same checks as the real run. Cap per run:
--     config commission.bulk_max_rows (no row = 500, a technical default); over it the run is refused (bulk_too_large), never cut short.
--   * Notifications: commission_change (to every seller whose live listings a new rate can touch, set based, one per seller per change) and
--     commission_request_decided (to the requesting shop). In-app only; push waits on DLT and the provider.
-- NOT built: promotional end-dated rates, sheet upload, tag selection, seller-side increase requests, GST on commission, TCS, TDS (stay 0, [VERIFY - CA]).
-- The old pricing.commission_rate_request table (0008) was never used by any function; it is left in place and ignored (C-135).
-- Error codes (SQLSTATE P0001): the 0130 list plus rate_outside_guardrail, guardrail_misconfigured, not_a_decrease, request_pending, too_many_requests,
-- bulk_too_large, nothing_to_change, in_batch.
set lock_timeout = '5s';

-- ===== config reader for the integer keys of this slice =====
create function pricing.cfg_int(p_key text, p_scope text, p_at timestamptz) returns int
language sql stable security definer set search_path = '' as $$
  select (c.value #>> '{}')::int from platform.config_value c
   where c.key = p_key and c.scope = p_scope and c.approved_by is not null and c.valid @> p_at
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,5}$'
   order by lower(c.valid) desc, c.id desc limit 1
$$;
revoke all on function pricing.cfg_int(text, text, timestamptz) from public, anon, authenticated, service_role;

-- ===== guardrails =====
create function pricing.guardrail(p_category uuid, out min_bps int, out max_bps int)
language plpgsql stable security definer set search_path = '' as $$
declare v_cat uuid := p_category; v_i int;
begin
  for v_i in 1..7 loop
    exit when v_cat is null or (min_bps is not null and max_bps is not null);
    if min_bps is null then min_bps := pricing.cfg_int('commission.min_bps', 'category:' || v_cat::text, now()); end if;
    if max_bps is null then max_bps := pricing.cfg_int('commission.max_bps', 'category:' || v_cat::text, now()); end if;
    select c.parent_id into v_cat from catalog.category c where c.id = v_cat;
  end loop;
  if min_bps is null then min_bps := pricing.cfg_int('commission.min_bps', 'global', now()); end if;
  if max_bps is null then max_bps := pricing.cfg_int('commission.max_bps', 'global', now()); end if;
end $$;
revoke all on function pricing.guardrail(uuid) from public, anon, authenticated, service_role;

create function pricing.fee_check_guardrail(p_scope text, p_scope_id text, p_category uuid, p_bps int) returns void
language plpgsql stable security definer set search_path = '' as $$
declare v_cat uuid; g record; v_min int; v_max int; v_lo int; v_hi int;
begin
  -- a limit row that cannot be read must stop the change, never let it through
  if exists (select 1 from platform.config_value c
              where c.key in ('commission.min_bps', 'commission.max_bps') and c.approved_by is not null and c.valid @> now()
                and not (jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,4}$' and (c.value #>> '{}')::int <= 5000
                         and (c.scope = 'global' or c.scope ~ '^category:[0-9a-f-]{36}$'))) then
    raise exception 'guardrail_misconfigured' using errcode = 'P0001';
  end if;
  v_cat := case p_scope
             when 'product' then (select p.category_id from catalog.product p where p.id = p_scope_id::uuid)
             when 'category' then p_scope_id::uuid
             when 'category_band' then p_category
             else null end;
  if p_scope = 'product' and v_cat is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into g from pricing.guardrail(v_cat);                       -- the category, its ancestors (nearest wins), then global
  v_min := g.min_bps; v_max := g.max_bps;
  -- a category or platform rate is the fallback for every product beneath it: the strictest limit below it counts too
  if p_scope in ('category', 'category_band', 'platform') then
    with recursive t(id, d) as (
      select cc.id, 1 from catalog.category cc where p_scope in ('category', 'category_band') and cc.id = v_cat
      union all
      select cc.id, t.d + 1 from catalog.category cc join t on cc.parent_id = t.id where t.d < 7)
    select max(case when c.key = 'commission.min_bps' then (c.value #>> '{}')::int end), min(case when c.key = 'commission.max_bps' then (c.value #>> '{}')::int end)
      into v_lo, v_hi
      from platform.config_value c
     where c.key in ('commission.min_bps', 'commission.max_bps') and c.approved_by is not null and c.valid @> now() and c.scope like 'category:%'
       and (p_scope = 'platform' or c.scope in (select 'category:' || t.id::text from t));
    v_min := greatest(v_min, v_lo); v_max := least(v_max, v_hi);
  end if;
  if v_min is not null and v_max is not null and v_min > v_max then raise exception 'guardrail_misconfigured' using errcode = 'P0001'; end if;
  if (v_min is not null and p_bps < v_min) or (v_max is not null and p_bps > v_max) then
    if (select api.has_permission('fees.edit')) or (select api.has_permission('fees.approve')) then       -- staff see the limit, a shop never does
      raise exception 'rate_outside_guardrail' using errcode = 'P0001', detail = 'min ' || coalesce(v_min::text, '-') || ' max ' || coalesce(v_max::text, '-');
    end if;
    raise exception 'rate_outside_guardrail' using errcode = 'P0001';
  end if;
end $$;
revoke all on function pricing.fee_check_guardrail(text, text, uuid, int) from public, anon, authenticated, service_role;

-- fee_check_shape: the 0130 text with ONE added first step, the guardrail
create or replace function pricing.fee_check_shape(p_scope text, p_scope_id text, p_category uuid, p_min bigint, p_max bigint, p_bps int, p_from timestamptz)
returns void
language plpgsql stable security definer set search_path = '' as $$
declare l pricing.commission_rate%rowtype;
begin
  perform pricing.fee_check_guardrail(p_scope, p_scope_id, p_category, p_bps);
  select * into l from pricing.commission_rate r where r.scope = p_scope and r.scope_id = p_scope_id order by lower(r.valid) desc, r.id desc limit 1;
  if found then
    if lower(l.valid) >= p_from or (not upper_inf(l.valid) and upper(l.valid) > p_from) then raise exception 'overlaps_existing' using errcode = 'P0001'; end if;
  end if;
  if exists (select 1 from pricing.commission_rate r where r.scope = p_scope and r.scope_id = p_scope_id and r.valid @> p_from and r.rate_bps = p_bps) then
    raise exception 'no_change' using errcode = 'P0001';
  end if;
  if p_scope = 'category_band' and exists (
       select 1 from pricing.commission_rate r
        where r.scope = 'category_band' and r.category_id = p_category and r.scope_id <> p_scope_id
          and int8range(r.band_min_paise, r.band_max_paise, '[]') && int8range(p_min, p_max, '[]')
          and (upper_inf(r.valid) or upper(r.valid) > p_from)) then
    raise exception 'band_overlaps' using errcode = 'P0001';
  end if;
end $$;

-- ===== the one place a rate row is written =====
create function pricing.fee_apply_rate(p_scope text, p_scope_id text, p_category uuid, p_min bigint, p_max bigint, p_bps int, p_from timestamptz,
                                       p_from_given boolean, p_created_by uuid, p_approved_by uuid, p_reason text)
returns table (o_rate_id bigint, o_effect jsonb, o_before jsonb)
language plpgsql volatile security definer set search_path = '' as $$
declare v_eff jsonb; v_before jsonb; v_rate bigint;
begin
  v_eff := pricing.fee_check_change(p_scope, p_scope_id, p_category, p_min, p_max, p_bps, p_from, p_from_given);
  select jsonb_build_object('rate_id', r.id, 'rate_bps', r.rate_bps) into v_before from pricing.commission_rate r
   where r.scope = p_scope and r.scope_id = p_scope_id and r.valid @> p_from and lower(r.valid) < p_from;
  begin
    update pricing.commission_rate r set valid = tstzrange(lower(r.valid), p_from, '[)')
     where r.scope = p_scope and r.scope_id = p_scope_id and r.valid @> p_from and lower(r.valid) < p_from;
    insert into pricing.commission_rate (scope, scope_id, category_id, band_min_paise, band_max_paise, rate_bps, valid, created_by, approved_by, reason)
    values (p_scope, p_scope_id, p_category, p_min, p_max, p_bps, tstzrange(p_from, null, '[)'), p_created_by, p_approved_by, p_reason)
    returning id into v_rate;
  exception when exclusion_violation then raise exception 'overlaps_existing' using errcode = 'P0001';
  end;
  return query select v_rate, v_eff, v_before;
end $$;
revoke all on function pricing.fee_apply_rate(text, text, uuid, bigint, bigint, int, timestamptz, boolean, uuid, uuid, text) from public, anon, authenticated, service_role;

-- ===== notifications =====
do $$
declare v_name text; v_def text; v_kinds text[];
begin
  select c.conname, pg_get_constraintdef(c.oid) into v_name, v_def from pg_constraint c
   where c.conrelid = 'notify.seller_notification'::regclass and c.contype = 'c'
     and pg_get_constraintdef(c.oid) like '%kind%' and pg_get_constraintdef(c.oid) like '%order_new%';
  if v_name is null then raise exception 'seller_notification kind check not found'; end if;
  -- Postgres prints this CHECK either as ARRAY['a'::text, ...] or as '{a,b}'::text[] (rebuilt by an earlier migration); read both forms.
  if v_def ~ '\{[a-z_,]+\}' then
    select array_agg(distinct k order by k) into v_kinds from unnest(string_to_array((regexp_match(v_def, '\{([a-z_,]+)\}'))[1], ',')) k;
  else
    select array_agg(distinct m[1] order by m[1]) into v_kinds from regexp_matches(v_def, '''([a-z_]+)''::text', 'g') m;
  end if;
  if v_kinds is null or not (v_kinds @> array['order_new', 'kyc_approved']) then raise exception 'seller_notification kinds not read: %', v_def; end if;
  v_kinds := (select array_agg(distinct k order by k) from unnest(v_kinds || array['commission_change', 'commission_request_decided']) k);
  execute format('alter table notify.seller_notification drop constraint %I', v_name);
  execute format('alter table notify.seller_notification add constraint seller_notification_kind_check check (kind = any (%L::text[]))', v_kinds);
end $$;

-- One notification per seller whose live listings (published or paused) the new rate can touch. Product scope: that product's shop. Category and band:
-- the category and the sub-categories under it. Platform: every shop with a live listing. A failure here is a warning, never a failed approval.
create function pricing.notify_rate_change(p_rate bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare r pricing.commission_rate%rowtype;
begin
  select * into r from pricing.commission_rate x where x.id = p_rate;
  if not found then return; end if;
  with recursive t(id, d) as (
    select c.id, 1 from catalog.category c
     where r.scope in ('category', 'category_band')
       and c.id = coalesce(r.category_id, case when r.scope = 'category' then r.scope_id::uuid end)
    union all
    select c.id, t.d + 1 from catalog.category c join t on c.parent_id = t.id where t.d < 7)
  insert into notify.seller_notification (seller_id, kind, entity_type, entity_id, params, dedupe_key)
  select s.sid, 'commission_change', 'seller', s.sid,
         jsonb_build_object('rate_bps', r.rate_bps, 'scope', r.scope, 'valid_from', lower(r.valid), 'listings', s.n), 'commission_change:' || p_rate::text
    from (select p.seller_id as sid, count(*)::int as n from catalog.product p
           where p.status in ('published', 'paused')
             and case r.scope when 'product' then p.id::text = r.scope_id
                              when 'platform' then true
                              else p.category_id in (select t.id from t) end
           group by p.seller_id) s
  on conflict (seller_id, dedupe_key) do nothing;
exception when others then
  raise warning 'commission_change notification not written (rate %): %', p_rate, sqlerrm;
end $$;
revoke all on function pricing.notify_rate_change(bigint) from public, anon, authenticated, service_role;

-- ===== bulk batches =====
create table pricing.commission_batch (
  id              uuid primary key default gen_random_uuid(),
  kind            text   not null check (kind in ('category', 'seller', 'brand')),
  target_id       uuid   not null,
  proposed_bps    int    not null check (proposed_bps between 0 and 5000),
  valid_from      timestamptz,
  reason          text   not null check (char_length(btrim(reason)) between 3 and 500),
  increase        boolean not null default false,
  member_count    int    not null default 0 check (member_count >= 0),
  skipped         jsonb  not null default '{}'::jsonb,
  status          text   not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  created_by      uuid   not null,
  created_at      timestamptz not null default now(),
  decided_by      uuid,
  decided_at      timestamptz,
  decision_reason text,
  check ((status = 'pending') = (decided_at is null)),
  check (status in ('pending', 'withdrawn') or decided_by is distinct from created_by)
);
create index commission_batch_status on pricing.commission_batch (status, created_at desc);
alter table pricing.commission_batch enable row level security;     -- no policy, no client grant
alter table pricing.commission_batch owner to r_pricing;

alter table pricing.commission_rate_proposal add column batch_id uuid references pricing.commission_batch(id) on delete restrict;
create index commission_proposal_batch on pricing.commission_rate_proposal (batch_id) where batch_id is not null;

-- the live products a bulk run covers, at most p_limit (the caller asks for cap + 1 to learn that it is too many)
create function pricing.bulk_targets(p_kind text, p_target uuid, p_limit int)
returns table (product_id uuid, seller_id uuid, category_id uuid, title text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_kind = 'category' then
    if p_target is null or not exists (select 1 from catalog.category c where c.id = p_target) then raise exception 'not_found' using errcode = 'P0001'; end if;
    return query
      with recursive t(id, d) as (select c.id, 1 from catalog.category c where c.id = p_target
                                  union all select c.id, t.d + 1 from catalog.category c join t on c.parent_id = t.id where t.d < 7)
      select p.id, p.seller_id, p.category_id, p.title from catalog.product p
       where p.category_id in (select t.id from t) and p.status in ('published', 'paused') order by p.id limit p_limit;
  elsif p_kind = 'seller' then
    if p_target is null or not exists (select 1 from parties.seller s where s.id = p_target) then raise exception 'not_found' using errcode = 'P0001'; end if;
    return query select p.id, p.seller_id, p.category_id, p.title from catalog.product p
                  where p.seller_id = p_target and p.status in ('published', 'paused') order by p.id limit p_limit;
  elsif p_kind = 'brand' then
    if p_target is null or not exists (select 1 from catalog.brand b where b.id = p_target) then raise exception 'not_found' using errcode = 'P0001'; end if;
    return query select p.id, p.seller_id, p.category_id, p.title from catalog.product p
                  where p.brand_id = p_target and p.status in ('published', 'paused') order by p.id limit p_limit;
  else
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
end $$;
revoke all on function pricing.bulk_targets(text, uuid, int) from public, anon, authenticated, service_role;

-- One loop for the preview and the real run, so they cannot disagree. p_write = false: classify only (volatile because fee_effect simulates).
-- p_write = true: the same checks, but a guardrail or notice failure raises, and every product that passes gets a proposal in the batch.
create function pricing.bulk_run(p_kind text, p_target uuid, p_bps int, p_from timestamptz, p_given boolean, p_write boolean, p_batch uuid, p_uid uuid, p_reason text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_cap int := coalesce(pricing.cfg_int('commission.bulk_max_rows', 'global', now()), 500);
  v_days int := pricing.notice_days(now());
  r record; v_eff jsonb; v_total int;
  c_ok int := 0; c_same int := 0; c_blocked int := 0; c_guard int := 0; c_notice int := 0; c_rise int := 0; c_fall int := 0; c_unk int := 0;
  v_inc boolean := false; v_sample jsonb := '[]'::jsonb; v_price bigint; v_cur int;
begin
  select count(*) into v_total from pricing.bulk_targets(p_kind, p_target, v_cap + 1);
  if v_total > v_cap then raise exception 'bulk_too_large' using errcode = 'P0001', detail = 'cap ' || v_cap::text; end if;
  for r in select * from pricing.bulk_targets(p_kind, p_target, v_cap) loop
    if exists (select 1 from pricing.commission_rate_proposal q where q.scope = 'product' and q.scope_id = r.product_id::text and q.status = 'pending') then
      c_blocked := c_blocked + 1; continue;
    end if;
    begin
      perform pricing.fee_check_shape('product', r.product_id::text, null, null, null, p_bps, p_from);
      v_eff := pricing.fee_effect('product', r.product_id::text, null, null, null, p_bps, p_from);
    exception when others then
      if sqlerrm = 'no_change' then c_same := c_same + 1; continue;
      elsif sqlerrm = 'overlaps_existing' then c_blocked := c_blocked + 1; continue;
      elsif sqlerrm = 'rate_outside_guardrail' then c_guard := c_guard + 1; continue;
      else raise;
      end if;
    end;
    if (v_eff ->> 'rising')::int = 0 and (v_eff ->> 'falling')::int = 0 and (v_eff ->> 'unknown')::int = 0 then       -- already pays this rate (own row or inherited): no row is pinned
      c_same := c_same + 1; continue;
    end if;
    if (v_eff ->> 'increase')::boolean then
      v_inc := true;
      if v_days is null then
        if p_write then raise exception 'notice_period_not_set' using errcode = 'P0001'; end if;
        c_notice := c_notice + 1; continue;
      elsif not p_given or p_from < now() + make_interval(days => v_days) then
        if p_write then raise exception 'notice_too_short' using errcode = 'P0001'; end if;
        c_notice := c_notice + 1; continue;
      end if;
    end if;
    c_ok := c_ok + 1; c_rise := c_rise + (v_eff ->> 'rising')::int; c_fall := c_fall + (v_eff ->> 'falling')::int; c_unk := c_unk + (v_eff ->> 'unknown')::int;
    if p_write then
      begin
        insert into pricing.commission_rate_proposal (scope, scope_id, proposed_bps, valid_from, reason, increase, rising_listings, affected_listings, created_by, batch_id)
        values ('product', r.product_id::text, p_bps, case when p_given then p_from end, btrim(p_reason), (v_eff ->> 'increase')::boolean,
                (v_eff ->> 'rising')::int, (v_eff ->> 'affected')::int, p_uid, p_batch);
      exception when unique_violation then raise exception 'proposal_pending' using errcode = 'P0001';
      end;
    elsif jsonb_array_length(v_sample) < 50 then
      select min(pr.selling_paise) into v_price from catalog.sku s join pricing.price pr on pr.sku_id = s.id and pr.valid @> now()
       where s.product_id = r.product_id and s.active;
      select f.rate_bps into v_cur from pricing.commission_rate_try(r.product_id, r.category_id, now()) f;
      v_sample := v_sample || jsonb_build_array(jsonb_build_object(
        'product_id', r.product_id, 'title', r.title, 'price_paise', v_price, 'current_bps', v_cur, 'proposed_bps', p_bps,
        'take_home_before_paise', case when v_price is not null and v_cur is not null then v_price - pricing.commission_paise(v_price, v_cur) end,
        'take_home_after_paise', case when v_price is not null then v_price - pricing.commission_paise(v_price, p_bps) end));
    end if;
  end loop;
  if p_write and c_guard > 0 then raise exception 'rate_outside_guardrail' using errcode = 'P0001'; end if;
  return jsonb_build_object('total', v_total, 'ok', c_ok, 'unchanged', c_same, 'blocked', c_blocked, 'outside_guardrail', c_guard, 'notice_blocked', c_notice,
                            'rising', c_rise, 'falling', c_fall, 'unknown', c_unk, 'increase', v_inc, 'cap', v_cap, 'sample', v_sample);
end $$;
revoke all on function pricing.bulk_run(text, uuid, int, timestamptz, boolean, boolean, uuid, uuid, text) from public, anon, authenticated, service_role;

create function api.fees_bulk_preview(p_kind text, p_target_id uuid, p_bps int, p_valid_from timestamptz default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_from timestamptz := coalesce(p_valid_from, now());
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('fees.edit')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_bps is null or p_bps not between 0 and 5000 or v_from < now() - interval '1 minute' or v_from > now() + interval '2 years' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  return pricing.bulk_run(p_kind, p_target_id, p_bps, greatest(v_from, now()), p_valid_from is not null, false, null, null, null)
         || jsonb_build_object('notice_days', pricing.notice_days(now()));
end $$;
revoke all on function api.fees_bulk_preview(text, uuid, int, timestamptz) from public, anon, service_role;
grant execute on function api.fees_bulk_preview(text, uuid, int, timestamptz) to authenticated;

create function api.fees_bulk_propose(p_kind text, p_target_id uuid, p_bps int, p_valid_from timestamptz, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_reason text := btrim(coalesce(p_reason, '')); v_batch uuid := gen_random_uuid(); v_res jsonb; v_from timestamptz := coalesce(p_valid_from, now());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('fees.edit')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_kind is null or p_kind not in ('category', 'seller', 'brand') or p_target_id is null
     or p_bps is null or p_bps not between 0 and 5000 or char_length(v_reason) not between 3 and 500
     or (p_valid_from is not null and p_valid_from > now() + interval '2 years') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if p_valid_from is not null and p_valid_from <= now() then raise exception 'valid_from_passed' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('pricing.commission_rate'));
  insert into pricing.commission_batch (id, kind, target_id, proposed_bps, valid_from, reason, created_by)
  values (v_batch, p_kind, p_target_id, p_bps, p_valid_from, v_reason, v_uid);
  v_res := pricing.bulk_run(p_kind, p_target_id, p_bps, v_from, p_valid_from is not null, true, v_batch, v_uid, v_reason);
  if (v_res ->> 'ok')::int = 0 then raise exception 'nothing_to_change' using errcode = 'P0001'; end if;
  update pricing.commission_batch set member_count = (v_res ->> 'ok')::int, increase = (v_res ->> 'increase')::boolean,
         skipped = jsonb_build_object('unchanged', v_res -> 'unchanged', 'blocked', v_res -> 'blocked') where id = v_batch;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, after)
  values (v_uid, 'staff', 'pricing.commission.bulk_propose', 'pricing.commission_batch', v_batch::text, v_reason, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('kind', p_kind, 'target_id', p_target_id, 'rate_bps', p_bps, 'valid_from', p_valid_from, 'members', v_res -> 'ok',
                             'unchanged', v_res -> 'unchanged', 'blocked', v_res -> 'blocked'));
  return jsonb_build_object('batch_id', v_batch, 'status', 'pending', 'members', v_res -> 'ok', 'unchanged', v_res -> 'unchanged', 'blocked', v_res -> 'blocked',
                            'increase', v_res -> 'increase');
end $$;
revoke all on function api.fees_bulk_propose(text, uuid, int, timestamptz, text) from public, anon, service_role;
grant execute on function api.fees_bulk_propose(text, uuid, int, timestamptz, text) to authenticated;

create function api.fees_bulk_withdraw(p_batch_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); b pricing.commission_batch%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('fees.edit')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_batch_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into b from pricing.commission_batch x where x.id = p_batch_id for update;
  if not found or b.created_by <> v_uid then raise exception 'not_found' using errcode = 'P0001'; end if;
  if b.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  update pricing.commission_rate_proposal set status = 'withdrawn', decided_at = now() where batch_id = b.id and status = 'pending';
  update pricing.commission_batch set status = 'withdrawn', decided_at = now() where id = b.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (v_uid, 'staff', 'pricing.commission.bulk_withdraw', 'pricing.commission_batch', b.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('members', b.member_count));
  return jsonb_build_object('batch_id', b.id, 'status', 'withdrawn');
end $$;
revoke all on function api.fees_bulk_withdraw(uuid) from public, anon, service_role;
grant execute on function api.fees_bulk_withdraw(uuid) to authenticated;

-- one decision for the whole batch; any member that no longer passes fails the batch (nothing is half applied)
create function api.fees_bulk_decide(p_batch_id uuid, p_decision text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); b pricing.commission_batch%rowtype; p pricing.commission_rate_proposal%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_from timestamptz; v_n int := 0; v_rate bigint;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('fees.approve')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_batch_id is null or p_decision is null or p_decision not in ('approve', 'reject') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('pricing.commission_rate'));
  select * into b from pricing.commission_batch x where x.id = p_batch_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if b.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if b.created_by = v_uid then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  if v_reason is not null and char_length(v_reason) > 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if p_decision = 'reject' then
    if v_reason is null or char_length(v_reason) < 3 then raise exception 'reason_required' using errcode = 'P0001'; end if;
    update pricing.commission_rate_proposal set status = 'rejected', decided_by = v_uid, decided_at = now(), decision_reason = v_reason where batch_id = b.id and status = 'pending';
    update pricing.commission_batch set status = 'rejected', decided_by = v_uid, decided_at = now(), decision_reason = v_reason where id = b.id;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, after)
    values (v_uid, 'staff', 'pricing.commission.bulk_reject', 'pricing.commission_batch', b.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
            jsonb_build_object('members', b.member_count));
    return jsonb_build_object('batch_id', b.id, 'status', 'rejected', 'members', b.member_count);
  end if;
  if b.valid_from is not null and b.valid_from <= now() then raise exception 'valid_from_passed' using errcode = 'P0001'; end if;
  v_from := coalesce(b.valid_from, clock_timestamp());
  for p in select * from pricing.commission_rate_proposal q where q.batch_id = b.id and q.status = 'pending' order by q.id for update loop
    begin
      select a.o_rate_id into v_rate from pricing.fee_apply_rate(p.scope, p.scope_id, p.category_id, p.band_min_paise, p.band_max_paise, p.proposed_bps, v_from,
                                                                  b.valid_from is not null, p.created_by, v_uid, p.reason) a;
    exception when sqlstate 'P0001' then
      raise exception using message = sqlerrm, errcode = 'P0001', detail = 'product ' || p.scope_id;       -- same code, and the approver learns which product stopped the batch
    end;
    update pricing.commission_rate_proposal set status = 'approved', decided_by = v_uid, decided_at = now(), decision_reason = v_reason, rate_id = v_rate where id = p.id;
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  update pricing.commission_batch set status = 'approved', decided_by = v_uid, decided_at = now(), decision_reason = v_reason, member_count = v_n where id = b.id;
  begin
    insert into notify.seller_notification (seller_id, kind, entity_type, entity_id, params, dedupe_key)
    select pr.seller_id, 'commission_change', 'seller', pr.seller_id,
           jsonb_build_object('rate_bps', b.proposed_bps, 'scope', 'bulk', 'valid_from', v_from, 'listings', count(*)::int), 'commission_change:batch:' || b.id::text
      from pricing.commission_rate_proposal q join catalog.product pr on pr.id = q.scope_id::uuid
     where q.batch_id = b.id and q.status = 'approved' group by pr.seller_id
    on conflict (seller_id, dedupe_key) do nothing;
  exception when others then raise warning 'bulk commission_change notification not written (batch %): %', b.id, sqlerrm;
  end;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, after)
  values (v_uid, 'staff', 'pricing.commission.bulk_approve', 'pricing.commission_batch', b.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('kind', b.kind, 'target_id', b.target_id, 'rate_bps', b.proposed_bps, 'valid_from', v_from, 'members', v_n));
  return jsonb_build_object('batch_id', b.id, 'status', 'approved', 'members', v_n, 'valid_from', v_from);
end $$;
revoke all on function api.fees_bulk_decide(uuid, text, text) from public, anon, service_role;
grant execute on function api.fees_bulk_decide(uuid, text, text) to authenticated;

create function api.fees_batches(p_status text default 'pending', p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not ((select api.has_permission('fees.edit')) or (select api.has_permission('fees.approve'))) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_status is null or p_status not in ('pending', 'approved', 'rejected', 'withdrawn', 'all') or p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'target_id', q.target_id, 'target_label', q.label, 'proposed_bps', q.proposed_bps,
             'valid_from', q.valid_from, 'reason', q.reason, 'increase', q.increase, 'members', q.member_count, 'skipped', q.skipped, 'status', q.status,
             'created_at', q.created_at, 'decided_at', q.decided_at, 'decision_reason', q.decision_reason, 'mine', q.created_by = v_uid)
           order by q.created_at desc, q.id desc)
      from (select b.*, case b.kind when 'category' then (select c.name from catalog.category c where c.id = b.target_id)
                                    when 'seller' then (select s.display_name from parties.seller s where s.id = b.target_id)
                                    else (select br.name from catalog.brand br where br.id = b.target_id) end as label
              from pricing.commission_batch b where p_status = 'all' or b.status = p_status order by b.created_at desc, b.id desc limit least(p_limit, 100)) q), '[]'::jsonb));
end $$;
revoke all on function api.fees_batches(text, int) from public, anon, service_role;
grant execute on function api.fees_batches(text, int) to authenticated;

-- the products of one batch, for the approver's review (first 100)
create function api.fees_batch_items(p_batch_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not ((select api.has_permission('fees.edit')) or (select api.has_permission('fees.approve'))) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_batch_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if not exists (select 1 from pricing.commission_batch b where b.id = p_batch_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'total', (select count(*)::int from pricing.commission_rate_proposal x where x.batch_id = p_batch_id),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('product_id', pr.id, 'title', pr.title, 'proposed_bps', q.proposed_bps, 'status', q.status,
               'current_bps', (select f.rate_bps from pricing.commission_rate_try(pr.id, pr.category_id, now()) f)) order by q.id)
        from (select * from pricing.commission_rate_proposal x where x.batch_id = p_batch_id order by x.id limit 500) q
        join catalog.product pr on pr.id = q.scope_id::uuid), '[]'::jsonb));
end $$;
revoke all on function api.fees_batch_items(uuid) from public, anon, service_role;
grant execute on function api.fees_batch_items(uuid) to authenticated;

-- ===== slice 1 functions, replaced: batch members are decided only through their batch =====
create or replace function api.fees_withdraw(p_proposal_id bigint) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p pricing.commission_rate_proposal%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('fees.edit')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_proposal_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into p from pricing.commission_rate_proposal q where q.id = p_proposal_id for update;
  if not found or p.created_by <> v_uid then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p.batch_id is not null then raise exception 'in_batch' using errcode = 'P0001'; end if;
  if p.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  update pricing.commission_rate_proposal set status = 'withdrawn', decided_at = now() where id = p.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (v_uid, 'staff', 'pricing.commission.withdraw', 'pricing.commission_rate_proposal', p.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('scope', p.scope, 'scope_id', p.scope_id));
  return jsonb_build_object('id', p.id, 'status', 'withdrawn');
end $$;

create or replace function api.fees_proposals(p_status text default 'pending', p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not ((select api.has_permission('fees.edit')) or (select api.has_permission('fees.approve'))) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_status is null or p_status not in ('pending', 'approved', 'rejected', 'withdrawn', 'all') or p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', q.id, 'scope', q.scope, 'scope_id', q.scope_id, 'scope_label', q.label, 'category_id', q.category_id,
             'band_min_paise', q.band_min_paise, 'band_max_paise', q.band_max_paise, 'proposed_bps', q.proposed_bps,
             'current_bps', (select r.rate_bps from pricing.commission_rate r where r.scope = q.scope and r.scope_id = q.scope_id
                                and r.approved_by is not null and r.valid @> coalesce(q.valid_from, now()) limit 1),
             'valid_from', q.valid_from, 'reason', q.reason, 'increase', q.increase, 'rising_listings', q.rising_listings,
             'affected_listings', q.affected_listings, 'status', q.status, 'created_at', q.created_at, 'decided_at', q.decided_at,
             'decision_reason', q.decision_reason, 'mine', q.created_by = v_uid) order by q.created_at desc, q.id desc)
      from (select p.*, case p.scope when 'product' then (select t.title from catalog.product t where t.id::text = p.scope_id)
                                     when 'category' then (select c.name from catalog.category c where c.id::text = p.scope_id)
                                     when 'category_band' then (select c.name from catalog.category c where c.id = p.category_id)
                                     else null end as label
              from pricing.commission_rate_proposal p where p.batch_id is null and (p_status = 'all' or p.status = p_status)
             order by p.created_at desc, p.id desc limit least(p_limit, 100)) q), '[]'::jsonb));
end $$;

create or replace function api.fees_decide(p_proposal_id bigint, p_decision text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); p pricing.commission_rate_proposal%rowtype; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_from timestamptz; a record;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('fees.approve')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_proposal_id is null or p_decision is null or p_decision not in ('approve', 'reject') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('pricing.commission_rate'));                 -- one decision at a time, so closing and inserting cannot interleave
  select * into p from pricing.commission_rate_proposal q where q.id = p_proposal_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p.batch_id is not null then raise exception 'in_batch' using errcode = 'P0001'; end if;
  if p.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if p.created_by = v_uid then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  if p_decision = 'reject' then
    if v_reason is null or char_length(v_reason) < 3 or char_length(v_reason) > 500 then raise exception 'reason_required' using errcode = 'P0001'; end if;
    update pricing.commission_rate_proposal set status = 'rejected', decided_by = v_uid, decided_at = now(), decision_reason = v_reason where id = p.id;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, after)
    values (v_uid, 'staff', 'pricing.commission.reject', 'pricing.commission_rate_proposal', p.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
            jsonb_build_object('scope', p.scope, 'scope_id', p.scope_id, 'rate_bps', p.proposed_bps));
    return jsonb_build_object('id', p.id, 'status', 'rejected');
  end if;
  if v_reason is not null and char_length(v_reason) > 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if p.valid_from is not null and p.valid_from <= now() then raise exception 'valid_from_passed' using errcode = 'P0001'; end if;
  v_from := coalesce(p.valid_from, clock_timestamp());      -- 'as soon as approved' = after the lock was won, not the transaction start
  select * into a from pricing.fee_apply_rate(p.scope, p.scope_id, p.category_id, p.band_min_paise, p.band_max_paise, p.proposed_bps, v_from,
                                              p.valid_from is not null, p.created_by, v_uid, p.reason);
  update pricing.commission_rate_proposal set status = 'approved', decided_by = v_uid, decided_at = now(), decision_reason = v_reason, rate_id = a.o_rate_id where id = p.id;
  perform pricing.notify_rate_change(a.o_rate_id);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'staff', 'pricing.commission.approve', 'pricing.commission_rate_proposal', p.id::text, v_reason, nullif(current_setting('app.request_id', true), ''), a.o_before,
          jsonb_build_object('scope', p.scope, 'scope_id', p.scope_id, 'rate_bps', p.proposed_bps, 'valid_from', v_from, 'rate_id', a.o_rate_id,
                             'affected', a.o_effect -> 'affected', 'rising', a.o_effect -> 'rising'));
  return jsonb_build_object('id', p.id, 'status', 'approved', 'rate_id', a.o_rate_id, 'valid_from', v_from);
end $$;

-- ===== seller rate requests =====
create table pricing.seller_rate_request (
  id              bigint generated always as identity primary key,
  seller_id       uuid   not null,                                    -- ref: parties.seller (no cross-schema FK)
  product_id      uuid   not null,                                    -- ref: catalog.product
  requested_by    uuid   not null,
  current_bps     int    not null check (current_bps between 0 and 5000),
  proposed_bps    int    not null check (proposed_bps between 0 and 5000),
  reason          text   not null check (char_length(btrim(reason)) between 3 and 500),
  status          text   not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  created_at      timestamptz not null default now(),
  decided_by      uuid,
  decided_at      timestamptz,
  decision_reason text,
  rate_id         bigint references pricing.commission_rate(id) on delete restrict,
  check ((status = 'pending') = (decided_at is null)),
  check (status in ('pending', 'withdrawn') or decided_by is distinct from requested_by)
);
create unique index seller_rate_request_one_pending on pricing.seller_rate_request (product_id) where status = 'pending';
create index seller_rate_request_seller on pricing.seller_rate_request (seller_id, created_at desc);
create index seller_rate_request_queue on pricing.seller_rate_request (status, created_at desc);
create index seller_rate_request_rate on pricing.seller_rate_request (rate_id) where rate_id is not null;
alter table pricing.seller_rate_request enable row level security;     -- no policy, no client grant
alter table pricing.seller_rate_request owner to r_pricing;

-- the shops of the signed-in OWNER (a staff member of the shop or a delivery agent never asks for a rate)
create function pricing.owner_seller_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(s.id), '{}'::uuid[]) from parties.seller s
   where s.owner_user_id = (select auth.uid()) and s.id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]))
$$;
revoke all on function pricing.owner_seller_ids() from public, anon, authenticated, service_role;

create function api.seller_request_rate_change(p_product_id uuid, p_bps int, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_owned uuid[]; p record; v_reason text := btrim(coalesce(p_reason, '')); v_cur int; v_eff jsonb; v_id bigint;
  v_cap int := coalesce(pricing.cfg_int('commission.request_max_pending', 'global', now()), 20);
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_owned := pricing.owner_seller_ids();
  if cardinality(v_owned) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_product_id is null or p_bps is null or p_bps not between 0 and 5000 or char_length(v_reason) not between 3 and 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select pr.id, pr.seller_id, pr.category_id, pr.status into p from catalog.product pr where pr.id = p_product_id and pr.seller_id = any (v_owned);
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p.status not in ('published', 'paused') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  -- no global lock here: a request writes no rate row; a clash with a staff proposal is re-checked when the request is decided
  if (select count(*) from pricing.seller_rate_request q where q.requested_by = v_uid and q.created_at > now() - interval '1 hour')
       >= coalesce(pricing.cfg_int('commission.request_rate_per_hour', 'global', now()), 10) then raise exception 'too_many_requests' using errcode = 'P0001'; end if;
  if exists (select 1 from pricing.seller_rate_request q where q.product_id = p.id and q.status = 'pending') then raise exception 'request_pending' using errcode = 'P0001'; end if;
  if exists (select 1 from pricing.commission_rate_proposal q where q.scope = 'product' and q.scope_id = p.id::text and q.status = 'pending') then raise exception 'proposal_pending' using errcode = 'P0001'; end if;
  if (select count(*) from pricing.seller_rate_request q where q.seller_id = p.seller_id and q.status = 'pending') >= v_cap then raise exception 'too_many_requests' using errcode = 'P0001'; end if;
  select f.rate_bps into v_cur from pricing.commission_rate_for(p.id, p.category_id, now(), null) f;
  perform pricing.fee_check_shape('product', p.id::text, null, null, null, p_bps, now());
  v_eff := pricing.fee_effect('product', p.id::text, null, null, null, p_bps, now());
  if (v_eff ->> 'increase')::boolean then raise exception 'not_a_decrease' using errcode = 'P0001'; end if;
  if (v_eff ->> 'falling')::int = 0 then raise exception 'no_change' using errcode = 'P0001'; end if;
  begin
    insert into pricing.seller_rate_request (seller_id, product_id, requested_by, current_bps, proposed_bps, reason)
    values (p.seller_id, p.id, v_uid, v_cur, p_bps, v_reason) returning id into v_id;
  exception when unique_violation then raise exception 'request_pending' using errcode = 'P0001';
  end;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, after)
  values (v_uid, 'seller', 'pricing.commission.request', 'pricing.seller_rate_request', v_id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('seller_id', p.seller_id, 'product_id', p.id, 'current_bps', v_cur, 'proposed_bps', p_bps));
  return jsonb_build_object('id', v_id, 'status', 'pending', 'current_bps', v_cur, 'proposed_bps', p_bps);
end $$;
revoke all on function api.seller_request_rate_change(uuid, int, text) from public, anon, service_role;
grant execute on function api.seller_request_rate_change(uuid, int, text) to authenticated;

create function api.seller_withdraw_rate_request(p_request_id bigint) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); q pricing.seller_rate_request%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_request_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into q from pricing.seller_rate_request x where x.id = p_request_id and x.seller_id = any (pricing.owner_seller_ids()) for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if q.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  update pricing.seller_rate_request set status = 'withdrawn', decided_at = now() where id = q.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (v_uid, 'seller', 'pricing.commission.request_withdraw', 'pricing.seller_rate_request', q.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('seller_id', q.seller_id, 'product_id', q.product_id));
  return jsonb_build_object('id', q.id, 'status', 'withdrawn');
end $$;
revoke all on function api.seller_withdraw_rate_request(bigint) from public, anon, service_role;
grant execute on function api.seller_withdraw_rate_request(bigint) to authenticated;

create function api.seller_rate_requests(p_limit int default 20) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_owned uuid[];
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_owned := pricing.owner_seller_ids();
  if cardinality(v_owned) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object('id', q.id, 'product_id', q.product_id, 'product_title', q.title, 'current_bps', q.current_bps, 'proposed_bps', q.proposed_bps,
             'reason', q.reason, 'status', q.status, 'created_at', q.created_at, 'decided_at', q.decided_at, 'decision_reason', q.decision_reason)
           order by q.created_at desc, q.id desc)
      from (select r.*, p.title from pricing.seller_rate_request r join catalog.product p on p.id = r.product_id
             where r.seller_id = any (v_owned) order by r.created_at desc, r.id desc limit least(p_limit, 100)) q), '[]'::jsonb));
end $$;
revoke all on function api.seller_rate_requests(int) from public, anon, service_role;
grant execute on function api.seller_rate_requests(int) to authenticated;

create function api.fees_requests(p_status text default 'pending', p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not ((select api.has_permission('fees.edit')) or (select api.has_permission('fees.approve'))) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_status is null or p_status not in ('pending', 'approved', 'rejected', 'withdrawn', 'all') or p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object('id', q.id, 'seller_id', q.seller_id, 'seller_name', q.seller_name, 'product_id', q.product_id, 'product_title', q.title,
             'current_bps', q.current_bps, 'proposed_bps', q.proposed_bps,
             'rate_now_bps', (select f.rate_bps from pricing.commission_rate_try(q.product_id, q.category_id, now()) f),
             'reason', q.reason, 'status', q.status, 'created_at', q.created_at, 'decided_at', q.decided_at, 'decision_reason', q.decision_reason)
           order by q.created_at desc, q.id desc)
      from (select r.*, p.title, p.category_id, s.display_name as seller_name from pricing.seller_rate_request r
              join catalog.product p on p.id = r.product_id join parties.seller s on s.id = r.seller_id
             where p_status = 'all' or r.status = p_status order by r.created_at desc, r.id desc limit least(p_limit, 100)) q), '[]'::jsonb));
end $$;
revoke all on function api.fees_requests(text, int) from public, anon, service_role;
grant execute on function api.fees_requests(text, int) to authenticated;

create function api.fees_decide_request(p_request_id bigint, p_decision text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); q pricing.seller_rate_request%rowtype; p record; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_from timestamptz; v_eff jsonb; a record;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('fees.approve')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_request_id is null or p_decision is null or p_decision not in ('approve', 'reject') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('pricing.commission_rate'));
  select * into q from pricing.seller_rate_request x where x.id = p_request_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if q.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if q.requested_by = v_uid then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  if v_reason is not null and char_length(v_reason) > 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if p_decision = 'reject' then
    if v_reason is null or char_length(v_reason) < 3 then raise exception 'reason_required' using errcode = 'P0001'; end if;
    update pricing.seller_rate_request set status = 'rejected', decided_by = v_uid, decided_at = now(), decision_reason = v_reason where id = q.id;
    perform notify.add_seller_notification(q.seller_id, 'commission_request_decided', 'product', q.product_id,
              jsonb_build_object('decision', 'rejected', 'proposed_bps', q.proposed_bps, 'request_id', q.id), 'commission_request:' || q.id::text);
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, after)
    values (v_uid, 'staff', 'pricing.commission.request_reject', 'pricing.seller_rate_request', q.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
            jsonb_build_object('seller_id', q.seller_id, 'product_id', q.product_id, 'rate_bps', q.proposed_bps));
    return jsonb_build_object('id', q.id, 'status', 'rejected');
  end if;
  select pr.id, pr.category_id, pr.status into p from catalog.product pr where pr.id = q.product_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p.status not in ('published', 'paused') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if exists (select 1 from pricing.commission_rate_proposal x where x.scope = 'product' and x.scope_id = q.product_id::text and x.status = 'pending') then raise exception 'proposal_pending' using errcode = 'P0001'; end if;
  v_from := clock_timestamp();
  perform pricing.fee_check_shape('product', q.product_id::text, null, null, null, q.proposed_bps, v_from);
  v_eff := pricing.fee_effect('product', q.product_id::text, null, null, null, q.proposed_bps, v_from);      -- the rate may have moved since the request was made
  if (v_eff ->> 'increase')::boolean then raise exception 'not_a_decrease' using errcode = 'P0001'; end if;
  select * into a from pricing.fee_apply_rate('product', q.product_id::text, null, null, null, q.proposed_bps, v_from, false, q.requested_by, v_uid,
                                              left('seller request ' || q.id::text || ': ' || q.reason, 500));
  update pricing.seller_rate_request set status = 'approved', decided_by = v_uid, decided_at = now(), decision_reason = v_reason, rate_id = a.o_rate_id where id = q.id;
  perform notify.add_seller_notification(q.seller_id, 'commission_request_decided', 'product', q.product_id,
            jsonb_build_object('decision', 'approved', 'proposed_bps', q.proposed_bps, 'request_id', q.id, 'valid_from', v_from), 'commission_request:' || q.id::text);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'staff', 'pricing.commission.request_approve', 'pricing.seller_rate_request', q.id::text, v_reason, nullif(current_setting('app.request_id', true), ''), a.o_before,
          jsonb_build_object('seller_id', q.seller_id, 'product_id', q.product_id, 'rate_bps', q.proposed_bps, 'valid_from', v_from, 'rate_id', a.o_rate_id));
  return jsonb_build_object('id', q.id, 'status', 'approved', 'rate_id', a.o_rate_id, 'valid_from', v_from);
end $$;
revoke all on function api.fees_decide_request(bigint, text, text) from public, anon, service_role;
grant execute on function api.fees_decide_request(bigint, text, text) to authenticated;
