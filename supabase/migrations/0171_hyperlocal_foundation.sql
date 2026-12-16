-- 0171_hyperlocal_foundation
-- Source: docs/03-PRD.md 5.1 (HYPERLOCAL states), 5.2 (provider layer: quote cached ~10 min, book, track, cancel, webhooks, fallback), docs/DBSCHEMA.md 11.1 and 15,
-- docs/ARCHITECTURE.md 4.2, docs/HYPERLOCAL-PLAN.md, DBSCHEMA 29.1 (C-172).
-- Depends on 0001 (logistics schema, r_logistics, partman), 0011 (oms.shipment, oms.transition), 0014 (seed edges), 0119 (platform.feature_flag seeds).
--
-- Slice H1: the tables and rules a hyperlocal partner needs, and nothing that touches checkout, the seller screens or money. Everything here is inert until
-- slice H2 adds the functions that write it. No provider row is seeded; no config row is seeded.
--
--   logistics.provider_account   one row per partner account: provider (mock | porter | shadowfax), status, priority, pinned api_version, and credentials_ref,
--                                which is only the NAME of a secret (an upper-case environment variable name), never the secret. A check refuses anything else.
--   logistics.provider_quote     a price and ETA the partner gave for a route. Keyed by the route (pickup pincode, drop pincode, vehicle, weight band),
--                                NOT by shipment: checkout quotes before any shipment exists (C-172, the spec had shipment_id not null).
--   logistics.provider_booking   a booking at a partner for one shipment. One live booking per shipment; the business key 'book:{shipment}:{attempt}' is unique,
--                                so a retry never creates a second booking; at most two attempts per shipment. status_rank stops an old event from moving it back.
--   logistics.provider_event_dedupe  one row per (provider, event key): the first insert wins, a replay finds the row (the raw table is partitioned and cannot
--                                carry a unique key without its partition column).
--   logistics.provider_event_raw     every webhook / poll payload as received (redacted by the receiver), monthly partitions, never dropped by maintenance.
--   logistics.tracking_event     the timeline a customer sees: one row per canonical status change of a booking (booking_id; awb_id stays null until COURIER).
--   logistics.status_rank(text)  the canonical order of booking statuses.
--   oms.transition               the HYPERLOCAL edges 0014 did not seed (only packed -> partner_booked existed).
--   platform.feature_flag        kill switch hyperlocal.disabled, seeded off (off = HYPERLOCAL may run; it still needs the approved config row below).
-- Config (read by H2/H3; NO row is seeded, so HYPERLOCAL stays off):
--   hyperlocal.enabled                   approved boolean row, true, turns HYPERLOCAL on. No row = off. [TBD, client]
--   hyperlocal.quote_max_age_minutes     whole number 1..60, default 10 (PRD 5.2)
--   hyperlocal.max_book_attempts         1..2, default 2 (DBSCHEMA 15; 05 section 29)
--   hyperlocal.fee_buffer_paise / _bps   the platform buffer added to the partner fare [TBD, client]
--   hyperlocal.poll_interval_seconds     default 60 (Porter allows one track call a minute per order [V])
--   hyperlocal.raw_event_retention_days  [TBD, client]
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------------
-- Canonical order of booking statuses. Higher never goes back to lower, except the listed back-edge (assigned -> booked, a reassignment).
-- ---------------------------------------------------------------------------------------------------------------------
create function logistics.status_rank(p_status text) returns smallint
language sql immutable parallel safe set search_path = '' as $$
  select case p_status
    when 'requested'        then 10
    when 'booked'           then 20
    when 'assigned'         then 30
    when 'picked_up'        then 40
    when 'out_for_delivery' then 50
    when 'delivered'        then 90
    when 'cancelled'        then 95     -- terminal states outrank every live one
    when 'failed'           then 95
    else null end::smallint
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------------------------
create table logistics.provider_account (
  id              uuid        primary key default gen_random_uuid(),
  provider        text        not null check (provider in ('mock', 'porter', 'shadowfax')),
  status          text        not null default 'disabled' check (status in ('active', 'disabled', 'sandbox')),
  priority        smallint    not null default 1 check (priority between 1 and 9),
  api_version     text        not null check (char_length(btrim(api_version)) between 1 and 40),
  credentials_ref text        not null check (credentials_ref ~ '^[A-Z][A-Z0-9_]{2,63}$'),   -- the NAME of a secret, never a value
  created_at      timestamptz not null default now(),
  unique (provider, priority)
);
alter table logistics.provider_account enable row level security;        -- no policy and no grant: read only through definer functions
alter table logistics.provider_account owner to r_logistics;

create table logistics.provider_quote (
  id                  uuid        primary key default gen_random_uuid(),
  provider_account_id uuid        not null references logistics.provider_account(id),
  pickup_pincode      text        not null check (pickup_pincode ~ '^[1-9][0-9]{5}$'),
  drop_pincode        text        not null check (drop_pincode ~ '^[1-9][0-9]{5}$'),
  vehicle             text        not null default 'two_wheeler' check (char_length(vehicle) between 1 and 40),
  weight_band         text        not null default 'w0' check (char_length(weight_band) between 1 and 20),
  serviceable         boolean     not null,
  fare_paise          bigint      check (fare_paise is null or fare_paise >= 0),
  eta_minutes         int         check (eta_minutes is null or eta_minutes >= 0),
  expires_at          timestamptz not null,
  raw                 jsonb,                                              -- redacted by the adapter: no name, phone or street
  created_at          timestamptz not null default now(),
  check (serviceable = (fare_paise is not null))                           -- an unserviceable answer carries no price
);
create index provider_quote_route_idx on logistics.provider_quote (pickup_pincode, drop_pincode, vehicle, weight_band, created_at desc);
alter table logistics.provider_quote enable row level security;
alter table logistics.provider_quote owner to r_logistics;

create table logistics.provider_booking (
  id                  uuid        primary key default gen_random_uuid(),
  shipment_id         uuid        not null references oms.shipment(id),
  provider_account_id uuid        not null references logistics.provider_account(id),
  quote_id            uuid        references logistics.provider_quote(id),
  external_id         text,                                                -- the partner's booking id, set when the partner answers
  status              text        not null default 'requested'
                        check (status in ('requested', 'booked', 'assigned', 'picked_up', 'out_for_delivery', 'delivered', 'cancelled', 'failed')),
  status_rank         smallint    not null default 10,
  fare_paise          bigint      check (fare_paise is null or fare_paise >= 0),   -- quoted
  final_fare_paise    bigint      check (final_fare_paise is null or final_fare_paise >= 0),   -- billed by the partner, when known
  tracking_url        text        check (tracking_url is null or tracking_url ~ '^https://'),
  rider_label         text        check (rider_label is null or char_length(rider_label) <= 60),   -- first name only; no phone is stored
  idempotency_key     text        not null unique,                         -- 'book:{shipment_id}:{attempt}'
  attempt             smallint    not null default 1 check (attempt between 1 and 2),
  cancel_reason       text        check (cancel_reason is null or char_length(cancel_reason) <= 300),
  cancelled_by        text        check (cancelled_by in ('seller', 'customer', 'staff', 'partner', 'system')),
  failure_code        text        check (failure_code is null or failure_code in ('unserviceable', 'no_rider', 'price_changed', 'provider_error', 'timeout', 'rejected')),
  version             int         not null default 0,
  last_event_at       timestamptz,
  last_polled_at      timestamptz,
  created_at          timestamptz not null default now(),
  unique (provider_account_id, external_id),
  unique (shipment_id, attempt),
  check (idempotency_key = 'book:' || shipment_id::text || ':' || attempt::text),
  check (status_rank = logistics.status_rank(status))
);
create unique index one_live_booking_per_shipment on logistics.provider_booking (shipment_id)
  where status in ('requested', 'booked', 'assigned', 'picked_up', 'out_for_delivery');
create index provider_booking_open_idx on logistics.provider_booking (last_polled_at nulls first)
  where status in ('booked', 'assigned', 'picked_up', 'out_for_delivery');
alter table logistics.provider_booking enable row level security;
alter table logistics.provider_booking owner to r_logistics;

create table logistics.provider_event_dedupe (
  provider    text        not null,
  event_key   text        not null check (char_length(event_key) between 1 and 200),
  received_at timestamptz not null default now(),
  primary key (provider, event_key)
);
alter table logistics.provider_event_dedupe enable row level security;
alter table logistics.provider_event_dedupe owner to r_logistics;

create table logistics.provider_event_raw (
  id                  bigint generated always as identity,
  provider            text        not null,
  event_key           text        not null,
  received_at         timestamptz not null default now(),
  booking_external_id text,
  payload             jsonb       not null,
  processed_at        timestamptz,
  primary key (id, received_at)
) partition by range (received_at);
create index provider_event_raw_key_idx on logistics.provider_event_raw (provider, event_key);
create index provider_event_raw_booking_idx on logistics.provider_event_raw (booking_external_id, received_at desc);
alter table logistics.provider_event_raw enable row level security;
select partman.create_parent(p_parent_table => 'logistics.provider_event_raw', p_control => 'received_at', p_interval => '1 month', p_type => 'range', p_premake => 3);
update partman.part_config set retention_keep_table = true, retention = null where parent_table = 'logistics.provider_event_raw';
alter table logistics.provider_event_raw owner to r_logistics;   -- after partman.create_parent: it needs the creating role to own the parent

create table logistics.tracking_event (
  id           bigint generated always as identity,
  booking_id   uuid        not null,                                       -- ref: logistics.provider_booking; no FK on a partitioned log
  awb_id       uuid,                                                       -- COURIER only; null for HYPERLOCAL (C-172)
  shipment_id  uuid        not null,
  occurred_at  timestamptz not null,
  status       text        not null,
  status_rank  smallint,
  note         text        check (note is null or char_length(note) <= 200),
  primary key (id, occurred_at)
) partition by range (occurred_at);
create index tracking_event_shipment_idx on logistics.tracking_event (shipment_id, occurred_at desc);
create unique index tracking_event_once_idx on logistics.tracking_event (booking_id, status, occurred_at);
alter table logistics.tracking_event enable row level security;
select partman.create_parent(p_parent_table => 'logistics.tracking_event', p_control => 'occurred_at', p_interval => '1 month', p_type => 'range', p_premake => 3);
update partman.part_config set retention_keep_table = true, retention = null where parent_table = 'logistics.tracking_event';
alter table logistics.tracking_event owner to r_logistics;   -- after partman.create_parent: it needs the creating role to own the parent

-- ---------------------------------------------------------------------------------------------------------------------
-- HYPERLOCAL edges (system actor: required_permission null). Written down in DBSCHEMA 11.1; 0014 seeded only packed -> partner_booked.
--   partner_booked -> partner_assigned -> picked_up -> out_for_delivery -> delivered         the partner path
--   partner_assigned -> partner_booked                                                      a reassignment (the partner changed rider)
--   packed | partner_booked | partner_assigned -> partner_unavailable                       no rider, or the partner cancelled
--   partner_unavailable -> partner_booked                                                   rebooked (same or second provider)
--   partner_unavailable -> mode_changed                                                     staff moved the shipment to another mode
--   partner_booked | partner_assigned | partner_unavailable -> packed                       booking cancelled, shipment waits for a new booking (reason)
--   picked_up | out_for_delivery -> delivery_failed                                         partner could not deliver; delivery_failed -> returned_to_seller exists
-- ---------------------------------------------------------------------------------------------------------------------
insert into oms.transition (machine, from_state, to_state, delivery_mode, required_permission, requires_reason, guard) values
  ('shipment', 'partner_booked',      'partner_assigned',    'HYPERLOCAL', null, false, null),
  ('shipment', 'partner_assigned',    'picked_up',           'HYPERLOCAL', null, false, null),
  ('shipment', 'picked_up',           'out_for_delivery',    'HYPERLOCAL', null, false, null),
  ('shipment', 'out_for_delivery',    'delivered',           'HYPERLOCAL', null, false, null),
  ('shipment', 'partner_assigned',    'partner_booked',      'HYPERLOCAL', null, false, null),
  ('shipment', 'packed',              'partner_unavailable', 'HYPERLOCAL', null, true,  null),
  ('shipment', 'partner_booked',      'partner_unavailable', 'HYPERLOCAL', null, true,  null),
  ('shipment', 'partner_assigned',    'partner_unavailable', 'HYPERLOCAL', null, true,  null),
  ('shipment', 'partner_unavailable', 'partner_booked',      'HYPERLOCAL', null, false, null),
  ('shipment', 'partner_unavailable', 'mode_changed',        'HYPERLOCAL', 'orders.override_status', true, null),
  ('shipment', 'partner_booked',      'packed',              'HYPERLOCAL', null, true,  null),
  ('shipment', 'partner_assigned',    'packed',              'HYPERLOCAL', null, true,  null),
  ('shipment', 'partner_unavailable', 'packed',              'HYPERLOCAL', null, true,  null),
  ('shipment', 'picked_up',           'delivery_failed',     'HYPERLOCAL', null, true,  null),
  ('shipment', 'out_for_delivery',    'delivery_failed',     'HYPERLOCAL', null, true,  null)
on conflict do nothing;

-- ---------------------------------------------------------------------------------------------------------------------
-- Kill switch, seeded off. enabled = true means the switch is APPLIED (HYPERLOCAL stopped); see 0119.
-- ---------------------------------------------------------------------------------------------------------------------
insert into platform.feature_flag (key, description, kind, enabled, rollout_pct, updated_by, version) values
  ('hyperlocal.disabled', 'Stops new hyperlocal offers and bookings. Bookings already made are not changed.', 'kill_switch', false, 100,
   '00000000-0000-0000-0000-000000000000', 0)
on conflict (key) do nothing;
