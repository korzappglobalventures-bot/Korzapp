-- 0011_oms_core
-- Source: docs/DBSCHEMA.md section 11 (oms): 11.1 transition table (DDL only), 11.2 order + immutable order_item snapshot,
-- 11.3 shipment / shipment_item / shipment_event (monthly partitions) / cancellation, 11.5 saga + saga_step_log,
-- 11.6 RLS / grants / retention, plus rules 3.2 (no cross-schema FKs), 4.6 (transition table), 4.7 (RLS patterns),
-- 23 (partitioning) and 24 (index checklist). Depends on 0001 (schema oms, role r_oms), 0002 (partman) and 0004
-- (api.current_seller_ids, api.has_permission, used by the read policies). Written to apply once, in one transaction.
--
-- NOT in this file (later migrations):
--   (a) seed rows for oms.transition (migration 0014 seeds them from PRD 5.1; the table is created EMPTY here),
--   (b) the 11.4 guard functions (they read logistics tables from a later migration, see the marked comment below),
--   (c) the owner RPCs (place_order, transition_order, transition_shipment, cancel_shipment, start_saga, advance_saga,
--       record_saga_step, ...) and every EXECUTE grant to r_worker / other module roles,
--   (d) anything that needs the GST rounding rule [VERIFY - CA] or the order-level state machine edges [TBD - client]:
--       the oms."order".status CHECK below is exactly the 11.2 DDL, no states or edges were added.
--
-- Cross-module columns (customer_id, seller_id, product_id, sku_id, hsn_rate_id, commission_rate_id, pack_proof_media_id,
-- refund_id, ...) are plain columns with a "ref:" comment and NO foreign key (docs/DBSCHEMA.md 3.2). FKs exist only
-- between oms tables, always ON DELETE RESTRICT.
set lock_timeout = '5s';

grant usage on schema oms to r_oms;
alter schema oms owner to r_oms;

-- ===== 11.1 Transition table (all machines). DDL only: seed rows arrive in 0014. =====
create table oms.transition (
  machine             text not null check (machine in ('order','shipment','return','seller','seller_cod','saga','grievance','ticket')),
  from_state          text not null,
  to_state            text not null,
  delivery_mode       text not null default '*' check (delivery_mode in ('*','SELF','HYPERLOCAL','PICKUP','COURIER')),
  required_permission text,                       -- null = system actor only (worker / webhook)
  requires_reason     boolean not null default false,
  guard               text,                       -- name of the SQL guard function, e.g. 'oms.guard_delivered_self'
  primary key (machine, from_state, to_state, delivery_mode)
);
-- 05 section 19 wrote coalesce(delivery_mode,'*') inside the PK; Postgres forbids expressions there, so '*' is stored
-- explicitly (NOT NULL DEFAULT '*'), docs/DBSCHEMA.md conflict C1.

-- ===== 11.2 Order and immutable item snapshot =====
create table oms."order" (
  id                    uuid primary key,                     -- uuid v7, app-generated
  order_no              text not null unique,                 -- public human code (not the PK)
  customer_id           uuid not null,                        -- ref: identity.user_profile(user_id); no FK (3.2)
  status                text not null default 'pending_payment' check (status in
                          ('pending_payment','payment_failed','payment_expired','confirmed',
                           'cancelled','cancelled_late_capture','closed')),
  payment_method        text not null check (payment_method in ('prepaid','cod')),
  place_of_supply_state text not null,                        -- GST state code of the ship-to address
  ship_to               jsonb not null,                       -- address snapshot (PII; encrypted at rest, masked in logs)
  items_total_paise     bigint not null check (items_total_paise >= 0),
  discount_paise        bigint not null default 0 check (discount_paise >= 0),
  delivery_fee_paise    bigint not null default 0 check (delivery_fee_paise >= 0),
  cod_fee_paise         bigint not null default 0 check (cod_fee_paise >= 0),   -- [TBD - client: COD fee yes/no]
  round_off_paise       bigint not null default 0,            -- explicit residual only [VERIFY - CA]
  grand_total_paise     bigint not null check (grand_total_paise >= 0),
  fee_config_snapshot   jsonb not null,                       -- {config_value_ids, commission_rate_ids, hsn_rate_ids, fee_band_ids}
  placed_idem_key       text not null unique,                 -- business key: 'place:{cart_id}:{cart_version}'
  placed_at             timestamptz not null default now(),
  expires_at            timestamptz not null,                 -- placed_at + 15 min while pending_payment
  version               int not null default 0,
  constraint order_total_identity check
    (grand_total_paise = items_total_paise - discount_paise + delivery_fee_paise + cod_fee_paise + round_off_paise)
);
create index order_customer_idx on oms."order" (customer_id, placed_at desc);          -- RLS column (customer_reads_own_order)
create index order_pending_expiry_idx on oms."order" (expires_at) where status = 'pending_payment';

create table oms.order_item (
  id                        uuid primary key,
  order_id                  uuid not null references oms."order"(id) on delete restrict,
  line_no                   smallint not null,
  seller_id                 uuid not null,                    -- ref: parties.seller(id); denormalised for RLS
  product_id                uuid not null,                    -- ref: catalog.product(id)
  sku_id                    uuid not null,                    -- ref: catalog.sku(id)
  qty                       int  not null check (qty > 0),
  -- snapshot (05 section 25): never re-joined to live tables
  title_snapshot            jsonb not null,                   -- {hi, en}
  sku_attributes            jsonb not null default '{}',
  customisation_values      jsonb not null default '{}',
  seller_legal_name         text not null,
  seller_tax_id             text not null,                    -- GSTIN | enrolment no. | Udyam
  tax_segment               text not null check (tax_segment in ('A','B','C')),
  hsn                       text not null,
  gst_rate_bps              int  not null check (gst_rate_bps between 0 and 2800),
  hsn_rate_id               bigint,                           -- ref: catalog.hsn_rate(id) (value + id, D11)
  place_of_supply_state     text not null,
  mrp_paise                 bigint not null check (mrp_paise >= 0),
  unit_price_paise          bigint not null check (unit_price_paise >= 0),
  discount_alloc_paise      bigint not null default 0 check (discount_alloc_paise >= 0),  -- largest-remainder allocation
  taxable_value_paise       bigint not null check (taxable_value_paise >= 0),
  cgst_paise                bigint not null default 0 check (cgst_paise >= 0),
  sgst_paise                bigint not null default 0 check (sgst_paise >= 0),
  igst_paise                bigint not null default 0 check (igst_paise >= 0),
  round_off_paise           bigint not null default 0,        -- [VERIFY - CA] per-line vs invoice-level
  line_total_paise          bigint not null check (line_total_paise >= 0),
  commission_rate_bps       int  not null check (commission_rate_bps between 0 and 5000),
  commission_rate_id        bigint not null,                  -- ref: pricing.commission_rate(id)
  fee_config_version        text not null,
  stock_type                text not null check (stock_type in ('ready','one_of_a_kind','made_to_order')),
  lead_time_days            int,
  return_policy             jsonb not null,                   -- {window_days, returnable, reasons[]}
  delivery_mode             text not null check (delivery_mode in ('SELF','HYPERLOCAL','PICKUP','COURIER')),
  promise_at                timestamptz,
  created_at                timestamptz not null default now(),
  unique (order_id, line_no),                                 -- also serves as the FK index on order_id (11.2 lists a redundant one)
  constraint order_item_no_mixed_gst check (igst_paise = 0 or (cgst_paise = 0 and sgst_paise = 0)),
  constraint order_item_bc_intra_state check (tax_segment = 'A' or igst_paise = 0)   -- B/C intra-state only: no IGST (full lock also in place_order)
);
create index order_item_seller_idx on oms.order_item (seller_id, created_at desc);    -- RLS column (seller_reads_own_order_item)

-- ===== 11.3 Shipment, items, events, cancellation =====
create table oms.shipment (
  id                       uuid primary key,
  order_id                 uuid not null references oms."order"(id) on delete restrict,
  seller_id                uuid not null,                     -- ref: parties.seller(id); denormalised for RLS
  delivery_mode            text not null check (delivery_mode in ('SELF','HYPERLOCAL','PICKUP','COURIER')),
  status                   text not null default 'pending_payment' check (status in (
    'pending_payment','payment_failed','confirmed','seller_accepted','in_production','ready','packed',
    'out_for_delivery','partner_booked','partner_assigned','partner_unavailable','mode_changed',
    'ready_for_pickup','picked_up_by_customer','pickup_expired','ready_to_ship','picked_up','in_transit',
    'delivered','delivery_failed','returned_to_seller','rto_initiated','rto_in_transit','rto_received','rto_delivered',
    'cancelled','capacity_rejected','lost_in_transit','damaged_in_transit','delivered_disputed','settlement_eligible')),
  payment_method           text not null check (payment_method in ('prepaid','cod')),
  cod_amount_paise         bigint not null default 0 check (cod_amount_paise >= 0),
  promise_at               timestamptz,
  slot                     tstzrange,                         -- customer-chosen delivery slot
  ready_by                 date,                              -- made-to-order capacity booking result
  pack_proof_media_id      uuid,                              -- ref: catalog.media(id); required by guard for 'packed'
  delivered_at             timestamptz,
  return_window_ends_at    timestamptz,
  settlement_eligible_at   timestamptz,
  previous_delivery_mode   text,                              -- set on mode_changed
  version                  int not null default 0,
  created_at               timestamptz not null default now(),
  check ((payment_method = 'cod') = (cod_amount_paise > 0) or payment_method = 'prepaid')
);
create index shipment_seller_open_idx on oms.shipment (seller_id, promise_at)
  where status in ('confirmed','seller_accepted','in_production','ready','packed','out_for_delivery',
                   'partner_booked','partner_assigned','ready_for_pickup');          -- seller order list
create index shipment_seller_idx on oms.shipment (seller_id, created_at desc);        -- RLS column, all statuses (the partial index above cannot serve it)
create index shipment_order_idx on oms.shipment (order_id);                           -- FK index
create index shipment_eligibility_idx on oms.shipment (return_window_ends_at) where status = 'delivered';
create index shipment_cod_open_idx on oms.shipment (seller_id) where payment_method = 'cod'
  and status in ('confirmed','seller_accepted','packed','out_for_delivery');            -- COD exposure gate

create table oms.shipment_item (
  shipment_id   uuid not null references oms.shipment(id) on delete restrict,
  order_item_id uuid not null references oms.order_item(id) on delete restrict,
  qty           int not null check (qty > 0),
  primary key (shipment_id, order_item_id)
);
create index shipment_item_order_item_idx on oms.shipment_item (order_item_id);       -- FK index (shipment_id is the PK prefix)

-- monthly partition by occurred_at (05 section 4); 3 years hot then archive (partitions are never dropped, see below)
create table oms.shipment_event (
  id            bigint generated always as identity,
  shipment_id   uuid not null,                               -- ref: oms.shipment(id); no FK: partitioned append-only log (3.2 rule 3)
  occurred_at   timestamptz not null default now(),
  from_status   text,
  to_status     text not null,
  actor_id      uuid,                                        -- ref: identity.user_profile(user_id)
  actor_role    text,
  reason        text,
  source        text not null check (source in ('rpc','worker','webhook','cron')),
  payload       jsonb,
  primary key (id, occurred_at)
) partition by range (occurred_at);
create index shipment_event_shipment_idx on oms.shipment_event (shipment_id, occurred_at desc);
create index shipment_event_brin on oms.shipment_event using brin (occurred_at);

-- pg_partman 5.x named-argument form, copied from 0002 / 0010 (docs/DBSCHEMA.md C-11): real interval, p_* names.
select partman.create_parent(
  p_parent_table => 'oms.shipment_event', p_control => 'occurred_at', p_interval => '1 month', p_type => 'range', p_premake => 3
);
-- 3 y hot then archive: partitions are NEVER dropped by partman maintenance (archive = detach + dump + verify, done by hand
-- or by a later job); the legal retention window is [VERIFY - CA] (docs/DBSCHEMA.md 11.6 / 23).
update partman.part_config set retention_keep_table = true, retention = null
 where parent_table = 'oms.shipment_event';

create table oms.cancellation (
  id              uuid primary key,
  shipment_id     uuid not null references oms.shipment(id) on delete restrict,
  cancelled_by    text not null check (cancelled_by in ('customer','seller','system','admin')),
  reason_code     text not null,
  reason_text     text,
  stock_released  boolean not null default false,
  refund_id       uuid,                                       -- ref: payments.refund(id); no FK
  seller_penalty  boolean not null default false,             -- feeds seller health event
  created_at      timestamptz not null default now(),
  unique (shipment_id)                                        -- also the FK index
);

-- ===== 11.4 Guards (SQL, called by transition_shipment) =====
-- NOT created here. The guard functions read logistics tables (delivery_proof, pickup_code, provider_booking, ...) that
-- arrive in a later migration (logistics, section 15), so they are created by the migration that follows it, together
-- with the oms.transition seed (0014) that names them in oms.transition.guard:
--   delivered (SELF): proof exists, OTP verified, GPS within radius [config_value 'delivery.proof_radius_m', never hardcoded]
--   packed:           pack_proof_media_id is not null
--   refunded (return): shipment is returned_to_seller / rto_received, or return_picked_up
--   cancel:           only before handover (status in the pre 'out_for_delivery' / 'picked_up' set)
-- TODO(0011 follow-up): add the guards there, not here.

-- ===== 11.5 Sagas =====
create table oms.saga (
  id              uuid primary key,
  kind            text not null check (kind in ('checkout','cancel','return','settlement')),
  subject_id      text not null,
  step            text not null,
  status          text not null check (status in ('running','compensating','completed','failed','manual')),
  context         jsonb not null default '{}',
  next_attempt_at timestamptz,
  deadline_at     timestamptz not null,
  attempts        int not null default 0,
  version         int not null default 0,
  created_at      timestamptz not null default now(),
  unique (kind, subject_id)
);
create index saga_due_idx on oms.saga (next_attempt_at) where status in ('running','compensating');
create index saga_deadline_idx on oms.saga (deadline_at) where status in ('running','compensating');

create table oms.saga_step_log (
  id               bigint generated always as identity primary key,   -- 05 section 20 has no PK; added (docs/DBSCHEMA.md C-3)
  saga_id          uuid not null references oms.saga(id) on delete restrict,
  step             text not null,
  action           text not null check (action in ('do','undo')),
  result           text,
  idempotency_key  text not null unique,                              -- e.g. 'saga:{id}:{step}:do'
  at               timestamptz not null default now()
);
create index saga_step_log_saga_idx on oms.saga_step_log (saga_id, id);

-- ===== Immutability triggers =====
-- docs/DBSCHEMA.md 11 names platform.tg_forbid_mutation(), which does not exist in 0002 and which r_oms may not call (no
-- usage on schema platform, rule 3.2). oms carries its own copy, same as ledger.tg_forbid_mutation (conflict C-19).
create function oms.tg_forbid_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'append_only: % on %.% is not allowed', tg_op, tg_table_schema, tg_table_name
    using errcode = 'P0001';
end $$;

-- order_item: snapshot rows are insert-only
create trigger order_item_immutable before update or delete on oms.order_item
  for each row execute function oms.tg_forbid_mutation();
create trigger order_item_no_truncate before truncate on oms.order_item
  for each statement execute function oms.tg_forbid_mutation();

-- shipment_event: append-only. The row trigger on the partitioned parent is cloned onto every partition (PG17, C-7).
-- A statement-level TRUNCATE trigger is NOT cloned: it guards the parent only. Accepted risk, same as C-19: members of
-- r_oms (including the migrating role) can still truncate or drop a partition directly.
create trigger shipment_event_append_only before update or delete on oms.shipment_event
  for each row execute function oms.tg_forbid_mutation();
create trigger shipment_event_no_truncate before truncate on oms.shipment_event
  for each statement execute function oms.tg_forbid_mutation();

-- ===== 11.6 Row level security: enabled on every table, partitioned parent included =====
alter table oms."order"         enable row level security;
alter table oms.order_item      enable row level security;
alter table oms.shipment        enable row level security;
alter table oms.shipment_item   enable row level security;
alter table oms.shipment_event  enable row level security;
alter table oms.cancellation    enable row level security;
alter table oms.transition      enable row level security;
alter table oms.saga            enable row level security;
alter table oms.saga_step_log   enable row level security;

-- Policies are the narrow SELECT ones 11.6 shows. Seller scope uses the corrected form (conflict C-18).
-- Staff policies use the permission key seeded in 0005, 'orders.view' (11.6 wrote 'orders.read'; 4.7 and the seed say 'orders.view').
create policy customer_reads_own_order on oms."order" for select to authenticated
  using (customer_id = (select auth.uid()));

create policy seller_reads_own_shipment on oms.shipment for select to authenticated
  using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
create policy staff_reads_shipment on oms.shipment for select to authenticated
  using ((select api.has_permission('orders.view')));

create policy seller_reads_own_order_item on oms.order_item for select to authenticated
  using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
create policy staff_reads_order_item on oms.order_item for select to authenticated
  using ((select api.has_permission('orders.view')));

-- shipment_item and shipment_event carry no seller_id and policies may not join (24). 11.6 routes the seller path through a
-- security-definer helper api.can_see_shipment(shipment_id); that helper reads oms tables and belongs to the RPC/api
-- migration (see C-14 on api.* ownership). Until then sellers have no direct read of these two tables; staff do.
create policy staff_reads_shipment_item on oms.shipment_item for select to authenticated
  using ((select api.has_permission('orders.view')));
create policy staff_reads_shipment_event on oms.shipment_event for select to authenticated
  using ((select api.has_permission('orders.view')));

-- cancellation, transition, saga, saga_step_log: no client policies (service/worker + RPC only).
-- Customer PII in ship_to is never exposed to sellers: no seller policy exists on oms."order"; sellers will read the
-- delivery-needed fields through api.seller_shipment_view (security_invoker, later migration).

-- ===== Ownership (hosted pattern from 0002/0004/0010: the migrating role is not a superuser) =====
alter table oms.transition      owner to r_oms;
alter table oms."order"         owner to r_oms;
alter table oms.order_item      owner to r_oms;
alter table oms.shipment        owner to r_oms;
alter table oms.shipment_item   owner to r_oms;
alter table oms.shipment_event  owner to r_oms;
alter table oms.cancellation    owner to r_oms;
alter table oms.saga            owner to r_oms;
alter table oms.saga_step_log   owner to r_oms;

-- partitions pg_partman has already created; later ones are created by partman maintenance
do $$
declare r record;
begin
  for r in
    select i.inhrelid::regclass as child
      from pg_inherits i
     where i.inhparent = 'oms.shipment_event'::regclass
  loop
    execute format('alter table %s owner to r_oms', r.child);
  end loop;
end $$;

alter function oms.tg_forbid_mutation() owner to r_oms;

-- ===== Grants: none for clients (D2, D5). Only `api` is exposed; 11.6's direct "grant select ... to authenticated" is
-- NOT applied (same decision as 0004 / 0009 / 0010): the policies above are the second layer for the day an api view or
-- function is granted SELECT. EXECUTE grants for the owner RPCs arrive with the RPC migration. =====
revoke all on all tables    in schema oms from public, anon, authenticated, service_role;
revoke all on all sequences in schema oms from public, anon, authenticated, service_role;
revoke all on all functions in schema oms from public, anon, authenticated, service_role;
revoke all on schema oms from public, anon, authenticated, service_role;
