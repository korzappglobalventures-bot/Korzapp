-- 0230 made-to-order ready-by date and a seller-chosen daily capacity (DBSCHEMA C-233, wave 3 lane 3B item 1).
-- What was missing: a made-to-order variant already carries lead_time_days (0007, 1 to 21, set per variant by the seller), but nothing turned it into a
-- date the customer sees, and a seller could not cap how many units of one product they accept per day.
--   * catalog.product_capacity (product_id, seller_id, daily_capacity): OPTIONAL, seller-chosen, no row = no cap. Nothing is seeded.
--   * api.seller_set_product_capacity / api.seller_get_product_capacity: the seller sets or clears it (own product, active seller).
--   * oms.tg_order_item_capacity (before insert on oms.order_item): for a made_to_order line of a product that has a cap, refuses the line with
--     'capacity_exceeded' when the units already ordered today (IST day, orders not failed or cancelled) plus this line exceed the cap.
--     A trigger, not a new place_order: place_order is not replaced. The product row is locked with an advisory lock so two checkouts cannot both pass.
--   * api.product_ready_by(product_id): public read. For a published product with active made_to_order variants returns the earliest and latest
--     ready-by date (IST today plus the variant lead days), the lead days and whether today's capacity is used up. Computed on the server, IST helpers.
-- A ready-by date is the seller's own lead time counted from today; it is shown as "ready by", never as a delivery promise.
set lock_timeout = '5s';

create table catalog.product_capacity (
  product_id     uuid primary key references catalog.product(id) on delete cascade,
  seller_id      uuid not null,                          -- denormalised for RLS (ref: parties.seller)
  daily_capacity int  not null check (daily_capacity between 1 and 100000),
  updated_at     timestamptz not null default now()
);
create index product_capacity_seller on catalog.product_capacity (seller_id);
alter table catalog.product_capacity enable row level security;      -- no policy, no grant: reads and writes go through the RPCs
alter table catalog.product_capacity owner to r_catalog;

-- ===== seller RPCs =====
create function api.seller_set_product_capacity(p_product_id uuid, p_capacity int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; v_old int; v_body jsonb;
begin
  if p_idempotency_key is null or (p_capacity is not null and p_capacity not between 1 and 100000) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  p := catalog.lock_product(p_product_id);
  v_scope := 'seller_set_product_capacity:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('p', p_product_id, 'c', p_capacity)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  select daily_capacity into v_old from catalog.product_capacity where product_id = p.id;
  if p_capacity is null then
    delete from catalog.product_capacity where product_id = p.id;
  else
    insert into catalog.product_capacity (product_id, seller_id, daily_capacity) values (p.id, p.seller_id, p_capacity)
    on conflict (product_id) do update set daily_capacity = excluded.daily_capacity, updated_at = now();
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'catalog.product.capacity', 'catalog.product', p.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('daily_capacity', v_old), jsonb_build_object('daily_capacity', p_capacity));
  v_body := jsonb_build_object('product_id', p.id, 'daily_capacity', p_capacity);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

create function api.seller_get_product_capacity(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_seller uuid;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select seller_id into v_seller from catalog.product where id = p_product_id;
  if v_seller is null or not (v_seller = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'product_id', p_product_id,
    'daily_capacity', (select c.daily_capacity from catalog.product_capacity c where c.product_id = p_product_id),
    'ordered_today', catalog.units_ordered_today(p_product_id));
end $$;

-- units of the product ordered on the current IST day, not counting failed, expired or cancelled orders
create function catalog.units_ordered_today(p_product_id uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(i.qty), 0)::bigint
    from oms.order_item i join oms."order" o on o.id = i.order_id
   where i.product_id = p_product_id and i.stock_type = 'made_to_order'
     and o.status not in ('payment_failed', 'payment_expired', 'cancelled', 'cancelled_late_capture')
     and parties.ist_date(o.placed_at) = parties.ist_date(now())
$$;

-- ===== the checkout guard =====
create function oms.tg_order_item_capacity() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_cap int;
begin
  if new.stock_type is distinct from 'made_to_order' then return new; end if;
  select c.daily_capacity into v_cap from catalog.product_capacity c where c.product_id = new.product_id;
  if v_cap is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('capacity:' || new.product_id::text, 0));
  -- this row is not inserted yet, so the sum is what the other lines already hold
  if catalog.units_ordered_today(new.product_id) + new.qty > v_cap then
    raise exception 'capacity_exceeded' using errcode = 'P0001', detail = 'product ' || new.product_id::text;
  end if;
  return new;
end $$;
create trigger order_item_capacity before insert on oms.order_item for each row execute function oms.tg_order_item_capacity();

-- ===== public read =====
create function api.product_ready_by(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_min int; v_max int; v_cap int; v_today date := parties.ist_date(now());
begin
  if p_product_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select min(k.lead_time_days), max(k.lead_time_days) into v_min, v_max
    from catalog.product p
    join catalog.listing l  on l.product_id = p.id and l.status = 'live'
    join catalog.category c on c.id = p.category_id and c.active
    join parties.seller s   on s.id = p.seller_id and s.status = 'approved'
    join catalog.sku k      on k.product_id = p.id and k.active and k.stock_type = 'made_to_order'
   where p.id = p_product_id and p.status = 'published';
  if v_min is null then return null; end if;                 -- not public, or nothing made to order
  select c.daily_capacity into v_cap from catalog.product_capacity c where c.product_id = p_product_id;
  return jsonb_build_object(
    'lead_days_min', v_min, 'lead_days_max', v_max,
    'ready_by_from', v_today + v_min, 'ready_by_to', v_today + v_max,
    'capacity_full_today', v_cap is not null and catalog.units_ordered_today(p_product_id) >= v_cap);
end $$;

alter function catalog.units_ordered_today(uuid) owner to postgres;
alter function oms.tg_order_item_capacity() owner to postgres;
revoke all on function catalog.units_ordered_today(uuid), oms.tg_order_item_capacity() from public, anon, authenticated, service_role;
revoke all on function api.seller_set_product_capacity(uuid, int, text), api.seller_get_product_capacity(uuid), api.product_ready_by(uuid)
  from public, anon, authenticated, service_role;
grant execute on function api.seller_set_product_capacity(uuid, int, text), api.seller_get_product_capacity(uuid) to authenticated;
grant execute on function api.product_ready_by(uuid) to anon, authenticated;
