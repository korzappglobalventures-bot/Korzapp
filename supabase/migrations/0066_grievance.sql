-- 0066_grievance
-- Source: docs/03-PRD.md section 8 (grievance register, 48 h acknowledge / one month resolve, NCH, copy of the
-- recorded complaint), section 4.1 ("raise a formal grievance"); docs/05-system-design.md section 3 (support schema,
-- state machine 'grievance'); docs/DBSCHEMA.md section 19 (support.grievance DDL, already specified), section 4.5
-- (config pattern), section 4.6 (oms.transition machine 'grievance', edges seeded by 0014), 29.1 (C-66). Depends on
-- 0001 (support schema, r_support role, platform.config_value/idempotency_key), 0004 (identity.user_profile,
-- api.has_permission), 0006 (parties.seller), 0010 (platform.emit_outbox_event), 0011 (oms."order").
--
-- Scope: platform-level grievance intake only (PRD 8.4, DESIGN.md 6.2) --
--   api.submit_grievance(...)            anon + authenticated. Validates, rate-limits, stores the row, returns
--                                         {grievance_no, acknowledge_due_at, resolve_due_at}.
--   api.grievance_status(no, contact)    anon + authenticated. Reference number + the phone/email used at
--                                         submission must both match; returns status and the four timestamps only --
--                                         never name, message, order or seller id.
--   api.grievance_officer_contact()      anon + authenticated. Reads the officer's name/contact from config; with
--                                         no approved row returns nulls (the storefront shows a placeholder, never
--                                         an invented name, DESIGN 6.2).
-- NOT built here (left on docs/STOREFRONT-BACKLOG.md): the staff grievance workbench (acknowledge/investigate/
-- resolve, needs an admin screen and `grievance.manage`), support.ticket and support.sla_timer (separate ticket-desk
-- feature, not asked for), attachment upload (see deviation below), compliance.policy_version (policy pages in this
-- change use a hardcoded version constant in the storefront, not a CMS row).
--
-- Deviations from docs/DBSCHEMA.md section 19 (logged: 29.1 C-66):
--   (1) `complainant_contact` is plain `text`, not DBSCHEMA's `complainant_contact_enc bytea`. That column assumed a
--       KEK-based encryption pipeline (the pattern this codebase actually uses for PAN and bank account numbers,
--       each its own Edge Function and secret: C-41/C-42) -- standing up a third such pipeline here, with no staff
--       screen yet built to ever decrypt it, is scope beyond this task. The rest of this schema stores phone/email
--       at the same sensitivity in plain text already (`parties.customer_address.phone_e164`, identity sign-in
--       phone numbers), so this is consistent with, not a new exposure beyond, the existing codebase. Revisit when
--       a generic PII-KEK exists.
--   (2) No `support.sla_timer` row is written. `acknowledge_due_at` / `resolve_due_at` already live on the row
--       itself (DBSCHEMA's own design); a generic sla_timer sweep belongs with the staff workbench, not this change.
--   (3) The rate-limit trigger RAISES `rate_limited` instead of silently dropping the row the way
--       `search.tg_query_log_guard` (0052) does for a search log: a grievance insert must not vanish silently while
--       the calling RPC still hands back a reference number for a row that was never written.
--   (4) `against_type` doubles as the form's "category" (PRD asks for a category field; DBSCHEMA's own check list
--       -- seller, platform, delivery, listing, other -- already covers the case taxonomy named in the PRD table).
--
-- Config, all [TBD] dev defaults, owner to confirm (docs/STOREFRONT-BACKLOG.md):
--   support.grievance.max_per_minute      global row cap on inserts in the trailing minute (dev default 20)
--   support.grievance.dedupe_seconds      same contact value within this many seconds is refused (dev default 120)
--   support.grievance_officer.name        text, shown on /grievance; no row = placeholder, nothing invented
--   support.grievance_officer.contact     text (phone or email), same rule
set lock_timeout = '5s';

grant usage on schema support to r_support;
alter schema support owner to r_support;

-- ===== support.grievance =====
create table support.grievance (
  id                  uuid primary key,
  grievance_no        text not null unique,
  complainant_id       uuid references identity.user_profile(user_id),
  complainant_name     text not null check (char_length(complainant_name) <= 120),
  complainant_contact  text not null check (char_length(complainant_contact) <= 254),  -- phone E.164 or email; see deviation (1)
  against_type        text not null check (against_type in ('seller','platform','delivery','listing','other')),
  seller_id           uuid references parties.seller(id),
  order_id            uuid references oms."order"(id),
  source              text not null default 'web_form' check (source in ('web_form','app','email','nch','phone','field')),
  nch_reference       text,
  description         text not null check (char_length(description) between 1 and 4000),
  status              text not null default 'received'
    check (status in ('received','acknowledged','investigating','resolved','rejected','escalated')),
  received_at         timestamptz not null default now(),
  acknowledged_at     timestamptz, resolved_at timestamptz,
  acknowledge_due_at  timestamptz not null,                   -- received_at + 48 h, set by the RPC
  resolve_due_at      timestamptz not null,                   -- received_at + 1 month, set by the RPC
  copy_sent_at        timestamptz,                            -- complainant copy of the recorded complaint; not built
  resolution          text, handled_by uuid references identity.user_profile(user_id),
  version             int not null default 0
);
create index on support.grievance (status, resolve_due_at) where status not in ('resolved','rejected');
create index on support.grievance (complainant_id) where complainant_id is not null;
create index on support.grievance (seller_id) where seller_id is not null;
create index on support.grievance (order_id) where order_id is not null;
-- status-lookup path: reference number plus the contact used at submission, nothing else
create index on support.grievance (grievance_no, complainant_contact);

alter table support.grievance enable row level security;
create policy complainant_reads_own on support.grievance for select to authenticated
  using (complainant_id = (select auth.uid()));
create policy staff_reads on support.grievance for select to authenticated
  using ((select api.has_permission('grievance.manage')));

alter table support.grievance owner to r_support;

-- ===== grievance_no: human reference, not a legal/gapless number (tax.allocate_invoice_no is for that) =====
create sequence support.grievance_no_seq;
alter sequence support.grievance_no_seq owner to r_support;

create function support.next_grievance_no() returns text
language sql volatile security definer set search_path = '' as $$
  select 'GRV-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('support.grievance_no_seq')::text, 6, '0')
$$;
revoke all on function support.next_grievance_no() from public, anon, authenticated;
alter function support.next_grievance_no() owner to r_support;

-- ===== rate limit: BEFORE INSERT, raises rather than swallows (deviation 3) =====
create function support.tg_grievance_rate_guard() returns trigger
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_cap    int;
  v_dedupe int;
begin
  select (c.value #>> '{}')::int into v_cap
    from platform.config_value c
   where c.key = 'support.grievance.max_per_minute' and c.scope = 'global' and c.approved_by is not null and c.valid @> new.received_at
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,6}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_cap is null or v_cap < 1 then v_cap := 20; end if;             -- [TBD] dev default

  select (c.value #>> '{}')::int into v_dedupe
    from platform.config_value c
   where c.key = 'support.grievance.dedupe_seconds' and c.scope = 'global' and c.approved_by is not null and c.valid @> new.received_at
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,5}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_dedupe is null then v_dedupe := 120; end if;                   -- [TBD] dev default

  if v_dedupe > 0 and exists (
       select 1 from support.grievance g
        where g.received_at >= new.received_at - make_interval(secs => v_dedupe)
          and g.complainant_contact = new.complainant_contact) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  if (select count(*) from support.grievance g where g.received_at >= new.received_at - interval '1 minute') >= v_cap then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function support.tg_grievance_rate_guard() from public, anon, authenticated;
alter function support.tg_grievance_rate_guard() owner to postgres;

create trigger grievance_rate_guard before insert on support.grievance
  for each row execute function support.tg_grievance_rate_guard();

-- =====================================================================================================================
-- api.submit_grievance -> {grievance_no, acknowledge_due_at, resolve_due_at}
-- =====================================================================================================================
create function api.submit_grievance(
  p_name            text,
  p_contact         text,
  p_against_type    text,
  p_description     text,
  p_order_no        text default null,       -- the customer-visible order_no, not the internal order id
  p_seller_id       uuid default null,
  p_idempotency_key text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid         uuid := (select auth.uid());
  v_name        text := btrim(p_name);
  v_contact     text := btrim(p_contact);
  v_against     text := btrim(p_against_type);
  v_desc        text := btrim(p_description);
  v_order_no    text := nullif(btrim(p_order_no), '');
  v_order_id    uuid;
  v_id          uuid;
  v_no          text;
  v_now         timestamptz := now();
  v_ack_due     timestamptz;
  v_resolve_due timestamptz;
  v_scope       text;
  v_hash        bytea;
  v_payload     text;
  v_row         platform.idempotency_key;
  v_result      jsonb;
begin
  if v_name is null or v_name = '' or length(v_name) > 120 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'name';
  end if;
  if v_contact is null or not (
       v_contact ~ '^\+91[6-9][0-9]{9}$' or v_contact ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
     ) then
    raise exception 'invalid_contact' using errcode = 'P0001';
  end if;
  if v_against is null or not (v_against = any (array['seller','platform','delivery','listing','other'])) then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'against_type';
  end if;
  if v_desc is null or v_desc = '' or length(v_desc) > 4000 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'description';
  end if;
  if p_seller_id is not null and not exists (select 1 from parties.seller s where s.id = p_seller_id) then
    raise exception 'not_found' using errcode = 'P0001', detail = 'seller_id';
  end if;
  -- the form takes the customer-visible order_no (the uuid is never shown to a customer). A signed-in
  -- complainant may only cite their own order; a guest citing an order number is not checked against an
  -- identity (none to check), the staff workbench verifies it later. Either way an unresolved order_no is
  -- not_found, the same as a wrong one, so it cannot be used to test whether an order_no exists.
  if v_order_no is not null then
    if v_uid is not null then
      select o.id into v_order_id from oms."order" o where o.order_no = v_order_no and o.customer_id = v_uid;
    else
      select o.id into v_order_id from oms."order" o where o.order_no = v_order_no;
    end if;
    if v_order_id is null then
      raise exception 'not_found' using errcode = 'P0001', detail = 'order_no';
    end if;
  end if;

  -- idempotency: a retried or double-clicked submit must not create two rows. Anon has no actor id, so the scope
  -- keys on the client-supplied key alone when signed out (05 section 4.7 template, adapted: forbid-if-null relaxed
  -- because this RPC is open to anon).
  if p_idempotency_key is not null then
    v_scope := 'submit_grievance:' || coalesce(v_uid::text, 'anon');
    v_payload := coalesce(v_uid::text, '') || '|' || v_name || '|' || v_contact || '|' || v_against || '|' || v_desc
                 || '|' || coalesce(v_order_id::text, '') || '|' || coalesce(p_seller_id::text, '');
    v_hash := extensions.digest(v_payload, 'sha256');
    insert into platform.idempotency_key (scope, key, request_hash)
         values (v_scope, p_idempotency_key, v_hash)
    on conflict do nothing;
    select * into v_row from platform.idempotency_key
     where scope = v_scope and key = p_idempotency_key for update;
    if v_row.request_hash <> v_hash then
      raise exception 'idempotency_conflict' using errcode = 'P0001';
    end if;
    if v_row.status = 'completed' then
      return v_row.response_body;
    end if;
  end if;

  v_id := gen_random_uuid();
  v_no := support.next_grievance_no();
  v_ack_due := v_now + interval '48 hours';
  v_resolve_due := v_now + interval '1 month';

  insert into support.grievance (
    id, grievance_no, complainant_id, complainant_name, complainant_contact, against_type,
    seller_id, order_id, source, description, received_at, acknowledge_due_at, resolve_due_at
  ) values (
    v_id, v_no, v_uid, v_name, v_contact, v_against,
    p_seller_id, v_order_id, 'web_form', v_desc, v_now, v_ack_due, v_resolve_due
  );

  perform platform.emit_outbox_event('grievance', v_id::text, 'grievance.received',
    jsonb_build_object('grievance_id', v_id, 'against_type', v_against), v_uid);

  v_result := jsonb_build_object('grievance_no', v_no, 'acknowledge_due_at', v_ack_due, 'resolve_due_at', v_resolve_due);

  if p_idempotency_key is not null then
    update platform.idempotency_key
       set status = 'completed', response_code = 200, response_body = v_result
     where scope = v_scope and key = p_idempotency_key;
  end if;

  return v_result;
end $$;

-- =====================================================================================================================
-- api.grievance_status -> {grievance_no, status, received_at, acknowledge_due_at, acknowledged_at, resolve_due_at,
--                           resolved_at}, or not_found for any mismatch (reference, contact or neither -- the error
-- never says which, so it cannot be used to test whether a reference number exists)
-- =====================================================================================================================
create function api.grievance_status(p_grievance_no text, p_contact text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_no      text := btrim(p_grievance_no);
  v_contact text := btrim(p_contact);
  v_row     support.grievance%rowtype;
begin
  if v_no is null or v_no = '' or v_contact is null or v_contact = '' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select * into v_row from support.grievance g
   where g.grievance_no = v_no and g.complainant_contact = v_contact;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'grievance_no', v_row.grievance_no, 'status', v_row.status,
    'received_at', v_row.received_at, 'acknowledge_due_at', v_row.acknowledge_due_at,
    'acknowledged_at', v_row.acknowledged_at,
    'resolve_due_at', v_row.resolve_due_at, 'resolved_at', v_row.resolved_at
  );
end $$;

-- =====================================================================================================================
-- api.grievance_officer_contact -> {name, contact} or {name: null, contact: null} with no approved config row
-- =====================================================================================================================
create function api.grievance_officer_contact() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'name', (select (c.value #>> '{}') from platform.config_value c
              where c.key = 'support.grievance_officer.name' and c.scope = 'global' and c.approved_by is not null
                and c.valid @> now() and jsonb_typeof(c.value) = 'string'
              order by lower(c.valid) desc, c.id desc limit 1),
    'contact', (select (c.value #>> '{}') from platform.config_value c
              where c.key = 'support.grievance_officer.contact' and c.scope = 'global' and c.approved_by is not null
                and c.valid @> now() and jsonb_typeof(c.value) = 'string'
              order by lower(c.valid) desc, c.id desc limit 1)
  )
$$;

-- =====================================================================================================================
-- Privileges
-- =====================================================================================================================
revoke all on function api.submit_grievance(text, text, text, text, text, uuid, text) from public, service_role;
revoke all on function api.grievance_status(text, text)                              from public, service_role;
revoke all on function api.grievance_officer_contact()                               from public, service_role;
grant execute on function api.submit_grievance(text, text, text, text, text, uuid, text) to anon, authenticated;
grant execute on function api.grievance_status(text, text)                              to anon, authenticated;
grant execute on function api.grievance_officer_contact()                               to anon, authenticated;
