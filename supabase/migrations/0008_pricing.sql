-- 0008_pricing
-- Source: docs/DBSCHEMA.md section 8 (pricing), section 4.5 (effective-dated rows), section 4.7 (RLS/RPC patterns),
-- section 3.1-3.2 (no cross-schema FKs; "ref:" comments only). Depends on 0001 (schema, r_pricing, btree_gist)
-- and 0005 (system actors used by the platform commission seed). Applies in one transaction after 0007 (the seed is idempotent).
--
-- Tables only. NOT in this file (later migrations): the owner RPCs set_price, set_commission_rate,
-- request_commission_change, approve_commission_change, create_coupon, redeem_coupon, release_coupon,
-- create_promotion, api.get_my_commission(), and compute_order_item_economics.
set lock_timeout = '5s';

grant usage on schema pricing to r_pricing;
alter schema pricing owner to r_pricing;

-- ===== 8.1 price (effective-dated; live rows are never edited: close and insert) =====
create table pricing.price (
  id            bigserial primary key,
  sku_id        uuid not null,                            -- ref: catalog.sku
  selling_paise bigint not null check (selling_paise > 0),
  mrp_paise     bigint not null check (mrp_paise >= selling_paise),
  valid         tstzrange not null,
  created_by    uuid not null,
  check (not isempty(valid) and not lower_inf(valid)),                    -- an empty range escapes the exclusion; a lower-unbounded one overlaps everything
  exclude using gist (sku_id with =, valid with &&)
);
create index price_sku_current on pricing.price (sku_id) where upper_inf(valid);

-- ===== 8.2 price_history (append-only; supports "prior price" display rules) =====
create table pricing.price_history (
  id            bigserial primary key,
  sku_id        uuid not null,                            -- ref: catalog.sku
  selling_paise bigint not null check (selling_paise > 0),
  changed_at    timestamptz not null default now(),
  changed_by    uuid
);
create index price_history_sku on pricing.price_history (sku_id, changed_at desc);

-- ===== 8.3 commission_rate (per-scope, effective-dated, maker-checker) =====
create table pricing.commission_rate (
  id         bigserial primary key,
  scope      text not null check (scope in ('product','category_band','category','platform')),
  scope_id   text not null,                               -- product uuid | category uuid | 'min-max' paise band | 'platform'
  rate_bps   int not null check (rate_bps between 0 and 5000),
  valid      tstzrange not null,
  created_by uuid not null,
  approved_by uuid,
  check (approved_by is distinct from created_by),        -- maker != checker (05 section 23); NULL approver is allowed as specified
  check (not isempty(valid) and not lower_inf(valid)),
  exclude using gist (scope with =, scope_id with =, valid with &&)
);
-- A row with approved_by NULL is an unapproved proposal but still occupies the exclusion range: the lookup RPC
-- (later migration) MUST filter `approved_by is not null and valid @> order_placed_at`.
-- Category rates and the notice period remain config [TBD - PRD section 11]. The ONLY seeded rate is the
-- platform default below (client decision 2026-12-10).

-- ===== 8.4 commission_rate_request (maker-checker queue for rate changes) =====
create table pricing.commission_rate_request (
  id             uuid primary key,
  scope          text not null,
  scope_id       text not null,
  proposed_bps   int not null check (proposed_bps between 0 and 5000),
  effective_from timestamptz not null,
  requested_by   uuid not null,
  status         text not null default 'pending' check (status in ('pending','approved','rejected','withdrawn')),
  decided_by     uuid,
  decided_at     timestamptz,
  note           text,
  created_at     timestamptz not null default now(),
  check (decided_by is null or decided_by <> requested_by)
  -- notice period (increases start >= now()+notice) enforced in the RPC from config [TBD days]
);
create index commission_request_pending on pricing.commission_rate_request (created_at) where status = 'pending';

-- ===== 8.5 coupon =====
create table pricing.coupon (
  id               uuid primary key,
  code             text not null unique check (code = upper(code)),
  kind             text not null check (kind in ('percent','flat')),
  value_bps        int check (value_bps between 1 and 10000),
  value_paise      bigint check (value_paise > 0),
  max_discount_paise bigint,
  min_order_paise  bigint not null default 0,
  funded_by        text not null check (funded_by in ('platform','seller')),
  seller_id        uuid,                                  -- ref: parties.seller (null = platform-wide)
  budget_paise     bigint,
  used_paise       bigint not null default 0,            -- conditional UPDATE ... WHERE used_paise + x <= budget_paise
  per_user_limit   int not null default 1,
  valid            tstzrange not null,
  status           text not null default 'active' check (status in ('draft','active','paused','expired')),
  check ((kind = 'percent' and value_bps is not null and value_paise is null)
      or (kind = 'flat' and value_paise is not null and value_bps is null)),
  check (budget_paise is null or used_paise <= budget_paise),
  check (not isempty(valid) and not lower_inf(valid)),
  check (max_discount_paise is null or max_discount_paise > 0),
  check (min_order_paise >= 0),
  check (budget_paise is null or budget_paise >= 0),
  check (used_paise >= 0),
  check (per_user_limit >= 1)
);
create index coupon_active on pricing.coupon using gist (valid) where status = 'active';   -- serves valid @> now()
create index coupon_seller on pricing.coupon (seller_id) where seller_id is not null;
-- Hot coupons (flash sale): shard budget into N rows via coupon_budget_shard [TBD - only if load test requires]

-- ===== 8.6 coupon_redemption =====
create table pricing.coupon_redemption (
  id             bigserial primary key,
  coupon_id      uuid not null references pricing.coupon(id),
  user_id        uuid not null,                           -- ref: identity.user_profile
  order_id       uuid,                                    -- ref: oms.order
  discount_paise bigint not null check (discount_paise > 0),
  status         text not null default 'held' check (status in ('held','applied','released')),
  created_at     timestamptz not null default now(),
  unique (coupon_id, user_id, order_id)
);
create index coupon_redemption_user on pricing.coupon_redemption (coupon_id, user_id) where status in ('held','applied');
create index coupon_redemption_order on pricing.coupon_redemption (order_id) where order_id is not null;
create index coupon_redemption_user_id on pricing.coupon_redemption (user_id);   -- RLS policy column own_redemptions

-- ===== 8.7 promotion =====
create table pricing.promotion (
  id        uuid primary key,
  name      text not null,
  kind      text not null check (kind in ('sale','bogo','bundle','free_delivery')),
  seller_id uuid,                                         -- ref: parties.seller
  rules     jsonb not null,
  valid     tstzrange not null,
  status    text not null default 'draft' check (status in ('draft','active','ended')),
  funded_by text not null check (funded_by in ('platform','seller')),
  check (not isempty(valid) and not lower_inf(valid))
);
create index promotion_active on pricing.promotion using gist (valid) where status = 'active';
create index promotion_seller on pricing.promotion (seller_id) where seller_id is not null;   -- RLS policy column

-- ===== RLS (same migration as the tables; writes only via owner RPCs) =====
alter table pricing.price                   enable row level security;
alter table pricing.price_history           enable row level security;
alter table pricing.commission_rate         enable row level security;
alter table pricing.commission_rate_request enable row level security;
alter table pricing.coupon                  enable row level security;
alter table pricing.coupon_redemption       enable row level security;
alter table pricing.promotion               enable row level security;

create policy seller_reads_own_coupon on pricing.coupon for select to authenticated
  using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
create policy seller_reads_own_promo on pricing.promotion for select to authenticated
  using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
create policy own_redemptions on pricing.coupon_redemption for select to authenticated
  using (user_id = (select auth.uid()));
-- price, price_history, commission_rate, commission_rate_request: no client policy (deny-all).
-- Prices are exposed through catalog.listing_card + api RPCs; sellers see their own commission via api.get_my_commission().

-- ===== Seed: platform default commission =====
-- client decision 2026-12-10: default 1% for all; seeded by system actors, not a human maker-checker approval;
-- super_admin changes it via request_commission_change/approve_commission_change (later migration)
-- This row is the single source of truth for the platform default. Order lookup is
-- product -> category_band -> category -> platform; with no platform row place_order must fail (never default).
-- created_by = system actor 1, approved_by = system actor 2 (both from 0005), so maker != checker holds.
-- Seeded before the ownership transfer below so the insert does not depend on membership/RLS interplay.
-- No other rate is seeded here.
insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by)
values ('platform', 'platform', 100, tstzrange(now(), null, '[)'),
        '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002')
on conflict do nothing;

-- ===== compute_order_item_economics goes here (later migration) =====
-- pricing.compute_order_item_economics(...) (stable, read-only, deterministic) is intentionally NOT created here.
-- It needs the GST rounding rule, which is [VERIFY - CA] (per line vs invoice level) and must be ONE function.
-- Do not invent the rule; add the function once the CA confirms it (docs/DBSCHEMA.md section 8 invariants).

-- ===== Ownership =====
alter table pricing.price                   owner to r_pricing;
alter table pricing.price_history           owner to r_pricing;
alter table pricing.commission_rate         owner to r_pricing;
alter table pricing.commission_rate_request owner to r_pricing;
alter table pricing.coupon                  owner to r_pricing;
alter table pricing.coupon_redemption       owner to r_pricing;
alter table pricing.promotion               owner to r_pricing;
