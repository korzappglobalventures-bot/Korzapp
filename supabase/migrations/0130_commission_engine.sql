-- 0130_commission_engine
-- Source: docs/03-PRD.md 6.2 (commission model) and the rows "Fee and commission engine", "Live profit calculator"; docs/05-system-design.md 23-24;
-- docs/DBSCHEMA.md section 8, 4.5 (effective-dated rows, close and insert), C-17 (the seeded 1% platform default), C-134 (this entry).
-- Depends on 0008 (pricing.commission_rate), 0007 (catalog), 0005 (roles), 0040 (AAL2 in api.has_permission), 0070 (seller notifications are NOT used
-- here, they come in 0131), 0089 (parties.seller_ids_full), 0120 (api.place_order, the LATEST text, copied below with ONE block replaced).
--
-- SLICE 1 of the fee engine. What this migration does, and what it deliberately does not:
--   * ONE lookup function, pricing.commission_rate_for(product, category, at, price): product -> (per category level, nearest first: price band, then
--     the category row) -> platform. Approved rows only, `valid @> at` with [) ranges. No row at all raises commission_rate_missing; there is never a
--     silent zero. api.place_order calls it instead of its inline query (that is the ONLY change to place_order; the rest of the body is the 0120 text).
--     With no band row and no category row (every row that exists today) it returns exactly what the old query returned (pgTAP 002 proves it).
--   * ONE money rule, pricing.commission_paise(base, bps) = floor(base x bps / 10000). That is what settlement computes inline today (0035, 0063,
--     0073, 0118). The PRD and D4 say half-up; switching changes up to 1 paisa per item on shipments delivered after it, so it is a separate, later
--     decision (PHASES section 15 #61). The settlement sites are NOT replaced here.
--   * The band is judged on the price of the SKU that is sold (place_order passes it, as the old query did); a product-level display (seller list,
--     staff search) uses the cheapest active SKU. This is NOT the PRD's 'variants inherit the product rate' for band rates: a decoy cheap variant would
--     otherwise move a whole product into the lowest band (CLIENT-DECISIONS A 42).
--   * Rate rows gain a category and a price band (category_band had no category before), a reason and nothing else. Overlap is impossible: the old
--     exclusion (same scope and scope_id) plus a new exclusion on (category, band range, valid) for bands.
--   * Staff write path = a proposal table (the 0129 pattern): a proposal sits in pricing.commission_rate_proposal; an approval by a DIFFERENT person
--     closes the open row at the new start and inserts the approved row in one transaction. Nothing is edited in place except closing a range.
--   * Notice for increases: config key commission.notice_days, NO seeded row. An increase on a live listing with no row is refused
--     (notice_period_not_set). "Increase" is measured with the real lookup (pricing.fee_effect: before and after for every live listing in scope).
--   * Seller reads: api.seller_commission_rates (one batched read) and api.commission_quote (rate, commission, take-home for a price).
-- Permissions: NEW key fees.approve (super_admin, finance_checker). fees.edit (super_admin, finance_maker) proposes. Either key reads. AAL2 through
-- api.has_permission. Not an admin entry key (finance_checker already enters through settlement.approve).
-- NOT built here (0131): seller requests, bulk tools, per-category min and max, notifications. NOT built at all: GST on commission, TCS, TDS (stay 0,
-- [VERIFY - CA]), promotional end-dated rates (the schema allows them, no screen or API does), COD fee, platform fee.
-- Error codes (SQLSTATE P0001): not_authenticated, forbidden, invalid_input, not_found, invalid_state, maker_checker, reason_required,
-- valid_from_passed, overlaps_existing, band_overlaps, proposal_pending, no_change, notice_period_not_set, notice_too_short, commission_rate_missing,
-- price_required.
set lock_timeout = '5s';

-- ===== permission =====
insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-000000000005', 'fees.approve'),
  ('00000000-0000-7000-9000-000000000009', 'fees.approve')
on conflict do nothing;

-- ===== commission_rate: category, band, reason =====
do $$ begin
  if exists (select 1 from pricing.commission_rate where scope = 'category_band') then
    raise exception '0130: category_band rows already exist (old min-max scope_id); migrate them by hand before this migration';
  end if;
end $$;
alter table pricing.commission_rate
  add column category_id     uuid,
  add column band_min_paise  bigint,
  add column band_max_paise  bigint,
  add column reason          text;
alter table pricing.commission_rate
  add constraint commission_rate_band_shape check (
    (scope = 'category_band'
       and category_id is not null and band_min_paise is not null and band_min_paise >= 0
       and (band_max_paise is null or band_max_paise >= band_min_paise)
       and scope_id = category_id::text || ':' || band_min_paise::text || '-' || coalesce(band_max_paise::text, ''))
    or (scope <> 'category_band' and category_id is null and band_min_paise is null and band_max_paise is null)),
  add constraint commission_rate_reason_len check (reason is null or char_length(reason) between 3 and 500),
  add constraint commission_rate_bands_disjoint
    exclude using gist (category_id with =, int8range(band_min_paise, band_max_paise, '[]') with &&, valid with &&) where (scope = 'category_band');

-- ===== staff proposals (maker side) =====
create table pricing.commission_rate_proposal (
  id              bigint generated always as identity primary key,
  scope           text   not null check (scope in ('product', 'category_band', 'category', 'platform')),
  scope_id        text   not null,
  category_id     uuid,
  band_min_paise  bigint,
  band_max_paise  bigint,
  proposed_bps    int    not null check (proposed_bps between 0 and 5000),
  valid_from      timestamptz,                                        -- null = "as soon as it is approved" (decreases only)
  reason          text   not null check (char_length(btrim(reason)) between 3 and 500),
  increase        boolean not null default false,                     -- measured at proposal time with the real lookup
  rising_listings int    not null default 0,
  affected_listings int  not null default 0,
  status          text   not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  created_by      uuid   not null,
  created_at      timestamptz not null default now(),
  decided_by      uuid,
  decided_at      timestamptz,
  decision_reason text,
  rate_id         bigint references pricing.commission_rate(id) on delete restrict,
  check ((status = 'pending') = (decided_at is null)),
  check (status in ('pending', 'withdrawn') or decided_by is distinct from created_by),     -- maker != checker
  check ((scope = 'category_band' and category_id is not null and band_min_paise is not null and band_min_paise >= 0
          and (band_max_paise is null or band_max_paise >= band_min_paise))
      or (scope <> 'category_band' and band_min_paise is null and band_max_paise is null))
);
create unique index commission_proposal_one_pending on pricing.commission_rate_proposal (scope, scope_id) where status = 'pending';
create index commission_proposal_status on pricing.commission_rate_proposal (status, created_at desc);
create index commission_proposal_rate on pricing.commission_rate_proposal (rate_id) where rate_id is not null;
alter table pricing.commission_rate_proposal enable row level security;     -- no policy, no client grant
alter table pricing.commission_rate_proposal owner to r_pricing;

-- ===== the money rule =====
create function pricing.commission_paise(p_base_paise bigint, p_bps int) returns bigint
language plpgsql immutable set search_path = '' as $$
begin
  if p_base_paise is null or p_bps is null or p_base_paise < 0 or p_bps not between 0 and 5000 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  return (p_base_paise * p_bps::bigint) / 10000;        -- floor, the rule settlement computes inline today (0035, 0063, 0073, 0118)
end $$;
revoke all on function pricing.commission_paise(bigint, int) from public, anon, authenticated, service_role;

-- ===== the lookup =====
-- p_price_paise null = the product's lowest active SKU price at p_at (variants share one rate). A band needs a price: no price and a band in force
-- raises price_required rather than guessing.
create function pricing.commission_rate_for(p_product uuid, p_category uuid, p_at timestamptz, p_price_paise bigint default null)
returns table (rate_id bigint, rate_bps int, scope text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_cat uuid := p_category;
  v_price bigint := p_price_paise;
  v_id bigint; v_bps int; v_i int;
begin
  if p_at is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if p_product is not null then
    select cr.id, cr.rate_bps into v_id, v_bps from pricing.commission_rate cr
     where cr.scope = 'product' and cr.scope_id = p_product::text and cr.approved_by is not null and cr.valid @> p_at
     order by lower(cr.valid) desc, cr.id desc limit 1;
    if v_id is not null then return query select v_id, v_bps, 'product'::text; return; end if;
  end if;
  for v_i in 1..7 loop
    exit when v_cat is null;
    if exists (select 1 from pricing.commission_rate cr
                where cr.scope = 'category_band' and cr.category_id = v_cat and cr.approved_by is not null and cr.valid @> p_at) then
      if v_price is null and p_product is not null then
        select min(pr.selling_paise) into v_price from catalog.sku s
          join pricing.price pr on pr.sku_id = s.id and pr.valid @> p_at where s.product_id = p_product and s.active;
      end if;
      if v_price is null then raise exception 'price_required' using errcode = 'P0001'; end if;
      select cr.id, cr.rate_bps into v_id, v_bps from pricing.commission_rate cr
       where cr.scope = 'category_band' and cr.category_id = v_cat and cr.approved_by is not null and cr.valid @> p_at
         and v_price >= cr.band_min_paise and (cr.band_max_paise is null or v_price <= cr.band_max_paise)
       order by lower(cr.valid) desc, cr.id desc limit 1;
      if v_id is not null then return query select v_id, v_bps, 'category_band'::text; return; end if;
    end if;
    select cr.id, cr.rate_bps into v_id, v_bps from pricing.commission_rate cr
     where cr.scope = 'category' and cr.scope_id = v_cat::text and cr.approved_by is not null and cr.valid @> p_at
     order by lower(cr.valid) desc, cr.id desc limit 1;
    if v_id is not null then return query select v_id, v_bps, 'category'::text; return; end if;
    select c.parent_id into v_cat from catalog.category c where c.id = v_cat;
  end loop;
  select cr.id, cr.rate_bps into v_id, v_bps from pricing.commission_rate cr
   where cr.scope = 'platform' and cr.scope_id = 'platform' and cr.approved_by is not null and cr.valid @> p_at
   order by lower(cr.valid) desc, cr.id desc limit 1;
  if v_id is null then raise exception 'commission_rate_missing' using errcode = 'P0001', detail = coalesce('product ' || p_product::text, 'category'); end if;
  return query select v_id, v_bps, 'platform'::text;
end $$;
revoke all on function pricing.commission_rate_for(uuid, uuid, timestamptz, bigint) from public, anon, authenticated, service_role;

-- Display paths (staff product search, seller list, simulations) must not fail on one listing that has no active price while a band is in force:
-- they use this wrapper, which returns no row instead of raising. Orders and the calculator use commission_rate_for directly.
create function pricing.commission_rate_try(p_product uuid, p_category uuid, p_at timestamptz, p_price_paise bigint default null)
returns table (rate_id bigint, rate_bps int, scope text)
language plpgsql stable security definer set search_path = '' as $$
begin
  return query select f.rate_id, f.rate_bps, f.scope from pricing.commission_rate_for(p_product, p_category, p_at, p_price_paise) f;
exception when others then
  return;
end $$;
revoke all on function pricing.commission_rate_try(uuid, uuid, timestamptz, bigint) from public, anon, authenticated, service_role;

-- ===== the notice period (config, NO seeded row) =====
create function pricing.notice_days(p_at timestamptz) returns int
language sql stable security definer set search_path = '' as $$
  select (c.value #>> '{}')::int from platform.config_value c
   where c.key = 'commission.notice_days' and c.scope = 'global' and c.approved_by is not null and c.valid @> p_at
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,3}$'
   order by lower(c.valid) desc, c.id desc limit 1
$$;
revoke all on function pricing.notice_days(timestamptz) from public, anon, authenticated, service_role;

-- ===== the real before / after of a change =====
-- Volatile on purpose: it INSERTS the candidate row (closing the open one) inside a sub-transaction, runs the real lookup for every active SKU of every
-- live listing in scope (live = published or paused; the band is judged on each SKU's own price, as place_order does), and rolls the sub-transaction back.
-- Nothing persists. At most c_cap SKUs are measured; above that `capped` is true and the answer is a sound bound: nobody can pay more when the proposed
-- rate is not above the lowest rate in force anywhere. A SKU whose rate cannot be read counts as `unknown` and, like a rise, makes the change an increase.
create function pricing.fee_effect(p_scope text, p_scope_id text, p_category uuid, p_min bigint, p_max bigint, p_bps int, p_from timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  c_cap constant int := 5000;
  v_prod uuid[]; v_cats uuid[]; v_price bigint[]; v_before int[]; v_after int[]; v_rising uuid[] := '{}'; v_falling uuid[] := '{}';
  v_n int; v_i int; v_unknown int := 0; v_max int := 0; v_capped boolean := false; v_b int; v_a int; v_scope_cat uuid; v_floor int; v_inc boolean;
begin
  perform set_config('lock_timeout', '3s', true);              -- a preview must not queue behind an approval
  v_scope_cat := case when p_scope = 'category' then p_scope_id::uuid when p_scope = 'category_band' then p_category else null end;
  select array_agg(x.pid), array_agg(x.cid), array_agg(x.price) into v_prod, v_cats, v_price from (
    with recursive sub(id, d) as (select c.id, 0 from catalog.category c where c.id = v_scope_cat
                                  union all select c.id, s.d + 1 from catalog.category c join sub s on c.parent_id = s.id where s.d < 6)
    select p.id as pid, p.category_id as cid, pr.selling_paise as price
      from catalog.product p
      join catalog.sku k on k.product_id = p.id and k.active
      left join pricing.price pr on pr.sku_id = k.id and pr.valid @> p_from
     where p.status in ('published', 'paused')
       and (p_scope = 'platform'
            or (p_scope = 'product' and p.id::text = p_scope_id)
            or (p_scope in ('category', 'category_band') and p.category_id in (select id from sub)))
     order by p.id, k.id limit c_cap + 1) x;
  v_n := coalesce(cardinality(v_prod), 0);
  if v_n > c_cap then v_capped := true; v_n := c_cap; end if;
  v_before := array[]::int[]; v_after := array[]::int[];
  for v_i in 1..v_n loop
    v_b := null;
    select f.rate_bps into v_b from pricing.commission_rate_try(v_prod[v_i], v_cats[v_i], p_from, v_price[v_i]) f;
    v_before := v_before || coalesce(v_b, -1);
  end loop;
  begin
    update pricing.commission_rate cr set valid = tstzrange(lower(cr.valid), p_from, '[)')
     where cr.scope = p_scope and cr.scope_id = p_scope_id and cr.valid @> p_from and lower(cr.valid) < p_from;
    insert into pricing.commission_rate (scope, scope_id, category_id, band_min_paise, band_max_paise, rate_bps, valid, created_by, approved_by)
    values (p_scope, p_scope_id, p_category, p_min, p_max, p_bps, tstzrange(p_from, null, '[)'),
            '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002');
    for v_i in 1..v_n loop
      v_a := null;
      select f.rate_bps into v_a from pricing.commission_rate_try(v_prod[v_i], v_cats[v_i], p_from, v_price[v_i]) f;
      v_after := v_after || coalesce(v_a, -1);
    end loop;
    raise exception '__fee_effect_rollback__' using errcode = 'P0001';
  exception
    when raise_exception then
      if sqlerrm <> '__fee_effect_rollback__' then raise; end if;
    when exclusion_violation then
      raise exception 'overlaps_existing' using errcode = 'P0001';
  end;
  for v_i in 1..v_n loop
    if v_after[v_i] < 0 or v_before[v_i] < 0 then v_unknown := v_unknown + 1;
    elsif v_after[v_i] > v_before[v_i] then v_rising := v_rising || v_prod[v_i]; v_max := greatest(v_max, v_after[v_i] - v_before[v_i]);
    elsif v_after[v_i] < v_before[v_i] then v_falling := v_falling || v_prod[v_i]; end if;
  end loop;
  if v_capped then
    select min(cr.rate_bps) into v_floor from pricing.commission_rate cr where cr.approved_by is not null and cr.valid @> p_from;
    v_inc := p_bps > coalesce(v_floor, 0);
  else
    v_inc := cardinality(v_rising) > 0 or v_unknown > 0;
  end if;
  return jsonb_build_object('affected', (select count(distinct x) from unnest(v_prod[1:v_n]) x),
                            'rising', (select count(distinct x) from unnest(v_rising) x), 'falling', (select count(distinct x) from unnest(v_falling) x),
                            'unknown', v_unknown, 'max_rise_bps', v_max, 'capped', v_capped, 'increase', v_inc);
end $$;
revoke all on function pricing.fee_effect(text, text, uuid, bigint, bigint, int, timestamptz) from public, anon, authenticated, service_role;

-- ===== target validation shared by preview, propose and decide =====
create function pricing.fee_target(p_scope text, p_product uuid, p_category uuid, p_min bigint, p_max bigint)
returns table (scope_id text, category_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_scope = 'platform' then
    if p_product is not null or p_category is not null or p_min is not null or p_max is not null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    return query select 'platform'::text, null::uuid;
  elsif p_scope = 'product' then
    if p_product is null or p_category is not null or p_min is not null or p_max is not null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    if not exists (select 1 from catalog.product p where p.id = p_product) then raise exception 'not_found' using errcode = 'P0001'; end if;
    return query select p_product::text, null::uuid;
  elsif p_scope = 'category' then
    if p_category is null or p_product is not null or p_min is not null or p_max is not null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    if not exists (select 1 from catalog.category c where c.id = p_category) then raise exception 'not_found' using errcode = 'P0001'; end if;
    return query select p_category::text, null::uuid;
  elsif p_scope = 'category_band' then
    if p_category is null or p_product is not null or p_min is null or p_min < 0 or p_min > 10000000000
       or (p_max is not null and (p_max < p_min or p_max > 10000000000)) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    if not exists (select 1 from catalog.category c where c.id = p_category) then raise exception 'not_found' using errcode = 'P0001'; end if;
    return query select p_category::text || ':' || p_min::text || '-' || coalesce(p_max::text, ''), p_category;
  else
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
end $$;
revoke all on function pricing.fee_target(text, uuid, uuid, bigint, bigint) from public, anon, authenticated, service_role;

-- ===== the checks every change goes through, at proposal AND at approval =====
-- fee_check_shape: overlap with a scheduled or finite row, the same rate already in force, an overlapping band. p_from is never null here.
create function pricing.fee_check_shape(p_scope text, p_scope_id text, p_category uuid, p_min bigint, p_max bigint, p_bps int, p_from timestamptz)
returns void
language plpgsql stable security definer set search_path = '' as $$
declare l pricing.commission_rate%rowtype;
begin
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
revoke all on function pricing.fee_check_shape(text, text, uuid, bigint, bigint, int, timestamptz) from public, anon, authenticated, service_role;

create function pricing.fee_check_change(p_scope text, p_scope_id text, p_category uuid, p_min bigint, p_max bigint, p_bps int, p_from timestamptz, p_from_given boolean)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_eff jsonb; v_days int;
begin
  perform pricing.fee_check_shape(p_scope, p_scope_id, p_category, p_min, p_max, p_bps, p_from);
  v_eff := pricing.fee_effect(p_scope, p_scope_id, p_category, p_min, p_max, p_bps, p_from);
  if (v_eff ->> 'increase')::boolean then
    v_days := pricing.notice_days(now());
    if v_days is null then raise exception 'notice_period_not_set' using errcode = 'P0001'; end if;
    if not p_from_given or p_from < now() + make_interval(days => v_days) then raise exception 'notice_too_short' using errcode = 'P0001'; end if;
  end if;
  return v_eff;
end $$;
revoke all on function pricing.fee_check_change(text, text, uuid, bigint, bigint, int, timestamptz, boolean) from public, anon, authenticated, service_role;

-- ===== staff reads =====
create function api.fees_categories() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not ((select api.has_permission('fees.edit')) or (select api.has_permission('fees.approve'))) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'parent_id', c.parent_id, 'path', c.path)
                                                               order by c.path nulls last, c.name)
                                                 from (select * from catalog.category where active order by sort_order, name limit 500) c), '[]'::jsonb));
end $$;
revoke all on function api.fees_categories() from public, anon, service_role;
grant execute on function api.fees_categories() to authenticated;

create function api.fees_find_products(p_q text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_q text := btrim(coalesce(p_q, ''));
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not ((select api.has_permission('fees.edit')) or (select api.has_permission('fees.approve'))) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if char_length(v_q) < 2 or char_length(v_q) > 60 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_q := replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_');
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'category_name', x.cname, 'status', x.status,
                                        'rate_bps', (select f.rate_bps from pricing.commission_rate_try(x.id, x.category_id, now()) f)) order by x.title, x.id)
      from (select p.id, p.title, p.category_id, p.status, c.name as cname from catalog.product p join catalog.category c on c.id = p.category_id
             where lower(p.title) like v_q || '%' escape '\' order by p.title, p.id limit 20) x), '[]'::jsonb));
end $$;
revoke all on function api.fees_find_products(text) from public, anon, service_role;
grant execute on function api.fees_find_products(text) to authenticated;

create function api.fees_list_rates(p_status text default 'current', p_scope text default null, p_limit int default 25, p_after jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_limit int; v_from timestamptz; v_id bigint; v_items jsonb; v_n int; v_next jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not ((select api.has_permission('fees.edit')) or (select api.has_permission('fees.approve'))) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_status is null or p_status not in ('current', 'scheduled', 'expired', 'all') or p_limit is null or p_limit < 1
     or (p_scope is not null and p_scope not in ('product', 'category_band', 'category', 'platform')) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin v_from := (p_after ->> 'from')::timestamptz; v_id := (p_after ->> 'id')::bigint;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
    if v_from is null or v_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'scope', x.scope, 'scope_id', x.scope_id, 'scope_label', x.label, 'category_id', x.category_id,
           'band_min_paise', x.band_min_paise, 'band_max_paise', x.band_max_paise, 'rate_bps', x.rate_bps,
           'valid_from', lower(x.valid), 'valid_to', case when upper_inf(x.valid) then null else upper(x.valid) end,
           'status', case when lower(x.valid) > now() then 'scheduled' when x.valid @> now() then 'active' else 'expired' end,
           'reason', x.reason,
           'made_by', case when x.created_by in ('00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002') then 'system'
                           when x.created_by = v_uid then 'you' else 'staff' end,
           'approved_by_you', x.approved_by = v_uid) order by lower(x.valid) desc, x.id desc), '[]'::jsonb), count(*)::int
    into v_items, v_n
    from (select r.*, case r.scope when 'product' then (select p.title from catalog.product p where p.id::text = r.scope_id)
                                   when 'category' then (select c.name from catalog.category c where c.id::text = r.scope_id)
                                   when 'category_band' then (select c.name from catalog.category c where c.id = r.category_id)
                                   else null end as label
            from pricing.commission_rate r
           where r.approved_by is not null
             and (p_scope is null or r.scope = p_scope)
             and (p_status = 'all'
                  or (p_status = 'current' and r.valid @> now())
                  or (p_status = 'scheduled' and lower(r.valid) > now())
                  or (p_status = 'expired' and not upper_inf(r.valid) and upper(r.valid) <= now()))
             and (p_after is null or (lower(r.valid), r.id) < (v_from, v_id))
           order by lower(r.valid) desc, r.id desc limit v_limit + 1) x;
  if v_n > v_limit then
    v_items := (select jsonb_agg(e) from (select e from jsonb_array_elements(v_items) with ordinality t(e, o) where o <= v_limit order by o) q);
    v_next := jsonb_build_object('from', v_items -> (v_limit - 1) ->> 'valid_from', 'id', (v_items -> (v_limit - 1) ->> 'id')::bigint);
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next);
end $$;
revoke all on function api.fees_list_rates(text, text, int, jsonb) from public, anon, service_role;
grant execute on function api.fees_list_rates(text, text, int, jsonb) to authenticated;

create function api.fees_proposals(p_status text default 'pending', p_limit int default 50) returns jsonb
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
              from pricing.commission_rate_proposal p where p_status = 'all' or p.status = p_status
             order by p.created_at desc, p.id desc limit least(p_limit, 100)) q), '[]'::jsonb));
end $$;
revoke all on function api.fees_proposals(text, int) from public, anon, service_role;
grant execute on function api.fees_proposals(text, int) to authenticated;

-- how many live listings a change touches, and how many would pay more (the real lookup, nothing is written)
create function api.fees_preview_change(p_scope text, p_product_id uuid, p_category_id uuid, p_band_min bigint, p_band_max bigint, p_bps int, p_valid_from timestamptz default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_t record; v_from timestamptz := coalesce(p_valid_from, now());
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('fees.edit')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_bps is null or p_bps not between 0 and 5000 or v_from < now() - interval '1 minute' or v_from > now() + interval '2 years' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into v_t from pricing.fee_target(p_scope, p_product_id, p_category_id, p_band_min, p_band_max);
  perform pricing.fee_check_shape(p_scope, v_t.scope_id, v_t.category_id, p_band_min, p_band_max, p_bps, greatest(v_from, now()));
  return pricing.fee_effect(p_scope, v_t.scope_id, v_t.category_id, p_band_min, p_band_max, p_bps, greatest(v_from, now()))
         || jsonb_build_object('notice_days', pricing.notice_days(now()));
end $$;
revoke all on function api.fees_preview_change(text, uuid, uuid, bigint, bigint, int, timestamptz) from public, anon, service_role;
grant execute on function api.fees_preview_change(text, uuid, uuid, bigint, bigint, int, timestamptz) to authenticated;

-- ===== staff writes =====
create function api.fees_propose(p_scope text, p_product_id uuid, p_category_id uuid, p_band_min bigint, p_band_max bigint, p_bps int, p_valid_from timestamptz, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_t record; v_reason text := btrim(coalesce(p_reason, '')); v_eff jsonb; v_id bigint;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('fees.edit')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_bps is null or p_bps not between 0 and 5000 or char_length(v_reason) not between 3 and 500
     or (p_valid_from is not null and p_valid_from > now() + interval '2 years') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if p_valid_from is not null and p_valid_from <= now() then raise exception 'valid_from_passed' using errcode = 'P0001'; end if;
  select * into v_t from pricing.fee_target(p_scope, p_product_id, p_category_id, p_band_min, p_band_max);
  if exists (select 1 from pricing.commission_rate_proposal q where q.scope = p_scope and q.scope_id = v_t.scope_id and q.status = 'pending') then
    raise exception 'proposal_pending' using errcode = 'P0001';
  end if;
  v_eff := pricing.fee_check_change(p_scope, v_t.scope_id, v_t.category_id, p_band_min, p_band_max, p_bps, coalesce(p_valid_from, now()), p_valid_from is not null);
  begin
    insert into pricing.commission_rate_proposal (scope, scope_id, category_id, band_min_paise, band_max_paise, proposed_bps, valid_from, reason, increase,
                                                  rising_listings, affected_listings, created_by)
    values (p_scope, v_t.scope_id, v_t.category_id, p_band_min, p_band_max, p_bps, p_valid_from, v_reason, (v_eff ->> 'increase')::boolean,
            (v_eff ->> 'rising')::int, (v_eff ->> 'affected')::int, v_uid) returning id into v_id;
  exception when unique_violation then raise exception 'proposal_pending' using errcode = 'P0001';       -- two proposals raced
  end;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, after)
  values (v_uid, 'staff', 'pricing.commission.propose', 'pricing.commission_rate_proposal', v_id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('scope', p_scope, 'scope_id', v_t.scope_id, 'rate_bps', p_bps, 'valid_from', p_valid_from, 'increase', v_eff -> 'increase', 'affected', v_eff -> 'affected'));
  return jsonb_build_object('id', v_id, 'status', 'pending', 'increase', v_eff -> 'increase', 'affected_listings', v_eff -> 'affected', 'rising_listings', v_eff -> 'rising');
end $$;
revoke all on function api.fees_propose(text, uuid, uuid, bigint, bigint, int, timestamptz, text) from public, anon, service_role;
grant execute on function api.fees_propose(text, uuid, uuid, bigint, bigint, int, timestamptz, text) to authenticated;

create function api.fees_withdraw(p_proposal_id bigint) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p pricing.commission_rate_proposal%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('fees.edit')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_proposal_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into p from pricing.commission_rate_proposal q where q.id = p_proposal_id for update;
  if not found or p.created_by <> v_uid then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  update pricing.commission_rate_proposal set status = 'withdrawn', decided_at = now() where id = p.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (v_uid, 'staff', 'pricing.commission.withdraw', 'pricing.commission_rate_proposal', p.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('scope', p.scope, 'scope_id', p.scope_id));
  return jsonb_build_object('id', p.id, 'status', 'withdrawn');
end $$;
revoke all on function api.fees_withdraw(bigint) from public, anon, service_role;
grant execute on function api.fees_withdraw(bigint) to authenticated;

create function api.fees_decide(p_proposal_id bigint, p_decision text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); p pricing.commission_rate_proposal%rowtype; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_from timestamptz; v_eff jsonb; v_rate bigint; v_before jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('fees.approve')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_proposal_id is null or p_decision is null or p_decision not in ('approve', 'reject') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('pricing.commission_rate'));                 -- one decision at a time, so closing and inserting cannot interleave
  select * into p from pricing.commission_rate_proposal q where q.id = p_proposal_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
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
  v_eff := pricing.fee_check_change(p.scope, p.scope_id, p.category_id, p.band_min_paise, p.band_max_paise, p.proposed_bps, v_from, p.valid_from is not null);
  select jsonb_build_object('rate_id', r.id, 'rate_bps', r.rate_bps) into v_before from pricing.commission_rate r
   where r.scope = p.scope and r.scope_id = p.scope_id and r.valid @> v_from and lower(r.valid) < v_from;
  begin
    update pricing.commission_rate r set valid = tstzrange(lower(r.valid), v_from, '[)')
     where r.scope = p.scope and r.scope_id = p.scope_id and r.valid @> v_from and lower(r.valid) < v_from;
    insert into pricing.commission_rate (scope, scope_id, category_id, band_min_paise, band_max_paise, rate_bps, valid, created_by, approved_by, reason)
    values (p.scope, p.scope_id, p.category_id, p.band_min_paise, p.band_max_paise, p.proposed_bps, tstzrange(v_from, null, '[)'), p.created_by, v_uid, p.reason)
    returning id into v_rate;
  exception when exclusion_violation then raise exception 'overlaps_existing' using errcode = 'P0001';
  end;
  update pricing.commission_rate_proposal set status = 'approved', decided_by = v_uid, decided_at = now(), decision_reason = v_reason, rate_id = v_rate where id = p.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'staff', 'pricing.commission.approve', 'pricing.commission_rate_proposal', p.id::text, v_reason, nullif(current_setting('app.request_id', true), ''), v_before,
          jsonb_build_object('scope', p.scope, 'scope_id', p.scope_id, 'rate_bps', p.proposed_bps, 'valid_from', v_from, 'rate_id', v_rate,
                             'affected', v_eff -> 'affected', 'rising', v_eff -> 'rising'));
  return jsonb_build_object('id', p.id, 'status', 'approved', 'rate_id', v_rate, 'valid_from', v_from);
end $$;
revoke all on function api.fees_decide(bigint, text, text) from public, anon, service_role;
grant execute on function api.fees_decide(bigint, text, text) to authenticated;

-- ===== seller reads =====
-- the next rate this listing will pay and when, from the approved rows that start in the future (one step ahead)
create function pricing.upcoming_rate(p_product uuid, p_category uuid, p_price_paise bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_at timestamptz; v_cur int; v_next int; v_cats uuid[];
begin
  select array_agg(u.id) into v_cats from (
    with recursive up(id, d) as (select p_category, 0 union all select c.parent_id, up.d + 1 from up join catalog.category c on c.id = up.id
                                  where c.parent_id is not null and up.d < 6) select id from up) u;
  select f.rate_bps into v_cur from pricing.commission_rate_try(p_product, p_category, now(), p_price_paise) f;
  if v_cur is null then return null; end if;
  -- every future start that can touch this listing, earliest first (at most 10); the first one that CHANGES the rate is the upcoming change
  for v_at in
    select distinct lower(r.valid) from pricing.commission_rate r
     where r.approved_by is not null and lower(r.valid) > now()
       and ((r.scope = 'product' and r.scope_id = p_product::text) or r.scope = 'platform'
            or (r.scope = 'category' and r.scope_id = any (select x::text from unnest(v_cats) x))
            or (r.scope = 'category_band' and r.category_id = any (v_cats)))
     order by 1 limit 10
  loop
    select f.rate_bps into v_next from pricing.commission_rate_try(p_product, p_category, v_at, p_price_paise) f;
    if v_next is not null and v_next <> v_cur then return jsonb_build_object('rate_bps', v_next, 'from', v_at); end if;
  end loop;
  return null;
end $$;
revoke all on function pricing.upcoming_rate(uuid, uuid, bigint) from public, anon, authenticated, service_role;

create function api.seller_commission_rates(p_product_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_sellers uuid[];
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_product_ids is null or cardinality(p_product_ids) > 100 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_sellers := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  if cardinality(v_sellers) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object('product_id', p.id, 'rate_bps', f.rate_bps, 'rate_scope', f.scope,
                                        'upcoming', case when f.rate_bps is null then null else pricing.upcoming_rate(p.id, p.category_id, null) end) order by p.id)
      from catalog.product p left join lateral pricing.commission_rate_try(p.id, p.category_id, now()) f on true
     where p.id = any (p_product_ids) and p.seller_id = any (v_sellers)), '[]'::jsonb));
end $$;
revoke all on function api.seller_commission_rates(uuid[]) from public, anon, service_role;
grant execute on function api.seller_commission_rates(uuid[]) to authenticated;

-- The calculator. The band is judged on the typed price (the price of the SKU being sold, as place_order does). Product given: its category; none: the
-- category of a new listing. Commission = pricing.commission_paise(price x qty, rate): the same rule settlement uses. GST, TCS, TDS and delivery are NOT
-- in it [VERIFY - CA].
create function api.commission_quote(p_product_id uuid, p_category_id uuid, p_price_paise bigint, p_qty int default 1) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_sellers uuid[]; v_staff boolean; v_cat uuid := p_category_id; f record; v_base bigint; v_comm bigint;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_price_paise is null or p_price_paise < 1 or p_price_paise > 10000000000 or p_qty is null or p_qty < 1 or p_qty > 10000
     or (p_product_id is null and p_category_id is null) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_staff := (select api.has_permission('fees.edit')) or (select api.has_permission('fees.approve'));
  v_sellers := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  if not v_staff and cardinality(v_sellers) = 0 then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_product_id is not null then
    select p.category_id into v_cat from catalog.product p where p.id = p_product_id and (v_staff or p.seller_id = any (v_sellers));
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  elsif not exists (select 1 from catalog.category c where c.id = v_cat) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select * into f from pricing.commission_rate_for(p_product_id, v_cat, now(), p_price_paise);
  v_base := p_price_paise * p_qty;
  v_comm := pricing.commission_paise(v_base, f.rate_bps);
  return jsonb_build_object('rate_bps', f.rate_bps, 'rate_scope', f.scope, 'qty', p_qty, 'base_paise', v_base, 'commission_paise', v_comm,
                            'take_home_paise', v_base - v_comm, 'upcoming', pricing.upcoming_rate(p_product_id, v_cat, p_price_paise),
                            'not_included', jsonb_build_array('gst', 'tcs', 'tds', 'delivery'));
end $$;
revoke all on function api.commission_quote(uuid, uuid, bigint, int) from public, anon, service_role;
grant execute on function api.commission_quote(uuid, uuid, bigint, int) to authenticated;

-- ===== place_order: 0120 text, ONLY the commission lookup block above is replaced =====
create or replace function api.place_order(
  p_idempotency_key      text,
  p_payment_method       text   default 'cod',
  p_address_id           uuid   default null,
  p_expected_total_paise bigint default null,
  p_delivery             jsonb  default null     -- 0109: per-seller delivery choice, see the header
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid           uuid := (select auth.uid());
  v_now           timestamptz := now();
  v_scope         text;
  v_hash          bytea;
  v_rows          int;
  v_old_hash      bytea;
  v_old_status    text;
  v_old_body      jsonb;

  v_hold_minutes  int := 15;                 -- PRD 5.2 / DBSCHEMA 25.6 default when reservation.hold_minutes is absent
  v_hold_cfg_id   bigint;
  v_ret_days      int;
  v_ret_cfg_id    bigint;
  v_cod_max       bigint;
  v_cod_max_id    bigint;
  v_cfg_ids       jsonb := '[]'::jsonb;

  v_cart_id       uuid;
  v_cart_ver      int;
  v_addr          record;
  v_addr_id       uuid;
  v_state         text;

  r               record;
  v_n             int := 0;
  v_line          jsonb;
  v_lines         jsonb := '[]'::jsonb;
  v_modes         text[];
  v_mode          text;
  v_rate_id       bigint;
  v_rate_bps      int;
  v_rate_ids      jsonb := '[]'::jsonb;
  v_returnable    boolean;
  v_customised    boolean;
  v_cust          jsonb;
  v_delta         bigint;
  v_tax_id        text;

  v_items_total   bigint;
  v_grand         bigint;
  v_order_id      uuid := gen_random_uuid();
  v_order_no      text;
  v_try           int := 0;
  v_placed_key    text;

  v_ship          record;
  v_ship_id       uuid;
  v_ship_ids      jsonb := '{}'::jsonb;
  v_ship_out      jsonb := '[]'::jsonb;
  v_item_id       uuid;
  v_l             record;
  v_s             record;
  v_loc           uuid;
  v_reserve       jsonb := '[]'::jsonb;
  v_seller_ids    jsonb;
  v_response      jsonb;
  v_prepaid       boolean;
  v_fees          jsonb := '{}'::jsonb;      -- seller id -> delivery fee (paise), 0118
  v_fee_total     bigint := 0;
  v_sfee          bigint;

  v_choice        jsonb := '{}'::jsonb;      -- 0109: the validated p_delivery
  v_cart_sellers  uuid[];
  v_plan          jsonb := '{}'::jsonb;      -- seller id -> { mode, slot, slot_label }
  v_offer         jsonb;
  v_pick          jsonb;
  v_sel           jsonb;
  v_slot          jsonb;
  v_ck            text;
  v_cv            jsonb;
  v_now_ts        timestamptz := now();
begin
  -- ---------- caller, input ----------
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_idempotency_key is null or length(p_idempotency_key) not between 1 and 128 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'idempotency key must be 1-128 characters';
  end if;
  if p_payment_method is null or p_payment_method not in ('cod', 'prepaid') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'payment_method must be cod or prepaid';
  end if;
  v_prepaid := (p_payment_method = 'prepaid');   -- 0041: prepaid is built (mock provider); the COD path below is unchanged

  -- ---------- 0109: shape of the delivery choice (strict; checked before anything is claimed or locked) ----------
  if p_delivery is not null then
    if jsonb_typeof(p_delivery) <> 'object' or length(p_delivery::text) > 2048 then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'delivery must be an object of at most 2048 characters';
    end if;
    for v_ck, v_cv in select * from jsonb_each(p_delivery) loop
      if v_ck !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or jsonb_typeof(v_cv) <> 'object' or v_cv = '{}'::jsonb
         or exists (select 1 from jsonb_object_keys(v_cv) k where k not in ('mode', 'slot')) then
        raise exception 'invalid_input' using errcode = 'P0001', detail = 'delivery entries are keyed by seller id and hold mode and/or slot';
      end if;
      if v_cv -> 'mode' is not null
         and (jsonb_typeof(v_cv -> 'mode') <> 'string' or (v_cv ->> 'mode') not in ('SELF', 'HYPERLOCAL', 'PICKUP', 'COURIER')) then
        raise exception 'invalid_input' using errcode = 'P0001', detail = 'unknown delivery mode';
      end if;
      if v_cv -> 'slot' is not null
         and (jsonb_typeof(v_cv -> 'slot') <> 'object'
              or exists (select 1 from jsonb_object_keys(v_cv -> 'slot') k where k not in ('day', 'index'))
              or jsonb_typeof(v_cv -> 'slot' -> 'day') is distinct from 'string'
              or jsonb_typeof(v_cv -> 'slot' -> 'index') is distinct from 'number'
              or (v_cv -> 'slot' ->> 'index') !~ '^[1-6]$') then
        raise exception 'invalid_input' using errcode = 'P0001', detail = 'slot is {day, index}';
      end if;
    end loop;
    v_choice := p_delivery;
  end if;

  -- ---------- idempotency: claim -> replay or conflict -> work -> store response (DBSCHEMA 4.1) ----------
  v_scope := 'place_order:' || v_uid::text;
  -- 0109: the delivery choice is part of the request; without one the hash is the old one (a replayed key keeps working)
  v_hash  := sha256(convert_to(
               (jsonb_build_object('payment_method', p_payment_method, 'address_id', p_address_id,
                                   'expected_total_paise', p_expected_total_paise)
                || case when p_delivery is null then '{}'::jsonb else jsonb_build_object('delivery', p_delivery) end)::text, 'UTF8'));
  insert into platform.idempotency_key (scope, key, request_hash, locked_until)
  values (v_scope, p_idempotency_key, v_hash, v_now + interval '60 seconds')
  on conflict (scope, key) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    select k.request_hash, k.status, k.response_body into v_old_hash, v_old_status, v_old_body
      from platform.idempotency_key k where k.scope = v_scope and k.key = p_idempotency_key;
    if v_old_hash is distinct from v_hash then
      raise exception 'idempotency_conflict' using errcode = 'P0001';
    end if;
    if v_old_status = 'completed' and v_old_body is not null then
      return v_old_body || jsonb_build_object('replayed', true);
    end if;
    raise exception 'request_in_progress' using errcode = 'P0001';
  end if;

  -- ---------- kill switch and config (read only rows that are approved and in force) ----------
  -- 0120: staff switches (platform.flag_on: a missing row or a read error means "not applied")
  if platform.flag_on('checkout.disabled') then
    raise exception 'checkout_disabled' using errcode = 'P0001';
  end if;
  if not v_prepaid and platform.flag_on('cod.disabled') then
    raise exception 'cod_not_available' using errcode = 'P0001';
  end if;

  select (c.value #>> '{}')::int, c.id into v_hold_minutes, v_hold_cfg_id
    from platform.config_value c
   where c.key = 'reservation.hold_minutes' and c.scope = 'global' and c.approved_by is not null and c.valid @> v_now
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,4}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_hold_cfg_id is null or v_hold_minutes <= 0 then
    v_hold_minutes := 15;                                  -- PRD 5.2 default
  else
    v_cfg_ids := v_cfg_ids || to_jsonb(v_hold_cfg_id);
  end if;

  select (c.value #>> '{}')::int, c.id into v_ret_days, v_ret_cfg_id
    from platform.config_value c
   where c.key = 'returns.window_days.default' and c.scope = 'global' and c.approved_by is not null and c.valid @> v_now
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,4}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_ret_cfg_id is not null then v_cfg_ids := v_cfg_ids || to_jsonb(v_ret_cfg_id); end if;   -- value stays null while [TBD]

  select (c.value #>> '{}')::bigint, c.id into v_cod_max, v_cod_max_id
    from platform.config_value c
   where c.key = 'cod.max_order_paise' and c.scope = 'global' and c.approved_by is not null and c.valid @> v_now
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,15}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_cod_max_id is not null then v_cfg_ids := v_cfg_ids || to_jsonb(v_cod_max_id); end if;

  -- ---------- cart (lock order: cart row first, then stock rows ascending inside inventory.reserve) ----------
  select c.id, c.version into v_cart_id, v_cart_ver
    from cart.cart c where c.user_id = v_uid and c.status = 'active' for update;
  if not found or not exists (select 1 from cart.cart_item ci where ci.cart_id = v_cart_id) then
    raise exception 'cart_empty' using errcode = 'P0001';
  end if;
  v_placed_key := 'place:' || v_cart_id::text || ':' || v_cart_ver::text;     -- business key, DBSCHEMA 11.2

  -- 0109: the choice may only name sellers that are in this cart, and never more keys than sellers
  select array_agg(distinct ci.seller_id) into v_cart_sellers from cart.cart_item ci where ci.cart_id = v_cart_id;
  if (select count(*) from jsonb_object_keys(v_choice)) > cardinality(v_cart_sellers) then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'more delivery entries than sellers in the cart';
  end if;
  for v_ck in select jsonb_object_keys(v_choice) loop
    if not (v_ck::uuid = any (v_cart_sellers)) then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'delivery names a seller that is not in the cart';
    end if;
  end loop;

  -- ---------- ship-to address (own, not deleted); snapshot below ----------
  v_addr_id := p_address_id;
  if v_addr_id is null then
    select cp.default_address_id into v_addr_id from parties.customer_profile cp where cp.user_id = v_uid;
    if v_addr_id is null then
      raise exception 'address_required' using errcode = 'P0001';
    end if;
  end if;
  select a.* into v_addr from parties.customer_address a
   where a.id = v_addr_id and a.user_id = v_uid and a.deleted_at is null;
  if not found then
    raise exception 'address_not_found' using errcode = 'P0001';
  end if;
  v_state := v_addr.state_code::text;

  -- ---------- revalidate every line with LIVE data; never added_price_paise ----------
  for r in
    select ci.id as cart_item_id, ci.sku_id, ci.seller_id as cart_seller_id, ci.qty, ci.customisation,
           k.id as k_id, k.active as sku_active, k.product_id, k.stock_type, k.lead_time_days, k.variant, k.handling_flags,
           p.seller_id as product_seller_id, p.category_id, p.title, p.hsn_code, p.status as product_status,
           l.id as listing_id,
           s.status as seller_status, s.tax_segment, s.home_state_code, s.legal_name, s.display_name,
           s.gstin, s.enrolment_number, s.udyam_number, s.cod_status,
           pr.id as price_id, pr.selling_paise, pr.mrp_paise,
           ds.modes
      from cart.cart_item ci
      left join catalog.sku k       on k.id = ci.sku_id
      left join catalog.product p   on p.id = k.product_id
      left join catalog.listing l   on l.product_id = p.id and l.status = 'live'
      left join parties.seller s    on s.id = ci.seller_id
      left join pricing.price pr    on pr.sku_id = ci.sku_id and pr.valid @> v_now
      left join parties.seller_delivery_settings ds on ds.seller_id = ci.seller_id
     where ci.cart_id = v_cart_id
     order by ci.created_at, ci.id
  loop
    v_n := v_n + 1;
    if r.k_id is null or not r.sku_active or r.product_status is distinct from 'published' or r.listing_id is null
       or r.seller_status is distinct from 'approved' or r.product_seller_id is distinct from r.cart_seller_id
       or r.price_id is null then
      raise exception 'unavailable' using errcode = 'P0001', detail = 'sku ' || r.sku_id::text;
    end if;
    -- 0120: a category staff switched off (catalog.category.active, the flag search and the product page already obey)
    if not exists (select 1 from catalog.category cat where cat.id = r.category_id and cat.active) then
      raise exception 'unavailable' using errcode = 'P0001', detail = 'category of sku ' || r.sku_id::text;
    end if;
    -- 0120: COD switched off for this shop
    if not v_prepaid and platform.seller_switch_on('cod', r.cart_seller_id) then
      raise exception 'cod_not_available' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
    end if;

    v_customised := r.customisation <> '{}'::jsonb;
    if not v_prepaid and (r.stock_type = 'made_to_order' or v_customised) then
      raise exception 'cod_not_available' using errcode = 'P0001',
        detail = 'made-to-order or customised item is prepaid only (PRD 5.3); sku ' || r.sku_id::text;
    end if;
    -- 0083: the values are re-validated against the LIVE field definitions (required, choices, max_len); the delta is billed
    v_cust := catalog.validate_customisation(r.product_id, r.customisation);
    v_delta := (v_cust ->> 'delta_paise')::bigint;

    -- Segment B and C sellers sell intra-state only (DBSCHEMA 6 / 11 intra-state lock)
    if r.tax_segment in ('B', 'C') and r.home_state_code::text is distinct from v_state then
      raise exception 'interstate_not_allowed' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
    end if;

    v_tax_id := coalesce(r.gstin, r.enrolment_number, r.udyam_number);
    if v_tax_id is null then
      raise exception 'seller_tax_id_missing' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
    end if;

    -- delivery mode (0109, PRD 5.9): the one serviceability rule, once per seller. Never a silent fallback to a mode that was not offered.
    if v_plan -> r.cart_seller_id::text is null then
      v_offer := parties.delivery_offer(r.cart_seller_id, v_addr.pincode::text, v_now_ts);
      if v_offer ->> 'recommended' is null then
        raise exception 'delivery_mode_unavailable' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
      end if;
      v_sel  := v_choice -> r.cart_seller_id::text;
      v_mode := coalesce(v_sel ->> 'mode', v_offer ->> 'recommended');
      if not (v_offer -> 'offered' @> to_jsonb(v_mode)) then
        raise exception 'delivery_choice_invalid' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
      end if;
      v_pick := null;
      if v_sel -> 'slot' is not null then
        if v_mode <> 'SELF' then
          raise exception 'invalid_input' using errcode = 'P0001', detail = 'a delivery slot is only for SELF; seller ' || r.cart_seller_id::text;
        end if;
        v_pick := parties.resolve_delivery_slot(v_offer, v_sel -> 'slot' ->> 'day', (v_sel -> 'slot' ->> 'index')::int, v_now_ts);
        if v_pick is null then
          raise exception 'delivery_slot_invalid' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
        end if;
      end if;
      v_plan := v_plan || jsonb_build_object(r.cart_seller_id::text,
                  jsonb_build_object('mode', v_mode, 'slot', v_pick ->> 'range', 'slot_label', v_pick ->> 'label'));
    end if;
    v_mode := v_plan -> r.cart_seller_id::text ->> 'mode';
    if not v_prepaid and v_mode = 'SELF' and r.cod_status is distinct from 'enabled' then
      raise exception 'cod_not_available' using errcode = 'P0001',
        detail = 'seller ' || r.cart_seller_id::text || ' self-delivery COD is not enabled';
    end if;

    -- commission lookup (0130): the ONE function pricing.commission_rate_for = product -> per category level (nearest first: price band, then the
    -- category row) -> platform; approved rows, valid @> the order placed time. No row at all raises commission_rate_missing inside it (never a default).
    select x.rate_id, x.rate_bps into v_rate_id, v_rate_bps from pricing.commission_rate_for(r.product_id, r.category_id, v_now, r.selling_paise) x;
    if not v_rate_ids @> to_jsonb(v_rate_id) then v_rate_ids := v_rate_ids || to_jsonb(v_rate_id); end if;

    v_returnable := not ('perishable' = any (r.handling_flags));   -- PRD 4: perishable items are not returnable for change of mind

    v_line := jsonb_build_object(
      'line_no', v_n, 'seller_id', r.cart_seller_id, 'product_id', r.product_id, 'sku_id', r.sku_id, 'qty', r.qty,
      'title', r.title, 'variant', r.variant, 'customisation', v_cust -> 'snapshot', 'delta', v_delta,
      'legal_name', coalesce(r.legal_name, r.display_name), 'tax_id', v_tax_id, 'segment', r.tax_segment,
      'hsn', r.hsn_code, 'mrp', r.mrp_paise + v_delta, 'unit', r.selling_paise + v_delta, 'line_total', (r.selling_paise + v_delta) * r.qty,
      'commission_bps', v_rate_bps, 'commission_rate_id', v_rate_id,
      'stock_type', r.stock_type, 'lead_time_days', r.lead_time_days,
      'return_policy', jsonb_build_object('window_days', v_ret_days, 'returnable', v_returnable, 'reasons', '[]'::jsonb),
      'delivery_mode', v_mode);
    v_lines := v_lines || jsonb_build_array(v_line);
  end loop;

  -- ---------- totals. PLACEHOLDER [TBD]: no GST, COD fee 0, round_off 0; the delivery fee is real since 0118 ----------
  select sum((l ->> 'line_total')::bigint)::bigint into v_items_total from jsonb_array_elements(v_lines) l;
  -- delivery fee per shop (0118, PRD 5.9): the one rule parties.delivery_fee, the same number the checkout preview showed.
  for v_ship in
    select (l ->> 'seller_id')::uuid as seller_id, sum((l ->> 'line_total')::bigint)::bigint as total
      from jsonb_array_elements(v_lines) l group by 1 order by 1
  loop
    v_sfee := parties.delivery_fee(v_ship.seller_id, v_addr.pincode::text, v_plan -> v_ship.seller_id::text ->> 'mode', v_ship.total);
    v_fees := v_fees || jsonb_build_object(v_ship.seller_id::text, v_sfee);
    v_fee_total := v_fee_total + v_sfee;
  end loop;
  v_grand := v_items_total + v_fee_total;   -- items - discount(0) + delivery_fee (0118) + cod_fee(0, [TBD - client]) + round_off(0)
  if p_expected_total_paise is not null and p_expected_total_paise <> v_grand then
    raise exception 'price_changed' using errcode = 'P0001', detail = 'live total is ' || v_grand::text;
  end if;
  if not v_prepaid and v_cod_max is not null and v_grand > v_cod_max then
    raise exception 'cod_not_available' using errcode = 'P0001', detail = 'above cod.max_order_paise';
  end if;

  -- ---------- order number (collision-safe: existence check + retry, UNIQUE index is the backstop) ----------
  loop
    v_order_no := 'KZ-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
    exit when not exists (select 1 from oms."order" o where o.order_no = v_order_no);
    v_try := v_try + 1;
    if v_try >= 5 then
      raise exception 'order_no_generation_failed' using errcode = 'P0001';
    end if;
  end loop;

  -- ---------- order (status pending_payment; COD confirmation edge is [TBD], see header) ----------
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to,
                           items_total_paise, discount_paise, delivery_fee_paise, cod_fee_paise, round_off_paise, grand_total_paise,
                           fee_config_snapshot, placed_idem_key, placed_at, expires_at)
  values (v_order_id, v_order_no, v_uid, 'pending_payment', p_payment_method, v_state,
          jsonb_build_object('name', v_addr.name, 'phone_e164', v_addr.phone_e164, 'line1', v_addr.line1, 'line2', v_addr.line2,
                             'landmark', v_addr.landmark, 'city', v_addr.city, 'state_code', v_state,
                             'pincode', v_addr.pincode::text, 'address_id', v_addr.id),
          v_items_total, 0, v_fee_total, 0, 0, v_grand,
          jsonb_build_object('config_value_ids', v_cfg_ids, 'commission_rate_ids', v_rate_ids,
                             'hsn_rate_ids', '[]'::jsonb, 'fee_band_ids', '[]'::jsonb, 'tax_mode', 'placeholder_no_gst'),
          v_placed_key, v_now, v_now + (v_hold_minutes * interval '1 minute'));

  -- ---------- one shipment per (order x seller); one delivery mode per seller, so per (seller x mode) ----------
  for v_ship in
    select (l ->> 'seller_id')::uuid as seller_id, min(l ->> 'delivery_mode') as delivery_mode,
           sum((l ->> 'line_total')::bigint)::bigint as total
      from jsonb_array_elements(v_lines) l
     group by 1 order by 1
  loop
    v_ship_id := gen_random_uuid();
    v_sfee := (v_fees ->> v_ship.seller_id::text)::bigint;
    insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, cod_amount_paise, slot, slot_label, delivery_fee_paise)
    values (v_ship_id, v_order_id, v_ship.seller_id, v_ship.delivery_mode, 'pending_payment', p_payment_method,
            case when v_prepaid then 0 else v_ship.total + v_sfee end,
            (v_plan -> v_ship.seller_id::text ->> 'slot')::tstzrange, v_plan -> v_ship.seller_id::text ->> 'slot_label', v_sfee);
    insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source)
    values (v_ship_id, null, 'pending_payment', v_uid, 'customer', 'order_placed', 'rpc');
    v_ship_ids := v_ship_ids || jsonb_build_object(v_ship.seller_id::text, v_ship_id);
    v_ship_out := v_ship_out || jsonb_build_array(jsonb_build_object(
      'shipment_id', v_ship_id, 'seller_id', v_ship.seller_id, 'delivery_mode', v_ship.delivery_mode,
      'status', 'pending_payment', 'cod_amount_paise', case when v_prepaid then 0 else v_ship.total + v_sfee end,
      'delivery_fee_paise', v_sfee,
      'slot', parties.slot_json((v_plan -> v_ship.seller_id::text ->> 'slot')::tstzrange, v_plan -> v_ship.seller_id::text ->> 'slot_label')));
  end loop;

  -- ---------- immutable item snapshot rows + shipment items ----------
  for v_l in select t.e as e from jsonb_array_elements(v_lines) with ordinality as t(e, n) order by t.n loop
    v_item_id := gen_random_uuid();
    insert into oms.order_item (
      id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, sku_attributes, customisation_values,
      seller_legal_name, seller_tax_id, tax_segment, hsn, gst_rate_bps, hsn_rate_id, place_of_supply_state,
      mrp_paise, unit_price_paise, discount_alloc_paise, taxable_value_paise, cgst_paise, sgst_paise, igst_paise,
      round_off_paise, line_total_paise, commission_rate_bps, commission_rate_id, fee_config_version,
      stock_type, lead_time_days, return_policy, delivery_mode, promise_at)
    values (
      v_item_id, v_order_id, (v_l.e ->> 'line_no')::smallint, (v_l.e ->> 'seller_id')::uuid,
      (v_l.e ->> 'product_id')::uuid, (v_l.e ->> 'sku_id')::uuid, (v_l.e ->> 'qty')::int,
      jsonb_build_object('en', v_l.e ->> 'title'), v_l.e -> 'variant', v_l.e -> 'customisation',
      v_l.e ->> 'legal_name', v_l.e ->> 'tax_id', v_l.e ->> 'segment', v_l.e ->> 'hsn',
      0, null, v_state,                                              -- PLACEHOLDER [VERIFY - CA]: gst_rate_bps 0, no hsn_rate row
      (v_l.e ->> 'mrp')::bigint, (v_l.e ->> 'unit')::bigint, 0,
      (v_l.e ->> 'line_total')::bigint, 0, 0, 0,                      -- taxable = line total; cgst/sgst/igst = 0 (placeholder)
      0, (v_l.e ->> 'line_total')::bigint,
      (v_l.e ->> 'commission_bps')::int, (v_l.e ->> 'commission_rate_id')::bigint, 'm1-placeholder-no-gst',
      v_l.e ->> 'stock_type', (v_l.e ->> 'lead_time_days')::int, v_l.e -> 'return_policy', v_l.e ->> 'delivery_mode', null);
    insert into oms.shipment_item (shipment_id, order_item_id, qty)
    values ((v_ship_ids ->> (v_l.e ->> 'seller_id'))::uuid, v_item_id, (v_l.e ->> 'qty')::int);
  end loop;

  -- ---------- reserve stock (last: holds the stock row locks for the shortest time) ----------
  -- One reserve line per sku (qty summed over customisation variants); location = the seller's active warehouse with the
  -- most available stock. Sufficiency is decided atomically by inventory.reserve (out_of_stock rolls everything back).
  for v_s in
    select (l ->> 'sku_id')::uuid as sku_id, (l ->> 'seller_id')::uuid as seller_id, sum((l ->> 'qty')::int)::int as qty
      from jsonb_array_elements(v_lines) l group by 1, 2 order by 1
  loop
    select st.location_id into v_loc
      from inventory.stock st
      join parties.seller_warehouse w on w.id = st.location_id and w.seller_id = st.seller_id and w.active
     where st.sku_id = v_s.sku_id and st.seller_id = v_s.seller_id
     order by (st.on_hand - st.reserved) desc, st.location_id
     limit 1;
    if not found then
      raise exception 'out_of_stock' using errcode = 'P0001', detail = 'sku ' || v_s.sku_id::text;
    end if;
    v_reserve := v_reserve || jsonb_build_array(jsonb_build_object('sku_id', v_s.sku_id, 'location_id', v_loc, 'qty', v_s.qty));
  end loop;
  perform inventory.reserve(v_placed_key, v_order_id, v_reserve, v_hold_minutes);
  -- COD: reservations stay 'held'; inventory.commit happens at COD confirmation (PRD 5.3).
  -- PREPAID: reservations stay 'held' for the same hold minutes; api.apply_payment_captured (0039) commits them on capture, the
  -- sweeper expires them otherwise (api.expire_unpaid_prepaid_orders then moves the order to payment_expired). No ledger entry and
  -- no invoice here: both happen on capture.

  -- TODO(0032+): hook point for the two steps the owner deferred (C-25d).
  --   (1) invoice: tax.allocate_invoice_no(...) + tax.invoice rows, once the GST rounding rule is fixed [VERIFY - CA];
  --   (2) COD ledger entry via ledger.post_entry(...), once the COD accounting flow is specified.
  -- Neither runs here. Do not add them without the placeholder removal above.

  -- ---------- clear the cart: converted (items stay until retention deletes them) ----------
  update cart.cart set status = 'converted', version = version + 1, updated_at = v_now where id = v_cart_id;

  -- ---------- outbox (D7), same transaction; no PII in the payload ----------
  select jsonb_agg(distinct (l ->> 'seller_id')) into v_seller_ids from jsonb_array_elements(v_lines) l;
  perform platform.emit_outbox_event(
    'order', v_order_id::text, 'order.placed',
    jsonb_build_object('order_id', v_order_id, 'order_no', v_order_no, 'customer_id', v_uid, 'payment_method', p_payment_method,
                       'status', 'pending_payment', 'grand_total_paise', v_grand, 'seller_ids', v_seller_ids,
                       'shipment_ids', (select jsonb_agg(s ->> 'shipment_id') from jsonb_array_elements(v_ship_out) s),
                       'tax_mode', 'placeholder_no_gst'),
    v_uid);

  -- ---------- response, stored for replay ----------
  v_response := jsonb_build_object(
    'order_id', v_order_id, 'order_no', v_order_no, 'status', 'pending_payment', 'payment_method', p_payment_method,
    'items_total_paise', v_items_total, 'discount_paise', 0, 'delivery_fee_paise', v_fee_total, 'cod_fee_paise', 0,
    'round_off_paise', 0, 'grand_total_paise', v_grand, 'expires_at', v_now + (v_hold_minutes * interval '1 minute'),
    'tax_mode', 'placeholder_no_gst', 'shipments', v_ship_out);
  update platform.idempotency_key
     set status = 'completed', response_code = 200, response_body = v_response
   where scope = v_scope and key = p_idempotency_key;
  return v_response;
end $$;



alter function api.place_order(text, text, uuid, bigint, jsonb)            owner to postgres;
revoke all on function api.place_order(text, text, uuid, bigint, jsonb)    from public, anon, service_role;
grant execute on function api.place_order(text, text, uuid, bigint, jsonb) to authenticated;
