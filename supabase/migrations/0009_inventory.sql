-- 0009_inventory
-- Source: docs/DBSCHEMA.md section 9 (inventory), docs/05-system-design.md section 21, rules 3.2 (no cross-schema FKs),
-- 4.1 (idempotency), 4.7 (RLS), 24 (index checklist). Depends on 0001 (schema, r_inventory) and 0004 (api.current_seller_ids,
-- used by the seller read policies). Written to apply once, in one transaction, after 0008.
--
-- Ownership: schema, tables and functions are owned by r_inventory (same pattern as 0004). The INTERNAL functions below
-- touch ONLY inventory tables, so they are SECURITY DEFINER owned by r_inventory with search_path = '' and never call auth.*.
-- They are NOT exposed through the `api` schema. EXECUTE is revoked from public/anon/authenticated; the intended
-- caller is the oms module role (reserve/commit/release) and r_worker/pg_cron (sweeper). Those grants are added by the
-- migration that creates the caller (oms, later hardening 0023), not here, so this file does not guess role names' needs.
--
-- Hold TTL: reserve() takes p_hold_minutes as an ARGUMENT. It does NOT read platform.config_value: r_inventory has no
-- privilege on schema platform (rule 3.2, 05 D1), and the seed `reservation.hold_minutes = 15` only lands in 0022.
-- The caller (oms) reads the config key through its own path and passes the value in. No business value is hard-coded here.
--
-- Not built here (out of M1): capacity RPCs (book_capacity, release_capacity, set_capacity_plan) and the dispatch
-- deduction (`sale_dispatch` movement). Only the tables/constraints/RLS for capacity exist.
set lock_timeout = '5s';

grant usage on schema inventory to r_inventory;
alter schema inventory owner to r_inventory;

-- ===== stock =====
create table inventory.stock (
  sku_id              uuid not null,                          -- ref: catalog.sku(id)  (no cross-schema FK)
  location_id         uuid not null,                          -- ref: parties.seller_warehouse(id)  (no cross-schema FK)
  seller_id           uuid not null,                          -- ref: parties.seller(id); denormalised for RLS
  on_hand             int  not null,
  reserved            int  not null default 0,
  low_stock_threshold int,
  version             int  not null default 1,
  updated_at          timestamptz not null default now(),
  primary key (sku_id, location_id),
  constraint stock_reserved_nonneg check (reserved >= 0),
  constraint stock_available_nonneg check (on_hand - reserved >= 0)   -- implies on_hand >= 0; the oversell backstop
);
create index stock_seller on inventory.stock (seller_id);
create index stock_low on inventory.stock (seller_id)
  where low_stock_threshold is not null and on_hand - reserved <= low_stock_threshold;

-- ===== reservation =====
create table inventory.reservation (
  id               uuid primary key,                          -- internal; gen_random_uuid() (v4) inside reserve()
  order_id         uuid,                                      -- ref: oms.order(id); null while the cart-checkout hold exists
  sku_id           uuid not null,
  location_id      uuid not null,
  qty              int  not null check (qty > 0),
  status           text not null check (status in ('held','committed','released','expired')),
  expires_at       timestamptz not null,
  idempotency_key  text not null unique,
  created_at       timestamptz not null default now(),
  foreign key (sku_id, location_id) references inventory.stock (sku_id, location_id) on delete restrict
);
create index reservation_expiry on inventory.reservation (expires_at) where status = 'held';
create index reservation_order on inventory.reservation (order_id) where order_id is not null;
create index reservation_stock_fk on inventory.reservation (sku_id, location_id);

-- ===== stock_movement (append-only) =====
create table inventory.stock_movement (
  id           bigint generated always as identity primary key,
  sku_id       uuid not null,
  location_id  uuid not null,
  delta        int  not null check (delta <> 0),
  reason       text not null check (reason in
                 ('receive','sale_dispatch','return_restock','adjust_in','adjust_out','damage','correction')),
  ref_type     text,
  ref_id       uuid,
  actor_id     uuid,
  created_at   timestamptz not null default now(),
  foreign key (sku_id, location_id) references inventory.stock (sku_id, location_id) on delete restrict
);
create index stock_movement_sku on inventory.stock_movement (sku_id, location_id, created_at desc);
create index stock_movement_ref on inventory.stock_movement (ref_type, ref_id) where ref_id is not null;
create index stock_movement_brin on inventory.stock_movement using brin (created_at);

-- Immutability. Module-local helper: platform.tg_forbid_mutation (DBSCHEMA 11) may not exist yet and r_inventory has no
-- access to schema platform anyway.
create function inventory.tg_forbid_stock_movement_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'append_only: % on %.% is not allowed', tg_op, tg_table_schema, tg_table_name
    using errcode = 'P0001';
end $$;
create trigger stock_movement_no_update_delete
  before update or delete on inventory.stock_movement
  for each row execute function inventory.tg_forbid_stock_movement_mutation();
create trigger stock_movement_no_truncate
  before truncate on inventory.stock_movement
  for each statement execute function inventory.tg_forbid_stock_movement_mutation();

-- ===== capacity (made-to-order; tables only, RPCs are not in M1) =====
create table inventory.capacity_plan (
  seller_id               uuid not null,                      -- ref: parties.seller(id)
  sku_group               text not null,
  default_daily_capacity  int  not null check (default_daily_capacity >= 0),
  horizon_days            int  not null default 21 check (horizon_days between 1 and 21),
  version                 int  not null default 1,
  primary key (seller_id, sku_group)
);

create table inventory.capacity_slot (
  seller_id  uuid not null,
  sku_group  text not null,
  day        date not null,
  capacity   int  not null check (capacity >= 0),
  used       int  not null default 0,
  primary key (seller_id, sku_group, day),
  constraint capacity_slot_used_le_capacity check (used <= capacity),
  constraint capacity_slot_used_nonneg check (used >= 0)
);
create index capacity_slot_open on inventory.capacity_slot (seller_id, sku_group, day) where used < capacity;

-- ===== RLS: enabled on every table in the creating migration =====
alter table inventory.stock          enable row level security;
alter table inventory.reservation    enable row level security;   -- no policy: internal
alter table inventory.stock_movement enable row level security;   -- no policy: sellers read via api.list_stock_movements()
alter table inventory.capacity_plan  enable row level security;
alter table inventory.capacity_slot  enable row level security;
create policy seller_reads_own on inventory.stock         for select to authenticated
  using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
create policy seller_reads_own on inventory.capacity_plan for select to authenticated
  using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
create policy seller_reads_own on inventory.capacity_slot for select to authenticated
  using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
-- As in 0004, no table/schema GRANT is given to authenticated: clients reach data through `api` only. The policies are the
-- second layer for the day an api view/function is granted SELECT.

-- ===== Ownership =====
alter table inventory.stock          owner to r_inventory;
alter table inventory.reservation    owner to r_inventory;
alter table inventory.stock_movement owner to r_inventory;
alter table inventory.capacity_plan  owner to r_inventory;
alter table inventory.capacity_slot  owner to r_inventory;
alter function inventory.tg_forbid_stock_movement_mutation() owner to r_inventory;

-- ===== receive_stock: goods in. Keeps on_hand == sum(stock_movement.delta). =====
-- Creates the stock row on first receipt. One-of-a-kind (on_hand <= 1) is NOT enforced here: that needs catalog data this
-- module may not read (rule 3.2); the catalog/owner RPC must check it before calling. [VERIFY with the catalog migration]
create function inventory.receive_stock(
  p_sku_id uuid, p_location_id uuid, p_seller_id uuid, p_qty int, p_actor_id uuid,
  p_ref_type text default null, p_ref_id uuid default null
) returns int   -- returns the new on_hand
language plpgsql security definer set search_path = '' as $$
declare v_on_hand int;
begin
  if p_sku_id is null or p_location_id is null or p_seller_id is null or p_actor_id is null
     or p_qty is null or p_qty <= 0 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  insert into inventory.stock as s (sku_id, location_id, seller_id, on_hand)
  values (p_sku_id, p_location_id, p_seller_id, p_qty)
  on conflict (sku_id, location_id) do update
     set on_hand = s.on_hand + excluded.on_hand, version = s.version + 1, updated_at = now()
   where s.seller_id = excluded.seller_id
  returning s.on_hand into v_on_hand;
  if not found then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'seller_id does not match the existing stock row';
  end if;

  insert into inventory.stock_movement (sku_id, location_id, delta, reason, ref_type, ref_id, actor_id)
  values (p_sku_id, p_location_id, p_qty, 'receive', p_ref_type, p_ref_id, p_actor_id);
  return v_on_hand;
end $$;

-- ===== adjust_stock: signed correction with a mandatory reason. Cannot take available below 0. =====
-- adjust_in / return_restock must be > 0; adjust_out / damage must be < 0; correction may be either sign.
create function inventory.adjust_stock(
  p_sku_id uuid, p_location_id uuid, p_delta int, p_reason text, p_actor_id uuid,
  p_ref_type text default null, p_ref_id uuid default null
) returns int   -- returns the new on_hand
language plpgsql security definer set search_path = '' as $$
declare v_on_hand int;
begin
  if p_sku_id is null or p_location_id is null or p_actor_id is null or p_delta is null or p_delta = 0
     or p_reason is null
     or p_reason not in ('adjust_in','adjust_out','damage','correction','return_restock')
     or (p_reason in ('adjust_in','return_restock') and p_delta < 0)
     or (p_reason in ('adjust_out','damage') and p_delta > 0) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  update inventory.stock
     set on_hand = on_hand + p_delta, version = version + 1, updated_at = now()
   where sku_id = p_sku_id and location_id = p_location_id
     and on_hand + p_delta - reserved >= 0
  returning on_hand into v_on_hand;
  if not found then
    if exists (select 1 from inventory.stock where sku_id = p_sku_id and location_id = p_location_id) then
      raise exception 'out_of_stock' using errcode = 'P0001';
    end if;
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  insert into inventory.stock_movement (sku_id, location_id, delta, reason, ref_type, ref_id, actor_id)
  values (p_sku_id, p_location_id, p_delta, p_reason, p_ref_type, p_ref_id, p_actor_id);
  return v_on_hand;
end $$;

-- ===== reserve: atomic multi-line hold =====
-- p_items = [{"sku_id": uuid, "location_id": uuid, "qty": int}, ...]. Lines are locked in ascending
-- (sku_id, location_id) order regardless of input order (deadlock avoidance, 05 section 21). Any line with
-- insufficient available stock raises out_of_stock and the whole call rolls back.
-- Idempotency: each line gets reservation.idempotency_key = p_idempotency_key || ':' || sku_id || ':' || location_id
-- (the table's key is unique per row). Replay with the same key returns the existing reservation without touching stock;
-- a different qty raises idempotency_conflict; a replay whose reservation is already released/expired raises
-- reservation_not_active. Two truly simultaneous calls with one key: the loser hits the unique index (23505) and its
-- whole transaction, including its stock update, rolls back.
-- Returns jsonb: [{"sku_id","location_id","reservation_id"}, ...] in the locking order.
create function inventory.reserve(
  p_idempotency_key text, p_order_id uuid, p_items jsonb, p_hold_minutes int
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_line     record;
  v_existing inventory.reservation;
  v_key      text;
  v_id       uuid;
  v_expires  timestamptz;
  v_out      jsonb := '[]'::jsonb;
begin
  if p_idempotency_key is null or length(p_idempotency_key) = 0
     or p_hold_minutes is null or p_hold_minutes <= 0
     or p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p_items) e
              group by (e ->> 'sku_id')::uuid, (e ->> 'location_id')::uuid having count(*) > 1) then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'duplicate (sku_id, location_id) line';
  end if;

  v_expires := now() + (p_hold_minutes * interval '1 minute');

  for v_line in
    select (e ->> 'sku_id')::uuid as sku_id, (e ->> 'location_id')::uuid as location_id, (e ->> 'qty')::int as qty
      from jsonb_array_elements(p_items) e
     order by 1, 2
  loop
    if v_line.sku_id is null or v_line.location_id is null or v_line.qty is null or v_line.qty <= 0 then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    v_key := p_idempotency_key || ':' || v_line.sku_id::text || ':' || v_line.location_id::text;

    select * into v_existing from inventory.reservation where idempotency_key = v_key;
    if found then
      if v_existing.qty <> v_line.qty
         or (p_order_id is not null and v_existing.order_id is not null and v_existing.order_id <> p_order_id) then
        raise exception 'idempotency_conflict' using errcode = 'P0001';
      end if;
      if v_existing.status not in ('held','committed') then
        raise exception 'reservation_not_active' using errcode = 'P0001';
      end if;
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'sku_id', v_line.sku_id, 'location_id', v_line.location_id, 'reservation_id', v_existing.id));
      continue;
    end if;

    -- The oversell guard: conditional UPDATE (row lock) backed by CHECK stock_available_nonneg.
    update inventory.stock
       set reserved = reserved + v_line.qty, version = version + 1, updated_at = now()
     where sku_id = v_line.sku_id and location_id = v_line.location_id
       and on_hand - reserved >= v_line.qty;
    if not found then
      raise exception 'out_of_stock' using errcode = 'P0001';   -- also raised when the stock row does not exist
    end if;

    v_id := gen_random_uuid();
    insert into inventory.reservation (id, order_id, sku_id, location_id, qty, status, expires_at, idempotency_key)
    values (v_id, p_order_id, v_line.sku_id, v_line.location_id, v_line.qty, 'held', v_expires, v_key);
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'sku_id', v_line.sku_id, 'location_id', v_line.location_id, 'reservation_id', v_id));
  end loop;
  return v_out;
end $$;

-- ===== commit: held -> committed (payment captured / COD confirmed) =====
-- Stock stays reserved; on_hand is deducted at dispatch (not built in M1). Idempotent: already committed returns false.
-- A hold that passed expires_at but was not yet swept can still be committed (the stock is still reserved). A released or
-- expired hold raises reservation_not_active (caller handles the late-capture path). Optionally attaches the order id.
-- Returns true when the state changed, false on replay.
create function inventory.commit(p_reservation_id uuid, p_order_id uuid default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_r inventory.reservation;
begin
  select * into v_r from inventory.reservation where id = p_reservation_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_order_id is not null and v_r.order_id is not null and v_r.order_id <> p_order_id then
    raise exception 'idempotency_conflict' using errcode = 'P0001';
  end if;
  if v_r.status = 'committed' then return false; end if;
  if v_r.status <> 'held' then raise exception 'reservation_not_active' using errcode = 'P0001'; end if;

  update inventory.reservation
     set status = 'committed', order_id = coalesce(order_id, p_order_id)
   where id = p_reservation_id;
  return true;
end $$;

-- ===== release: give the stock back (cancel / payment failed / customer abandons) =====
-- Valid from held and committed (cancellation before dispatch). Already released/expired is an idempotent no-op (false).
-- Lock order: reservation row, then stock row (same as the sweeper).
create function inventory.release(p_reservation_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_r inventory.reservation;
begin
  select * into v_r from inventory.reservation where id = p_reservation_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_r.status in ('released','expired') then return false; end if;

  update inventory.stock
     set reserved = reserved - v_r.qty, version = version + 1, updated_at = now()
   where sku_id = v_r.sku_id and location_id = v_r.location_id;
  update inventory.reservation set status = 'released' where id = p_reservation_id;
  return true;
end $$;

-- ===== sweep_expired_reservations: pg_cron, every minute =====
-- FOR UPDATE SKIP LOCKED so overlapping runs and concurrent commit/release never block or double-release. Rows are taken
-- in (sku_id, location_id) order to match the stock lock order of reserve(). Idempotent: only status 'held' rows move.
-- Returns the number of holds expired in this run. p_batch bounds one run's lock footprint.
create function inventory.sweep_expired_reservations(p_batch int default 500) returns int
language plpgsql security definer set search_path = '' as $$
declare
  r   record;
  v_n int := 0;
begin
  for r in
    select id, sku_id, location_id, qty
      from inventory.reservation
     where status = 'held' and expires_at <= now()
     order by sku_id, location_id, id
     limit p_batch
       for update skip locked
  loop
    update inventory.stock
       set reserved = reserved - r.qty, version = version + 1, updated_at = now()
     where sku_id = r.sku_id and location_id = r.location_id;
    update inventory.reservation set status = 'expired' where id = r.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

alter function inventory.receive_stock(uuid, uuid, uuid, int, uuid, text, uuid)  owner to r_inventory;
alter function inventory.adjust_stock(uuid, uuid, int, text, uuid, text, uuid)   owner to r_inventory;
alter function inventory.reserve(text, uuid, jsonb, int)                         owner to r_inventory;
alter function inventory.commit(uuid, uuid)                                      owner to r_inventory;
alter function inventory.release(uuid)                                           owner to r_inventory;
alter function inventory.sweep_expired_reservations(int)                         owner to r_inventory;

-- ===== Privileges: internal only =====
revoke all on function inventory.receive_stock(uuid, uuid, uuid, int, uuid, text, uuid)  from public, anon, authenticated, service_role;
revoke all on function inventory.adjust_stock(uuid, uuid, int, text, uuid, text, uuid)   from public, anon, authenticated, service_role;
revoke all on function inventory.reserve(text, uuid, jsonb, int)                         from public, anon, authenticated, service_role;
revoke all on function inventory.commit(uuid, uuid)                                      from public, anon, authenticated, service_role;
revoke all on function inventory.release(uuid)                                           from public, anon, authenticated, service_role;
revoke all on function inventory.sweep_expired_reservations(int)                         from public, anon, authenticated, service_role;
-- Later migrations grant EXECUTE: reserve/commit/release to the oms module role, receive/adjust to the catalog/seller
-- owner RPC path, sweeper to r_worker. The migrating role (pg_cron's job owner) is granted the sweeper explicitly so the
-- schedule below works without relying on role membership inheritance.
grant usage on schema inventory to postgres;
grant execute on function inventory.sweep_expired_reservations(int) to postgres;
-- The migrating role also gets the other five (pgTAP runs as it; ops/backfills). Not exposed to any client role.
grant execute on function inventory.receive_stock(uuid, uuid, uuid, int, uuid, text, uuid) to postgres;
grant execute on function inventory.adjust_stock(uuid, uuid, int, text, uuid, text, uuid)  to postgres;
grant execute on function inventory.reserve(text, uuid, jsonb, int)                        to postgres;
grant execute on function inventory.commit(uuid, uuid)                                     to postgres;
grant execute on function inventory.release(uuid)                                          to postgres;

select cron.schedule('sweep-expired-reservations', '* * * * *', $$select inventory.sweep_expired_reservations()$$);
