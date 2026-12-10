-- 0006_parties
-- Source: docs/DBSCHEMA.md section 6 (parties), section 4.7 (RLS patterns), section 3.2 (cross-module FK rule).
-- Depends on 0004 (api.current_seller_ids). Creates the seller aggregate (warehouses, documents, bank accounts,
-- maker verification, delivery settings, self-delivery zones) and the customer profile/address tables.
-- Writes happen only through owner RPCs (a later task); authenticated gets SELECT through RLS and nothing else.
-- Cross-schema references (identity.user_profile) are plain uuid columns with a `ref:` comment, never FKs (3.2).
-- Deviations from the first DBSCHEMA.md draft (see the report to the owner):
--   * seller gained check seller_approver_not_owner (spec invariant "approved_by <> owner_user_id" had no DDL);
--   * the audit safety-net trigger on seller_bank_account (4.4) is NOT attached here: creating it needs EXECUTE on
--     audit.trg_row_change, owned by r_audit and revoked from everyone else; it is attached in the hardening migration;
--   * r_parties is granted USAGE on schema extensions so its future SECURITY DEFINER RPCs can use PostGIS types.
set lock_timeout = '5s';

create schema if not exists parties;
grant usage on schema parties to r_parties;
alter schema parties owner to r_parties;
grant usage on schema extensions to r_parties;

-- ===== seller (aggregate root) =====
create table parties.seller (
  id                uuid primary key,
  owner_user_id     uuid not null,                       -- ref: identity.user_profile
  display_name      text not null,
  legal_name        text,
  slug              text not null unique check (slug ~ '^[a-z0-9-]{3,60}$'),
  tax_segment       text not null check (tax_segment in ('A','B','C')),     -- A regular GST, B composition, C unregistered
  gstin             text check (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  pan               text,                                -- PII: encrypted at app layer [TBD] pgsodium vs app KMS
  enrolment_number  text,                                -- segment C, ecommerce enrolment (GST)
  udyam_number      text,
  home_state_code   char(2) not null,                    -- GST state code; B and C are intra-state only
  status            text not null default 'draft' check (status in
                      ('draft','kyc_submitted','kyc_review','approved','rejected','suspended','offboarded')),
  cod_status        text not null default 'disabled' check (cod_status in ('disabled','eligible','enabled','blocked')),
  version           int not null default 1,
  approved_at       timestamptz,
  approved_by       uuid,                                -- ref: identity.user_profile
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint seller_segment_a_needs_gstin check (tax_segment <> 'A' or gstin is not null),
  constraint seller_segment_c_needs_enrolment check (tax_segment <> 'C' or enrolment_number is not null
                      or status in ('draft','kyc_submitted','kyc_review','rejected')),
  constraint seller_approved_needs_approver check (status <> 'approved' or (approved_at is not null and approved_by is not null)),
  constraint seller_approver_not_owner check (approved_by is null or approved_by <> owner_user_id)   -- maker != checker
);
create unique index seller_gstin_uq on parties.seller (gstin) where gstin is not null;
create index seller_owner on parties.seller (owner_user_id);
create index seller_status on parties.seller (status) where status in ('kyc_submitted','kyc_review');

-- ===== seller children =====
create table parties.seller_warehouse (
  id uuid primary key, seller_id uuid not null references parties.seller(id),
  label text not null, address jsonb not null, pincode char(6) not null check (pincode ~ '^[1-9][0-9]{5}$'),
  geo extensions.geography(Point,4326), is_pickup boolean not null default true, active boolean not null default true,
  version int not null default 1
);
create index seller_warehouse_seller on parties.seller_warehouse (seller_id);
create index seller_warehouse_pin on parties.seller_warehouse (pincode) where active;

create table parties.seller_document (
  id uuid primary key, seller_id uuid not null references parties.seller(id),
  doc_type text not null check (doc_type in ('pan','gst_certificate','udyam','enrolment','fssai','aadhaar_masked','shop_licence','photo_id','other')),
  storage_path text not null,                            -- private bucket, signed URLs only
  status text not null default 'uploaded' check (status in ('uploaded','verified','rejected','expired')),
  reviewed_by uuid,                                      -- ref: identity.user_profile
  reviewed_at timestamptz, valid_to date, created_at timestamptz not null default now()
);
create index seller_document_seller on parties.seller_document (seller_id, doc_type);
create index seller_document_expiry on parties.seller_document (valid_to) where status = 'verified' and valid_to is not null;

create table parties.seller_bank_account (
  id uuid primary key, seller_id uuid not null references parties.seller(id),
  account_holder text not null, ifsc text not null check (ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  account_no_enc bytea not null, account_last4 char(4) not null,    -- PII: encrypted; only last4 readable
  vendor_beneficiary_id text,                                        -- Cashfree beneficiary [VERIFY]
  status text not null default 'pending' check (status in ('pending','verified','failed','retired')),
  verified_at timestamptz, is_primary boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index seller_bank_primary on parties.seller_bank_account (seller_id) where is_primary and status = 'verified';
create index seller_bank_seller on parties.seller_bank_account (seller_id);

create table parties.seller_maker_verification (
  id uuid primary key, seller_id uuid not null references parties.seller(id),
  method text not null check (method in ('field_visit','video_call','sample_review')),
  status text not null default 'pending' check (status in ('pending','passed','failed')),
  evidence jsonb not null default '{}', verified_by uuid,           -- verified_by ref: identity.user_profile
  verified_at timestamptz,
  badge_valid_to date
);
create index seller_maker_verification_seller on parties.seller_maker_verification (seller_id, status);

create table parties.seller_delivery_settings (
  seller_id uuid primary key references parties.seller(id),
  modes text[] not null default '{}' check (modes <@ array['SELF','HYPERLOCAL','PICKUP','COURIER']),
  self_fee_paise bigint check (self_fee_paise >= 0), self_free_above_paise bigint check (self_free_above_paise >= 0),
  self_cod_enabled boolean not null default false,
  cod_limit_paise bigint check (cod_limit_paise >= 0),       -- [TBD] default and cap (PRD 5.10)
  pickup_hours jsonb, version int not null default 1         -- COURIER mode gated by feature flag in RPC (All-India phase)
);

create table parties.self_delivery_zone (
  id uuid primary key, seller_id uuid not null references parties.seller(id),
  name text not null, polygon extensions.geography(Polygon,4326) not null,
  fee_paise bigint check (fee_paise >= 0), active boolean not null default true
);
create index self_delivery_zone_gix on parties.self_delivery_zone using gist (polygon);
create index self_delivery_zone_seller on parties.self_delivery_zone (seller_id);

-- ===== customer =====
create table parties.customer_profile (
  user_id uuid primary key,                               -- ref: identity.user_profile
  default_address_id uuid,                                -- ref: parties.customer_address (soft; set by RPC)
  marketing_opt_in boolean not null default false,        -- mirrored from compliance.consent_record (source of truth there)
  created_at timestamptz not null default now()
);
create table parties.customer_address (
  id uuid primary key, user_id uuid not null,             -- ref: identity.user_profile
  name text not null, phone_e164 text not null, line1 text not null, line2 text, landmark text,
  city text not null, state_code char(2) not null, pincode char(6) not null check (pincode ~ '^[1-9][0-9]{5}$'),
  geo extensions.geography(Point,4326), deleted_at timestamptz
);
create index customer_address_user on parties.customer_address (user_id) where deleted_at is null;

-- ===== RLS (all tables enabled; select-only policies; no insert/update/delete policy = deny, writes go through RPCs) =====
alter table parties.seller                     enable row level security;
alter table parties.seller_warehouse           enable row level security;
alter table parties.seller_document            enable row level security;
alter table parties.seller_bank_account        enable row level security;
alter table parties.seller_maker_verification  enable row level security;
alter table parties.seller_delivery_settings   enable row level security;
alter table parties.self_delivery_zone         enable row level security;
alter table parties.customer_profile           enable row level security;
alter table parties.customer_address           enable row level security;

create policy seller_reads_own on parties.seller for select to authenticated
  using (id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
-- public storefront reads a view/denormalised card (catalog.listing_card), never parties.seller directly.
create policy own_rows on parties.seller_warehouse          for select to authenticated using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
create policy own_rows on parties.seller_document           for select to authenticated using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
create policy own_rows on parties.seller_bank_account       for select to authenticated using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
create policy own_rows on parties.seller_maker_verification for select to authenticated using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
create policy own_rows on parties.seller_delivery_settings  for select to authenticated using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
create policy own_rows on parties.self_delivery_zone        for select to authenticated using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
create policy own_profile on parties.customer_profile for select to authenticated using (user_id = (select auth.uid()));
create policy own_address on parties.customer_address for select to authenticated
  using (user_id = (select auth.uid()) and deleted_at is null);

-- Bank account number: never selectable by authenticated; expose account_last4 through an api view/RPC.
-- (Column revoke is only effective while there is no table-level SELECT; any future grant must be column-level.)
revoke select (account_no_enc) on parties.seller_bank_account from authenticated, anon;

-- ===== Ownership (module role owns its tables; RPCs added later are owned by r_parties too) =====
alter table parties.seller                    owner to r_parties;
alter table parties.seller_warehouse          owner to r_parties;
alter table parties.seller_document           owner to r_parties;
alter table parties.seller_bank_account       owner to r_parties;
alter table parties.seller_maker_verification owner to r_parties;
alter table parties.seller_delivery_settings  owner to r_parties;
alter table parties.self_delivery_zone        owner to r_parties;
alter table parties.customer_profile          owner to r_parties;
alter table parties.customer_address          owner to r_parties;
