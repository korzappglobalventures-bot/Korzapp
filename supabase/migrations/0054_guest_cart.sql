-- 0054_guest_cart.sql
-- Source: docs/DBSCHEMA.md section 10 (cart.guest_token_hash, merge_guest_cart, retention "guest carts after 7 days"),
-- docs/03-PRD.md 4.1 (browsing is open, buying needs phone OTP), docs/RULES.md; DBSCHEMA 29.1 C-54, C-55, C-57 (new).
-- Depends on 0012 (cart tables), 0030 (cart RPCs), 0003 (pg_cron).
--
-- Guest cart = a normal cart.cart row with user_id null and guest_token_hash = sha256 hex of a random token. The token
-- lives in an httpOnly cookie of the storefront; the raw token is only a parameter, never stored. Anon has no table
-- grants; every access goes through these SECURITY DEFINER functions (owner postgres, empty search_path, same exception
-- to rule 3.2 as 0030). EXECUTE: anon and authenticated, never service_role, never PUBLIC.
--
--   api.guest_add_item(token, sku, qty)         create the cart on first use; same checks as add_item
--   api.guest_update_item_qty(token, item, qty) | api.guest_remove_item(token, item)
--   api.guest_cart_count(token)                 number of units (header badge)
--   api.guest_cart_preview(token)               same shape as api.checkout_preview (live price, stock, problems)
--   api.merge_guest_cart(token)                 authenticated only; one transaction; idempotent
--   cart.purge_guest_carts()                    pg_cron hourly; not callable by any API role
--
-- checkout_preview is rewritten to call the shared internal cart.preview_for(cart_id): same output as 0030, one
-- implementation for the signed-in and the guest cart. Billing is never read from the cart (D10): place_order is unchanged.
--
-- Config (platform.config_value, scope global, approved_by not null; no approved row = built-in default, same as 0052):
--   cart.guest_retention_days      default 7    (DBSCHEMA 10; [TBD] owner confirms)
--   cart.guest_create_per_minute   default 120  (global cap on new guest carts per minute; [TBD] dev value)
--   cart.guest_max_lines           default 50   (lines per guest cart; [TBD] dev value)
-- Error codes (SQLSTATE P0001, message = stable code): forbidden, invalid_input, not_found, unavailable, qty_limit,
-- rate_limited, cart_full.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------------
-- Indexes for the rate-limit count and the purge (guest carts only)
-- ---------------------------------------------------------------------------------------------------------------------
create index cart_guest_created on cart.cart (created_at) where user_id is null;
create index cart_guest_updated on cart.cart (updated_at) where user_id is null;

-- ---------------------------------------------------------------------------------------------------------------------
-- Internal helpers (schema cart, not exposed; callable only from the definer functions below)
-- ---------------------------------------------------------------------------------------------------------------------
create function cart.config_int(p_key text, p_default int, p_min int, p_max int) returns int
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

create function cart.token_hash(p_token text) returns text
language plpgsql immutable security definer set search_path = '' as $$
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{32,128}$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  return encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
end $$;

-- The live-data revalidation of one cart (moved verbatim from api.checkout_preview in 0030, parameterised by cart id).
create function cart.preview_for(p_cart_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  -- PLACEHOLDER [TBD]: delivery fee in paise (see 0030).
  v_delivery_fee  constant bigint := 0;
  v_lines         jsonb;
  v_sellers       jsonb;
  v_subtotal      bigint;
  v_blocking      int;
  v_count         int;
  v_problems      jsonb := '[]'::jsonb;
begin
  if p_cart_id is not null then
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
           where ci.cart_id = p_cart_id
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

create or replace function api.checkout_preview() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_cart_id uuid;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select c.id into v_cart_id from cart.cart c where c.user_id = v_uid and c.status = 'active';
  return cart.preview_for(v_cart_id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- api.guest_add_item
-- ---------------------------------------------------------------------------------------------------------------------
create function api.guest_add_item(p_token text, p_sku_id uuid, p_qty int default 1) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hash      text := cart.token_hash(p_token);
  v_max_qty   constant int := 20;                    -- [TBD] max per line, same as cart_item_qty_check
  v_cart_id   uuid;
  v_status    text;
  v_item_id   uuid;
  v_qty       int;
  v_found     boolean;
  v_sku_active boolean;
  v_seller_id uuid;
  v_listing   uuid;
  v_seller_status text;
  v_price     bigint;
  v_lines     int;
  v_exists    boolean;
begin
  if p_sku_id is null or p_qty is null or p_qty < 1 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_qty > v_max_qty then
    raise exception 'qty_limit' using errcode = 'P0001';
  end if;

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

  select c.id, c.status into v_cart_id, v_status
    from cart.cart c where c.guest_token_hash = v_hash and c.user_id is null for update;
  if not found then
    -- global cap on new guest carts per minute (soft: no lock, same style as the search log guard, C-51)
    if (select count(*) from cart.cart c where c.user_id is null and c.created_at >= now() - interval '1 minute')
         >= cart.config_int('cart.guest_create_per_minute', 120, 1, 100000) then
      raise exception 'rate_limited' using errcode = 'P0001';
    end if;
    insert into cart.cart (id, guest_token_hash) values (gen_random_uuid(), v_hash)
    on conflict (guest_token_hash) do nothing;
    select c.id, c.status into v_cart_id, v_status
      from cart.cart c where c.guest_token_hash = v_hash and c.user_id is null for update;
  end if;
  if v_status <> 'active' then
    -- a merged (or otherwise closed) guest cart whose cookie survived: start over on the same row (it is empty)
    update cart.cart set status = 'active' where id = v_cart_id;
  end if;

  select count(*)::int, coalesce(bool_or(ci.sku_id = p_sku_id), false) into v_lines, v_exists
    from cart.cart_item ci where ci.cart_id = v_cart_id;
  if not v_exists and v_lines >= cart.config_int('cart.guest_max_lines', 50, 1, 1000) then
    raise exception 'cart_full' using errcode = 'P0001';
  end if;

  insert into cart.cart_item as ci (id, cart_id, sku_id, seller_id, qty, added_price_paise)
  values (gen_random_uuid(), v_cart_id, p_sku_id, v_seller_id, p_qty, v_price)
  on conflict (cart_id, sku_id, (md5(customisation::text)))
  do update set qty = least(v_max_qty, ci.qty + excluded.qty)
  returning ci.id, ci.qty into v_item_id, v_qty;

  update cart.cart set version = version + 1, updated_at = now() where id = v_cart_id;
  return jsonb_build_object('cart_id', v_cart_id, 'item_id', v_item_id, 'qty', v_qty);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- api.guest_update_item_qty / api.guest_remove_item / api.guest_cart_count / api.guest_cart_preview
-- ---------------------------------------------------------------------------------------------------------------------
create function api.guest_update_item_qty(p_token text, p_item_id uuid, p_qty int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hash    text := cart.token_hash(p_token);
  v_max_qty constant int := 20;                      -- [TBD] max per line
  v_cart_id uuid;
  v_qty     int;
begin
  if p_item_id is null or p_qty is null or p_qty < 1 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_qty > v_max_qty then
    raise exception 'qty_limit' using errcode = 'P0001';
  end if;
  select c.id into v_cart_id from cart.cart c
   where c.guest_token_hash = v_hash and c.user_id is null and c.status = 'active' for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  update cart.cart_item set qty = p_qty where id = p_item_id and cart_id = v_cart_id returning qty into v_qty;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  update cart.cart set version = version + 1, updated_at = now() where id = v_cart_id;
  return jsonb_build_object('cart_id', v_cart_id, 'item_id', p_item_id, 'qty', v_qty);
end $$;

create function api.guest_remove_item(p_token text, p_item_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_hash    text := cart.token_hash(p_token);
  v_cart_id uuid;
  v_n       int;
begin
  if p_item_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select c.id into v_cart_id from cart.cart c
   where c.guest_token_hash = v_hash and c.user_id is null and c.status = 'active' for update;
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

create function api.guest_cart_count(p_token text) returns int
language plpgsql stable security definer set search_path = '' as $$
declare v_hash text := cart.token_hash(p_token);
begin
  return coalesce((select sum(ci.qty)::int
                     from cart.cart c join cart.cart_item ci on ci.cart_id = c.id
                    where c.guest_token_hash = v_hash and c.user_id is null and c.status = 'active'), 0);
end $$;

create function api.guest_cart_preview(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_hash    text := cart.token_hash(p_token);
  v_cart_id uuid;
begin
  select c.id into v_cart_id from cart.cart c
   where c.guest_token_hash = v_hash and c.user_id is null and c.status = 'active';
  return cart.preview_for(v_cart_id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- api.merge_guest_cart: move the guest lines into the caller's active cart. One transaction (a function is one
-- statement). Lock order is always guest cart, then user cart. Per line, in guest order:
--   * not purchasable (inactive sku, no live listing, seller not approved, no price)   -> dropped / unavailable
--   * qty = existing + guest qty, capped at 20 [TBD] and (ready/one-of-a-kind SKUs) at available stock; a line the user
--     already had is never reduced -> capped (added < requested) with reason line_limit | stock
--   * no stock at all and no existing line                                             -> dropped / out_of_stock
-- Idempotent: the guest cart is emptied and marked 'merged' (kept until the purge); a second call, or a call with an
-- unknown token, returns the empty result with already_merged true/false and changes nothing.
-- Returns {cart_id, already_merged, merged:[{sku_id,title,added,qty}], capped:[{sku_id,title,requested,added,qty,reason}],
--          dropped:[{sku_id,title,qty,reason}]}
-- ---------------------------------------------------------------------------------------------------------------------
create function api.merge_guest_cart(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_hash      text;
  v_max_qty   constant int := 20;                    -- [TBD] max per line
  v_gcart     uuid;
  v_gstatus   text;
  v_ucart     uuid;
  r           record;
  v_existing  int;
  v_limit     int;
  v_want      int;
  v_final     int;
  v_reason    text;
  v_merged    jsonb := '[]'::jsonb;
  v_capped    jsonb := '[]'::jsonb;
  v_dropped   jsonb := '[]'::jsonb;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  v_hash := cart.token_hash(p_token);

  select c.id, c.status into v_gcart, v_gstatus
    from cart.cart c where c.guest_token_hash = v_hash and c.user_id is null for update;
  if not found or v_gstatus <> 'active' then
    return jsonb_build_object('cart_id', null, 'already_merged', found, 'merged', v_merged, 'capped', v_capped, 'dropped', v_dropped);
  end if;

  insert into cart.cart (id, user_id) values (gen_random_uuid(), v_uid)
  on conflict (user_id) where status = 'active' and user_id is not null do nothing;
  select c.id into v_ucart from cart.cart c where c.user_id = v_uid and c.status = 'active' for update;

  for r in
    select ci.id, ci.sku_id, ci.seller_id, ci.qty, ci.customisation, ci.added_price_paise,
           p.title, s.stock_type,
           coalesce(st.avail, 0) as avail,
           coalesce(s.id is not null and s.active and l.id is not null and p.seller_id = ci.seller_id
                    and sel.status = 'approved' and pr.selling_paise is not null, false) as purchasable
      from cart.cart_item ci
      left join catalog.sku s      on s.id = ci.sku_id
      left join catalog.product p  on p.id = s.product_id
      left join catalog.listing l  on l.product_id = p.id and l.status = 'live'
      left join parties.seller sel on sel.id = ci.seller_id
      left join pricing.price pr   on pr.sku_id = ci.sku_id and pr.valid @> now()
      left join lateral (select sum(k.on_hand - k.reserved)::int as avail
                           from inventory.stock k where k.sku_id = ci.sku_id) st on true
     where ci.cart_id = v_gcart
     order by ci.created_at, ci.id
  loop
    if not r.purchasable then
      v_dropped := v_dropped || jsonb_build_object('sku_id', r.sku_id, 'title', r.title, 'qty', r.qty, 'reason', 'unavailable');
      continue;
    end if;

    select u.qty into v_existing from cart.cart_item u
     where u.cart_id = v_ucart and u.sku_id = r.sku_id and md5(u.customisation::text) = md5(r.customisation::text);

    v_limit := v_max_qty;
    v_reason := 'line_limit';
    if r.stock_type <> 'made_to_order' and r.avail < v_limit then
      v_limit := greatest(r.avail, 0);
      v_reason := 'stock';
    end if;
    v_want  := coalesce(v_existing, 0) + r.qty;
    -- never shrink a line the user already had
    v_final := greatest(coalesce(v_existing, 0), least(v_want, v_limit));

    if v_final < 1 then
      v_dropped := v_dropped || jsonb_build_object('sku_id', r.sku_id, 'title', r.title, 'qty', r.qty, 'reason', 'out_of_stock');
      continue;
    end if;

    if v_existing is null then
      insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
      values (gen_random_uuid(), v_ucart, r.sku_id, r.seller_id, v_final, r.customisation, r.added_price_paise);
    elsif v_final <> v_existing then
      update cart.cart_item set qty = v_final
       where cart_id = v_ucart and sku_id = r.sku_id and md5(customisation::text) = md5(r.customisation::text);
    end if;

    if v_final < v_want then
      v_capped := v_capped || jsonb_build_object('sku_id', r.sku_id, 'title', r.title, 'requested', r.qty,
                    'added', v_final - coalesce(v_existing, 0), 'qty', v_final, 'reason', v_reason);
    else
      v_merged := v_merged || jsonb_build_object('sku_id', r.sku_id, 'title', r.title,
                    'added', v_final - coalesce(v_existing, 0), 'qty', v_final);
    end if;
  end loop;

  delete from cart.cart_item where cart_id = v_gcart;
  update cart.cart set status = 'merged', version = version + 1, updated_at = now() where id = v_gcart;
  update cart.cart set version = version + 1, updated_at = now() where id = v_ucart;

  return jsonb_build_object('cart_id', v_ucart, 'already_merged', false, 'merged', v_merged, 'capped', v_capped, 'dropped', v_dropped);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Retention: guest carts (user_id null) untouched for cart.guest_retention_days are deleted; items cascade.
-- Merged guest carts are covered by the same rule. No personal data is stored on a guest cart (id, hash, lines).
-- ---------------------------------------------------------------------------------------------------------------------
create function cart.purge_guest_carts() returns int
language plpgsql volatile security definer set search_path = '' as $$
declare v_n int;
begin
  delete from cart.cart c
   where c.user_id is null
     and c.updated_at < now() - make_interval(days => cart.config_int('cart.guest_retention_days', 7, 1, 365));
  get diagnostics v_n = row_count;
  return v_n;
end $$;

select cron.schedule('purge-guest-carts', '17 * * * *', $$select cart.purge_guest_carts()$$);

-- ---------------------------------------------------------------------------------------------------------------------
-- Privileges and ownership
-- ---------------------------------------------------------------------------------------------------------------------
alter function cart.config_int(text, int, int, int)  owner to postgres;
alter function cart.token_hash(text)                 owner to postgres;
alter function cart.preview_for(uuid)                owner to postgres;
alter function cart.purge_guest_carts()              owner to postgres;
revoke all on function cart.config_int(text, int, int, int) from public, anon, authenticated, service_role;
revoke all on function cart.token_hash(text)                from public, anon, authenticated, service_role;
revoke all on function cart.preview_for(uuid)               from public, anon, authenticated, service_role;
revoke all on function cart.purge_guest_carts()             from public, anon, authenticated, service_role;

revoke all on function api.guest_add_item(text, uuid, int)         from public, anon, authenticated, service_role;
revoke all on function api.guest_update_item_qty(text, uuid, int)  from public, anon, authenticated, service_role;
revoke all on function api.guest_remove_item(text, uuid)           from public, anon, authenticated, service_role;
revoke all on function api.guest_cart_count(text)                  from public, anon, authenticated, service_role;
revoke all on function api.guest_cart_preview(text)                from public, anon, authenticated, service_role;
revoke all on function api.merge_guest_cart(text)                  from public, anon, authenticated, service_role;
grant execute on function api.guest_add_item(text, uuid, int)         to anon, authenticated;
grant execute on function api.guest_update_item_qty(text, uuid, int)  to anon, authenticated;
grant execute on function api.guest_remove_item(text, uuid)           to anon, authenticated;
grant execute on function api.guest_cart_count(text)                  to anon, authenticated;
grant execute on function api.guest_cart_preview(text)                to anon, authenticated;
grant execute on function api.merge_guest_cart(text)                  to authenticated;
-- create or replace kept the grants of api.checkout_preview (authenticated only); re-state them for clarity
revoke all on function api.checkout_preview() from public, anon, service_role;
grant execute on function api.checkout_preview() to authenticated;
