-- 0030_rpc_cart
-- Source: docs/DBSCHEMA.md section 10 (cart owner RPCs + invariants), section 4.1 (idempotency), 4.7 (RLS/RPC patterns),
-- section 29.1 C-25 (RPC range 0030+, orchestration lives in `api`, GST placeholder); docs/05-system-design.md section 15
-- (RPC template) and section 28 step 1 (checkout revalidation). Depends on 0012 (cart), 0007 (catalog), 0008 (pricing),
-- 0009 (inventory), 0006 (parties) and 0004 (api schema pattern).
--
-- Customer cart RPCs, schema `api` (the only schema exposed to clients):
--   api.add_item, api.update_item_qty, api.remove_item, api.clear_cart, api.get_cart, api.checkout_preview.
-- NOT in this file (not M1): set_customisation, merge_guest_cart, apply_coupon. Carts are for authenticated users only in M1
-- (no guest carts); the caller is ALWAYS (select auth.uid()), no user id is ever accepted as a parameter.
--
-- Ownership / privileges (C-14, C-25 b): these orchestrating functions read catalog, pricing, inventory and parties and
-- write cart. Rule 3.2 forbids that for a module role, so they are SECURITY DEFINER, owned by the migrating role (postgres,
-- a member of every r_* role, see 0001), exactly like api.has_permission in 0004. They are the documented exception to
-- rule 3.2. EXECUTE: authenticated only. search_path is empty; every object is schema-qualified.
--
-- Error codes (SQLSTATE P0001, message = stable code): forbidden, invalid_input, not_found, unavailable, qty_limit.
--
-- Left as placeholders / not built (nothing invented):
--   * GST: no tax logic. checkout_preview returns tax_mode = 'placeholder_no_gst'; totals = sum(price x qty) + delivery fee.
--   * Delivery fee: 0 [TBD]. No delivery-mode / serviceability check: the logistics RPCs (`check_serviceability`,
--     `quote_delivery`) do not exist yet (DBSCHEMA section 10 "checked at preview against pincode (logistics RPC)").
--   * COD gate (PRD 5.3): not evaluated here; its limits are [TBD] seller/config values and the live receivable exposure
--     needs ledger data. `place_order` (0031) owns the COD decision. The preview carries no cod_allowed field.
--   * made_to_order SKUs: stock is not checked (capacity booking, inventory.capacity_*, has no RPC in M1).
--   * qty max per line is 20 [TBD], enforced by the cart_item CHECK (0012); mirrored in the constant below.
set lock_timeout = '5s';

-- =====================================================================================================================
-- api.add_item: add a SKU to the caller's active cart (created on first use). Idempotent: adding the same SKU again
-- raises the line qty, capped at the per-line maximum, and never errors on the duplicate line.
-- Returns {cart_id, item_id, qty}. added_price_paise records the live price at FIRST add (display only, never billed).
-- =====================================================================================================================
create function api.add_item(p_sku_id uuid, p_qty int default 1) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_max_qty   constant int := 20;                    -- [TBD] max per line, same as cart_item_qty_check
  v_cart_id   uuid;
  v_item_id   uuid;
  v_qty       int;
  v_found     boolean;
  v_sku_active boolean;
  v_seller_id uuid;
  v_listing   uuid;
  v_seller_status text;
  v_price     bigint;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_sku_id is null or p_qty is null or p_qty < 1 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_qty > v_max_qty then
    raise exception 'qty_limit' using errcode = 'P0001';
  end if;

  -- live purchasability: sku active, a live listing, an approved seller, an effective price row
  select true, s.active, p.seller_id, l.id, sel.status, pr.selling_paise
    into v_found, v_sku_active, v_seller_id, v_listing, v_seller_status, v_price
    from catalog.sku s
    join catalog.product p on p.id = s.product_id
    left join catalog.listing l on l.product_id = p.id and l.status = 'live'
    left join parties.seller sel on sel.id = p.seller_id
    left join pricing.price pr on pr.sku_id = s.id and pr.valid @> now()
   where s.id = p_sku_id;
  if v_found is not true then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if not v_sku_active or v_listing is null or v_seller_status is distinct from 'approved' or v_price is null then
    raise exception 'unavailable' using errcode = 'P0001';
  end if;

  -- one active cart per user (partial unique index in 0012): conditional insert, then lock the row so concurrent
  -- add/update/remove/clear calls for the same user serialise.
  insert into cart.cart (id, user_id)
  values (gen_random_uuid(), v_uid)
  on conflict (user_id) where status = 'active' and user_id is not null do nothing;
  select c.id into v_cart_id
    from cart.cart c
   where c.user_id = v_uid and c.status = 'active'
     for update;

  insert into cart.cart_item as ci (id, cart_id, sku_id, seller_id, qty, added_price_paise)
  values (gen_random_uuid(), v_cart_id, p_sku_id, v_seller_id, p_qty, v_price)
  on conflict (cart_id, sku_id, (md5(customisation::text)))
  do update set qty = least(v_max_qty, ci.qty + excluded.qty)
  returning ci.id, ci.qty into v_item_id, v_qty;

  update cart.cart set version = version + 1, updated_at = now() where id = v_cart_id;

  return jsonb_build_object('cart_id', v_cart_id, 'item_id', v_item_id, 'qty', v_qty);
end $$;

-- =====================================================================================================================
-- api.update_item_qty: set the qty of one of the caller's lines (1..20). Use remove_item to delete.
-- Returns {cart_id, item_id, qty}. Another user's item id is indistinguishable from a missing one: not_found.
-- =====================================================================================================================
create function api.update_item_qty(p_item_id uuid, p_qty int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_max_qty constant int := 20;                      -- [TBD] max per line
  v_cart_id uuid;
  v_qty     int;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_item_id is null or p_qty is null or p_qty < 1 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_qty > v_max_qty then
    raise exception 'qty_limit' using errcode = 'P0001';
  end if;

  select c.id into v_cart_id
    from cart.cart c
   where c.user_id = v_uid and c.status = 'active'
     for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  update cart.cart_item set qty = p_qty
   where id = p_item_id and cart_id = v_cart_id
  returning qty into v_qty;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  update cart.cart set version = version + 1, updated_at = now() where id = v_cart_id;
  return jsonb_build_object('cart_id', v_cart_id, 'item_id', p_item_id, 'qty', v_qty);
end $$;

-- =====================================================================================================================
-- api.remove_item: delete one line from the caller's active cart. Idempotent: returns true if a line was removed, false
-- if there was nothing to remove (replay, unknown id, or somebody else's id: never an error, never a data leak).
-- =====================================================================================================================
create function api.remove_item(p_item_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_cart_id uuid;
  v_n       int;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_item_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select c.id into v_cart_id
    from cart.cart c
   where c.user_id = v_uid and c.status = 'active'
     for update;
  if not found then
    return false;
  end if;

  delete from cart.cart_item where id = p_item_id and cart_id = v_cart_id;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    update cart.cart set version = version + 1, updated_at = now() where id = v_cart_id;
  end if;
  return v_n > 0;
end $$;

-- =====================================================================================================================
-- api.clear_cart: remove every line from the caller's active cart (the cart row stays). Returns the number of lines
-- removed (0 when there is no cart or it is already empty).
-- =====================================================================================================================
create function api.clear_cart() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_cart_id uuid;
  v_n       int;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  select c.id into v_cart_id
    from cart.cart c
   where c.user_id = v_uid and c.status = 'active'
     for update;
  if not found then
    return 0;
  end if;

  delete from cart.cart_item where cart_id = v_cart_id;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    update cart.cart set version = version + 1, updated_at = now() where id = v_cart_id;
  end if;
  return v_n;
end $$;

-- =====================================================================================================================
-- api.get_cart: the caller's active cart for display. Read-only, no lock. Returns
--   {cart_id, version, items: [{item_id, sku_id, seller_id, title, qty, added_price_paise, current_price_paise,
--                               price_changed, available}]}
-- current_price_paise is the live effective price (null when none); available = sku/listing/seller purchasable.
-- Stock is NOT part of this read (checkout_preview does that). No cart yet: {cart_id: null, version: null, items: []}.
-- =====================================================================================================================
create function api.get_cart() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_cart_id uuid;
  v_version int;
  v_items   jsonb;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  select c.id, c.version into v_cart_id, v_version
    from cart.cart c
   where c.user_id = v_uid and c.status = 'active';
  if not found then
    return jsonb_build_object('cart_id', null, 'version', null, 'items', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'item_id', x.item_id, 'sku_id', x.sku_id, 'seller_id', x.seller_id, 'title', x.title, 'qty', x.qty,
           'added_price_paise', x.added_price_paise, 'current_price_paise', x.selling_paise,
           'price_changed', x.selling_paise is not null and x.selling_paise <> x.added_price_paise,
           'available', x.is_available) order by x.created_at, x.item_id), '[]'::jsonb)
    into v_items
    from (
      select ci.id as item_id, ci.sku_id, ci.seller_id, ci.qty, ci.added_price_paise, ci.created_at,
             p.title, pr.selling_paise,
             coalesce(s.id is not null and s.active and l.id is not null and p.seller_id = ci.seller_id
                      and sel.status = 'approved' and pr.selling_paise is not null, false) as is_available
        from cart.cart_item ci
        left join catalog.sku s      on s.id = ci.sku_id
        left join catalog.product p  on p.id = s.product_id
        left join catalog.listing l  on l.product_id = p.id and l.status = 'live'
        left join parties.seller sel on sel.id = ci.seller_id
        left join pricing.price pr   on pr.sku_id = ci.sku_id and pr.valid @> now()
       where ci.cart_id = v_cart_id
    ) x;

  return jsonb_build_object('cart_id', v_cart_id, 'version', v_version, 'items', v_items);
end $$;

-- =====================================================================================================================
-- api.checkout_preview: revalidate the caller's active cart with LIVE data (05 section 28 step 1). Never raises for a
-- bad line: every line carries a `problems` array instead. cart_item.added_price_paise is NEVER used for billing.
--
-- Per line problems (text codes):
--   unavailable   sku/listing/seller not purchasable (sku inactive, no live listing, seller not approved) or no
--                 effective price row. BLOCKING.
--   out_of_stock  available qty (sum over locations of on_hand - reserved) < qty. BLOCKING. Not evaluated for
--                 made_to_order SKUs (capacity RPCs are not in M1).
--   price_changed live price differs from the price when the line was added. INFORMATIONAL (the line is billed at the
--                 live price; the customer is shown the change).
-- Blocking lines are excluded from seller groups and totals; `ok` is true only for a non-empty cart with no blocking line.
--
-- Returns jsonb:
--   {ok, tax_mode: 'placeholder_no_gst', currency: 'INR', problems: [cart-level codes e.g. 'cart_empty'],
--    lines:   [{item_id, sku_id, seller_id, title, qty, unit_price_paise, line_total_paise, added_price_paise,
--               available_qty, problems: [..], blocking}],
--    sellers: [{seller_id, line_count, subtotal_paise, delivery_fee_paise, total_paise}],
--    delivery_fee_paise: 0,
--    totals:  {subtotal_paise, delivery_fee_paise, total_paise}}
--
-- PLACEHOLDER [TBD] delivery fee: 0 until the delivery-quote rules are decided (PRD 5.9 / logistics RPCs). No per-shop
--   delivery mode or serviceability check yet. No COD gate here (see header).
-- PLACEHOLDER [VERIFY - CA] GST: none. total = subtotal + delivery fee; no rounding rule, no rates (C-25 c).
-- =====================================================================================================================
create function api.checkout_preview() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid           uuid := (select auth.uid());
  v_cart_id       uuid;
  -- PLACEHOLDER [TBD]: delivery fee in paise. Do not invent a value; the decision lives in the delivery-quote design.
  v_delivery_fee  constant bigint := 0;
  v_lines         jsonb;
  v_sellers       jsonb;
  v_subtotal      bigint;
  v_blocking      int;
  v_count         int;
  v_problems      jsonb := '[]'::jsonb;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  select c.id into v_cart_id
    from cart.cart c
   where c.user_id = v_uid and c.status = 'active';

  if v_cart_id is not null then
    with flagged as (
      select b.*,
             array_remove(array[
               case when b.is_unavailable then 'unavailable' end,
               case when not b.is_unavailable and b.stock_type <> 'made_to_order' and b.avail < b.qty
                    then 'out_of_stock' end,
               case when not b.is_unavailable and b.selling_paise <> b.added_price_paise then 'price_changed' end
             ], null) as problems
        from (
          select ci.id as item_id, ci.sku_id, ci.seller_id, ci.qty, ci.added_price_paise, ci.created_at,
                 p.title, s.stock_type, pr.selling_paise,
                 coalesce(st.avail, 0) as avail,
                 not coalesce(s.id is not null and s.active and l.id is not null and p.seller_id = ci.seller_id
                              and sel.status = 'approved' and pr.selling_paise is not null, false) as is_unavailable
            from cart.cart_item ci
            left join catalog.sku s      on s.id = ci.sku_id
            left join catalog.product p  on p.id = s.product_id
            left join catalog.listing l  on l.product_id = p.id and l.status = 'live'
            left join parties.seller sel on sel.id = ci.seller_id
            left join pricing.price pr   on pr.sku_id = ci.sku_id and pr.valid @> now()
            left join lateral (select sum(k.on_hand - k.reserved)::int as avail
                                 from inventory.stock k where k.sku_id = ci.sku_id) st on true
           where ci.cart_id = v_cart_id
        ) b
    ),
    lines as (
      select f.*, (f.problems && array['unavailable','out_of_stock']) as blocking from flagged f
    )
    select
      (select coalesce(jsonb_agg(jsonb_build_object(
                'item_id', l.item_id, 'sku_id', l.sku_id, 'seller_id', l.seller_id, 'title', l.title, 'qty', l.qty,
                'unit_price_paise', l.selling_paise,
                'line_total_paise', case when l.selling_paise is null then null else l.selling_paise * l.qty end,
                'added_price_paise', l.added_price_paise,
                'available_qty', greatest(l.avail, 0),
                'problems', to_jsonb(l.problems), 'blocking', l.blocking)
              order by l.created_at, l.item_id), '[]'::jsonb) from lines l),
      (select coalesce(jsonb_agg(jsonb_build_object(
                'seller_id', g.seller_id, 'line_count', g.line_count, 'subtotal_paise', g.subtotal,
                'delivery_fee_paise', v_delivery_fee, 'total_paise', g.subtotal + v_delivery_fee)
              order by g.seller_id), '[]'::jsonb)
         from (select l.seller_id, count(*)::int as line_count, sum(l.selling_paise * l.qty)::bigint as subtotal
                 from lines l where not l.blocking group by l.seller_id) g),
      (select coalesce(sum(l.selling_paise * l.qty), 0)::bigint from lines l where not l.blocking),
      (select count(*)::int from lines l where l.blocking),
      (select count(*)::int from lines)
    into v_lines, v_sellers, v_subtotal, v_blocking, v_count;
  else
    v_lines := '[]'::jsonb; v_sellers := '[]'::jsonb; v_subtotal := 0; v_blocking := 0; v_count := 0;
  end if;

  if v_count = 0 then
    v_problems := '["cart_empty"]'::jsonb;
  end if;

  return jsonb_build_object(
    'ok',                 (v_count > 0 and v_blocking = 0),
    'tax_mode',           'placeholder_no_gst',
    'currency',           'INR',
    'problems',           v_problems,
    'lines',              v_lines,
    'sellers',            v_sellers,
    'delivery_fee_paise', v_delivery_fee,
    'totals',             jsonb_build_object('subtotal_paise', v_subtotal,
                                             'delivery_fee_paise', v_delivery_fee,
                                             'total_paise', v_subtotal + v_delivery_fee)
  );
end $$;

-- =====================================================================================================================
-- Privileges: authenticated only (anon and service_role have no cart; guests are out of scope for M1).
-- Owner stays the migrating role (see header).
-- =====================================================================================================================
revoke all on function api.add_item(uuid, int)         from public, anon, service_role;
revoke all on function api.update_item_qty(uuid, int)  from public, anon, service_role;
revoke all on function api.remove_item(uuid)           from public, anon, service_role;
revoke all on function api.clear_cart()                from public, anon, service_role;
revoke all on function api.get_cart()                  from public, anon, service_role;
revoke all on function api.checkout_preview()          from public, anon, service_role;
grant execute on function api.add_item(uuid, int)         to authenticated;
grant execute on function api.update_item_qty(uuid, int)  to authenticated;
grant execute on function api.remove_item(uuid)           to authenticated;
grant execute on function api.clear_cart()                to authenticated;
grant execute on function api.get_cart()                  to authenticated;
grant execute on function api.checkout_preview()          to authenticated;
