-- 0007_catalog
-- Source: docs/DBSCHEMA.md section 7 (catalog), section 4.5 (effective-dated pattern), section 4.7 (RLS patterns).
-- Depends on 0001 (extensions, roles, schemas), 0004 (api.current_seller_ids). Applies after 0006_parties.
-- Cross-schema references (parties.seller, ...) are comments only, never foreign keys (section 3.2).
-- Deviations from the first DBSCHEMA.md draft are listed at the bottom of this file.
-- Not in this file: owner RPCs (create_listing, publish_listing, ...), the listing_card projector and all
-- seeds. Category seeds are [TBD - client]; HSN / GST rate seeds are [VERIFY - CA].
set lock_timeout = '5s';

grant usage on schema catalog to r_catalog;
alter schema catalog owner to r_catalog;

-- ===== category =====
create table catalog.category (
  id                 uuid primary key,
  parent_id          uuid references catalog.category(id) on delete restrict,
  slug               text not null unique,
  name               text not null,
  path               text,                                  -- materialised path (ltree is not available, see bottom note)
  wave               int  not null default 1 check (wave between 1 and 3),
  required_licences  text[] not null default '{}',          -- e.g. fssai, drug licence; gate in publish_listing
  restricted         boolean not null default false,
  sort_order         int  not null default 0,
  active             boolean not null default true
);
create index category_parent on catalog.category (parent_id) where parent_id is not null;
create index category_path_prefix on catalog.category (path text_pattern_ops) where path is not null;
create index category_active_sort on catalog.category (sort_order) where active;   -- RLS policy column

-- ===== attribute =====
create table catalog.attribute (
  id           uuid primary key,
  category_id  uuid not null references catalog.category(id) on delete restrict,
  code         text not null,
  label        text not null,
  type         text not null check (type in ('text','number','enum','bool')),
  enum_values  text[],
  required     boolean not null default false,
  filterable   boolean not null default false,
  unique (category_id, code)                                -- also indexes the category_id FK
);

-- ===== brand =====
create table catalog.brand (
  id         uuid primary key,
  name       text not null unique,
  seller_id  uuid,                                          -- ref: parties.seller (null = platform brand)
  verified   boolean not null default false
);

-- ===== product =====
create table catalog.product (
  id              uuid primary key,
  seller_id       uuid not null,                            -- ref: parties.seller
  category_id     uuid not null references catalog.category(id) on delete restrict,
  brand_id        uuid references catalog.brand(id) on delete restrict,
  title           text not null check (char_length(title) between 3 and 200),
  description     text,
  attributes      jsonb not null default '{}',
  hsn_code        text not null check (hsn_code ~ '^[0-9]{4,8}$'),
  origin_country  text not null default 'IN',               -- legal-metrology / country-of-origin display
  is_maker_made   boolean not null default false,
  status          text not null default 'draft'
                    check (status in ('draft','in_review','published','paused','rejected','archived')),
  version         int  not null default 1,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index product_seller_status on catalog.product (seller_id, status);
create index product_category on catalog.product (category_id, status);
create index product_brand on catalog.product (brand_id) where brand_id is not null;
create index product_attributes_gin on catalog.product using gin (attributes jsonb_path_ops);

-- ===== sku =====
create table catalog.sku (
  id             uuid primary key,
  product_id     uuid not null references catalog.product(id) on delete restrict,
  seller_sku     text not null,
  variant        jsonb not null default '{}',
  stock_type     text not null check (stock_type in ('ready','one_of_a_kind','made_to_order')),
  lead_time_days int check (lead_time_days between 1 and 21),               -- 21-day cap (PRD)
  handling_flags text[] not null default '{}'
                   check (handling_flags <@ array['fragile','perishable','liquid','hazardous','oversize']),
  weight_g       int check (weight_g > 0),
  dims_mm        int[] check (dims_mm is null or cardinality(dims_mm) = 3), -- [length, width, height]
  mrp_paise      bigint not null check (mrp_paise > 0),
  active         boolean not null default true,
  version        int not null default 1,
  unique (product_id, seller_sku),                                          -- also indexes the product_id FK
  check ((stock_type = 'made_to_order') = (lead_time_days is not null))
);
create index sku_product on catalog.sku (product_id) where active;

-- ===== customisation_field =====
create table catalog.customisation_field (
  id                 uuid primary key,
  product_id         uuid not null references catalog.product(id) on delete restrict,
  code               text not null,
  label              text not null,
  type               text not null check (type in ('text','choice','image','date')),
  required           boolean not null default false,
  options            jsonb,
  max_len            int,
  price_delta_paise  bigint not null default 0 check (price_delta_paise >= 0),
  unique (product_id, code)                                 -- also indexes the product_id FK
);

-- ===== listing =====
create table catalog.listing (
  id              uuid primary key,
  product_id      uuid not null references catalog.product(id) on delete restrict,
  seller_id       uuid not null,                            -- denormalised for RLS (ref: parties.seller)
  slug            text not null unique,
  status          text not null default 'draft'
                    check (status in ('draft','in_review','live','paused','rejected','delisted')),
  paused_reason   text check (paused_reason in ('seller','capacity_full','out_of_stock','compliance','admin')),
  ranking_boost   int  not null default 0,
  published_at    timestamptz,
  version         int  not null default 1,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
-- Only one non-terminal listing per product.
create unique index listing_product_live on catalog.listing (product_id) where status in ('live','paused','in_review');
create index listing_product on catalog.listing (product_id);                           -- FK index (partial unique does not cover every status)
create index listing_seller_status on catalog.listing (seller_id, status);              -- RLS policy column
create index listing_live on catalog.listing (published_at desc) where status = 'live';

-- ===== media =====
create table catalog.media (
  id            uuid primary key,
  owner_type    text not null check (owner_type in ('product','sku','category','brand')),
  owner_id      uuid not null,                              -- polymorphic soft reference, no FK (section 3.2 rule 4)
  kind          text not null check (kind in ('image','video','doc')),
  storage_path  text not null,
  alt_text      text,
  position      int not null default 0,
  width         int,
  height        int,
  ai_generated  boolean not null default false,             -- disclose AI imagery [TBD policy]
  status        text not null default 'processing' check (status in ('processing','ready','rejected'))
);
create index media_owner on catalog.media (owner_type, owner_id, position);

-- ===== hsn_rate (effective-dated GST rate master, section 4.5) =====
create table catalog.hsn_rate (
  id          bigint generated always as identity primary key,
  hsn_code    text not null check (hsn_code ~ '^[0-9]{4,8}$'),
  rate_bps    int not null check (rate_bps between 0 and 2800),
  cess_bps    int not null default 0 check (cess_bps >= 0),
  valid       tstzrange not null check (not isempty(valid) and not lower_inf(valid)),   -- '[from, to)', upper_inf = current
  source_ref  text,
  created_by  uuid not null,
  approved_by uuid,
  created_at  timestamptz not null default now(),
  check (approved_by is distinct from created_by),                                      -- maker != checker
  constraint hsn_rate_no_overlap exclude using gist (hsn_code with =, valid with &&)    -- no overlap per HSN code
);

-- ===== listing_card (read model; written only by the 'listing.*' outbox projector, never by clients) =====
create table catalog.listing_card (
  listing_id      uuid primary key,                         -- ref: catalog.listing (no FK: projection is rebuildable)
  seller_id       uuid not null,                            -- ref: parties.seller
  slug            text not null,
  title           text not null,
  category_id     uuid not null,
  price_paise     bigint not null check (price_paise > 0),
  mrp_paise       bigint not null,
  stock_type      text not null,
  in_stock        boolean not null,
  lead_time_days  int,
  promise_days    int,
  delivery_modes  text[] not null,
  rating_avg      numeric(3,2) check (rating_avg between 0 and 5),
  rating_count    int not null default 0,
  image_path      text,
  updated_at      timestamptz not null,
  check (mrp_paise >= price_paise)
);
create index listing_card_category on catalog.listing_card (category_id, price_paise);
create index listing_card_seller on catalog.listing_card (seller_id);

-- ===== RLS: enabled on every table in this migration =====
alter table catalog.category            enable row level security;
alter table catalog.attribute           enable row level security;
alter table catalog.brand               enable row level security;
alter table catalog.product             enable row level security;
alter table catalog.sku                 enable row level security;
alter table catalog.customisation_field enable row level security;
alter table catalog.listing             enable row level security;
alter table catalog.media               enable row level security;
alter table catalog.hsn_rate            enable row level security;
alter table catalog.listing_card        enable row level security;

-- Public read of reference data and the read model.
create policy public_read on catalog.category     for select to anon, authenticated using (active);
create policy public_read on catalog.attribute    for select to anon, authenticated using (true);
create policy public_read on catalog.brand        for select to anon, authenticated using (true);
create policy public_read on catalog.listing_card for select to anon, authenticated using (true);

-- Sellers read their own product and listing rows. No joins in policies (section 3.2 rule 5).
create policy seller_reads_own on catalog.product for select to authenticated
  using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
create policy seller_reads_own on catalog.listing for select to authenticated
  using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));

-- sku, customisation_field, media, hsn_rate: RLS on, NO policy (deny all). Seller reads of sku/media go through
-- api.list_my_skus() (security definer, later migration); the storefront PDP reads through api.get_listing(slug).
-- No INSERT/UPDATE/DELETE policy exists anywhere: all writes go through owner RPCs. No grants are made to
-- anon/authenticated on this schema (only `api` is exposed; docs/DBSCHEMA.md section 4.8).

-- ===== Ownership =====
alter table catalog.category            owner to r_catalog;
alter table catalog.attribute           owner to r_catalog;
alter table catalog.brand               owner to r_catalog;
alter table catalog.product             owner to r_catalog;
alter table catalog.sku                 owner to r_catalog;
alter table catalog.customisation_field owner to r_catalog;
alter table catalog.listing             owner to r_catalog;
alter table catalog.media               owner to r_catalog;
alter table catalog.hsn_rate            owner to r_catalog;
alter table catalog.listing_card        owner to r_catalog;

-- Deviations from docs/DBSCHEMA.md section 7 (log in section 29.1 when the docs are next edited):
--  1. category.path is text, not ltree: section 2.1 verified every extension EXCEPT ltree on the hosted project,
--     and the section 7 DDL itself names the "materialised path text" fallback. The gist index on path becomes a
--     btree text_pattern_ops index (prefix match: path like 'a/b/%').
--  2. product_category index is (category_id, status), not partial on status = 'published', so the FK column is
--     fully indexed (section 2 rule "every FK column is indexed"). listing_product, category_active_sort added
--     for the same rule (FK / RLS policy column).
--  3. hsn_rate.id is `bigint generated always as identity` (section 4.5 template), not bigserial; hsn_rate gains
--     created_at (section 4.5 template), an HSN format check matching product.hsn_code, and a non-empty,
--     bounded-below `valid` check. sku.dims_mm must have exactly 3 entries. listing_card gets sanity checks
--     (price > 0, mrp >= price, rating 0..5).
--  4. Every FK is spelled out `on delete restrict` (section 2 FK actions); same behaviour as the default.
