-- 0121_returns_requests
-- Source: docs/RETURNS-PLAN.md (slice R1), docs/03-PRD.md 4.1 / 4.2 / 4.3 (returns), 5.1 (return state flow), 5.4, docs/DBSCHEMA.md 16 (returns), 29.1 (C-125).
-- Depends on 0001 (schema returns, role r_returns), 0004 / 0040 (api.has_permission, AAL2), 0005 (roles), 0011 (oms.*), 0014 (return edges),
-- 0070 / 0106 (notify.seller_notification), 0089 / 0102 (parties.seller_ids_full), 0127 (parties.mask_phone).
--
-- R1 = a customer ASKS for a return, the seller ANSWERS, staff can see every request and overrule a seller. NO MONEY MOVES here: no refund, no pickup,
-- no quality check. A return that is accepted waits at pickup_scheduled / dropoff_pending (R2 adds the pickup code, the check and the refund).
--
-- Everything is behind one switch. With no approved config row nothing can be requested (api.return_eligibility says enabled=false and
-- api.request_return raises returns_not_available). Every business value is a config row with NO default; "no row" always means the safe behaviour:
--   returns.enabled               true                 no row = returns are off
--   returns.reason_codes          json [{code,kind,en,hi}]  kind change_of_mind | fault; no row = no reasons = nothing can be requested
--   returns.window_days.default   read by place_order into oms.order_item.return_policy (0031..0118); no row = window null = no return (no_window)
--   returns.fault_ignores_window  true                 no row = the window applies to every reason (the consumer-law carve-out is [VERIFY, counsel])
--   returns.photos_required       'always' | 'faults' | 'never'   no row = 'faults'
--   returns.request_rate_per_hour whole number 1..1000 per customer; technical value, default 20 (not a business rule)
--
-- Deviation from DBSCHEMA 16 (logged as C-125): ONE request per SHIPMENT with LINES (order item + qty + reason), not one request per order item, so a
-- parcel with two items needs one pickup; partial quantity is supported by a quantity cap, not by a unique index. Added state `refund_denied`.
-- Customer text, photos and the quantity cap are all server checked. A quantity can never be requested twice: the shipment row is locked, the sum of
-- quantities of requests that are not cancelled, rejected or denied can never exceed what the shipment delivered (pgTAP covers two callers).
--
-- Private storage bucket `return-evidence` (webp, 1 MiB). Customers upload into their own folder (customers/{uid}/returns/{uuid}.webp); the seller of
-- a request and staff with returns.view can read the files recorded on it. The bucket is NOT on the orphan sweep allowlist yet (R2 adds its rule):
-- do not switch returns on before then (LAUNCH-READINESS).
set lock_timeout = '5s';

grant usage on schema returns to r_returns;
alter schema returns owner to r_returns;

-- =====================================================================================================================
-- Permissions (draft holders, [TBD, client] CLIENT-DECISIONS A 27 to 29 / PHASES 15 #66). AAL2 through api.has_permission, unchanged.
-- =====================================================================================================================
insert into identity.permission (role_id, code)
select r.id, k.code
  from identity.role r
  join (values ('super_admin', 'returns.view'), ('super_admin', 'returns.manage'),
               ('ops_admin', 'returns.view'), ('ops_admin', 'returns.manage'),
               ('support_agent', 'returns.view'), ('support_agent', 'returns.manage')) k(role_code, code) on k.role_code = r.code
on conflict do nothing;

-- =====================================================================================================================
-- Edges of the `return` machine that R1 uses (0014 seeded only return_requested -> pickup_scheduled).
-- Staff overrule of a seller's rejection needs returns.manage and a reason.
-- =====================================================================================================================
insert into oms.transition (machine, from_state, to_state, delivery_mode, required_permission, requires_reason, guard) values
  ('return', 'return_requested', 'dropoff_pending',   '*', null,             false, null),
  ('return', 'return_requested', 'pickup_rejected',   '*', null,             true,  null),
  ('return', 'return_requested', 'return_cancelled',  '*', null,             false, null),
  ('return', 'pickup_scheduled', 'return_cancelled',  '*', null,             false, null),
  ('return', 'dropoff_pending',  'return_cancelled',  '*', null,             false, null),
  ('return', 'pickup_rejected',  'pickup_scheduled',  '*', 'returns.manage', true,  null),
  ('return', 'pickup_rejected',  'dropoff_pending',   '*', 'returns.manage', true,  null)
on conflict do nothing;

-- =====================================================================================================================
-- Tables (RLS on, no client grant: every read and write goes through the RPCs below)
-- =====================================================================================================================
create table returns.return_request (
  id              uuid        primary key default gen_random_uuid(),
  order_id        uuid        not null,                               -- oms.order (no FK, cross-module)
  shipment_id     uuid        not null,                               -- oms.shipment (no FK)
  customer_id     uuid        not null,
  seller_id       uuid        not null,
  status          text        not null default 'return_requested' check (status in (
                    'return_requested','pickup_scheduled','dropoff_pending','return_picked_up','qc_passed','refunded',
                    'pickup_rejected','qc_failed_claim','return_cancelled','not_returnable','refund_denied')),
  customer_choice text        not null check (customer_choice in ('pickup', 'dropoff')),
  pickup_by       text        check (pickup_by in ('seller', 'partner', 'shop')),
  customer_note   text        check (customer_note is null or char_length(customer_note) <= 500),
  window_ends_at  timestamptz,                                         -- the earliest line window; null when no line had one
  request_key     text        not null check (char_length(request_key) between 8 and 80),
  decided_by      uuid,
  decided_at      timestamptz,
  decision_reason text        check (decision_reason is null or char_length(decision_reason) <= 300),
  version         int         not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (customer_id, request_key)                                    -- a double tap replays the same request
);
create index return_request_seller_idx   on returns.return_request (seller_id, created_at desc, id);
create index return_request_customer_idx on returns.return_request (customer_id, created_at desc, id);
create index return_request_shipment_idx on returns.return_request (shipment_id);
create index return_request_status_idx   on returns.return_request (status, created_at desc);

create table returns.return_line (
  id            uuid   primary key default gen_random_uuid(),
  return_id     uuid   not null references returns.return_request(id),
  order_item_id uuid   not null,                                       -- oms.order_item (no FK)
  qty           int    not null check (qty > 0),
  reason_code   text   not null check (reason_code ~ '^[a-z][a-z0-9_]{1,39}$'),
  reason_kind   text   not null check (reason_kind in ('change_of_mind', 'fault')),   -- frozen from the reasons list at request time
  unique (return_id, order_item_id)
);
create index return_line_item_idx on returns.return_line (order_item_id);

create table returns.return_event (                                    -- insert-only history
  id          bigint      generated always as identity primary key,
  return_id   uuid        not null references returns.return_request(id),
  occurred_at timestamptz not null default clock_timestamp(),
  from_status text,
  to_status   text        not null,
  actor_id    uuid,
  actor_kind  text        not null check (actor_kind in ('customer', 'seller', 'staff', 'system')),
  reason      text        check (reason is null or char_length(reason) <= 300)
);
create index return_event_return_idx on returns.return_event (return_id, id);

create table returns.return_evidence (
  id           uuid        primary key default gen_random_uuid(),
  return_id    uuid        not null references returns.return_request(id),
  kind         text        not null check (kind in ('customer_photo', 'pickup_photo', 'receipt_photo', 'qc_photo')),
  storage_path text        not null unique,                             -- the object name inside bucket return-evidence
  uploaded_by  uuid        not null,
  created_at   timestamptz not null default now()
);
create index return_evidence_return_idx on returns.return_evidence (return_id);

-- insert-only, with one exception: erasure (returns.strip_personal_data) may blank the free-text reason of a customer's own events
create function returns.event_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and current_setting('returns.stripping', true) = 'on' and new.reason is null
     and (new.id, new.return_id, new.occurred_at, new.from_status, new.to_status, new.actor_id, new.actor_kind)
         is not distinct from (old.id, old.return_id, old.occurred_at, old.from_status, old.to_status, old.actor_id, old.actor_kind) then
    return new;
  end if;
  raise exception 'returns.return_event is insert-only';
end $$;
create trigger return_event_append_only before update or delete on returns.return_event
  for each row execute function returns.event_guard();

alter table returns.return_request  enable row level security;
alter table returns.return_line     enable row level security;
alter table returns.return_event    enable row level security;
alter table returns.return_evidence enable row level security;
alter table returns.return_request  owner to r_returns;
alter table returns.return_line     owner to r_returns;
alter table returns.return_event    owner to r_returns;
alter table returns.return_evidence owner to r_returns;
revoke all on all tables in schema returns from public, anon, authenticated, service_role;

-- =====================================================================================================================
-- Config readers (approved, global, in force; an absent or malformed row reads as null)
-- =====================================================================================================================
create function returns.cfg_json(p_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select c.value
    from platform.config_value c
   where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
   order by lower(c.valid) desc, c.id desc limit 1
$$;
create function returns.cfg_bool(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when jsonb_typeof(v) = 'boolean' then (v #>> '{}')::boolean end from (select returns.cfg_json(p_key) v) x
$$;
create function returns.cfg_int(p_key text, p_min int, p_max int, p_default int) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select (v #>> '{}')::int from (select returns.cfg_json(p_key) v) x
                    where jsonb_typeof(v) = 'number' and (v #>> '{}') ~ '^[0-9]{1,9}$'
                      and (v #>> '{}')::bigint between p_min and p_max), p_default)
$$;
create function returns.enabled() returns boolean
language sql stable security definer set search_path = '' as $$ select coalesce(returns.cfg_bool('returns.enabled'), false) $$;

-- The reasons list: only well formed entries survive (a bad row can never put a broken option on a form).
create function returns.reasons() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', e ->> 'code', 'kind', e ->> 'kind', 'en', e ->> 'en',
                                               'hi', coalesce(nullif(btrim(e ->> 'hi'), ''), e ->> 'en'))), '[]'::jsonb)
    from jsonb_array_elements(case when jsonb_typeof(returns.cfg_json('returns.reason_codes')) = 'array'
                                   then returns.cfg_json('returns.reason_codes') else '[]'::jsonb end) e
   where jsonb_typeof(e) = 'object'
     and (e ->> 'code') ~ '^[a-z][a-z0-9_]{1,39}$'
     and (e ->> 'kind') in ('change_of_mind', 'fault')
     and char_length(btrim(coalesce(e ->> 'en', ''))) between 1 and 80
$$;
create function returns.photos_rule() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select v #>> '{}' from (select returns.cfg_json('returns.photos_required') v) x
                    where jsonb_typeof(v) = 'string' and (v #>> '{}') in ('always', 'faults', 'never')), 'faults')
$$;

-- =====================================================================================================================
-- Rules (no client grant)
-- =====================================================================================================================
create function returns.short_code(p_id uuid) returns text
language sql immutable set search_path = '' as $$ select 'R' || upper(left(replace(p_id::text, '-', ''), 8)) $$;

create function returns.delivered_at(s oms.shipment) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select coalesce(s.delivered_at,
                  (select max(e.occurred_at) from oms.shipment_event e
                    where e.shipment_id = s.id and e.to_status in ('delivered', 'picked_up_by_customer')))
$$;

create function returns.window_days(i oms.order_item) returns int
language sql immutable set search_path = '' as $$
  select case when (i.return_policy ->> 'window_days') ~ '^[0-9]{1,4}$' then (i.return_policy ->> 'window_days')::int end
$$;

-- null = this line may be returned for this reason kind; otherwise the reason it cannot (a stable code the screens translate)
create function returns.line_block(i oms.order_item, s oms.shipment, p_kind text, p_now timestamptz) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v_del timestamptz; v_win int;
begin
  if s.status not in ('delivered', 'picked_up_by_customer', 'settlement_eligible') then return 'not_delivered'; end if;
  v_del := returns.delivered_at(s);
  if v_del is null then return 'not_delivered'; end if;
  -- custom, perishable and made-to-order items are not returnable for change of mind (PRD 4.1, RULES); a fault is always allowed
  if p_kind = 'change_of_mind'
     and (coalesce((i.return_policy ->> 'returnable')::boolean, true) = false
          or i.stock_type = 'made_to_order' or i.customisation_values <> '{}'::jsonb) then
    return 'non_returnable';
  end if;
  v_win := returns.window_days(i);
  if v_win is null then return 'no_window'; end if;
  if p_now > v_del + make_interval(days => v_win)
     and not (p_kind = 'fault' and coalesce(returns.cfg_bool('returns.fault_ignores_window'), false)) then
    return 'window_closed';
  end if;
  return null;
end $$;

-- quantity of an item already asked for, in requests that still count
create function returns.qty_taken(p_order_item_id uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(l.qty), 0)::int
    from returns.return_line l join returns.return_request r on r.id = l.return_id
   where l.order_item_id = p_order_item_id
     and r.status not in ('return_cancelled', 'pickup_rejected', 'not_returnable', 'refund_denied')
$$;

-- one writer for every status change: the seeded edge, the reason and permission rules, the event row, the outbox event
create function returns.step(p_id uuid, p_to text, p_actor_kind text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare r returns.return_request%rowtype; e oms.transition%rowtype; v_mode text; v_reason text := nullif(btrim(p_reason), '');
begin
  select * into r from returns.return_request where id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select s.delivery_mode into v_mode from oms.shipment s where s.id = r.shipment_id;
  select * into e from oms.transition t
   where t.machine = 'return' and t.from_state = r.status and t.to_state = p_to and t.delivery_mode in ('*', v_mode) limit 1;
  if not found then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'no ' || r.status || ' -> ' || p_to || ' transition';
  end if;
  if e.requires_reason and v_reason is null then raise exception 'reason_required' using errcode = 'P0001'; end if;
  if e.required_permission is not null and not (p_actor_kind = 'staff' and (select api.has_permission(e.required_permission))) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  update returns.return_request
     set status = p_to, version = version + 1, updated_at = now(),
         pickup_by = case p_to when 'pickup_scheduled' then 'seller' when 'dropoff_pending' then 'shop' else pickup_by end,
         decided_by = case when p_to in ('pickup_scheduled', 'dropoff_pending', 'pickup_rejected') then (select auth.uid()) else decided_by end,
         decided_at = case when p_to in ('pickup_scheduled', 'dropoff_pending', 'pickup_rejected') then now() else decided_at end,
         decision_reason = case when p_to in ('pickup_scheduled', 'dropoff_pending', 'pickup_rejected') then v_reason else decision_reason end
   where id = p_id;
  insert into returns.return_event (return_id, from_status, to_status, actor_id, actor_kind, reason)
  values (p_id, r.status, p_to, (select auth.uid()), p_actor_kind, v_reason);
  perform platform.emit_outbox_event('return', p_id::text, 'return.' || case p_to
            when 'pickup_scheduled' then 'accepted' when 'dropoff_pending' then 'accepted' when 'pickup_rejected' then 'rejected'
            when 'return_cancelled' then 'cancelled' else p_to end,
          jsonb_build_object('return_id', p_id, 'order_id', r.order_id, 'shipment_id', r.shipment_id, 'seller_id', r.seller_id,
                             'status', p_to, 'actor_kind', p_actor_kind), (select auth.uid()));
end $$;

-- a status word the seller and staff screens group on
create function returns.status_group(p_status text) returns text
language sql immutable set search_path = '' as $$
  select case when p_status = 'return_requested' then 'needs_answer'
              when p_status in ('pickup_scheduled', 'dropoff_pending', 'return_picked_up', 'qc_passed', 'qc_failed_claim') then 'in_progress'
              when p_status = 'pickup_rejected' then 'rejected'
              else 'closed' end
$$;

-- The lines of a request with the item title and the reason words. Never any price in R1.
create function returns.lines_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'order_item_id', l.order_item_id, 'title', i.title_snapshot, 'qty', l.qty, 'reason_code', l.reason_code, 'reason_kind', l.reason_kind,
           'reason', (select jsonb_build_object('en', x ->> 'en', 'hi', x ->> 'hi') from jsonb_array_elements(returns.reasons()) x
                       where x ->> 'code' = l.reason_code limit 1))
         order by i.line_no), '[]'::jsonb)
    from returns.return_line l join oms.order_item i on i.id = l.order_item_id
   where l.return_id = p_id
$$;

create function returns.events_json(p_id uuid, p_staff boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', e.occurred_at, 'status', e.to_status, 'by', e.actor_kind,
           'reason', case when p_staff or e.actor_kind <> 'staff' then e.reason end) order by e.id), '[]'::jsonb)
    from returns.return_event e where e.return_id = p_id
$$;

create function returns.notify_seller(p_seller uuid, p_kind text, p_return uuid, p_dedupe text) returns void
language sql security definer set search_path = '' as $$
  select notify.add_seller_notification(p_seller, p_kind, 'return', p_return,
    jsonb_build_object('short_code', returns.short_code(p_return)), p_dedupe)
$$;

-- who may read a recorded evidence file in storage: the seller of the request and staff with returns.view
create function api.return_evidence_readable(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from returns.return_evidence ev join returns.return_request r on r.id = ev.return_id
                  where ev.storage_path = p_name
                    and (r.seller_id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]))
                         or r.customer_id = (select auth.uid())
                         or (select api.has_permission('returns.view'))))
$$;

revoke all on function returns.event_guard(), returns.cfg_json(text), returns.cfg_bool(text), returns.cfg_int(text, int, int, int),
  returns.enabled(), returns.reasons(), returns.photos_rule(), returns.short_code(uuid), returns.delivered_at(oms.shipment),
  returns.window_days(oms.order_item), returns.line_block(oms.order_item, oms.shipment, text, timestamptz), returns.qty_taken(uuid),
  returns.step(uuid, text, text, text), returns.status_group(text), returns.lines_json(uuid), returns.events_json(uuid, boolean),
  returns.notify_seller(uuid, text, uuid, text) from public, anon, authenticated, service_role;
revoke all on function api.return_evidence_readable(text) from public, anon, service_role;
grant execute on function api.return_evidence_readable(text) to authenticated;     -- a storage policy runs as the caller

-- =====================================================================================================================
-- Storage: private bucket, customer folder, read by customer, the request's seller and staff
-- =====================================================================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('return-evidence', 'return-evidence', false, 1048576, array['image/webp'])
on conflict (id) do nothing;

create policy return_evidence_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'return-evidence'
    and case when name ~ '^customers/[0-9a-f-]{36}/returns/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = (select auth.uid())
             else false end);
create policy return_evidence_select on storage.objects for select to authenticated
  using (
    bucket_id = 'return-evidence'
    and case when name ~ '^customers/[0-9a-f-]{36}/returns/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = (select auth.uid()) or (select api.return_evidence_readable(name))
             else false end);

-- =====================================================================================================================
-- Seller notifications: two kinds and one entity type
-- =====================================================================================================================
do $$
declare v_name text; v_def text; v_kinds text[]; v_ents text[];
begin
  select c.conname, pg_get_constraintdef(c.oid) into v_name, v_def from pg_constraint c
   where c.conrelid = 'notify.seller_notification'::regclass and c.contype = 'c'
     and pg_get_constraintdef(c.oid) like '%kind%' and pg_get_constraintdef(c.oid) like '%order_new%';
  if v_name is null then raise exception 'seller_notification kind check not found'; end if;
  -- Postgres prints this CHECK either as ARRAY['a'::text, ...] or as '{a,b}'::text[] (rebuilt by an earlier migration); read both forms.
  if v_def ~ '\{[a-z_,]+\}' then
    select array_agg(distinct k order by k) into v_kinds from unnest(string_to_array((regexp_match(v_def, '\{([a-z_,]+)\}'))[1], ',')) k;
  else
    select array_agg(distinct m[1] order by m[1]) into v_kinds from regexp_matches(v_def, '''([a-z_]+)''::text', 'g') m;
  end if;
  if v_kinds is null or not (v_kinds @> array['order_new', 'kyc_approved']) then raise exception 'seller_notification kinds not read: %', v_def; end if;
  v_kinds := (select array_agg(distinct k order by k) from unnest(v_kinds || array['return_new', 'return_update']) k);
  execute format('alter table notify.seller_notification drop constraint %I', v_name);
  execute format('alter table notify.seller_notification add constraint seller_notification_kind_check check (kind = any (%L::text[]))', v_kinds);

  select c.conname, pg_get_constraintdef(c.oid) into v_name, v_def from pg_constraint c
   where c.conrelid = 'notify.seller_notification'::regclass and c.contype = 'c' and pg_get_constraintdef(c.oid) like '%entity_type%';
  if v_name is null then raise exception 'seller_notification entity_type check not found'; end if;
  if v_def ~ '\{[a-z_,]+\}' then
    select array_agg(distinct k order by k) into v_ents from unnest(string_to_array((regexp_match(v_def, '\{([a-z_,]+)\}'))[1], ',')) k;
  else
    select array_agg(distinct m[1] order by m[1]) into v_ents from regexp_matches(v_def, '''([a-z_]+)''::text', 'g') m;
  end if;
  if v_ents is null or not (v_ents @> array['shipment', 'product']) then raise exception 'seller_notification entity types not read: %', v_def; end if;
  v_ents := (select array_agg(distinct k order by k) from unnest(v_ents || array['return']) k);
  execute format('alter table notify.seller_notification drop constraint %I', v_name);
  execute format('alter table notify.seller_notification add constraint seller_notification_entity_type_check check (entity_type = any (%L::text[]))', v_ents);
end $$;

-- =====================================================================================================================
-- CUSTOMER
-- =====================================================================================================================
-- What can be returned from one of my orders, per delivered shipment and line, for each kind of reason. Never an error for "returns off": enabled=false.
create function api.return_eligibility(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_o oms."order"%rowtype; v_now timestamptz := now(); v_ships jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_order_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into v_o from oms."order" o where o.id = p_order_id and o.customer_id = v_uid;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if not returns.enabled() or jsonb_array_length(returns.reasons()) = 0 then
    return jsonb_build_object('enabled', false);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', s.id, 'status', s.status, 'seller_name', (select sl.display_name from parties.seller sl where sl.id = s.seller_id),
           'delivered_at', returns.delivered_at(s),
           'lines', (select coalesce(jsonb_agg(jsonb_build_object(
                       'order_item_id', i.id, 'title', i.title_snapshot, 'qty_delivered', si.qty,
                       'qty_available', greatest(si.qty - returns.qty_taken(i.id), 0),
                       'window_ends_at', case when returns.window_days(i) is not null and returns.delivered_at(s) is not null
                                              then returns.delivered_at(s) + make_interval(days => returns.window_days(i)) end,
                       'blocked_change_of_mind', returns.line_block(i, s, 'change_of_mind', v_now),
                       'blocked_fault', returns.line_block(i, s, 'fault', v_now)) order by i.line_no), '[]'::jsonb)
                       from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id where si.shipment_id = s.id)
         ) order by s.created_at, s.id), '[]'::jsonb)
    into v_ships
    from oms.shipment s
   where s.order_id = v_o.id and s.status in ('delivered', 'picked_up_by_customer', 'settlement_eligible');
  return jsonb_build_object('enabled', true, 'reasons', returns.reasons(), 'photos_required', returns.photos_rule(), 'shipments', v_ships);
end $$;

-- Ask for a return. p_lines = [{order_item_id, qty, reason_code}]; p_photos = object names in bucket return-evidence; p_key = a client uuid (replay-safe).
create function api.request_return(p_shipment_id uuid, p_lines jsonb, p_choice text, p_note text, p_photos text[], p_key text)
returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_now   timestamptz := now();
  v_note  text := nullif(btrim(p_note), '');
  v_s     oms.shipment%rowtype;
  v_ex    returns.return_request%rowtype;
  v_reasons jsonb;
  v_id    uuid;
  v_el    jsonb;
  v_i     oms.order_item%rowtype;
  v_si_qty int;
  v_qty   int;
  v_code  text;
  v_kind  text;
  v_block text;
  v_win   timestamptz := null;
  v_end   timestamptz;
  v_seen  uuid[] := '{}';
  v_oid   uuid;
  v_any_fault boolean := false;
  v_photos text[] := coalesce(p_photos, '{}');
  v_p     text;
  v_rule  text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_shipment_id is null or p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 1 and 20
     or p_choice is null or p_choice not in ('pickup', 'dropoff')
     or (v_note is not null and char_length(v_note) > 500)
     or p_key is null or char_length(p_key) not between 8 and 80
     or cardinality(v_photos) > 5 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if not returns.enabled() then raise exception 'returns_not_available' using errcode = 'P0001'; end if;
  v_reasons := returns.reasons();
  if jsonb_array_length(v_reasons) = 0 then raise exception 'returns_not_available' using errcode = 'P0001'; end if;

  -- replay: the same key and the same shipment answers with the request that already exists
  select * into v_ex from returns.return_request r where r.customer_id = v_uid and r.request_key = p_key;
  if found then
    if v_ex.shipment_id <> p_shipment_id then raise exception 'idempotency_conflict' using errcode = 'P0001'; end if;
    return jsonb_build_object('return_id', v_ex.id, 'short_code', returns.short_code(v_ex.id), 'status', v_ex.status, 'duplicate', true);
  end if;

  -- my own shipment, locked: two parallel requests for the same parcel queue here, so the quantity cap below is exact
  select s.* into v_s from oms.shipment s join oms."order" o on o.id = s.order_id
   where s.id = p_shipment_id and o.customer_id = v_uid for update of s;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  v_oid := v_s.order_id;

  if (select count(*) from returns.return_request r where r.customer_id = v_uid and r.created_at > v_now - interval '1 hour')
       >= returns.cfg_int('returns.request_rate_per_hour', 1, 1000, 20) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  v_id := gen_random_uuid();
  insert into returns.return_request (id, order_id, shipment_id, customer_id, seller_id, customer_choice, customer_note, request_key)
  values (v_id, v_oid, v_s.id, v_uid, v_s.seller_id, p_choice, v_note, p_key);

  for v_el in select value from jsonb_array_elements(p_lines) loop
    if jsonb_typeof(v_el) <> 'object'
       or (v_el ->> 'order_item_id') !~ '^[0-9a-f-]{36}$'
       or (v_el ->> 'qty') !~ '^[0-9]{1,4}$'
       or (v_el ->> 'reason_code') is null then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    v_qty := (v_el ->> 'qty')::int;
    v_code := v_el ->> 'reason_code';
    if v_qty < 1 or (v_el ->> 'order_item_id')::uuid = any (v_seen) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_seen := v_seen || (v_el ->> 'order_item_id')::uuid;

    select x ->> 'kind' into v_kind from jsonb_array_elements(v_reasons) x where x ->> 'code' = v_code limit 1;
    if v_kind is null then raise exception 'reason_invalid' using errcode = 'P0001'; end if;

    select i.* into v_i
      from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id
     where si.shipment_id = v_s.id and i.id = (v_el ->> 'order_item_id')::uuid;
    if not found then raise exception 'item_invalid' using errcode = 'P0001'; end if;
    select si.qty into v_si_qty from oms.shipment_item si where si.shipment_id = v_s.id and si.order_item_id = v_i.id;

    v_block := returns.line_block(v_i, v_s, v_kind, v_now);
    if v_block is not null then raise exception '%', v_block using errcode = 'P0001', detail = v_i.id::text; end if;
    if v_qty + returns.qty_taken(v_i.id) > v_si_qty then
      raise exception 'quantity_exceeded' using errcode = 'P0001', detail = v_i.id::text;
    end if;

    insert into returns.return_line (return_id, order_item_id, qty, reason_code, reason_kind) values (v_id, v_i.id, v_qty, v_code, v_kind);
    if v_kind = 'fault' then v_any_fault := true; end if;
    if returns.window_days(v_i) is not null then
      v_end := returns.delivered_at(v_s) + make_interval(days => returns.window_days(v_i));
      v_win := case when v_win is null then v_end else least(v_win, v_end) end;
    end if;
  end loop;

  -- photos: own folder, recorded, really uploaded; and required by the rule
  v_rule := returns.photos_rule();
  if (v_rule = 'always' or (v_rule = 'faults' and v_any_fault)) and cardinality(v_photos) = 0 then
    raise exception 'photos_required' using errcode = 'P0001';
  end if;
  if (select count(distinct x) from unnest(v_photos) x) <> cardinality(v_photos) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  foreach v_p in array v_photos loop
    if exists (select 1 from returns.return_evidence ev where ev.storage_path = v_p) then raise exception 'photo_invalid' using errcode = 'P0001'; end if;
    if v_p !~ ('^customers/' || v_uid::text || '/returns/[0-9a-f-]{36}\.webp$')
       or not exists (select 1 from storage.objects o where o.bucket_id = 'return-evidence' and o.name = v_p) then
      raise exception 'photo_invalid' using errcode = 'P0001';
    end if;
    insert into returns.return_evidence (return_id, kind, storage_path, uploaded_by) values (v_id, 'customer_photo', v_p, v_uid);
  end loop;

  update returns.return_request set window_ends_at = v_win where id = v_id;
  insert into returns.return_event (return_id, from_status, to_status, actor_id, actor_kind) values (v_id, null, 'return_requested', v_uid, 'customer');
  perform platform.emit_outbox_event('return', v_id::text, 'return.requested',
    jsonb_build_object('return_id', v_id, 'order_id', v_oid, 'shipment_id', v_s.id, 'seller_id', v_s.seller_id, 'status', 'return_requested',
                       'lines', jsonb_array_length(p_lines), 'has_fault', v_any_fault), v_uid);
  perform returns.notify_seller(v_s.seller_id, 'return_new', v_id, 'return:' || v_id::text || ':new');
  return jsonb_build_object('return_id', v_id, 'short_code', returns.short_code(v_id), 'status', 'return_requested', 'duplicate', false);
end $$;

create function api.my_returns(p_limit int default 20, p_after_at timestamptz default null, p_after_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_lim int := least(greatest(coalesce(p_limit, 20), 1), 50); v_rows jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(q.j order by q.created_at desc, q.id desc), '[]'::jsonb) into v_rows
    from (select r.id, r.created_at, jsonb_build_object(
                   'return_id', r.id, 'short_code', returns.short_code(r.id), 'status', r.status, 'created_at', r.created_at,
                   'order_no', (select o.order_no from oms."order" o where o.id = r.order_id),
                   'seller_name', (select sl.display_name from parties.seller sl where sl.id = r.seller_id),
                   'item_count', (select coalesce(sum(l.qty), 0) from returns.return_line l where l.return_id = r.id)) j
            from returns.return_request r
           where r.customer_id = v_uid
             and (p_after_at is null or (r.created_at, r.id) < (p_after_at, coalesce(p_after_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
           order by r.created_at desc, r.id desc limit v_lim) q;
  return jsonb_build_object('items', v_rows,
    'next', case when jsonb_array_length(v_rows) = v_lim then jsonb_build_object('at', (v_rows -> (v_lim - 1)) -> 'created_at', 'id', (v_rows -> (v_lim - 1)) -> 'return_id') end);
end $$;

create function api.get_my_return(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r returns.return_request%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into r from returns.return_request x where x.id = p_id and x.customer_id = v_uid;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'return_id', r.id, 'short_code', returns.short_code(r.id), 'status', r.status, 'created_at', r.created_at,
    'order_id', r.order_id, 'order_no', (select o.order_no from oms."order" o where o.id = r.order_id),
    'seller_name', (select sl.display_name from parties.seller sl where sl.id = r.seller_id),
    'customer_choice', r.customer_choice, 'pickup_by', r.pickup_by, 'customer_note', r.customer_note,
    'window_ends_at', r.window_ends_at,
    'decision_reason', case when r.status = 'pickup_rejected' then r.decision_reason end,
    'can_cancel', r.status in ('return_requested', 'pickup_scheduled', 'dropoff_pending'),
    'lines', returns.lines_json(r.id), 'events', returns.events_json(r.id, false),
    'photos', (select coalesce(jsonb_agg(e.storage_path order by e.created_at, e.id), '[]'::jsonb) from returns.return_evidence e where e.return_id = r.id));
end $$;

create function api.cancel_my_return(p_id uuid, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_uid uuid := (select auth.uid()); r returns.return_request%rowtype; v_reason text := nullif(btrim(p_reason), '');
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_id is null or (v_reason is not null and char_length(v_reason) > 300) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into r from returns.return_request x where x.id = p_id and x.customer_id = v_uid for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if r.status = 'return_cancelled' then
    return jsonb_build_object('return_id', r.id, 'status', r.status, 'duplicate', true);
  end if;
  perform returns.step(r.id, 'return_cancelled', 'customer', v_reason);
  perform returns.notify_seller(r.seller_id, 'return_update', r.id, 'return:' || r.id::text || ':cancelled');
  return jsonb_build_object('return_id', r.id, 'status', 'return_cancelled', 'duplicate', false);
end $$;

-- =====================================================================================================================
-- SELLER (an account that is only a delivery agent never sees returns: parties.seller_ids_full excludes it, as in 0089)
-- =====================================================================================================================
create function returns.seller_row(p_id uuid) returns returns.return_request
language plpgsql security definer set search_path = '' as $$
declare r returns.return_request%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into r from returns.return_request x
   where x.id = p_id and x.seller_id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[])) for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  return r;
end $$;
revoke all on function returns.seller_row(uuid) from public, anon, authenticated, service_role;

create function api.seller_returns(p_group text default null, p_limit int default 20, p_after_at timestamptz default null, p_after_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_lim int := least(greatest(coalesce(p_limit, 20), 1), 50); v_ids uuid[]; v_rows jsonb; v_counts jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_group is not null and p_group not in ('needs_answer', 'in_progress', 'rejected', 'closed') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  select coalesce(jsonb_object_agg(g, n), '{}'::jsonb) into v_counts
    from (select returns.status_group(r.status) g, count(*) n from returns.return_request r where r.seller_id = any (v_ids) group by 1) c;
  select coalesce(jsonb_agg(q.j order by q.created_at desc, q.id desc), '[]'::jsonb) into v_rows
    from (select r.id, r.created_at, jsonb_build_object(
                   'return_id', r.id, 'short_code', returns.short_code(r.id), 'status', r.status, 'group', returns.status_group(r.status),
                   'created_at', r.created_at, 'customer_choice', r.customer_choice,
                   'order_no', (select o.order_no from oms."order" o where o.id = r.order_id),
                   'item_count', (select coalesce(sum(l.qty), 0) from returns.return_line l where l.return_id = r.id),
                   'has_fault', exists (select 1 from returns.return_line l where l.return_id = r.id and l.reason_kind = 'fault')) j
            from returns.return_request r
           where r.seller_id = any (v_ids)
             and (p_group is null or returns.status_group(r.status) = p_group)
             and (p_after_at is null or (r.created_at, r.id) < (p_after_at, coalesce(p_after_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
           order by r.created_at desc, r.id desc limit v_lim) q;
  return jsonb_build_object('items', v_rows, 'counts', v_counts,
    'next', case when jsonb_array_length(v_rows) = v_lim then jsonb_build_object('at', (v_rows -> (v_lim - 1)) -> 'created_at', 'id', (v_rows -> (v_lim - 1)) -> 'return_id') end);
end $$;

create function api.seller_return_detail(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r returns.return_request%rowtype; o oms."order"%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into r from returns.return_request x
   where x.id = p_id and x.seller_id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]));
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into o from oms."order" where id = r.order_id;
  return jsonb_build_object(
    'return_id', r.id, 'short_code', returns.short_code(r.id), 'status', r.status, 'group', returns.status_group(r.status), 'created_at', r.created_at,
    'order_no', o.order_no, 'shipment_id', r.shipment_id, 'customer_choice', r.customer_choice, 'pickup_by', r.pickup_by,
    'customer_note', r.customer_note, 'window_ends_at', r.window_ends_at, 'decision_reason', r.decision_reason,
    'can_answer', r.status = 'return_requested',
    -- the customer's address is shown only once the seller has agreed to collect from it (no phone in R1)
    'pickup_address', case when r.status = 'pickup_scheduled'
        then jsonb_strip_nulls(jsonb_build_object('name', o.ship_to ->> 'name', 'line1', o.ship_to ->> 'line1', 'line2', o.ship_to ->> 'line2',
               'landmark', o.ship_to ->> 'landmark', 'city', o.ship_to ->> 'city', 'pincode', o.ship_to ->> 'pincode')) end,
    'lines', returns.lines_json(r.id), 'events', returns.events_json(r.id, false),
    'photos', (select coalesce(jsonb_agg(e.storage_path order by e.created_at, e.id), '[]'::jsonb) from returns.return_evidence e where e.return_id = r.id));
end $$;

-- Accept. p_mode 'pickup' (the seller collects) or 'dropoff' (the customer brings it to the shop); default = what the customer chose.
create function api.seller_accept_return(p_id uuid, p_mode text default null) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare r returns.return_request%rowtype; v_mode text; v_to text;
begin
  if p_mode is not null and p_mode not in ('pickup', 'dropoff') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  r := returns.seller_row(p_id);
  v_mode := coalesce(p_mode, r.customer_choice);
  v_to := case v_mode when 'pickup' then 'pickup_scheduled' else 'dropoff_pending' end;
  if r.status = v_to then return jsonb_build_object('return_id', r.id, 'status', r.status, 'duplicate', true); end if;
  if r.status <> 'return_requested' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'return is ' || r.status; end if;
  perform returns.step(r.id, v_to, 'seller', null);
  return jsonb_build_object('return_id', r.id, 'status', v_to, 'duplicate', false);
end $$;

create function api.seller_reject_return(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare r returns.return_request%rowtype; v_reason text := nullif(btrim(p_reason), '');
begin
  if v_reason is null or char_length(v_reason) not between 3 and 300 then raise exception 'reason_required' using errcode = 'P0001'; end if;
  r := returns.seller_row(p_id);
  if r.status = 'pickup_rejected' then return jsonb_build_object('return_id', r.id, 'status', r.status, 'duplicate', true); end if;
  if r.status <> 'return_requested' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'return is ' || r.status; end if;
  perform returns.step(r.id, 'pickup_rejected', 'seller', v_reason);
  return jsonb_build_object('return_id', r.id, 'status', 'pickup_rejected', 'duplicate', false);
end $$;

-- =====================================================================================================================
-- STAFF (returns.view to read, returns.manage to decide; AAL2 through api.has_permission)
-- =====================================================================================================================
create function api.admin_returns_queue(p_group text default 'needs_answer', p_search text default null, p_limit int default 25,
                                        p_after_at timestamptz default null, p_after_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_lim int := least(greatest(coalesce(p_limit, 25), 1), 100); v_q text := nullif(btrim(p_search), ''); v_rows jsonb; v_counts jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('returns.view')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_group is not null and p_group not in ('needs_answer', 'in_progress', 'rejected', 'closed', 'all') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if v_q is not null and char_length(v_q) > 40 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select coalesce(jsonb_object_agg(g, n), '{}'::jsonb) into v_counts
    from (select returns.status_group(r.status) g, count(*) n from returns.return_request r group by 1) c;
  select coalesce(jsonb_agg(q.j order by q.created_at desc, q.id desc), '[]'::jsonb) into v_rows
    from (select r.id, r.created_at, jsonb_build_object(
                   'return_id', r.id, 'short_code', returns.short_code(r.id), 'status', r.status, 'group', returns.status_group(r.status),
                   'created_at', r.created_at, 'order_no', o.order_no,
                   'seller_name', (select sl.display_name from parties.seller sl where sl.id = r.seller_id),
                   'item_count', (select coalesce(sum(l.qty), 0) from returns.return_line l where l.return_id = r.id),
                   'has_fault', exists (select 1 from returns.return_line l where l.return_id = r.id and l.reason_kind = 'fault'),
                   'rejected_fault', r.status = 'pickup_rejected' and exists (select 1 from returns.return_line l where l.return_id = r.id and l.reason_kind = 'fault')) j
            from returns.return_request r join oms."order" o on o.id = r.order_id
           where (coalesce(p_group, 'needs_answer') = 'all' or returns.status_group(r.status) = coalesce(p_group, 'needs_answer'))
             and (v_q is null or o.order_no ilike replace(replace(v_q, '%', ''), '_', '') || '%'
                              or returns.short_code(r.id) = upper(v_q))
             and (p_after_at is null or (r.created_at, r.id) < (p_after_at, coalesce(p_after_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
           order by r.created_at desc, r.id desc limit v_lim) q;
  return jsonb_build_object('items', v_rows, 'counts', v_counts,
    'next', case when jsonb_array_length(v_rows) = v_lim then jsonb_build_object('at', (v_rows -> (v_lim - 1)) -> 'created_at', 'id', (v_rows -> (v_lim - 1)) -> 'return_id') end);
end $$;

create function api.admin_return_detail(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r returns.return_request%rowtype; o oms."order"%rowtype; s oms.shipment%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('returns.view')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into r from returns.return_request x where x.id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into o from oms."order" where id = r.order_id;
  select * into s from oms.shipment where id = r.shipment_id;
  return jsonb_build_object(
    'return_id', r.id, 'short_code', returns.short_code(r.id), 'status', r.status, 'group', returns.status_group(r.status), 'created_at', r.created_at,
    'order_no', o.order_no, 'payment_method', o.payment_method, 'shipment_status', s.status, 'delivery_mode', s.delivery_mode,
    'delivered_at', returns.delivered_at(s),
    'seller_name', (select sl.display_name from parties.seller sl where sl.id = r.seller_id),
    'customer_name', o.ship_to ->> 'name',
    'customer_phone_masked', parties.mask_phone((select u.phone from auth.users u where u.id = r.customer_id)),
    'customer_choice', r.customer_choice, 'pickup_by', r.pickup_by, 'customer_note', r.customer_note, 'window_ends_at', r.window_ends_at,
    'decision_reason', r.decision_reason,
    'can_decide', r.status in ('return_requested', 'pickup_rejected') and (select api.has_permission('returns.manage')),
    'lines', returns.lines_json(r.id), 'events', returns.events_json(r.id, true),
    'photos', (select coalesce(jsonb_agg(e.storage_path order by e.created_at, e.id), '[]'::jsonb) from returns.return_evidence e where e.return_id = r.id));
end $$;

-- Staff answer on behalf of (or against) the seller. accept: from return_requested, or overruling a rejection; reject: from return_requested only.
create function api.admin_return_decide(p_id uuid, p_decision text, p_mode text, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare r returns.return_request%rowtype; v_reason text := nullif(btrim(p_reason), ''); v_to text;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('returns.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_id is null or p_decision not in ('accept', 'reject') or (p_mode is not null and p_mode not in ('pickup', 'dropoff'))
     or v_reason is null or char_length(v_reason) not between 3 and 300 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into r from returns.return_request x where x.id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  v_to := case when p_decision = 'reject' then 'pickup_rejected'
               when coalesce(p_mode, r.customer_choice) = 'pickup' then 'pickup_scheduled' else 'dropoff_pending' end;
  if r.status = v_to then return jsonb_build_object('return_id', r.id, 'status', r.status, 'duplicate', true); end if;
  perform returns.step(r.id, v_to, 'staff', v_reason);
  perform returns.notify_seller(r.seller_id, 'return_update', r.id, 'return:' || r.id::text || ':staff:' || v_to);
  return jsonb_build_object('return_id', r.id, 'status', v_to, 'duplicate', false);
end $$;

-- =====================================================================================================================
-- Grants: callable by signed-in users only; every function checks who is calling
-- =====================================================================================================================
revoke all on function api.return_eligibility(uuid), api.request_return(uuid, jsonb, text, text, text[], text), api.my_returns(int, timestamptz, uuid),
  api.get_my_return(uuid), api.cancel_my_return(uuid, text), api.seller_returns(text, int, timestamptz, uuid), api.seller_return_detail(uuid),
  api.seller_accept_return(uuid, text), api.seller_reject_return(uuid, text),
  api.admin_returns_queue(text, text, int, timestamptz, uuid), api.admin_return_detail(uuid), api.admin_return_decide(uuid, text, text, text)
  from public, anon, service_role;
grant execute on function api.return_eligibility(uuid), api.request_return(uuid, jsonb, text, text, text[], text), api.my_returns(int, timestamptz, uuid),
  api.get_my_return(uuid), api.cancel_my_return(uuid, text), api.seller_returns(text, int, timestamptz, uuid), api.seller_return_detail(uuid),
  api.seller_accept_return(uuid, text), api.seller_reject_return(uuid, text),
  api.admin_returns_queue(text, text, int, timestamptz, uuid), api.admin_return_detail(uuid), api.admin_return_decide(uuid, text, text, text)
  to authenticated;

-- =====================================================================================================================
-- Privacy (0121): export, erasure
-- =====================================================================================================================
-- Erasure of a customer's return data: the note, the customer's own free-text on events, and the photo paths (the row stays, the path becomes
-- erased/{id}; the file is removed by the storage orphan sweep once return-evidence has a rule there, R2, see LAUNCH-READINESS).
create function returns.strip_personal_data(p_user uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_n int := 0; v_c int;
begin
  perform set_config('returns.stripping', 'on', true);
  update returns.return_request set customer_note = null where customer_id = p_user and customer_note is not null;
  get diagnostics v_c = row_count; v_n := v_n + v_c;
  update returns.return_event e set reason = null
   where e.reason is not null and e.actor_kind = 'customer' and e.return_id in (select r.id from returns.return_request r where r.customer_id = p_user);
  get diagnostics v_c = row_count; v_n := v_n + v_c;
  update returns.return_evidence ev set storage_path = 'erased/' || ev.id::text
   where ev.storage_path not like 'erased/%' and ev.return_id in (select r.id from returns.return_request r where r.customer_id = p_user);
  get diagnostics v_c = row_count; v_n := v_n + v_c;
  perform set_config('returns.stripping', 'off', true);
  return v_n;
end $$;
revoke all on function returns.strip_personal_data(uuid) from public, anon, authenticated, service_role;

-- The three replaced functions start from their LATEST text: erasure_blockers 0064, erase_user and build_export 0115. Each change is marked.
create or replace function compliance.erasure_blockers(p_user uuid) returns text[]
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
  -- a return that is still moving (0121): the person must wait until it is closed
  if exists (select 1 from returns.return_request x where x.customer_id = p_user
              and x.status not in ('return_cancelled', 'refunded', 'pickup_rejected', 'not_returnable', 'refund_denied')) then
    v_r := array_append(v_r, 'open_return'::text);
  end if;
  return v_r;
end $$;

create or replace function compliance.erase_user(p_request_id uuid) returns boolean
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

  -- 0. the drop-off pin of every order (the order and its ship_to snapshot stay; the precise point goes)
  delete from oms.order_dropoff_point where order_id in (select o.id from oms."order" o where o.customer_id = v_r.user_id);
  -- 1. saved addresses (and with them their pins) and the default pointer (orders keep their own ship_to snapshot)
  delete from parties.customer_address where user_id = v_r.user_id;
  update parties.customer_profile set default_address_id = null, marketing_opt_in = false where user_id = v_r.user_id;
  -- 2. marketing and other consents: a withdrawal row for every purpose still granted (the ledger itself is kept)
  insert into compliance.consent_record (user_id, purpose, status, channel, source, proof)
  select c.user_id, c.purpose, 'withdrawn', 'erasure', 'system', jsonb_build_object('erasure_request', v_r.id)
    from compliance.consent_current c where c.user_id = v_r.user_id and c.status = 'granted';
  -- 2b. the saved list (wishlist)
  delete from growth.wishlist_item where user_id = v_r.user_id;
  -- 2b2. browsing history (recently viewed)
  delete from growth.recently_viewed_item where user_id = v_r.user_id;
  -- 2b3. Verified Maker personal data of a seller this user owns (workshop location, video link, note); own function, own test.
  --      A seller owner is blocked from this flow by erasure_blockers today, so this call is a safeguard for when that rule changes.
  perform compliance.strip_maker_personal_data(v_r.user_id);
  -- 2b4. staff access history (0115): erasure_blockers refuses anybody with an invited, active or suspended membership, so only removed or lapsed
  --      history can be here. The free text goes; ids, kinds, roles, statuses and times stay so the trail still reads. Own function, own test.
  perform compliance.strip_staff_access_personal_data(v_r.user_id);
  -- 2b5. return requests (0121): the customer's free text, the reasons they typed on events and the photo paths. erasure_blockers refuses a return that is still open.
  perform returns.strip_personal_data(v_r.user_id);
  -- 2c. reviews, questions, answers: the words go, the rating stays (anonymised: the profile below becomes a tombstone).
  --     Rows are updated, not deleted, so the product's published aggregate is unchanged and a seller reply stays attached to
  --     a rating. A placeholder keeps the length checks of the question and answer tables satisfied.
  update reviews.review set title = null, body = null, media_ids = '{}', version = version + 1
   where customer_id = v_r.user_id and (title is not null or body is not null or cardinality(media_ids) > 0);
  update reviews.question set body = '[removed]', version = version + 1 where customer_id = v_r.user_id and body <> '[removed]';
  update reviews.answer set body = '[removed]', version = version + 1 where answered_by = v_r.user_id and body <> '[removed]';
  -- 2c2. reports this person made: the free-text note goes; the row keeps the tombstone profile as reporter (no name, phone or email left)
  update reviews.review_report set note = null where reporter_id = v_r.user_id and note is not null;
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

create or replace function compliance.build_export(p_request_id uuid) returns jsonb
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
                    'is_default', a.id = cp.default_address_id,
                    'delivery_pin', case when a.geo is null then null else jsonb_build_object(
                       'lat', extensions.st_y(a.geo::extensions.geometry), 'lng', extensions.st_x(a.geo::extensions.geometry),
                       'accuracy_m', a.geo_accuracy_m, 'captured_at', a.geo_captured_at, 'source', a.geo_source) end) order by a.name, a.id)
                  from parties.customer_address a
                  left join parties.customer_profile cp on cp.user_id = a.user_id
                 where a.user_id = v_r.user_id and a.deleted_at is null), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
                    'order_no', o.order_no, 'status', o.status, 'payment_method', o.payment_method, 'placed_at', o.placed_at,
                    'ship_to', o.ship_to - 'address_id',
                    'delivery_pin', (select jsonb_build_object('lat', extensions.st_y(d.geo::extensions.geometry), 'lng', extensions.st_x(d.geo::extensions.geometry),
                                'accuracy_m', d.accuracy_m, 'captured_at', d.captured_at, 'source', d.source)
                                from oms.order_dropoff_point d where d.order_id = o.id),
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
                    'shipments', (select coalesce(jsonb_agg(jsonb_build_object('delivery_mode', s.delivery_mode, 'status', s.status,
                                'slot', parties.slot_json(s.slot, s.slot_label)) order by s.created_at, s.id), '[]'::jsonb)
                                from oms.shipment s where s.order_id = o.id),
                    'refunds', (select coalesce(jsonb_agg(jsonb_build_object('amount_paise', r.amount_paise, 'status', r.status,
                                'reason', r.reason, 'initiated_at', r.initiated_at, 'processed_at', r.processed_at) order by r.initiated_at), '[]'::jsonb)
                                from payments.refund r join payments.payment_intent pi on pi.id = r.intent_id where pi.order_id = o.id))
                  order by o.placed_at desc)
                  from oms."order" o where o.customer_id = v_r.user_id), '[]'::jsonb),
    'wishlist', coalesce((select jsonb_agg(jsonb_build_object('title', p.title, 'saved_at', w.created_at) order by w.created_at desc, w.product_id)
                  from growth.wishlist_item w join catalog.product p on p.id = w.product_id where w.user_id = v_r.user_id), '[]'::jsonb),
    'recently_viewed', coalesce((select jsonb_agg(jsonb_build_object('title', p.title, 'viewed_at', rv0.viewed_at) order by rv0.viewed_at desc, rv0.product_id)
                  from growth.recently_viewed_item rv0 join catalog.product p on p.id = rv0.product_id where rv0.user_id = v_r.user_id), '[]'::jsonb),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('product', p.title, 'rating', rv.rating, 'title', rv.title, 'body', rv.body,
                    'language', rv.language, 'status', rv.status, 'seller_reply', rv.seller_reply, 'created_at', rv.created_at)
                    order by rv.created_at desc, rv.id)
                  from reviews.review rv join catalog.product p on p.id = rv.product_id where rv.customer_id = v_r.user_id), '[]'::jsonb),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('product', p.title, 'body', q.body, 'status', q.status, 'created_at', q.created_at)
                    order by q.created_at desc, q.id)
                  from reviews.question q join catalog.product p on p.id = q.product_id where q.customer_id = v_r.user_id), '[]'::jsonb),
    'answers', coalesce((select jsonb_agg(jsonb_build_object('type', a.answerer_type, 'body', a.body, 'status', a.status, 'created_at', a.created_at)
                    order by a.created_at desc, a.id)
                  from reviews.answer a where a.answered_by = v_r.user_id), '[]'::jsonb),
    'maker_verifications', coalesce((select jsonb_agg(jsonb_build_object('method', m.method, 'status', m.status, 'note', m.note, 'reason', m.reason,
                    'requested_at', m.requested_at, 'decided_at', coalesce(m.revoked_at, m.verified_at), 'badge_valid_to', m.badge_valid_to,
                    'workshop_location', m.evidence -> 'geo', 'video_link', m.evidence ->> 'video_url',
                    'photos', coalesce(jsonb_array_length(m.evidence -> 'files'), 0)) order by m.requested_at desc, m.id)
                  from parties.seller_maker_verification m join parties.seller s on s.id = m.seller_id where s.owner_user_id = v_r.user_id), '[]'::jsonb),
    'review_reports', coalesce((select jsonb_agg(jsonb_build_object('product', p.title, 'reason', x.reason, 'note', x.note, 'created_at', x.created_at)
                    order by x.created_at desc, x.id)
                  from reviews.review_report x join reviews.review rv1 on rv1.id = x.review_id join catalog.product p on p.id = rv1.product_id
                 where x.reporter_id = v_r.user_id), '[]'::jsonb),
    'staff_access', jsonb_build_object(
      'memberships', coalesce((select jsonb_agg(jsonb_build_object('role', ro.code, 'scope', m.org_scope, 'status', m.status,
                      'granted_at', m.created_at, 'status_changed_at', m.status_changed_at) order by m.created_at, m.id)
                    from identity.staff_membership m join identity.role ro on ro.id = m.role_id where m.user_id = v_r.user_id), '[]'::jsonb),
      'legacy_roles', coalesce((select jsonb_agg(jsonb_build_object('role', ro.code, 'granted_at', ur.granted_at, 'revoked_at', ur.revoked_at)
                      order by ur.granted_at, ur.id)
                    from identity.user_role ur join identity.role ro on ro.id = ur.role_id
                   where ur.user_id = v_r.user_id and ro.scope = 'platform'), '[]'::jsonb),
      'requests', coalesce((select jsonb_agg(jsonb_build_object('kind', q.kind, 'role', ro.code, 'status', q.status,
                      'about_me', q.target_user_id = v_r.user_id, 'requested_at', q.requested_at, 'decided_at', q.decided_at)
                      order by q.requested_at, q.id)
                    from identity.staff_access_request q join identity.role ro on ro.id = q.role_id
                   where q.target_user_id = v_r.user_id or q.requested_by = v_r.user_id or q.decided_by = v_r.user_id), '[]'::jsonb)),
    'returns', coalesce((select jsonb_agg(jsonb_build_object('short_code', returns.short_code(q.id), 'status', q.status, 'requested_at', q.created_at,
                    'choice', q.customer_choice, 'note', q.customer_note, 'photos', (select count(*) from returns.return_evidence ev where ev.return_id = q.id),
                    'lines', returns.lines_json(q.id), 'events', returns.events_json(q.id, false)) order by q.created_at desc, q.id)
                  from returns.return_request q where q.customer_id = v_r.user_id), '[]'::jsonb),
    'consents', coalesce((select jsonb_agg(jsonb_build_object('purpose', c.purpose, 'status', c.status, 'recorded_at', c.recorded_at,
                    'source', c.source, 'channel', c.channel) order by c.id)
                  from compliance.consent_record c where c.user_id = v_r.user_id), '[]'::jsonb))
    into v_out;
  perform compliance.audit(v_r.user_id, 'compliance.export.build', 'compliance.data_export_request', v_r.id::text, null, null);
  return v_out;
end $$;
