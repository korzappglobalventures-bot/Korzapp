-- 0150_notify_pipeline
-- Source: docs/05-system-design.md 30 (notification pipeline: dedupe, consent, quiet hours, locale, template registry, fallback, cost per message),
-- docs/DBSCHEMA.md 22.1 (notify.template / preference / notification_dedupe / notification_log, [U] proposals), 4.2 and 4.3 (outbox, lanes, inbox),
-- 29.1 (C-150, this entry), docs/PHASES.md 5 (P0-5 DLT, P0-6 WhatsApp: real sending waits on them).
-- Depends on 0001 (schema notify, r_notify, r_worker), 0002 (platform.config_value, platform.feature_flag, partman), 0003 (pg_cron), 0004
-- (identity.user_profile), 0066 (support.grievance).
--
-- WHAT THIS ADDS: the SEND PIPELINE behind a provider adapter. The worker (apps/worker/src/notify) reads outbox events (0151 turns them into jobs),
-- claims jobs, renders a template, hands the message to an adapter and reports the result. Only a SANDBOX adapter exists: it logs a masked
-- recipient and sends nothing. Real SMS and WhatsApp wait on DLT (PHASES P0-5) and MSG91 / WhatsApp keys; nothing here can send to a real person.
--
--   notify.template          versioned en / hi message bodies per (key, channel). {{name}} placeholders are validated at save time against `variables`.
--                            An approved SMS template needs a DLT template id, an approved WhatsApp template needs a provider template id, and
--                            maker != checker; none of these values exists yet [TBD, client], so no template can be approved today. The sandbox
--                            adapter may use a draft (notify.get_template p_allow_draft); a real provider never may.
--   notify.job               one row per (event, template, channel, recipient). The unique key IS the idempotency rule: a replayed event, a
--                            second worker or a retried relay can never create a second job. A job holds NO phone, email or name: only a user id
--                            or a grievance id and small scalar variables (order number, shop name). The contact is read at send time.
--   notify.notification_log  one row per attempt or suppression; monthly partitions, kept one year (05 section 4). recipient_hash is an HMAC made
--                            by the worker (never the raw contact); the table has no client grant.
--
-- STATES: queued -> sending -> sent | queued (retry with exponential backoff and jitter) | dead (permanent failure or attempts used up).
--   suppressed = deliberately not sent, with a code (channel_off, no_contact, user_erased, rate_limited, opted_out, ...). It is recorded, not dropped.
--   A dead job creates ONE fallback job on the next channel of its chain (WhatsApp -> SMS, 05 section 30), idempotent through the same unique key.
--
-- DEFAULT IS OFF. A job is sent only when ALL hold: the kill switch flag notify.disabled is not on, the approved config row notify.send_enabled is
-- true, and the approved row notify.provider.<channel> is 'sandbox'. Without them a job is recorded as suppressed (channel_off) instead of piling up
-- (stale "your order is packed" messages must not leave hours later when someone turns sending on). The same check runs again when a job is claimed.
--
-- CONFIG KEYS (technical values chosen by the developer, no rows seeded; an approved platform.config_value row changes them; out of range = default):
--   notify.send_enabled bool false | notify.provider.sms|whatsapp|email text 'none' ('sandbox' is the only other accepted value)
--   notify.max_attempts 5 (1..10) | notify.backoff_base_seconds 30 (5..3600) | notify.backoff_max_seconds 3600 (30..86400)
--   notify.lease_seconds 120 (30..900)  a claimed job whose worker died becomes claimable again after this
--   notify.rate_per_recipient_hour 10 (1..1000)  jobs per recipient per hour; above it the job is suppressed (rate_limited); OTP is not here
--   notify.job_retention_days 30 (7..365)  terminal jobs are deleted after this; the log keeps the facts for a year
--
-- NOT built: delivery receipts from a provider (the log has the columns; the webhook functions come with the real provider), a customer in-app
-- inbox, email templates beyond a plain body, any staff screen to edit templates (they change by migration until the client has approved wording).
set lock_timeout = '5s';

-- =====================================================================================================================
-- Config readers (same shape as platform.sweep_cfg_*: approved row, global scope, currently valid; out of range = default)
-- =====================================================================================================================
create function notify.cfg_int(p_key text, p_default int, p_min int, p_max int) returns int
language plpgsql stable security definer set search_path = '' as $$
declare v int;
begin
  select (c.value #>> '{}')::int into v
    from platform.config_value c
   where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> pg_catalog.now()
     and pg_catalog.jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,6}$'
   order by pg_catalog.lower(c.valid) desc, c.id desc limit 1;
  if v is null or v < p_min or v > p_max then return p_default; end if;
  return v;
end $$;

create function notify.cfg_text(p_key text, p_default text, p_allowed text[]) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v text;
begin
  select c.value #>> '{}' into v
    from platform.config_value c
   where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> pg_catalog.now()
     and pg_catalog.jsonb_typeof(c.value) = 'string'
   order by pg_catalog.lower(c.valid) desc, c.id desc limit 1;
  if v is null or not (v = any (p_allowed)) then return p_default; end if;
  return v;
end $$;

create function notify.cfg_bool(p_key text, p_default boolean) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v text;
begin
  select c.value #>> '{}' into v
    from platform.config_value c
   where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> pg_catalog.now()
     and pg_catalog.jsonb_typeof(c.value) = 'boolean'
   order by pg_catalog.lower(c.valid) desc, c.id desc limit 1;
  if v is null then return p_default; end if;
  return v = 'true';
end $$;

-- the kill switch (seeded off): turning it on stops every send within one claim cycle
insert into platform.feature_flag (key, description, kind, enabled, rollout_pct, updated_by, version) values
  ('notify.disabled', 'Stops every outbound message (SMS, WhatsApp, email). Jobs are recorded as suppressed, nothing is queued for later.', 'kill_switch', false, 100,
   '00000000-0000-0000-0000-000000000000', 0)
on conflict (key) do nothing;

-- Which provider may send on a channel right now? null = none (sending is off).
create function notify.channel_state(p_channel text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v text;
begin
  if p_channel not in ('sms', 'whatsapp', 'email') then return null; end if;
  if platform.flag_on('notify.disabled') then return null; end if;
  if not notify.cfg_bool('notify.send_enabled', false) then return null; end if;
  v := notify.cfg_text('notify.provider.' || p_channel, 'none', array['none', 'sandbox']);
  return case when v = 'none' then null else v end;
end $$;

-- =====================================================================================================================
-- notify.template
-- =====================================================================================================================
create table notify.template (
  id                   uuid primary key default gen_random_uuid(),
  template_key         text not null check (template_key ~ '^[a-z][a-z0-9_]{2,60}$'),
  channel              text not null check (channel in ('whatsapp', 'sms', 'email')),
  locale               text not null check (locale in ('en', 'hi')),
  category             text not null check (category in ('transactional', 'marketing', 'legal')),
  body                 text not null,
  variables            text[] not null default '{}',
  provider_template_id text,                                  -- WhatsApp template id, [TBD, client]
  dlt_template_id      text,                                  -- India SMS (DLT), [TBD, client]; stays null until DLT registration (P0-5)
  dlt_header           text,
  version              int not null default 1 check (version >= 1),
  status               text not null default 'draft' check (status in ('draft', 'approved', 'retired')),
  created_by           uuid,
  approved_by          uuid,
  created_at           timestamptz not null default now(),
  unique (template_key, channel, locale, version),
  check (status <> 'approved' or approved_by is not null),
  check (approved_by is null or created_by is null or approved_by <> created_by),                         -- maker != checker
  check (status <> 'approved' or channel <> 'sms' or nullif(btrim(dlt_template_id), '') is not null),    -- no real SMS without DLT
  check (status <> 'approved' or channel <> 'whatsapp' or nullif(btrim(provider_template_id), '') is not null)
);
create index on notify.template (template_key, channel, locale, version desc) where status in ('approved', 'draft');
alter table notify.template enable row level security;          -- no policy, no grant: worker functions only
alter table notify.template owner to r_notify;

-- Placeholders are {{name}} with name = [a-z][a-z0-9_]{0,30}. The used set must EQUAL the declared set; any other brace pair is refused, so a
-- typo can never reach a customer as a literal "{{order_no" and a declared slot can never be silently missing.
create function notify.validate_template(p_body text, p_variables text[]) returns void
language plpgsql immutable set search_path = '' as $$
declare
  v_used text[];
  v_rest text;
begin
  if p_body is null or char_length(p_body) not between 1 and 1000 then
    raise exception 'template_body_invalid' using errcode = 'P0001', detail = 'length 1..1000';
  end if;
  if p_body ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]' then
    raise exception 'template_body_invalid' using errcode = 'P0001', detail = 'control characters';
  end if;
  if p_variables is null or cardinality(p_variables) > 20
     or exists (select 1 from unnest(p_variables) v where v is null or v !~ '^[a-z][a-z0-9_]{0,30}$')
     or (select count(distinct v) from unnest(p_variables) v) <> cardinality(p_variables) then
    raise exception 'template_variables_invalid' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(distinct m[1] order by m[1]), '{}') into v_used
    from regexp_matches(p_body, '\{\{([a-z][a-z0-9_]{0,30})\}\}', 'g') as t(m);
  v_rest := regexp_replace(p_body, '\{\{[a-z][a-z0-9_]{0,30}\}\}', '', 'g');
  if v_rest ~ '\{\{|\}\}' then
    raise exception 'template_placeholder_malformed' using errcode = 'P0001';
  end if;
  if not (v_used <@ p_variables and p_variables <@ v_used) then
    raise exception 'template_placeholder_mismatch' using errcode = 'P0001',
      detail = 'used ' || array_to_string(v_used, ',') || ' declared ' || array_to_string(p_variables, ',');
  end if;
end $$;

create function notify.tg_template_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform notify.validate_template(new.body, new.variables);
    return new;
  end if;
  -- an approved or retired version is frozen: wording changes are a NEW version (a message already sent must stay explainable)
  if old.status <> 'draft' then
    if (new.template_key, new.channel, new.locale, new.category, new.body, new.variables, new.provider_template_id, new.dlt_template_id,
        new.dlt_header, new.version, new.created_by, new.approved_by)
       is distinct from
       (old.template_key, old.channel, old.locale, old.category, old.body, old.variables, old.provider_template_id, old.dlt_template_id,
        old.dlt_header, old.version, old.created_by, old.approved_by) then
      raise exception 'template_frozen' using errcode = 'P0001';
    end if;
    if old.status = 'retired' and new.status <> 'retired' then
      raise exception 'template_frozen' using errcode = 'P0001';
    end if;
  end if;
  perform notify.validate_template(new.body, new.variables);
  return new;
end $$;
create trigger template_guard before insert or update on notify.template for each row execute function notify.tg_template_guard();

-- The template for a key. An approved version wins; a draft is returned only when the caller says it is the sandbox. Falls back from the asked
-- locale to English, so a missing Hindi wording degrades to English instead of failing the message.
create function notify.get_template(p_key text, p_channel text, p_locale text, p_allow_draft boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v notify.template%rowtype;
begin
  select * into v from notify.template t
   where t.template_key = p_key and t.channel = p_channel and t.locale in (p_locale, 'en')
     and (t.status = 'approved' or (p_allow_draft and t.status = 'draft'))
   order by (t.locale = p_locale) desc, (t.status = 'approved') desc, t.version desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object('id', v.id, 'version', v.version, 'locale', v.locale, 'category', v.category, 'status', v.status,
                            'body', v.body, 'variables', to_jsonb(v.variables),
                            'dlt_template_id', v.dlt_template_id, 'provider_template_id', v.provider_template_id);
end $$;

-- =====================================================================================================================
-- notify.job and notify.notification_log
-- =====================================================================================================================
create table notify.job (
  id               bigint generated always as identity primary key,
  created_at       timestamptz not null default now(),
  event_id         bigint not null,                                     -- platform.outbox_event.id
  event_type       text not null check (char_length(event_type) between 1 and 80),
  template_key     text not null check (template_key ~ '^[a-z][a-z0-9_]{2,60}$'),
  category         text not null check (category in ('transactional', 'marketing', 'legal')),
  channel          text not null check (channel in ('whatsapp', 'sms', 'email')),
  channel_chain    text[] not null default '{}',                         -- channels still to try after this one (fallback order)
  locale           text not null default 'en' check (locale in ('en', 'hi')),
  recipient_kind   text not null check (recipient_kind in ('user', 'grievance_contact')),
  recipient_ref    text not null check (char_length(recipient_ref) between 1 and 64),   -- a user id or a grievance id, never a phone or email
  user_id          uuid,
  entity_type      text check (entity_type is null or char_length(entity_type) <= 40),
  entity_id        text check (entity_id is null or char_length(entity_id) <= 64),
  vars             jsonb not null default '{}'::jsonb check (jsonb_typeof(vars) = 'object' and pg_column_size(vars) <= 2048),
  status           text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'dead', 'suppressed')),
  attempts         int not null default 0 check (attempts >= 0),
  run_after        timestamptz not null default now(),
  leased_until     timestamptz,
  sent_at          timestamptz,
  last_failure_code text check (last_failure_code is null or last_failure_code ~ '^[a-z0-9_]{1,40}$'),
  suppressed_reason text check (suppressed_reason is null or suppressed_reason ~ '^[a-z0-9_]{1,40}$'),
  fallback_of      bigint references notify.job(id),
  provider         text,
  provider_message_id text check (provider_message_id is null or char_length(provider_message_id) <= 100),
  unique (event_id, template_key, channel, recipient_kind, recipient_ref),
  check ((status = 'suppressed') = (suppressed_reason is not null))
);
create index job_claim on notify.job (run_after, id) where status in ('queued', 'sending');
create index job_recipient on notify.job (recipient_kind, recipient_ref, created_at desc);
create index job_user on notify.job (user_id) where user_id is not null;
create index job_status_created on notify.job (status, created_at);
alter table notify.job enable row level security;
alter table notify.job owner to r_notify;

create table notify.notification_log (
  id                  bigint generated always as identity,
  at                  timestamptz not null default now(),
  job_id              bigint,
  attempt             int,
  user_id             uuid,                                              -- unlinked (set to null) when the person is erased
  recipient_hash      bytea,                                             -- HMAC made by the worker; never the raw contact
  template_key        text not null,
  template_version    int,
  channel             text not null,
  entity_type         text,
  entity_id           text,
  provider            text,
  provider_message_id text,
  status              text not null check (status in ('sent', 'delivered', 'read', 'failed', 'suppressed')),   -- read counts as delivered (05 section 30)
  failure_code        text check (failure_code is null or failure_code ~ '^[a-z0-9_]{1,40}$'),
  cost_micro_inr      bigint check (cost_micro_inr is null or cost_micro_inr >= 0),
  fallback_of         bigint,
  primary key (id, at)
) partition by range (at);
select partman.create_parent(p_parent_table => 'notify.notification_log', p_control => 'at', p_interval => '1 month', p_type => 'range');
update partman.part_config set retention = '1 year', retention_keep_table = false where parent_table = 'notify.notification_log';
create index on notify.notification_log (user_id, at desc) where user_id is not null;
create index on notify.notification_log (job_id);
create index on notify.notification_log (provider, provider_message_id) where provider_message_id is not null;
create index on notify.notification_log using brin (at);
alter table notify.notification_log enable row level security;
alter table notify.notification_log owner to r_notify;

-- =====================================================================================================================
-- helpers
-- =====================================================================================================================
-- Does this recipient have a usable contact for the channel? (no contact value is returned or logged)
create function notify.has_contact(p_kind text, p_ref text, p_channel text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_c text;
begin
  if p_kind = 'user' then
    if p_ref !~ '^[0-9a-f-]{36}$' then return false; end if;
    -- the verified phone lives in auth.users (identity.user_profile.phone_e164 is not filled for phone sign-ups); the email is the one the person gave
    select case when p_channel = 'email' then nullif(btrim(p.email), '') else nullif(u.phone, '') end into v_c
      from identity.user_profile p join auth.users u on u.id = p.user_id where p.user_id = p_ref::uuid and p.status <> 'erased';
  elsif p_kind = 'grievance_contact' then
    if p_ref !~ '^[0-9a-f-]{36}$' then return false; end if;
    select g.complainant_contact into v_c from support.grievance g where g.id = p_ref::uuid;
    if v_c is null then return false; end if;
    return case when p_channel = 'email' then position('@' in v_c) > 0 else position('@' in v_c) = 0 end;
  end if;
  return v_c is not null;
end $$;

-- Exponential backoff with jitter: base * 2^(attempt-1), capped, times 0.8 .. 1.2 (so a provider outage does not make every retry land together)
create function notify.backoff_seconds(p_attempt int) returns int
language sql stable security definer set search_path = '' as $$
  select greatest(1, (least(
           notify.cfg_int('notify.backoff_max_seconds', 3600, 30, 86400)::numeric,
           notify.cfg_int('notify.backoff_base_seconds', 30, 5, 3600)::numeric * power(2, greatest(p_attempt, 1) - 1)
         ) * (0.8 + 0.4 * random()))::int)
$$;

create function notify.write_log(p_job notify.job, p_attempt int, p_status text, p_failure text, p_provider text, p_msg_id text,
                                 p_template_version int, p_hash bytea, p_cost bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into notify.notification_log (job_id, attempt, user_id, recipient_hash, template_key, template_version, channel, entity_type, entity_id,
                                       provider, provider_message_id, status, failure_code, cost_micro_inr, fallback_of)
  values (p_job.id, p_attempt, p_job.user_id, p_hash, p_job.template_key, p_template_version, p_job.channel, p_job.entity_type, p_job.entity_id,
          p_provider, left(p_msg_id, 100), p_status, p_failure, p_cost, p_job.fallback_of);
end $$;

-- The per-person channel order and the consent / quiet-hours decision. 0152 replaces this with the real preference logic; until then the rule's
-- own chain is used as it is. Returns {chain: text[], suppress: text|null, run_after: timestamptz|null}.
create function notify.channel_plan(p_user_id uuid, p_category text, p_rule_chain text[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('chain', to_jsonb(p_rule_chain), 'suppress', null, 'run_after', null)
$$;

-- =====================================================================================================================
-- notify.enqueue_job: THE writer. Idempotent, never throws for a business reason (a suppressed job is a row, not an error).
-- Returns the job id, or null when the same job already existed (a replay).
-- =====================================================================================================================
create function notify.enqueue_job(
  p_event_id bigint, p_event_type text, p_template_key text, p_category text, p_chain text[],
  p_kind text, p_ref text, p_user_id uuid, p_entity_type text, p_entity_id text, p_vars jsonb, p_locale text,
  p_run_after timestamptz default null, p_fallback_of bigint default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_chain   text[];
  v_head    text;
  v_c       text;
  v_status  text := 'queued';
  v_reason  text;
  v_id      bigint;
  v_job     notify.job%rowtype;
  v_plan    jsonb;
  v_state_seen boolean := false;
  v_limit   int;
  v_vars    jsonb := coalesce(p_vars, '{}'::jsonb);
begin
  if p_event_id is null or p_template_key is null or p_kind not in ('user', 'grievance_contact') or p_ref is null
     or p_category not in ('transactional', 'marketing', 'legal') or p_chain is null or cardinality(p_chain) = 0
     or exists (select 1 from unnest(p_chain) c where c not in ('whatsapp', 'sms', 'email'))
     or jsonb_typeof(v_vars) <> 'object' or pg_column_size(v_vars) > 2048
     or exists (select 1 from jsonb_each(v_vars) e where jsonb_typeof(e.value) not in ('string', 'number')) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  -- consent, opt-out, quiet hours and the person's channel order (0152); the default keeps the rule's chain
  if p_kind = 'user' and p_user_id is not null then
    v_plan := notify.channel_plan(p_user_id, p_category, p_chain);
    v_chain := array(select jsonb_array_elements_text(v_plan -> 'chain'));
    v_reason := v_plan ->> 'suppress';
    p_run_after := coalesce(p_run_after, nullif(v_plan ->> 'run_after', '')::timestamptz);
  else
    v_chain := p_chain;
  end if;
  if cardinality(v_chain) = 0 and v_reason is null then v_reason := 'no_channel'; end if;

  if v_reason is null then
    if p_kind = 'user' and exists (select 1 from identity.user_profile u where u.user_id = p_user_id and u.status = 'erased') then
      v_reason := 'user_erased';
    end if;
  end if;

  -- first channel of the chain that is switched on AND has a contact; the rest stays as the fallback chain
  if v_reason is null then
    foreach v_c in array v_chain loop
      if notify.channel_state(v_c) is null then continue; end if;
      v_state_seen := true;
      if notify.has_contact(p_kind, p_ref, v_c) then v_head := v_c; exit; end if;
    end loop;
    if v_head is null then v_reason := case when v_state_seen then 'no_contact' else 'channel_off' end; end if;
  end if;
  if v_head is null then
    v_head := v_chain[1];
    if v_head is null then v_head := p_chain[1]; end if;
    v_chain := '{}';
  else
    v_chain := array(select c from unnest(v_chain) with ordinality t(c, o) where o > array_position(v_chain, v_head) order by o);
  end if;

  -- pumping defence: a recipient may receive at most N jobs an hour (suppressed ones do not count)
  if v_reason is null then
    v_limit := notify.cfg_int('notify.rate_per_recipient_hour', 10, 1, 1000);
    if (select count(*) from notify.job j where j.recipient_kind = p_kind and j.recipient_ref = p_ref
           and j.created_at > now() - interval '1 hour' and j.status <> 'suppressed') >= v_limit then
      v_reason := 'rate_limited';
    end if;
  end if;
  if v_reason is not null then v_status := 'suppressed'; end if;

  insert into notify.job (event_id, event_type, template_key, category, channel, channel_chain, locale, recipient_kind, recipient_ref, user_id,
                          entity_type, entity_id, vars, status, run_after, suppressed_reason, fallback_of)
  values (p_event_id, left(p_event_type, 80), p_template_key, p_category, v_head, v_chain, coalesce(p_locale, 'en'), p_kind, p_ref, p_user_id,
          p_entity_type, p_entity_id, v_vars, v_status, coalesce(p_run_after, now()), v_reason, p_fallback_of)
  on conflict (event_id, template_key, channel, recipient_kind, recipient_ref) do nothing
  returning id into v_id;
  if v_id is null then return null; end if;

  if v_status = 'suppressed' then
    select * into v_job from notify.job where id = v_id;
    perform notify.write_log(v_job, 0, 'suppressed', v_reason, null, null, null, null, null);
  end if;
  return v_id;
end $$;

-- =====================================================================================================================
-- notify.claim_jobs: the worker's work queue. SKIP LOCKED so several workers share it; a lease so a dead worker's job comes back.
-- A job that has used all its attempts (a worker that keeps crashing mid-send) is made dead here instead of being tried forever.
-- Returns what the worker needs to render: NO contact value.
-- =====================================================================================================================
create function notify.claim_jobs(p_limit int default 20) returns table (
  id bigint, template_key text, category text, channel text, locale text, recipient_kind text, recipient_ref text, user_id uuid,
  entity_type text, entity_id text, vars jsonb, attempt int, max_attempts int, provider text, fallback_of bigint)
language plpgsql security definer set search_path = '' as $$
declare
  r        notify.job%rowtype;
  v_max    int := notify.cfg_int('notify.max_attempts', 5, 1, 10);
  v_lease  int := notify.cfg_int('notify.lease_seconds', 120, 30, 900);
  v_state  text;
  v_lim    int := least(greatest(coalesce(p_limit, 20), 1), 100);
begin
  for r in
    select j.* from notify.job j
     where j.status in ('queued', 'sending') and j.run_after <= now() and (j.leased_until is null or j.leased_until < now())
     order by j.run_after, j.id limit v_lim for update skip locked
  loop
    if r.attempts >= v_max then
      update notify.job set status = 'dead', last_failure_code = 'attempts_used_up', leased_until = null where notify.job.id = r.id;
      perform notify.write_log(r, r.attempts, 'failed', 'attempts_used_up', null, null, null, null, null);
      continue;
    end if;
    v_state := notify.channel_state(r.channel);
    if v_state is null then
      update notify.job set status = 'suppressed', suppressed_reason = 'channel_off', leased_until = null where notify.job.id = r.id;
      perform notify.write_log(r, r.attempts, 'suppressed', 'channel_off', null, null, null, null, null);
      continue;
    end if;
    update notify.job set status = 'sending', attempts = attempts + 1, leased_until = now() + make_interval(secs => v_lease)
     where notify.job.id = r.id;
    id := r.id; template_key := r.template_key; category := r.category; channel := r.channel; locale := r.locale;
    recipient_kind := r.recipient_kind; recipient_ref := r.recipient_ref; user_id := r.user_id;
    entity_type := r.entity_type; entity_id := r.entity_id; vars := r.vars; attempt := r.attempts + 1; max_attempts := v_max;
    provider := v_state; fallback_of := r.fallback_of;
    return next;
  end loop;
end $$;

-- The contact, for ONE job, at send time. The only function that returns a phone or email; the worker never logs the value.
create function notify.job_contact(p_job_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare j notify.job%rowtype; v_c text; v_kind text;
begin
  select * into j from notify.job where id = p_job_id and status = 'sending';
  if not found then return null; end if;
  if j.recipient_kind = 'user' then
    select case when j.channel = 'email' then nullif(btrim(p.email), '') else '+' || ltrim(nullif(u.phone, ''), '+') end into v_c
      from identity.user_profile p join auth.users u on u.id = p.user_id where p.user_id = j.user_id and p.status <> 'erased';
  elsif j.recipient_kind = 'grievance_contact' then
    select g.complainant_contact into v_c from support.grievance g where g.id = j.recipient_ref::uuid;
    if v_c is not null and ((j.channel = 'email') <> (position('@' in v_c) > 0)) then v_c := null; end if;
  end if;
  if v_c is null then return null; end if;
  v_kind := case when j.channel = 'email' then 'email' else 'phone' end;
  return jsonb_build_object('kind', v_kind, 'value', v_c);
end $$;

-- =====================================================================================================================
-- notify.job_finish: the worker reports one attempt. Ignored (returns 'ignored') when the job is no longer the one this attempt claimed
-- (lease lost, already finished): a slow worker can never overwrite a newer result.
-- p_outcome: sent | failed | no_contact | template_missing.   p_real = the adapter really delivered to a person (the sandbox passes false).
-- =====================================================================================================================
create function notify.job_finish(
  p_job_id bigint, p_attempt int, p_outcome text, p_retryable boolean, p_provider text, p_provider_message_id text, p_failure_code text,
  p_template_version int, p_recipient_hash bytea, p_cost_micro bigint, p_real boolean
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  j       notify.job%rowtype;
  v_max   int := notify.cfg_int('notify.max_attempts', 5, 1, 10);
  v_code  text;
  v_next  text;
begin
  if p_outcome not in ('sent', 'failed', 'no_contact', 'template_missing') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into j from notify.job where id = p_job_id for update;
  if not found or j.status <> 'sending' or j.attempts <> p_attempt then return 'ignored'; end if;
  v_code := case when p_failure_code ~ '^[a-z0-9_]{1,40}$' then p_failure_code else 'unknown' end;

  if p_outcome = 'sent' then
    update notify.job set status = 'sent', sent_at = now(), leased_until = null, provider = p_provider,
           provider_message_id = left(p_provider_message_id, 100), last_failure_code = null where id = j.id;
    perform notify.write_log(j, p_attempt, 'sent', null, p_provider, p_provider_message_id, p_template_version, p_recipient_hash, p_cost_micro);
    -- the complainant's copy counts as sent only when a REAL provider delivered it; the sandbox never sets it
    if coalesce(p_real, false) and j.template_key = 'grievance_received' and j.entity_type = 'grievance' and j.entity_id ~ '^[0-9a-f-]{36}$' then
      update support.grievance set copy_sent_at = now() where id = j.entity_id::uuid and copy_sent_at is null;
    end if;
    return 'sent';
  end if;

  if p_outcome = 'no_contact' then
    update notify.job set status = 'suppressed', suppressed_reason = 'no_contact', leased_until = null where id = j.id;
    perform notify.write_log(j, p_attempt, 'suppressed', 'no_contact', null, null, p_template_version, null, null);
    return 'suppressed';
  end if;

  if p_outcome = 'template_missing' then v_code := 'template_missing'; p_retryable := false; end if;
  perform notify.write_log(j, p_attempt, 'failed', v_code, p_provider, p_provider_message_id, p_template_version, p_recipient_hash, p_cost_micro);

  if coalesce(p_retryable, false) and p_attempt < v_max then
    update notify.job set status = 'queued', leased_until = null, last_failure_code = v_code,
           run_after = now() + make_interval(secs => notify.backoff_seconds(p_attempt)) where id = j.id;
    return 'queued';
  end if;

  update notify.job set status = 'dead', leased_until = null, last_failure_code = v_code where id = j.id;
  -- one fallback job on the next channel that is on and has a contact (same event, so the unique key keeps it single)
  if cardinality(j.channel_chain) > 0 then
    perform notify.enqueue_job(j.event_id, j.event_type, j.template_key, j.category, j.channel_chain, j.recipient_kind, j.recipient_ref, j.user_id,
                               j.entity_type, j.entity_id, j.vars, j.locale, null, j.id);
  end if;
  return 'dead';
end $$;

-- =====================================================================================================================
-- housekeeping: terminal jobs are deleted after the retention window (the log keeps the facts); a stale lease is not touched here (claim_jobs does)
-- =====================================================================================================================
create function notify.purge_old_jobs() returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  delete from notify.job j
   where j.status in ('sent', 'dead', 'suppressed')
     and j.created_at < now() - make_interval(days => notify.cfg_int('notify.job_retention_days', 30, 7, 365))
     and not exists (select 1 from notify.job f where f.fallback_of = j.id);
  get diagnostics v_n = row_count;
  return v_n;
end $$;
select cron.schedule('notify-purge-jobs', '17 3 * * *', $$select notify.purge_old_jobs()$$);

-- =====================================================================================================================
-- grants: the worker only. RLS is on and no policy exists, so even a granted role would see nothing.
-- =====================================================================================================================
grant usage on schema notify to r_worker;
revoke all on function notify.cfg_int(text, int, int, int), notify.cfg_text(text, text, text[]), notify.cfg_bool(text, boolean),
  notify.channel_state(text), notify.validate_template(text, text[]), notify.get_template(text, text, text, boolean),
  notify.has_contact(text, text, text), notify.backoff_seconds(int), notify.channel_plan(uuid, text, text[]),
  notify.enqueue_job(bigint, text, text, text, text[], text, text, uuid, text, text, jsonb, text, timestamptz, bigint),
  notify.claim_jobs(int), notify.job_contact(bigint),
  notify.job_finish(bigint, int, text, boolean, text, text, text, int, bytea, bigint, boolean), notify.purge_old_jobs()
  from public, anon, authenticated, service_role;
revoke all on function notify.write_log(notify.job, int, text, text, text, text, int, bytea, bigint) from public, anon, authenticated, service_role;
grant execute on function notify.get_template(text, text, text, boolean), notify.claim_jobs(int), notify.job_contact(bigint),
  notify.job_finish(bigint, int, text, boolean, text, text, text, int, bytea, bigint, boolean) to r_worker, postgres;
grant execute on function notify.enqueue_job(bigint, text, text, text, text[], text, text, uuid, text, text, jsonb, text, timestamptz, bigint) to r_worker, postgres;
