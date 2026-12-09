-- 0002_platform_core
-- Source: docs/DBSCHEMA.md section 21 (platform and audit), section 4.1 (idempotency), section 4.4
-- (audit trigger). Depends on 0001.
set lock_timeout = '5s';

grant usage on schema platform to r_platform;
grant usage on schema audit    to r_audit;
alter schema platform owner to r_platform;
alter schema audit    owner to r_audit;

-- ===== 21.1 config_value =====
create table platform.config_value (
  id bigint generated always as identity primary key,
  key text not null,                                -- 'cod.max_order_paise', 'returns.window_days.default', ...
  scope text not null default 'global',             -- 'global' | 'category:{id}' | 'seller:{id}' | 'pincode:{code}'
  value jsonb not null,
  value_type text not null check (value_type in ('int','paise','bps','bool','text','json')),
  valid tstzrange not null,
  notice_days int not null default 0,                -- min lead time for increases; per-key value [TBD]
  created_by uuid not null, approved_by uuid, reason text not null,
  created_at timestamptz not null default now(),
  check (approved_by is null or approved_by <> created_by),
  exclude using gist (key with =, scope with =, valid with &&)
);
create index on platform.config_value (key, scope);
alter table platform.config_value enable row level security;  -- RLS on, no policy: deny-all, read via api.get_config()

-- ===== 21.2 feature_flag =====
create table platform.feature_flag (
  key text primary key,
  description text not null,
  kind text not null default 'release' check (kind in ('release','kill_switch','experiment')),
  enabled boolean not null default false,
  rollout_pct smallint not null default 0 check (rollout_pct between 0 and 100),
  allow_user_ids uuid[] not null default '{}', allow_seller_ids uuid[] not null default '{}',
  updated_by uuid not null, updated_at timestamptz not null default now(), version int not null default 0
);
alter table platform.feature_flag enable row level security;  -- deny-all, read via api.get_flags()

-- ===== 21.3 outbox_event, aggregate_counter, inbox (integer-range partitioned; see DBSCHEMA C2) =====
create table platform.aggregate_counter (
  aggregate_type text not null, aggregate_id text not null, last_seq bigint not null default 0,
  primary key (aggregate_type, aggregate_id)
);
alter table platform.aggregate_counter enable row level security;  -- deny-all (RULES section 6: RLS in the creating migration)

create table platform.outbox_event (
  id bigint generated always as identity,
  aggregate_type text not null, aggregate_id text not null, aggregate_seq bigint not null,
  event_type text not null, version int not null default 1,
  payload jsonb not null, actor_id uuid,
  occurred_at timestamptz not null default now(),
  published_at timestamptz, attempts int not null default 0, locked_until timestamptz,
  primary key (id)
) partition by range (id);
-- pg_partman 5.x signature: create_parent(p_parent_table, p_control, p_interval, p_type DEFAULT 'range', ...).
-- Named p_* arguments are used on purpose: positional order differs between pg_partman 4.x and 5.x, and
-- `interval` cannot be a bare argument name (reserved type keyword). See docs/DBSCHEMA.md conflict C-11.
select partman.create_parent(
  p_parent_table => 'platform.outbox_event', p_control => 'id', p_interval => '1000000', p_type => 'range'
);
create index on platform.outbox_event (id) where published_at is null;
create index on platform.outbox_event (aggregate_type, aggregate_id, aggregate_seq);
alter table platform.outbox_event enable row level security;  -- deny-all: worker reads via service_role / r_worker grant only

create table platform.inbox (
  consumer text not null, event_id bigint not null, processed_at timestamptz not null default now(),
  primary key (consumer, event_id)
) partition by range (event_id);
select partman.create_parent(
  p_parent_table => 'platform.inbox', p_control => 'event_id', p_interval => '1000000', p_type => 'range'
);
alter table platform.inbox enable row level security;

-- ===== 21.6 idempotency_key (unpartitioned on purpose: global uniqueness, docs/DBSCHEMA.md section 4.1) =====
create table platform.idempotency_key (
  scope text not null, key text not null,
  request_hash bytea not null,
  status text not null default 'in_progress' check (status in ('in_progress','completed','failed')),
  recovery_point text,
  response_code int, response_body jsonb,
  locked_until timestamptz not null default now() + interval '60 seconds',
  created_at timestamptz not null default now(),
  primary key (scope, key)
);
create index on platform.idempotency_key (created_at);      -- 7-day sweeper
alter table platform.idempotency_key enable row level security;

-- ===== 21.4 audit_log (partitioned monthly) =====
create table audit.audit_log (
  id bigint generated always as identity,
  at timestamptz not null default now(),
  actor_id uuid, actor_role text,
  action text not null, target_type text, target_id text,
  reason text, request_id text,
  before jsonb, after jsonb,                             -- PII masked
  prev_hash bytea, row_hash bytea,                       -- optional hash chain, off at Launch (docs/DBSCHEMA.md 21.4)
  primary key (id, at)
) partition by range (at);
select partman.create_parent(
  p_parent_table => 'audit.audit_log', p_control => 'at', p_interval => '1 month', p_type => 'range'
);
create index on audit.audit_log using brin (at);
create index on audit.audit_log (target_type, target_id, at desc);
create index on audit.audit_log (actor_id, at desc);
revoke update, delete, truncate on audit.audit_log from public, anon, authenticated, service_role;
alter table audit.audit_log enable row level security;  -- deny-all: read via api.get_audit_log() permission-checked RPC

-- ===== 21.5 audit masking helper =====
create table audit.masked_key (key text primary key);
alter table audit.masked_key enable row level security;  -- deny-all; read only by audit.mask_pii (owned by r_audit)
insert into audit.masked_key (key) values
  ('phone'),('phone_e164'),('email'),('pan'),('aadhaar'),('account_no'),('ifsc'),
  ('upi_vpa'),('address_line'),('otp'),('gstin')
on conflict do nothing;

-- SECURITY DEFINER so it always sees audit.masked_key. masked_key has RLS on with no policy, so a caller that
-- is not the table owner would otherwise read zero keys and get the data back UNMASKED (fail-open). Execute
-- stays revoked from clients below.
create function audit.mask_pii(j jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(k, case when exists (select 1 from audit.masked_key m where m.key = k)
                                           then to_jsonb('***'::text) else v end), '{}'::jsonb)
  from jsonb_each(j) as t(k, v)
$$;

-- ===== 4.4 Safety-net audit trigger (attached per-table by the module that owns the table) =====
create function audit.trg_row_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into audit.audit_log(actor_id, actor_role, action, target_type, target_id, before, after, request_id)
  values (
    nullif(current_setting('request.jwt.claim.sub', true), '')::uuid,
    current_setting('request.jwt.claim.role', true),
    tg_table_schema || '.' || tg_table_name || '.' || lower(tg_op),
    tg_table_schema || '.' || tg_table_name,
    coalesce((to_jsonb(new) ->> 'id'), (to_jsonb(old) ->> 'id')),
    case when tg_op in ('UPDATE','DELETE') then audit.mask_pii(to_jsonb(old)) end,
    case when tg_op in ('INSERT','UPDATE') then audit.mask_pii(to_jsonb(new)) end,
    current_setting('app.request_id', true));
  return null;
end $$;

-- Ownership: platform/audit tables and functions belong to their module roles.
alter table platform.config_value     owner to r_platform;
alter table platform.feature_flag     owner to r_platform;
alter table platform.aggregate_counter owner to r_platform;
alter table platform.outbox_event     owner to r_platform;
alter table platform.inbox            owner to r_platform;
alter table platform.idempotency_key  owner to r_platform;
alter table audit.audit_log           owner to r_audit;
alter table audit.masked_key          owner to r_audit;
alter function audit.mask_pii(jsonb)       owner to r_audit;
alter function audit.trg_row_change()      owner to r_audit;

revoke all on function audit.mask_pii(jsonb)  from public, anon, authenticated;
revoke all on function audit.trg_row_change() from public, anon, authenticated;

-- r_worker needs to run the outbox relay and inbox consumers directly against these tables.
grant usage on schema platform to r_worker;
grant select, update on platform.outbox_event to r_worker;
grant select, insert on platform.inbox to r_worker;
grant select, insert, update on platform.idempotency_key to r_worker;
grant select, update on platform.aggregate_counter to r_worker;
grant insert on platform.aggregate_counter to r_worker;
grant usage on schema audit to r_worker;
grant select, insert on audit.audit_log to r_worker;
