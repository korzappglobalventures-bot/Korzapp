-- 0064_account_privacy_centre
-- Source: docs/03-PRD.md 4.1 ("Account and privacy centre": profile, addresses, devices, "log out everywhere", marketing consent toggles, data
-- export and erasure requests, account deletion), 11 (DPDP: consent ledger, rights requests, retention), docs/05-system-design.md identity and
-- compliance modules, docs/DBSCHEMA.md 20 (compliance), 28 (erasure vs retention, 28.2), 29.1 (C-63).
-- Depends on 0004 (identity.user_profile), 0006 (parties.customer_profile / customer_address), 0011 (oms), 0012 (payments), 0037 (address RPCs),
-- 0002 (audit.audit_log), 0010 (platform.emit_outbox_event), 0003 (pg_cron).
--
-- WHAT THIS ADDS
--   compliance.consent_record      the consent LEDGER (DBSCHEMA 20): append-only, one row per change; compliance.consent_current = latest per purpose
--   compliance.data_export_request DPDP right of access: a queued job per request (status requested -> building -> ready | failed | expired)
--   compliance.erasure_request     DPDP right to erasure: pending (cooling-off) -> processing -> completed, or cancelled
--   customer RPCs (schema api, SECURITY DEFINER, empty search_path, EXECUTE: authenticated only; the caller is auth.uid(), never a parameter):
--     api.get_my_profile / api.update_my_profile            name, optional UNVERIFIED email; the phone (the login) is read-only
--     api.set_default_address                               (0037 had save / list / delete)
--     api.get_my_consents / api.set_my_consent              marketing_sms / _email / _whatsapp / _push, default withdrawn, every change a new ledger row
--     api.request_data_export / api.my_data_exports / api.my_export_download
--     api.request_erasure / api.cancel_erasure / api.my_erasure_status
--   worker functions (schema compliance, EXECUTE: r_worker and postgres only): claim / build / complete / fail / list-expired / mark-expired export;
--   compliance.run_due_erasures() (daily pg_cron job) and compliance.erase_user(request_id).
--   private bucket `data-exports` (the file lives 7 days; a customer may read ONLY users/{own id}/... so a signed link can be made with their session)
--
-- CONFIG (platform.config_value, scope global, approved_by not null; no approved row = the built-in default; same pattern as 0052 / 0054):
--   compliance.erasure_cooling_off_days   default 7    [TBD - client]  DEV-ONLY default, no approved row seeded
--   compliance.export_min_interval_hours  default 24   one export request per user per interval
--   compliance.export_retention_days      default 7    how long a ready file stays in the bucket
--   compliance.export_link_seconds        default 600  lifetime of the signed download link (the Server Action creates it per click)
--
-- ERASURE RULES (DBSCHEMA 28.2; retention YEARS are [VERIFY - CA] and are NOT encoded here)
--   Refused at request time (erasure_blocked, detail = comma list): open_order (an order still pending payment or with a live shipment),
--   pending_refund (a refund initiated / pending / manual), open_dispute (a delivered_disputed shipment). Re-checked when the job runs; a request that
--   became blocked stays pending and is retried the next day (the customer can cancel it).
--   Erased: addresses (hard delete), default-address pointer, marketing opt-in mirror, open carts, profile fields (name, email, phone), the login
--   (auth.users phone / email nulled, banned, sessions / refresh tokens / identities / MFA factors deleted: the old identity cannot sign in and a
--   later signup with the same phone is a fresh account), ready export files (expired so the worker deletes them).
--   KEPT, never touched: oms.order and order_item (including the ship_to snapshot until the retention rule is confirmed), tax.invoice and lines,
--   ledger, payments, audit.audit_log, compliance.consent_record (a withdrawal row is appended for every granted purpose; the ledger holds ids, no PII).
--   No suppression-hash table: marketing is opt-in (default withdrawn) and the ledger keeps the withdrawals, so an erased id is never contacted and a
--   new account with the same phone starts with no consent.
--
-- Error codes (SQLSTATE P0001, message = code): not_authenticated, forbidden (account erased), invalid_input, not_found, invalid_state, rate_limited,
-- erasure_blocked, export_not_ready.
set lock_timeout = '5s';

-- the compliance schema has no tables yet: its module role takes it over, as oms did in 0011
grant usage on schema compliance to r_compliance, r_worker;   -- the worker calls the export functions
alter schema compliance owner to r_compliance;

-- =====================================================================================================================
-- Tables
-- =====================================================================================================================
create table compliance.consent_record (
  id                bigint generated always as identity primary key,
  user_id           uuid not null,                       -- soft ref identity.user_profile / auth.users (customers have no profile row until they edit it), C-63
  purpose           text not null check (purpose in
                      ('marketing_whatsapp','marketing_sms','marketing_email','marketing_push','personalisation',
                       'analytics','location','contact_sync','ai_processing')),
  status            text not null check (status in ('granted','withdrawn')),
  notice_version_id uuid,                                -- compliance.policy_version is not built yet: no FK, nullable (C-63)
  channel           text not null,                       -- where it happened: 'account_page', 'erasure', ...
  source            text not null check (source in ('user','assisted','system','import')),
  recorded_at       timestamptz not null default now(),
  proof             jsonb                                -- minimal: screen id; no raw IP, no PII
);
create index consent_record_user_purpose on compliance.consent_record (user_id, purpose, id desc);   -- current status = latest row

create view compliance.consent_current with (security_invoker = on) as
  select distinct on (user_id, purpose) user_id, purpose, status, recorded_at
    from compliance.consent_record order by user_id, purpose, id desc;

create table compliance.data_export_request (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null,
  status       text not null default 'requested' check (status in ('requested','building','ready','failed','expired')),
  requested_at timestamptz not null default now(),
  started_at   timestamptz,
  ready_at     timestamptz,
  expires_at   timestamptz,
  file_path    text check (file_path is null or file_path ~ '^users/[0-9a-f-]{36}/exports/[0-9a-f-]{36}\.json$'),
  size_bytes   bigint check (size_bytes is null or size_bytes >= 0),
  attempts     int not null default 0,
  error_code   text check (error_code is null or char_length(error_code) <= 64)    -- an error class, never text from the data
);
create index data_export_user_idx on compliance.data_export_request (user_id, requested_at desc);
create unique index data_export_one_active on compliance.data_export_request (user_id) where status in ('requested', 'building');
create index data_export_work_idx on compliance.data_export_request (requested_at) where status in ('requested', 'building');
create index data_export_expiry_idx on compliance.data_export_request (expires_at) where status = 'ready';

create table compliance.erasure_request (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null,
  status             text not null default 'pending' check (status in ('pending','processing','completed','cancelled')),
  requested_at       timestamptz not null default now(),
  due_at             timestamptz not null,              -- end of the cooling-off period
  cancelled_at       timestamptz,
  completed_at       timestamptz,
  attempts           int not null default 0,
  last_error         text check (last_error is null or char_length(last_error) <= 64),   -- error class only
  last_block_reasons text[]
);
create index erasure_user_idx on compliance.erasure_request (user_id, requested_at desc);
create unique index erasure_one_open on compliance.erasure_request (user_id) where status in ('pending', 'processing');
create index erasure_due_idx on compliance.erasure_request (due_at) where status in ('pending', 'processing');

alter table compliance.consent_record      enable row level security;     -- no policy and no grant: RPCs only
alter table compliance.data_export_request enable row level security;
alter table compliance.erasure_request     enable row level security;
alter table compliance.consent_record      owner to r_compliance;
alter table compliance.data_export_request owner to r_compliance;
alter table compliance.erasure_request     owner to r_compliance;
alter view  compliance.consent_current     owner to r_compliance;
revoke all on compliance.consent_record, compliance.data_export_request, compliance.erasure_request, compliance.consent_current
  from public, anon, authenticated, service_role;

-- the consent ledger is append-only (DBSCHEMA T12)
create function compliance.tg_forbid_mutation() returns trigger language plpgsql as $$
begin
  raise exception 'append_only: % on %.%', tg_op, tg_table_schema, tg_table_name using errcode = 'P0001';
end $$;
alter function compliance.tg_forbid_mutation() owner to r_compliance;
create trigger consent_record_append_only before update or delete on compliance.consent_record
  for each row execute function compliance.tg_forbid_mutation();
create trigger consent_record_no_truncate before truncate on compliance.consent_record
  for each statement execute function compliance.tg_forbid_mutation();

-- =====================================================================================================================
-- Internal helpers (not callable by clients)
-- =====================================================================================================================
create function compliance.config_int(p_key text, p_default int, p_min int, p_max int) returns int
language plpgsql stable security definer set search_path = '' as $$
declare v int;
begin
  select (c.value #>> '{}')::int into v
    from platform.config_value c
   where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,6}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v is null or v < p_min or v > p_max then return p_default; end if;
  return v;
end $$;

-- the caller from the token; an erased account is refused
create function compliance.require_user() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if exists (select 1 from identity.user_profile p where p.user_id = v_uid and p.status = 'erased') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  return v_uid;
end $$;

-- audit rows carry ids and flags, never personal values
create function compliance.audit(p_actor uuid, p_action text, p_target_type text, p_target_id text, p_before jsonb, p_after jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (p_actor, 'customer', p_action, p_target_type, p_target_id, nullif(current_setting('app.request_id', true), ''), p_before, p_after);
end $$;

-- reasons an erasure must wait (empty array = none)
create function compliance.erasure_blockers(p_user uuid) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare v_r text[] := '{}';
begin
  if exists (
       select 1 from oms."order" o
        where o.customer_id = p_user
          and (o.status = 'pending_payment'
               or (o.status = 'confirmed' and exists (
                     select 1 from oms.shipment s
                      where s.order_id = o.id
                        and s.status not in ('cancelled','delivered','picked_up_by_customer','settlement_eligible','returned_to_seller',
                                             'rto_received','rto_delivered','payment_failed','capacity_rejected','lost_in_transit',
                                             'damaged_in_transit','delivered_disputed'))))) then
    v_r := array_append(v_r, 'open_order'::text);
  end if;
  -- seller owners and staff accounts are not erased through the customer flow (their seller and staff rows would be orphaned)
  if exists (select 1 from identity.user_profile p where p.user_id = p_user and p.kind <> 'customer')
     or exists (select 1 from parties.seller s where s.owner_user_id = p_user)
     or exists (select 1 from identity.staff_membership m where m.user_id = p_user and m.status in ('invited', 'active', 'suspended')) then
    v_r := array_append(v_r, 'staff_or_seller_account'::text);
  end if;
  if exists (
       select 1 from payments.refund r
         join payments.payment_intent pi on pi.id = r.intent_id
         join oms."order" o on o.id = pi.order_id
        where o.customer_id = p_user and r.status in ('initiated', 'pending', 'manual')) then
    v_r := array_append(v_r, 'pending_refund'::text);
  end if;
  if exists (
       select 1 from oms.shipment s join oms."order" o on o.id = s.order_id
        where o.customer_id = p_user and s.status = 'delivered_disputed') then
    v_r := array_append(v_r, 'open_dispute'::text);
  end if;
  return v_r;
end $$;

-- =====================================================================================================================
-- Profile
-- =====================================================================================================================
create function api.get_my_profile() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := compliance.require_user();
  v_p     identity.user_profile%rowtype;
  v_phone text;
begin
  select * into v_p from identity.user_profile p where p.user_id = v_uid;
  select u.phone into v_phone from auth.users u where u.id = v_uid;
  return jsonb_build_object(
    'display_name', v_p.display_name, 'email', v_p.email, 'email_verified', false,   -- no verification flow yet: never "verified"
    'phone_e164', case when v_phone is null then null else '+' || ltrim(v_phone, '+') end,
    'status', coalesce(v_p.status, 'active'));
end $$;

create function api.update_my_profile(p_display_name text, p_email text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := compliance.require_user();
  v_name  text := nullif(btrim(p_display_name), '');
  v_email text := nullif(lower(btrim(p_email)), '');
begin
  if v_name is not null and char_length(v_name) > 80 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'display_name';
  end if;
  if v_email is not null and (char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'email';
  end if;
  insert into identity.user_profile (user_id, display_name, email)
  values (v_uid, v_name, v_email)
  on conflict (user_id) do update
     set display_name = excluded.display_name, email = excluded.email, version = identity.user_profile.version + 1, updated_at = now();
  perform compliance.audit(v_uid, 'identity.profile.update', 'identity.user_profile', v_uid::text, null,
                           jsonb_build_object('display_name_set', v_name is not null, 'email_set', v_email is not null));
  return api.get_my_profile();
end $$;

-- =====================================================================================================================
-- Addresses: set default (save / list / delete exist since 0037)
-- =====================================================================================================================
create function api.set_default_address(p_address_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := compliance.require_user();
begin
  if p_address_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  insert into parties.customer_profile (user_id) values (v_uid) on conflict (user_id) do nothing;
  perform 1 from parties.customer_profile cp where cp.user_id = v_uid for update;       -- same first lock as save / delete address
  if not exists (select 1 from parties.customer_address a where a.id = p_address_id and a.user_id = v_uid and a.deleted_at is null) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  update parties.customer_profile cp set default_address_id = p_address_id where cp.user_id = v_uid;
  perform compliance.audit(v_uid, 'parties.customer_address.set_default', 'parties.customer_address', p_address_id::text, null, null);
  return true;
end $$;

-- =====================================================================================================================
-- Marketing consent
-- =====================================================================================================================
create function api.get_my_consents() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := compliance.require_user();
begin
  return jsonb_build_object('items', (
    select jsonb_agg(jsonb_build_object('purpose', k.purpose, 'granted', coalesce(c.status = 'granted', false), 'recorded_at', c.recorded_at)
                     order by k.ord)
      from (values (1, 'marketing_sms'), (2, 'marketing_email'), (3, 'marketing_whatsapp'), (4, 'marketing_push')) k(ord, purpose)
      left join compliance.consent_current c on c.user_id = v_uid and c.purpose = k.purpose));
end $$;

create function api.set_my_consent(p_purpose text, p_granted boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := compliance.require_user();
  v_status  text;
  v_current text;
begin
  if p_purpose is null or p_granted is null
     or p_purpose not in ('marketing_sms', 'marketing_email', 'marketing_whatsapp', 'marketing_push') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_status := case when p_granted then 'granted' else 'withdrawn' end;
  perform pg_advisory_xact_lock(hashtextextended('consent:' || v_uid::text, 0));       -- one writer per user
  select c.status into v_current from compliance.consent_current c where c.user_id = v_uid and c.purpose = p_purpose;
  if coalesce(v_current, 'withdrawn') = v_status then
    return jsonb_build_object('purpose', p_purpose, 'granted', p_granted, 'changed', false);       -- nothing changed: no ledger row
  end if;
  insert into compliance.consent_record (user_id, purpose, status, channel, source, proof)
  values (v_uid, p_purpose, v_status, 'account_page', 'user', jsonb_build_object('screen', 'account_privacy'));
  -- the mirror on the customer profile (the ledger is the source of truth)
  insert into parties.customer_profile (user_id) values (v_uid) on conflict (user_id) do nothing;
  update parties.customer_profile cp
     set marketing_opt_in = exists (select 1 from compliance.consent_current c
                                     where c.user_id = v_uid and c.purpose like 'marketing\_%' and c.status = 'granted')
   where cp.user_id = v_uid;
  perform compliance.audit(v_uid, 'compliance.consent.change', 'compliance.consent_record', p_purpose, null,
                           jsonb_build_object('purpose', p_purpose, 'status', v_status));
  return jsonb_build_object('purpose', p_purpose, 'granted', p_granted, 'changed', true);
end $$;

-- =====================================================================================================================
-- Data export (customer side)
-- =====================================================================================================================
create function api.request_data_export() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := compliance.require_user();
  v_interval int := compliance.config_int('compliance.export_min_interval_hours', 24, 1, 720);
  v_r        compliance.data_export_request%rowtype;
  v_id       uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('export:' || v_uid::text, 0));
  select * into v_r from compliance.data_export_request e where e.user_id = v_uid and e.status in ('requested', 'building');
  if found then
    return jsonb_build_object('request_id', v_r.id, 'status', v_r.status, 'already_active', true);
  end if;
  select * into v_r from compliance.data_export_request e
   where e.user_id = v_uid and e.requested_at > now() - make_interval(hours => v_interval)
   order by e.requested_at desc limit 1;
  if found then
    raise exception 'rate_limited' using errcode = 'P0001', detail = to_char(v_r.requested_at + make_interval(hours => v_interval), 'YYYY-MM-DD"T"HH24:MI:SSOF');
  end if;
  insert into compliance.data_export_request (user_id) values (v_uid) returning id into v_id;
  perform compliance.audit(v_uid, 'compliance.export.request', 'compliance.data_export_request', v_id::text, null, null);
  perform platform.emit_outbox_event('user', v_uid::text, 'privacy.export_requested',
                                     jsonb_build_object('request_id', v_id, 'user_id', v_uid), v_uid);
  return jsonb_build_object('request_id', v_id, 'status', 'requested', 'already_active', false);
end $$;

create function api.my_data_exports() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := compliance.require_user();
begin
  return jsonb_build_object(
    'min_interval_hours', compliance.config_int('compliance.export_min_interval_hours', 24, 1, 720),
    'retention_days', compliance.config_int('compliance.export_retention_days', 7, 1, 90),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'request_id', x.id,
               'status', case when x.status = 'ready' and x.expires_at <= now() then 'expired' else x.status end,
               'requested_at', x.requested_at, 'ready_at', x.ready_at, 'expires_at', x.expires_at,
               'can_download', x.status = 'ready' and x.expires_at > now())
             order by x.requested_at desc)
        from (select * from compliance.data_export_request e where e.user_id = v_uid order by e.requested_at desc limit 5) x), '[]'::jsonb));
end $$;

-- the file path and the link lifetime for ONE own, ready, unexpired export; the Server Action creates the signed link and never stores it
create function api.my_export_download(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := compliance.require_user();
  v_r   compliance.data_export_request%rowtype;
begin
  if p_request_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into v_r from compliance.data_export_request e where e.id = p_request_id and e.user_id = v_uid;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_r.status <> 'ready' or v_r.expires_at <= now() or v_r.file_path is null then
    raise exception 'export_not_ready' using errcode = 'P0001';
  end if;
  perform compliance.audit(v_uid, 'compliance.export.download', 'compliance.data_export_request', v_r.id::text, null, null);
  return jsonb_build_object('file_path', v_r.file_path, 'ttl_seconds', compliance.config_int('compliance.export_link_seconds', 600, 30, 3600));
end $$;

-- =====================================================================================================================
-- Data export (worker side). The user comes from the REQUEST row (inserted from the token), never from a parameter.
-- =====================================================================================================================
create function compliance.claim_data_export() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_r compliance.data_export_request%rowtype;
begin
  select * into v_r from compliance.data_export_request e
   where e.status = 'requested' or (e.status = 'building' and e.started_at < now() - interval '15 minutes')   -- a crashed worker's claim is retaken
   order by e.requested_at for update skip locked limit 1;
  if not found then
    return null;
  end if;
  if v_r.attempts >= 3 then
    update compliance.data_export_request set status = 'failed', error_code = 'too_many_attempts' where id = v_r.id;
    return null;
  end if;
  update compliance.data_export_request set status = 'building', started_at = now(), attempts = attempts + 1 where id = v_r.id;
  return jsonb_build_object('request_id', v_r.id, 'user_id', v_r.user_id,
                            'file_path', 'users/' || v_r.user_id::text || '/exports/' || v_r.id::text || '.json');
end $$;

create function compliance.build_export(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_r     compliance.data_export_request%rowtype;
  v_phone text;
  v_out   jsonb;
begin
  select * into v_r from compliance.data_export_request e where e.id = p_request_id and e.status = 'building';
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select u.phone into v_phone from auth.users u where u.id = v_r.user_id;
  select jsonb_build_object(
    'generated_at', now(),
    'profile', (select jsonb_build_object('display_name', p.display_name, 'email', p.email, 'status', p.status, 'created_at', p.created_at)
                  from identity.user_profile p where p.user_id = v_r.user_id),
    'phone_e164', case when v_phone is null then null else '+' || ltrim(v_phone, '+') end,
    'addresses', coalesce((select jsonb_agg(jsonb_build_object(
                    'name', a.name, 'phone_e164', a.phone_e164, 'line1', a.line1, 'line2', a.line2, 'landmark', a.landmark,
                    'city', a.city, 'state_code', a.state_code::text, 'pincode', a.pincode::text,
                    'is_default', a.id = cp.default_address_id) order by a.name, a.id)
                  from parties.customer_address a
                  left join parties.customer_profile cp on cp.user_id = a.user_id
                 where a.user_id = v_r.user_id and a.deleted_at is null), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
                    'order_no', o.order_no, 'status', o.status, 'payment_method', o.payment_method, 'placed_at', o.placed_at,
                    'ship_to', o.ship_to - 'address_id',
                    'totals', jsonb_build_object('items_paise', o.items_total_paise, 'delivery_fee_paise', o.delivery_fee_paise,
                                                 'cod_fee_paise', o.cod_fee_paise, 'round_off_paise', o.round_off_paise,
                                                 'grand_total_paise', o.grand_total_paise),
                    'items', (select coalesce(jsonb_agg(jsonb_build_object(
                                'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'), 'qty', i.qty,
                                'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise,
                                'seller_legal_name', i.seller_legal_name) order by i.line_no), '[]'::jsonb)
                                from oms.order_item i where i.order_id = o.id),
                    'invoices', (select coalesce(jsonb_agg(jsonb_build_object('number', v.number, 'status', v.status, 'issued_at', v.issued_at,
                                'total_paise', v.total_paise) order by v.issued_at), '[]'::jsonb)
                                from tax.invoice v where v.order_id = o.id and v.doc_type in ('INV', 'BOS', 'SIM')),
                    'refunds', (select coalesce(jsonb_agg(jsonb_build_object('amount_paise', r.amount_paise, 'status', r.status,
                                'reason', r.reason, 'initiated_at', r.initiated_at, 'processed_at', r.processed_at) order by r.initiated_at), '[]'::jsonb)
                                from payments.refund r join payments.payment_intent pi on pi.id = r.intent_id where pi.order_id = o.id))
                  order by o.placed_at desc)
                  from oms."order" o where o.customer_id = v_r.user_id), '[]'::jsonb),
    'consents', coalesce((select jsonb_agg(jsonb_build_object('purpose', c.purpose, 'status', c.status, 'recorded_at', c.recorded_at,
                    'source', c.source, 'channel', c.channel) order by c.id)
                  from compliance.consent_record c where c.user_id = v_r.user_id), '[]'::jsonb))
    into v_out;
  perform compliance.audit(v_r.user_id, 'compliance.export.build', 'compliance.data_export_request', v_r.id::text, null, null);
  return v_out;
end $$;

create function compliance.complete_data_export(p_request_id uuid, p_file_path text, p_size_bytes bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare v_r compliance.data_export_request%rowtype;
begin
  select * into v_r from compliance.data_export_request e where e.id = p_request_id and e.status = 'building' for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if p_file_path is distinct from ('users/' || v_r.user_id::text || '/exports/' || v_r.id::text || '.json') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  update compliance.data_export_request
     set status = 'ready', ready_at = now(), file_path = p_file_path, size_bytes = p_size_bytes, error_code = null,
         expires_at = now() + make_interval(days => compliance.config_int('compliance.export_retention_days', 7, 1, 90))
   where id = v_r.id;
  perform platform.emit_outbox_event('user', v_r.user_id::text, 'privacy.export_ready',
                                     jsonb_build_object('request_id', v_r.id, 'user_id', v_r.user_id), null);
end $$;

create function compliance.fail_data_export(p_request_id uuid, p_error_code text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  -- back to the queue until the attempts run out (claim_data_export then fails it)
  update compliance.data_export_request
     set status = 'requested', error_code = left(coalesce(p_error_code, 'unknown'), 64)
   where id = p_request_id and status = 'building';
end $$;

create function compliance.list_expired_exports(p_limit int default 50) returns table (request_id uuid, file_path text)
language sql stable security definer set search_path = '' as $$
  select e.id, e.file_path from compliance.data_export_request e
   where e.status = 'ready' and e.expires_at <= now()
   order by e.expires_at limit greatest(1, least(coalesce(p_limit, 50), 500))
$$;

create function compliance.mark_export_expired(p_request_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update compliance.data_export_request set status = 'expired', file_path = null
   where id = p_request_id and status = 'ready' and expires_at <= now();
end $$;

-- =====================================================================================================================
-- Erasure
-- =====================================================================================================================
create function api.my_erasure_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := compliance.require_user();
  v_r   compliance.erasure_request%rowtype;
begin
  select * into v_r from compliance.erasure_request e where e.user_id = v_uid order by e.requested_at desc limit 1;
  return jsonb_build_object(
    'cooling_off_days', compliance.config_int('compliance.erasure_cooling_off_days', 7, 1, 365),
    'request', case when v_r.id is null then null else jsonb_build_object(
      'request_id', v_r.id, 'status', v_r.status, 'requested_at', v_r.requested_at, 'due_at', v_r.due_at,
      'cancelled_at', v_r.cancelled_at, 'completed_at', v_r.completed_at, 'waiting_for', coalesce(v_r.last_block_reasons, '{}')) end);
end $$;

create function api.request_erasure(p_confirmed boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := compliance.require_user();
  v_r    compliance.erasure_request%rowtype;
  v_why  text[];
  v_days int := compliance.config_int('compliance.erasure_cooling_off_days', 7, 1, 365);
  v_id   uuid;
  v_due  timestamptz;
begin
  if p_confirmed is distinct from true then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'confirmation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erasure:' || v_uid::text, 0));
  select * into v_r from compliance.erasure_request e where e.user_id = v_uid and e.status in ('pending', 'processing');
  if found then
    if v_r.status = 'processing' then
      raise exception 'invalid_state' using errcode = 'P0001';
    end if;
    return jsonb_build_object('request_id', v_r.id, 'status', v_r.status, 'due_at', v_r.due_at);     -- already requested: same answer
  end if;
  v_why := compliance.erasure_blockers(v_uid);
  if cardinality(v_why) > 0 then
    raise exception 'erasure_blocked' using errcode = 'P0001', detail = array_to_string(v_why, ',');
  end if;
  v_due := now() + make_interval(days => v_days);
  insert into compliance.erasure_request (user_id, due_at) values (v_uid, v_due) returning id into v_id;
  insert into identity.user_profile (user_id, status) values (v_uid, 'deletion_requested')
  on conflict (user_id) do update set status = 'deletion_requested', version = identity.user_profile.version + 1, updated_at = now()
   where identity.user_profile.status = 'active';
  perform compliance.audit(v_uid, 'compliance.erasure.request', 'compliance.erasure_request', v_id::text, null,
                           jsonb_build_object('due_at', v_due));
  perform platform.emit_outbox_event('user', v_uid::text, 'privacy.erasure_requested',
                                     jsonb_build_object('request_id', v_id, 'user_id', v_uid, 'due_at', v_due), v_uid);
  return jsonb_build_object('request_id', v_id, 'status', 'pending', 'due_at', v_due);
end $$;

create function api.cancel_erasure() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := compliance.require_user();
  v_r   compliance.erasure_request%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended('erasure:' || v_uid::text, 0));
  select * into v_r from compliance.erasure_request e where e.user_id = v_uid and e.status in ('pending', 'processing') for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_r.status <> 'pending' then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  update compliance.erasure_request set status = 'cancelled', cancelled_at = now() where id = v_r.id;
  update identity.user_profile set status = 'active', version = version + 1, updated_at = now()
   where user_id = v_uid and status = 'deletion_requested';
  perform compliance.audit(v_uid, 'compliance.erasure.cancel', 'compliance.erasure_request', v_r.id::text, null, null);
  return jsonb_build_object('request_id', v_r.id, 'status', 'cancelled');
end $$;

-- One erasure. Every step is idempotent, so a request that stopped halfway (status processing) is simply run again.
-- Returns true when it completed, false when it is blocked (the request stays pending and is retried).
create function compliance.erase_user(p_request_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_r   compliance.erasure_request%rowtype;
  v_why text[];
  v_p   text;
begin
  select * into v_r from compliance.erasure_request e where e.id = p_request_id and e.status in ('pending', 'processing') for update;
  if not found then
    return false;                                                  -- cancelled, completed or unknown: nothing to do
  end if;
  v_why := compliance.erasure_blockers(v_r.user_id);
  if cardinality(v_why) > 0 then
    update compliance.erasure_request set last_block_reasons = v_why, attempts = attempts + 1 where id = v_r.id;
    return false;
  end if;
  update compliance.erasure_request set status = 'processing', last_block_reasons = null, attempts = attempts + 1 where id = v_r.id;

  -- 1. saved addresses and the default pointer (orders keep their own ship_to snapshot)
  delete from parties.customer_address where user_id = v_r.user_id;
  update parties.customer_profile set default_address_id = null, marketing_opt_in = false where user_id = v_r.user_id;
  -- 2. marketing and other consents: a withdrawal row for every purpose still granted (the ledger itself is kept)
  insert into compliance.consent_record (user_id, purpose, status, channel, source, proof)
  select c.user_id, c.purpose, 'withdrawn', 'erasure', 'system', jsonb_build_object('erasure_request', v_r.id)
    from compliance.consent_current c where c.user_id = v_r.user_id and c.status = 'granted';
  -- 3. open carts (the customer's own, not orders)
  delete from cart.cart_item where cart_id in (select id from cart.cart where user_id = v_r.user_id);
  delete from cart.cart where user_id = v_r.user_id;
  -- 4. profile fields; the row stays as a tombstone with status erased
  insert into identity.user_profile (user_id, status) values (v_r.user_id, 'erased')
  on conflict (user_id) do update
     set display_name = null, email = null, phone_e164 = null, status = 'erased', version = identity.user_profile.version + 1, updated_at = now();
  -- 5. data exports: a ready file expires now (the worker deletes the file), a queued one fails
  update compliance.data_export_request set expires_at = now() where user_id = v_r.user_id and status = 'ready' and expires_at > now();
  update compliance.data_export_request set status = 'failed', error_code = 'user_erased' where user_id = v_r.user_id and status in ('requested', 'building');
  -- 6. the login: the old identity can no longer sign in, and the phone is free for a fresh account
  update auth.users
     set phone = null, email = null, banned_until = now() + interval '100 years', raw_user_meta_data = '{}'::jsonb, raw_app_meta_data = '{}'::jsonb,
         phone_change = '', email_change = '', confirmation_token = '', recovery_token = '', email_change_token_new = '',
         email_change_token_current = '', phone_change_token = '', reauthentication_token = '',
         phone_confirmed_at = null, email_confirmed_at = null, last_sign_in_at = null, updated_at = now()
   where id = v_r.user_id;
  delete from auth.one_time_tokens where user_id = v_r.user_id;
  -- search history: the free-text query may hold what the person typed (P3); unlink and blank it
  update search.query_log set user_id = null, session_hash = null, query = '' where user_id = v_r.user_id;
  delete from auth.sessions where user_id = v_r.user_id;            -- refresh tokens cascade
  delete from auth.refresh_tokens where user_id = v_r.user_id::text;
  delete from auth.identities where user_id = v_r.user_id;
  delete from auth.mfa_factors where user_id = v_r.user_id;

  update compliance.erasure_request set status = 'completed', completed_at = now(), last_error = null where id = v_r.id;
  perform compliance.audit(v_r.user_id, 'compliance.erasure.complete', 'compliance.erasure_request', v_r.id::text, null, null);
  perform platform.emit_outbox_event('user', v_r.user_id::text, 'user.erased', jsonb_build_object('user_id', v_r.user_id, 'request_id', v_r.id), null);
  return true;
end $$;

-- the daily job: one failing user never stops the others, and a failure rolls back that user only
create function compliance.run_due_erasures(p_limit int default 50) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_id   uuid;
  v_done int := 0;
begin
  for v_id in
    select e.id from compliance.erasure_request e
     where e.status in ('pending', 'processing') and e.due_at <= now()
     order by e.due_at limit greatest(1, least(coalesce(p_limit, 50), 500))
  loop
    begin
      if compliance.erase_user(v_id) then v_done := v_done + 1; end if;
    exception when others then
      update compliance.erasure_request set attempts = attempts + 1, last_error = left(sqlstate, 64) where id = v_id;
    end;
  end loop;
  return v_done;
end $$;

select cron.schedule('run-due-erasures', '30 3 * * *', $$select compliance.run_due_erasures()$$);

-- =====================================================================================================================
-- Storage: private bucket for the export files. The worker writes with the service role; a customer may READ only their own folder.
-- =====================================================================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('data-exports', 'data-exports', false, 10485760, array['application/json'])
on conflict (id) do nothing;

create policy data_exports_select_own on storage.objects for select to authenticated
  using (bucket_id = 'data-exports' and name ~ '^users/[0-9a-f-]{36}/exports/[0-9a-f-]{36}\.json$'
         and split_part(name, '/', 2) = (select auth.uid())::text);

-- an erased account's access token stays valid until it expires: nothing may be created for it meanwhile (orders, addresses, carts)
create function compliance.tg_refuse_erased_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from identity.user_profile p
              where p.user_id = nullif(to_jsonb(new) ->> tg_argv[0], '')::uuid and p.status = 'erased') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger refuse_erased_user before insert on oms."order"
  for each row execute function compliance.tg_refuse_erased_user('customer_id');
create trigger refuse_erased_user before insert on parties.customer_address
  for each row execute function compliance.tg_refuse_erased_user('user_id');
create trigger refuse_erased_user before insert on cart.cart
  for each row execute function compliance.tg_refuse_erased_user('user_id');
revoke all on function compliance.tg_refuse_erased_user() from public, anon, authenticated, service_role;
revoke all on function compliance.tg_forbid_mutation()    from public, anon, authenticated, service_role;

-- =====================================================================================================================
-- Privileges
-- =====================================================================================================================
revoke all on function compliance.config_int(text, int, int, int)            from public, anon, authenticated, service_role;
revoke all on function compliance.require_user()                             from public, anon, authenticated, service_role;
revoke all on function compliance.audit(uuid, text, text, text, jsonb, jsonb) from public, anon, authenticated, service_role;
revoke all on function compliance.erasure_blockers(uuid)                     from public, anon, authenticated, service_role;
revoke all on function compliance.claim_data_export()                        from public, anon, authenticated, service_role;
revoke all on function compliance.build_export(uuid)                         from public, anon, authenticated, service_role;
revoke all on function compliance.complete_data_export(uuid, text, bigint)   from public, anon, authenticated, service_role;
revoke all on function compliance.fail_data_export(uuid, text)               from public, anon, authenticated, service_role;
revoke all on function compliance.list_expired_exports(int)                  from public, anon, authenticated, service_role;
revoke all on function compliance.mark_export_expired(uuid)                  from public, anon, authenticated, service_role;
revoke all on function compliance.erase_user(uuid)                           from public, anon, authenticated, service_role;
revoke all on function compliance.run_due_erasures(int)                      from public, anon, authenticated, service_role;
grant execute on function compliance.claim_data_export()                        to r_worker, postgres;
grant execute on function compliance.build_export(uuid)                         to r_worker, postgres;
grant execute on function compliance.complete_data_export(uuid, text, bigint)   to r_worker, postgres;
grant execute on function compliance.fail_data_export(uuid, text)               to r_worker, postgres;
grant execute on function compliance.list_expired_exports(int)                  to r_worker, postgres;
grant execute on function compliance.mark_export_expired(uuid)                  to r_worker, postgres;
grant execute on function compliance.erase_user(uuid)                           to postgres;
grant execute on function compliance.run_due_erasures(int)                      to postgres;

revoke all on function api.get_my_profile()                  from public, anon, authenticated, service_role;
revoke all on function api.update_my_profile(text, text)     from public, anon, authenticated, service_role;
revoke all on function api.set_default_address(uuid)         from public, anon, authenticated, service_role;
revoke all on function api.get_my_consents()                 from public, anon, authenticated, service_role;
revoke all on function api.set_my_consent(text, boolean)     from public, anon, authenticated, service_role;
revoke all on function api.request_data_export()             from public, anon, authenticated, service_role;
revoke all on function api.my_data_exports()                 from public, anon, authenticated, service_role;
revoke all on function api.my_export_download(uuid)          from public, anon, authenticated, service_role;
revoke all on function api.my_erasure_status()               from public, anon, authenticated, service_role;
revoke all on function api.request_erasure(boolean)          from public, anon, authenticated, service_role;
revoke all on function api.cancel_erasure()                  from public, anon, authenticated, service_role;
grant execute on function api.get_my_profile()               to authenticated;
grant execute on function api.update_my_profile(text, text)  to authenticated;
grant execute on function api.set_default_address(uuid)      to authenticated;
grant execute on function api.get_my_consents()              to authenticated;
grant execute on function api.set_my_consent(text, boolean)  to authenticated;
grant execute on function api.request_data_export()          to authenticated;
grant execute on function api.my_data_exports()              to authenticated;
grant execute on function api.my_export_download(uuid)       to authenticated;
grant execute on function api.my_erasure_status()            to authenticated;
grant execute on function api.request_erasure(boolean)       to authenticated;
grant execute on function api.cancel_erasure()               to authenticated;
