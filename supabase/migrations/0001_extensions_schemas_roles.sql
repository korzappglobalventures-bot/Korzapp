-- 0001_extensions_schemas_roles
-- Source: docs/DBSCHEMA.md sections 2.1, 2.2, 3.1, 4.8, 26.
-- Extensions, module schemas, the exposed `api` schema, per-module NOLOGIN owner roles and the
-- baseline grant sweep. Nothing here is Supabase-only: a move to RDS/Aurora only changes which of
-- the extensions below are available (platform gate G5, docs/ARCHITECTURE.md section 5.1).
set lock_timeout = '5s';

-- ===== 2.1 Extensions =====
create extension if not exists pgcrypto with schema extensions;   -- digest(), gen_random_bytes(); NOT for uuids
create extension if not exists btree_gist with schema extensions; -- exclusion constraints on valid ranges
create extension if not exists pg_trgm with schema extensions;    -- fuzzy search, gin_trgm_ops
create extension if not exists postgis with schema extensions;    -- delivery zones, pincode geometry (Wave 1 use, created now so schema is stable)
create extension if not exists vector with schema extensions;     -- pgvector >= 0.8, search embeddings (Wave 1)
create extension if not exists pgmq;                               -- queue transport (G5: confirm on hosted project)
create schema if not exists partman;
create extension if not exists pg_partman with schema partman;    -- partition maintenance
create extension if not exists pg_cron;                            -- triggers only (sweepers, partition maintenance)
create extension if not exists pgtap with schema extensions;       -- test DB only

-- ===== 2.2 Schemas =====
create schema if not exists identity;   create schema if not exists parties;    create schema if not exists catalog;
create schema if not exists pricing;    create schema if not exists inventory;  create schema if not exists cart;
create schema if not exists oms;        create schema if not exists payments;   create schema if not exists ledger;
create schema if not exists tax;        create schema if not exists logistics;  create schema if not exists returns;
create schema if not exists trust;      create schema if not exists reviews;    create schema if not exists support;
create schema if not exists compliance; create schema if not exists notify;     create schema if not exists search;
create schema if not exists growth;     create schema if not exists platform;  create schema if not exists audit;
create schema if not exists api;        -- the ONLY schema exposed to PostgREST (docs/RULES.md section 6)

-- ===== 3.1 / 4.8 Per-module NOLOGIN owner roles =====
-- Each module's tables and security-definer functions are owned by its own role so pgTAP can
-- assert role A has no privilege on schema B (docs/DBSCHEMA.md section 3.1, section 27).
do $$
declare
  r text;
begin
  foreach r in array array[
    'r_identity','r_parties','r_catalog','r_pricing','r_inventory','r_cart','r_oms','r_payments',
    'r_ledger','r_tax','r_logistics','r_returns','r_trust','r_reviews','r_support','r_compliance',
    'r_platform','r_audit','r_notify','r_search','r_growth','r_api','r_worker','r_migrator'
  ]
  loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I nologin', r);
    end if;
    -- On hosted Postgres the migrating role is not a superuser. ALTER ... OWNER TO <role> needs the ability
    -- to SET ROLE to <role>, and pg_partman maintenance (run as the migrating role) needs the same to add
    -- partitions to tables a module role owns. PG16+ does not grant that automatically even to the role's
    -- creator, so grant it explicitly. A plain GRANT is valid on PG15 and PG16+, and re-running it is a no-op.
    execute format('grant %I to current_user', r);
  end loop;
end $$;

-- r_worker is the one role that actually logs in (the Node worker, session mode / direct connection,
-- own fixed pool; docs/ARCHITECTURE.md section 3.2). Password is set out-of-band via the secrets
-- vault at deploy time, never in a migration.
alter role r_worker login;

-- Baseline grants: nothing is granted by default. Each module migration grants USAGE on its own
-- schema to its own role, and the `api` schema is the only one granted to `authenticated`/`anon`.
grant usage on schema api to anon, authenticated;
revoke all on schema public from anon, authenticated;

comment on schema api is 'Only schema exposed to PostgREST. Views and security-definer functions only, no tables (docs/DBSCHEMA.md section 3.1).';
