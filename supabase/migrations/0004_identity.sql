-- 0004_identity
-- Source: docs/DBSCHEMA.md section 5 (identity), section 4.7 (RLS/RPC helper patterns).
-- Depends on 0001. Fixes applied here vs the first DBSCHEMA.md draft (logged as C8-C10 in
-- docs/DBSCHEMA.md section 29.1): user_profile.user_id (not .id) is the PK/FK target everywhere;
-- user_profile gained a `kind` column; has_permission() matches the real 2-table role->permission
-- model (identity.permission has no separate role_permission join table).
set lock_timeout = '5s';

grant usage on schema identity to r_identity;
alter schema identity owner to r_identity;

create table identity.user_profile (
  user_id       uuid primary key references auth.users(id) on delete restrict,
  kind          text not null default 'customer' check (kind in ('customer','seller_staff','platform_staff','system')),
  display_name  text,
  phone_e164    text unique check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  email         text,                       -- PII: encrypted/masked in logs
  locale        text not null default 'en-IN' check (locale in ('en-IN','hi-IN')),   -- [TBD] launch languages
  status        text not null default 'active' check (status in ('active','suspended','deletion_requested','erased')),
  version       int  not null default 1,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table identity.role (
  id          uuid primary key,             -- uuid v7, app-generated
  code        text not null unique check (code ~ '^[a-z][a-z0-9_]{2,40}$'),
  scope       text not null check (scope in ('platform','seller','customer')),
  description text,
  is_system   boolean not null default false
);

create table identity.permission (
  role_id uuid not null references identity.role(id) on delete cascade,
  -- Dotted keys of two or more segments, digits allowed after the first letter of a segment: the PRD 3.5 keys
  -- include sellers.kyc.review, refunds.approve.l1, deposits.refund.approve (docs/DBSCHEMA.md conflict C-12).
  code    text not null check (code ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),     -- e.g. settlement.approve
  primary key (role_id, code)
);

create table identity.user_role (
  user_id     uuid not null,                -- ref: identity.user_profile
  role_id     uuid not null references identity.role(id),
  seller_id   uuid,                         -- ref: parties.seller (null for platform/customer scope)
  granted_by  uuid not null,
  granted_at  timestamptz not null default now(),
  revoked_at  timestamptz,
  id          bigserial primary key
);
create unique index user_role_active_uq on identity.user_role
  (user_id, role_id, coalesce(seller_id, '00000000-0000-0000-0000-000000000000'::uuid)) where revoked_at is null;
create index user_role_user_active on identity.user_role (user_id) where revoked_at is null;
create index user_role_seller on identity.user_role (seller_id) where seller_id is not null;

create table identity.device (
  id           uuid primary key,
  user_id      uuid not null,
  platform     text not null check (platform in ('web','android','ios','pwa')),
  push_token   text,
  app_version  text,
  last_seen_at timestamptz,
  revoked_at   timestamptz
);
create index device_user on identity.device (user_id) where revoked_at is null;

create table identity.staff_membership (
  id          uuid primary key,
  user_id     uuid not null,
  org_scope   text not null check (org_scope in ('platform','seller')),
  seller_id   uuid,                         -- set when org_scope='seller' (seller-side staff)
  role_id     uuid not null references identity.role(id),
  status      text not null default 'invited' check (status in ('invited','active','suspended','removed')),
  invited_by  uuid not null,
  mfa_enrolled boolean not null default false,
  version     int not null default 1,
  created_at  timestamptz not null default now(),
  check ((org_scope = 'seller') = (seller_id is not null))
);
create unique index staff_membership_one_active on identity.staff_membership
  (user_id, role_id, coalesce(seller_id,'00000000-0000-0000-0000-000000000000'::uuid)) where status in ('invited','active');
create index staff_membership_seller on identity.staff_membership (seller_id) where seller_id is not null;

-- RLS (all identity tables: enable; writes only via RPC)
alter table identity.user_profile enable row level security;
create policy own_profile_read on identity.user_profile for select to authenticated
  using (user_id = (select auth.uid()));
-- no insert/update/delete policies for authenticated: profile edits go through RPC.
alter table identity.user_role        enable row level security;
alter table identity.device           enable row level security;
alter table identity.staff_membership enable row level security;
create policy own_roles   on identity.user_role   for select to authenticated using (user_id = (select auth.uid()));
create policy own_devices on identity.device      for select to authenticated using (user_id = (select auth.uid()));
create policy own_staff   on identity.staff_membership for select to authenticated using (user_id = (select auth.uid()));
alter table identity.role       enable row level security;   -- no policy: read via RPC only
alter table identity.permission enable row level security;

-- ===== 4.7 helper functions =====
create function api.current_seller_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct seller_id), '{}') from (
    select seller_id from identity.user_role where user_id = (select auth.uid()) and revoked_at is null and seller_id is not null
    union
    select seller_id from identity.staff_membership where user_id = (select auth.uid()) and status = 'active' and seller_id is not null
  ) s $$;
revoke all on function api.current_seller_ids() from public, anon;
grant execute on function api.current_seller_ids() to authenticated;

create function api.has_permission(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from identity.user_role ur
      join identity.permission p on p.role_id = ur.role_id
     where ur.user_id = (select auth.uid()) and ur.revoked_at is null and p.code = p_key)
  or exists (
    select 1 from identity.staff_membership sm
      join identity.permission p on p.role_id = sm.role_id
     where sm.user_id = (select auth.uid()) and sm.status = 'active' and p.code = p_key)
$$;
revoke all on function api.has_permission(text) from public, anon;
grant execute on function api.has_permission(text) to authenticated;

-- ===== Custom access token hook: adds seller_ids/roles claims for display/filtering only. =====
-- Supabase Auth Hooks require this exact (event jsonb) -> jsonb signature.
create function identity.custom_access_token_hook(event jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user_id uuid := (event ->> 'user_id')::uuid;
  v_claims  jsonb := event -> 'claims';
  v_seller_ids uuid[];
  v_roles text[];
begin
  select coalesce(array_agg(distinct seller_id), '{}') into v_seller_ids
    from identity.user_role where user_id = v_user_id and revoked_at is null and seller_id is not null;
  select coalesce(array_agg(distinct r.code), '{}') into v_roles
    from identity.user_role ur join identity.role r on r.id = ur.role_id
   where ur.user_id = v_user_id and ur.revoked_at is null;
  v_claims := jsonb_set(v_claims, '{seller_ids}', to_jsonb(coalesce(v_seller_ids, '{}'::uuid[])));
  v_claims := jsonb_set(v_claims, '{roles}', to_jsonb(coalesce(v_roles, '{}'::text[])));
  event := jsonb_set(event, '{claims}', v_claims);
  return event;
end $$;

-- Per Supabase docs: the hook function needs schema USAGE and EXECUTE granted to supabase_auth_admin,
-- and must not be callable by anyone else.
grant usage on schema identity to supabase_auth_admin;
grant execute on function identity.custom_access_token_hook(jsonb) to supabase_auth_admin;
revoke execute on function identity.custom_access_token_hook(jsonb) from authenticated, anon, public;

-- Ownership.
alter table identity.user_profile     owner to r_identity;
alter table identity.role             owner to r_identity;
alter table identity.permission       owner to r_identity;
alter table identity.user_role        owner to r_identity;
alter table identity.device           owner to r_identity;
alter table identity.staff_membership owner to r_identity;
alter function identity.custom_access_token_hook(jsonb) owner to r_identity;

-- api.current_seller_ids() and api.has_permission() deliberately stay owned by the migrating role.
-- (1) ALTER FUNCTION ... OWNER TO r_identity needs r_identity to hold CREATE on schema api, which it does
--     not (and should not). (2) They are SECURITY DEFINER and call auth.uid(); a definer function runs as its
--     owner, and the module roles have no USAGE on Supabase's `auth` schema, so owning them as r_identity would
--     fail at runtime with "permission denied for schema auth". Revisit in 0023 hardening (docs/DBSCHEMA.md C-14).
