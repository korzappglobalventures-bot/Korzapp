-- 0161_coupons_pricing_redemption: the pricing rule and the redemption of a coupon (coupons slice 2, part 1 of 2; part 2 is 0162, the books and refunds).
-- docs/DBSCHEMA.md C-161. Depends on 0160 (pricing.coupon model), 0008 (pricing.coupon_redemption), 0012 (cart.cart.coupon_code), 0054 (guest cart),
-- 0083 (cart.preview_for), 0119 (feature flags), 0130 (api.place_order).
-- MUST be applied together with 0162: this file lets a discounted order exist, and only 0162 makes its books, refunds and earnings right.
--
-- The rule, written once (05 section 24):
--   * the customer's code lives on cart.cart.coupon_code (the column was unused). api.place_order keeps its signature and reads the cart's code.
--   * pricing.coupon_quote(user, code, lines, at) is the ONE rule. It is stable and takes no lock. cart.preview_for (cart, checkout, guest cart)
--     and api.place_order call it with the same lines in the same order, so the preview and the order show the same paise.
--   * allocation is largest remainder (pricing.allocate_discount): exact paise, ties to the lower line, no line gets more than its value.
--   * one coupon per order. An explicit code wins; with no code the best auto-apply coupon is used (highest discount, then lowest code).
--   * a percent coupon is floored and capped by max_discount_paise; a flat coupon never exceeds the eligible items. The discount is all or nothing
--     against the budget (used + discount <= budget).
--   * the delivery fee is not discounted, and the free-delivery threshold still uses the gross shop subtotal.
--   * funding: seller part = floor(discount * seller_share_bps / 10000) per line, platform part = the rest.
-- Order snapshot: unit_price_paise stays the gross unit price. line_total_paise and taxable_value_paise become the net amount paid.
--   discount_alloc_paise = discount_seller_paise + discount_platform_paise. commission_base_paise (generated) = net + the platform-funded part:
--   commission is on the net price for a seller-funded discount and on the gross price for a platform-funded one (C-161).
-- Redemption: place_order locks the coupon row, re-quotes, then does one guarded UPDATE (used_paise + d <= budget_paise) and inserts a 'held' redemption.
--   An AFTER UPDATE OF status trigger on oms."order" moves held -> applied at 'confirmed' and gives the budget back (released) at cancelled,
--   payment_failed, payment_expired and cancelled_late_capture. No cancel, expiry or capture function is replaced.
-- Lock order: cart row, then coupon row, then the order insert. The release trigger takes the order row, then the coupon row. No cycle.
-- Reason codes: 'invalid' is deliberately generic (unknown, expired, paused, not yet started, budget used up) so a code cannot be probed.
--   The specific ones (not_for_items, min_order, used_up, first_order, coupons_off) only appear for a coupon that exists and is live.

-- ===== schema =====
alter table cart.cart add constraint cart_coupon_code_format check (coupon_code is null or coupon_code ~ '^[A-Z0-9]{4,20}$') not valid;

alter table oms.order_item
  add column if not exists discount_seller_paise   bigint not null default 0 check (discount_seller_paise >= 0),
  add column if not exists discount_platform_paise bigint not null default 0 check (discount_platform_paise >= 0),
  add column if not exists coupon_id               uuid,
  add column if not exists coupon_code             text;
alter table oms.order_item add constraint order_item_discount_split check (discount_alloc_paise = discount_seller_paise + discount_platform_paise);
alter table oms.order_item add constraint order_item_discount_within_gross check (discount_alloc_paise <= unit_price_paise * qty);
alter table oms.order_item add column if not exists commission_base_paise bigint generated always as (line_total_paise + discount_platform_paise) stored;

alter table oms."order"
  add column if not exists coupon_id   uuid,
  add column if not exists coupon_code text;

insert into platform.feature_flag (key, description, kind, enabled, rollout_pct, updated_by, version) values
  ('coupons.disabled', 'Stops every coupon: no code or automatic discount applies. Orders already placed keep the discount they were given.', 'kill_switch', false, 100,
   '00000000-0000-0000-0000-000000000000', 0)
on conflict (key) do nothing;

-- ===== largest-remainder allocation =====
create function pricing.allocate_discount(p_weights bigint[], p_total bigint) returns bigint[]
language plpgsql immutable set search_path = '' as $$
declare
  v_n    int := coalesce(cardinality(p_weights), 0);
  v_sum  numeric;
  v_tot  bigint;
  v_rem  bigint;
  v_out  bigint[];
begin
  if v_n = 0 then return '{}'::bigint[]; end if;
  select coalesce(sum(w), 0) into v_sum from unnest(p_weights) w;
  if v_sum <= 0 or p_total is null or p_total <= 0 then
    return array_fill(0::bigint, array[v_n]);
  end if;
  v_tot := least(p_total, v_sum::bigint);
  select v_tot - sum(floor(v_tot::numeric * w / v_sum)::bigint) into v_rem from unnest(p_weights) w;
  with t as (
    select u.i, v_tot::numeric * u.w / v_sum as x from unnest(p_weights) with ordinality as u(w, i)
  ), b as (
    select t.i, floor(t.x)::bigint as fl, t.x - floor(t.x) as fr from t
  ), r as (
    select b.i, row_number() over (order by b.fr desc, b.i) as rn from b where b.fr > 0
  )
  select array_agg(b.fl + case when r.rn <= v_rem then 1 else 0 end order by b.i) into v_out
    from b left join r on r.i = b.i;
  return v_out;
end $$;

-- ===== one coupon against the lines: {ok, reason | discount, lines:[{k, seller_id, d, ds, dp}]} =====
create function pricing.coupon_eval(p_user uuid, c pricing.coupon, p_lines jsonb, p_at timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_w      bigint[];
  v_base   bigint;
  v_d      bigint;
  v_lim    int;
  v_cnt    int;
  v_alloc  bigint[];
  v_out    jsonb;
begin
  if c.status <> 'active' or not (c.valid @> p_at) then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  if c.budget_paise is not null and c.used_paise >= c.budget_paise then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;

  -- scope: seller AND categories (with their children) AND products
  select array_agg(case when s.ok then s.amt else 0 end order by s.n) into v_w
    from (
      select t.n, (t.l ->> 'amount')::bigint as amt,
             ((c.seller_id is null or (t.l ->> 'seller_id')::uuid = c.seller_id)
              and (cardinality(c.category_ids) = 0
                   or (t.l ->> 'category_id')::uuid in (select catalog.category_subtree(x) from unnest(c.category_ids) x))
              and (cardinality(c.product_ids) = 0 or (t.l ->> 'product_id')::uuid = any (c.product_ids))) as ok
        from jsonb_array_elements(p_lines) with ordinality as t(l, n)
    ) s;
  v_base := coalesce((select sum(w) from unnest(v_w) w), 0);
  if v_base <= 0 then return jsonb_build_object('ok', false, 'reason', 'not_for_items'); end if;
  if v_base < c.min_order_paise then
    return jsonb_build_object('ok', false, 'reason', 'min_order', 'min_order_paise', c.min_order_paise);
  end if;

  if c.first_order_only and exists (select 1 from oms."order" o where o.customer_id = p_user and o.status in ('confirmed', 'closed')) then
    return jsonb_build_object('ok', false, 'reason', 'first_order');
  end if;
  v_lim := case when c.first_order_only then least(coalesce(c.per_user_limit, 1), 1) else coalesce(c.per_user_limit, 1) end;
  select count(*)::int into v_cnt from pricing.coupon_redemption r where r.coupon_id = c.id and r.user_id = p_user and r.status in ('held', 'applied');
  if v_cnt >= v_lim then return jsonb_build_object('ok', false, 'reason', 'used_up'); end if;

  if c.kind = 'percent' then
    v_d := (v_base * c.value_bps) / 10000;
    if c.max_discount_paise is not null then v_d := least(v_d, c.max_discount_paise); end if;
  else
    v_d := c.value_paise;
  end if;
  v_d := least(v_d, v_base);
  if v_d <= 0 then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  if c.budget_paise is not null and c.used_paise + v_d > c.budget_paise then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;

  v_alloc := pricing.allocate_discount(v_w, v_d);
  select jsonb_agg(jsonb_build_object('k', t.l ->> 'k', 'seller_id', t.l ->> 'seller_id', 'd', a.d,
                                      'ds', (a.d * coalesce(c.seller_share_bps, 0)) / 10000,
                                      'dp', a.d - (a.d * coalesce(c.seller_share_bps, 0)) / 10000) order by t.n)
    into v_out
    from jsonb_array_elements(p_lines) with ordinality as t(l, n)
    join unnest(v_alloc) with ordinality as a(d, n) on a.n = t.n;
  return jsonb_build_object('ok', true, 'coupon_id', c.id, 'code', c.code, 'discount_paise', v_d, 'min_order_paise', c.min_order_paise, 'lines', v_out);
end $$;

-- ===== the one rule =====
create function pricing.coupon_quote(p_user uuid, p_code text, p_lines jsonb, p_at timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_code  text := nullif(upper(btrim(coalesce(p_code, ''))), '');
  c       pricing.coupon;
  e       jsonb;
  best    jsonb;
  v_bestc text;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 or p_user is null then
    return jsonb_build_object('applied', false, 'code', v_code, 'auto', false, 'reason', case when v_code is not null and p_user is null then 'sign_in' end);
  end if;
  if platform.flag_on('coupons.disabled') then
    return jsonb_build_object('applied', false, 'code', v_code, 'auto', false, 'reason', case when v_code is not null then 'coupons_off' end);
  end if;

  if v_code is not null then
    select * into c from pricing.coupon x where x.code = v_code;
    if not found then
      return jsonb_build_object('applied', false, 'code', v_code, 'auto', false, 'reason', 'invalid');
    end if;
    e := pricing.coupon_eval(p_user, c, p_lines, p_at);
    if (e ->> 'ok')::boolean then
      return e || jsonb_build_object('applied', true, 'auto', false);
    end if;
    return jsonb_build_object('applied', false, 'code', v_code, 'auto', false, 'reason', e ->> 'reason', 'min_order_paise', e -> 'min_order_paise');
  end if;

  -- no code: the best automatic coupon (at most 50 candidates, never more work than that per cart)
  for c in
    select x.* from pricing.coupon x
     where x.auto_apply and x.status = 'active' and x.valid @> p_at and (x.budget_paise is null or x.used_paise < x.budget_paise)
     order by x.id limit 50
  loop
    e := pricing.coupon_eval(p_user, c, p_lines, p_at);
    if (e ->> 'ok')::boolean
       and (best is null or (e ->> 'discount_paise')::bigint > (best ->> 'discount_paise')::bigint
            or ((e ->> 'discount_paise')::bigint = (best ->> 'discount_paise')::bigint and c.code < v_bestc)) then
      best := e; v_bestc := c.code;
    end if;
  end loop;
  if best is null then
    return jsonb_build_object('applied', false, 'code', null, 'auto', false, 'reason', null);
  end if;
  return best || jsonb_build_object('applied', true, 'auto', true);
end $$;

revoke all on function pricing.allocate_discount(bigint[], bigint) from public, anon, authenticated, service_role;
revoke all on function pricing.coupon_eval(uuid, pricing.coupon, jsonb, timestamptz) from public, anon, authenticated, service_role;
revoke all on function pricing.coupon_quote(uuid, text, jsonb, timestamptz) from public, anon, authenticated, service_role;

-- ===== redemption lifecycle follows the order status =====
create function pricing.coupon_order_status_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'confirmed' then
    update pricing.coupon_redemption set status = 'applied' where order_id = new.id and status = 'held';
  elsif new.status in ('cancelled', 'payment_failed', 'payment_expired', 'cancelled_late_capture') then
    with rel as (
      update pricing.coupon_redemption set status = 'released' where order_id = new.id and status in ('held', 'applied')
      returning coupon_id, discount_paise
    ), s as (select coupon_id, sum(discount_paise) as d from rel group by coupon_id)
    update pricing.coupon c set used_paise = greatest(c.used_paise - s.d, 0) from s where c.id = s.coupon_id;
  end if;
  return null;
end $$;
revoke all on function pricing.coupon_order_status_changed() from public, anon, authenticated, service_role;
create trigger order_coupon_redemption after update of status on oms."order"
  for each row when (old.status is distinct from new.status) execute function pricing.coupon_order_status_changed();

-- ===== customer RPCs =====
create function api.apply_coupon(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := (select auth.uid());
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_cart uuid;
  v_prev jsonb;
  v_c    jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if v_code !~ '^[A-Z0-9]{4,20}$' then raise exception 'coupon_invalid' using errcode = 'P0001'; end if;
  select c.id into v_cart from cart.cart c where c.user_id = v_uid and c.status = 'active' for update;
  if not found or not exists (select 1 from cart.cart_item ci where ci.cart_id = v_cart) then
    raise exception 'cart_empty' using errcode = 'P0001';
  end if;
  update cart.cart set coupon_code = v_code, version = version + 1, updated_at = now() where id = v_cart;
  v_prev := cart.preview_for(v_cart);
  v_c := v_prev -> 'coupon';
  if not coalesce((v_c ->> 'applied')::boolean, false) then
    -- the update above rolls back with the exception: a code that does not apply is never kept on the cart
    raise exception '%', case v_c ->> 'reason'
        when 'min_order' then 'coupon_min_order' when 'used_up' then 'coupon_used_up' when 'first_order' then 'coupon_first_order'
        when 'not_for_items' then 'coupon_not_for_items' when 'coupons_off' then 'coupons_off' else 'coupon_invalid' end
      using errcode = 'P0001', detail = coalesce(v_c ->> 'min_order_paise', '');
  end if;
  return jsonb_build_object('applied', true, 'code', v_c ->> 'code', 'discount_paise', (v_c ->> 'discount_paise')::bigint);
end $$;

create function api.remove_coupon() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := (select auth.uid());
  v_cart uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select c.id into v_cart from cart.cart c where c.user_id = v_uid and c.status = 'active' for update;
  if found then
    update cart.cart set coupon_code = null, version = version + 1, updated_at = now() where id = v_cart and coupon_code is not null;
  end if;
  return jsonb_build_object('removed', true);
end $$;

-- a guest keeps a code on the guest cart; it is NOT checked here (an anonymous caller must not be able to probe codes). It is checked after sign-in.
create function api.guest_set_coupon(p_token text, p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hash text := cart.token_hash(p_token);
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_cart uuid;
begin
  if v_code !~ '^[A-Z0-9]{4,20}$' then raise exception 'coupon_invalid' using errcode = 'P0001'; end if;
  select c.id into v_cart from cart.cart c where c.guest_token_hash = v_hash and c.user_id is null and c.status = 'active' for update;
  if not found or not exists (select 1 from cart.cart_item ci where ci.cart_id = v_cart) then
    raise exception 'cart_empty' using errcode = 'P0001';
  end if;
  update cart.cart set coupon_code = v_code, version = version + 1, updated_at = now() where id = v_cart;
  return jsonb_build_object('saved', true, 'code', v_code);
end $$;

create function api.guest_remove_coupon(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hash text := cart.token_hash(p_token);
begin
  update cart.cart set coupon_code = null, version = version + 1, updated_at = now()
   where guest_token_hash = v_hash and user_id is null and status = 'active' and coupon_code is not null;
  return jsonb_build_object('removed', true);
end $$;

revoke all on function api.apply_coupon(text), api.remove_coupon(), api.guest_set_coupon(text, text), api.guest_remove_coupon(text)
  from public, anon, authenticated, service_role;
grant execute on function api.apply_coupon(text), api.remove_coupon() to authenticated;
grant execute on function api.guest_set_coupon(text, text), api.guest_remove_coupon(text) to anon, authenticated;

-- ===== cart.preview_for (0083 text + coupon) =====
create or replace function cart.preview_for(p_cart_id uuid) returns jsonb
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
  v_qlines        jsonb := '[]'::jsonb;   -- 0161: the lines the coupon rule sees, in the order place_order uses
  v_quote         jsonb;
  v_cuser         uuid;
  v_ccode         text;
  v_disc          bigint := 0;
begin
  if p_cart_id is not null then
    with flagged as (
      select b.*,
             array_remove(array[
               case when b.is_unavailable then 'unavailable' end,
               case when not b.is_unavailable and b.stock_type <> 'made_to_order' and b.avail < b.qty
                    then 'out_of_stock' end,
               case when not b.is_unavailable and b.cust_bad then 'customisation_invalid' end,
               case when not b.is_unavailable and not b.cust_bad and b.selling_paise <> b.added_price_paise then 'price_changed' end
             ], null) as problems
        from (
          select ci.id as item_id, ci.sku_id, ci.seller_id, ci.qty, ci.added_price_paise, ci.created_at,
                 p.id as product_id, p.category_id, p.title, s.stock_type, ci.customisation,
                 pr.selling_paise + coalesce((cc.chk ->> 'delta_paise')::bigint, 0) as selling_paise,
                 coalesce(cc.chk -> 'snapshot', '{}'::jsonb) as cust_view,
                 not coalesce((cc.chk ->> 'ok')::boolean, true) as cust_bad,
                 coalesce(st.avail, 0) as avail,
                 not coalesce(s.id is not null and s.active and l.id is not null and p.seller_id = ci.seller_id
                              and sel.status = 'approved' and pr.selling_paise is not null, false) as is_unavailable
            from cart.cart_item ci
            left join catalog.sku s      on s.id = ci.sku_id
            left join catalog.product p  on p.id = s.product_id
            left join catalog.listing l  on l.product_id = p.id and l.status = 'live'
            left join parties.seller sel on sel.id = ci.seller_id
            left join pricing.price pr   on pr.sku_id = ci.sku_id and pr.valid @> now()
            left join lateral (select catalog.customisation_check(p.id, ci.customisation) as chk) cc on true
            left join lateral (select sum(k.on_hand - k.reserved)::int as avail
                                 from inventory.stock k where k.sku_id = ci.sku_id) st on true
           where ci.cart_id = p_cart_id
        ) b
    ),
    lines as (
      select f.*, (f.problems && array['unavailable','out_of_stock','customisation_invalid']) as blocking from flagged f
    )
    select
      (select coalesce(jsonb_agg(jsonb_build_object(
                'item_id', l.item_id, 'sku_id', l.sku_id, 'seller_id', l.seller_id, 'title', l.title, 'qty', l.qty,
                'unit_price_paise', l.selling_paise, 'customisation', l.cust_view,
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
      (select count(*)::int from lines),
      (select coalesce(jsonb_agg(jsonb_build_object('k', l.item_id, 'seller_id', l.seller_id, 'product_id', l.product_id,
                'category_id', l.category_id, 'amount', l.selling_paise * l.qty) order by l.created_at, l.item_id), '[]'::jsonb)
         from lines l where not l.blocking)
    into v_lines, v_sellers, v_subtotal, v_blocking, v_count, v_qlines;
  else
    v_lines := '[]'::jsonb; v_sellers := '[]'::jsonb; v_subtotal := 0; v_blocking := 0; v_count := 0;
  end if;

  if v_count = 0 then
    v_problems := '["cart_empty"]'::jsonb;
  end if;

  -- 0161: the coupon rule (pricing.coupon_quote), the same call place_order makes. A guest cart only remembers the code.
  if p_cart_id is not null then
    select c.user_id, c.coupon_code into v_cuser, v_ccode from cart.cart c where c.id = p_cart_id;
  end if;
  v_quote := pricing.coupon_quote(v_cuser, v_ccode, v_qlines, now());
  if coalesce((v_quote ->> 'applied')::boolean, false) then
    v_disc := (v_quote ->> 'discount_paise')::bigint;
  end if;
  select coalesce(jsonb_agg(t.l || jsonb_build_object('discount_paise', coalesce((q.v ->> 'd')::bigint, 0)) order by t.o), '[]'::jsonb)
    into v_lines
    from jsonb_array_elements(v_lines) with ordinality as t(l, o)
    left join jsonb_array_elements(coalesce(v_quote -> 'lines', '[]'::jsonb)) as q(v) on q.v ->> 'k' = t.l ->> 'item_id';
  select coalesce(jsonb_agg(t.s || jsonb_build_object(
           'discount_paise', x.d, 'total_paise', (t.s ->> 'total_paise')::bigint - x.d) order by t.o), '[]'::jsonb)
    into v_sellers
    from jsonb_array_elements(v_sellers) with ordinality as t(s, o)
    cross join lateral (select coalesce(sum((q.v ->> 'd')::bigint), 0)::bigint as d
                          from jsonb_array_elements(coalesce(v_quote -> 'lines', '[]'::jsonb)) as q(v)
                         where q.v ->> 'seller_id' = t.s ->> 'seller_id') x;

  return jsonb_build_object(
    'ok',                 (v_count > 0 and v_blocking = 0),
    'tax_mode',           'placeholder_no_gst',
    'currency',           'INR',
    'problems',           v_problems,
    'lines',              v_lines,
    'sellers',            v_sellers,
    'delivery_fee_paise', v_delivery_fee,
    'coupon',             jsonb_build_object('code', coalesce(v_quote ->> 'code', v_ccode), 'applied', coalesce((v_quote ->> 'applied')::boolean, false),
                                             'auto', coalesce((v_quote ->> 'auto')::boolean, false), 'reason', v_quote ->> 'reason',
                                             'discount_paise', v_disc, 'min_order_paise', v_quote -> 'min_order_paise'),
    'totals',             jsonb_build_object('subtotal_paise', v_subtotal,
                                             'discount_paise', v_disc,
                                             'delivery_fee_paise', v_delivery_fee,
                                             'total_paise', v_subtotal - v_disc + v_delivery_fee)
  );
end $$;

-- ===== api.merge_guest_cart (0054 text + the saved code) =====
create or replace function api.merge_guest_cart(p_token text) returns jsonb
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
  -- 0161: the guest's saved code comes along (the user's own code, if any, wins); it is checked at the next preview
  update cart.cart set version = version + 1, updated_at = now(),
         coupon_code = coalesce(coupon_code, (select g.coupon_code from cart.cart g where g.id = v_gcart)) where id = v_ucart;

  return jsonb_build_object('cart_id', v_ucart, 'already_merged', false, 'merged', v_merged, 'capped', v_capped, 'dropped', v_dropped);
end $$;

-- ===== api.place_order (0130 text + coupon) =====
create or replace function api.place_order(
  p_idempotency_key      text,
  p_payment_method       text   default 'cod',
  p_address_id           uuid   default null,
  p_expected_total_paise bigint default null,
  p_delivery             jsonb  default null     -- 0109: per-seller delivery choice, see the header
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid           uuid := (select auth.uid());
  v_now           timestamptz := now();
  v_scope         text;
  v_hash          bytea;
  v_rows          int;
  v_old_hash      bytea;
  v_old_status    text;
  v_old_body      jsonb;

  v_hold_minutes  int := 15;                 -- PRD 5.2 / DBSCHEMA 25.6 default when reservation.hold_minutes is absent
  v_hold_cfg_id   bigint;
  v_ret_days      int;
  v_ret_cfg_id    bigint;
  v_cod_max       bigint;
  v_cod_max_id    bigint;
  v_cfg_ids       jsonb := '[]'::jsonb;

  v_cart_id       uuid;
  v_cart_ver      int;
  v_addr          record;
  v_addr_id       uuid;
  v_state         text;

  r               record;
  v_n             int := 0;
  v_line          jsonb;
  v_lines         jsonb := '[]'::jsonb;
  v_modes         text[];
  v_mode          text;
  v_rate_id       bigint;
  v_rate_bps      int;
  v_rate_ids      jsonb := '[]'::jsonb;
  v_returnable    boolean;
  v_customised    boolean;
  v_cust          jsonb;
  v_delta         bigint;
  v_tax_id        text;

  v_items_total   bigint;
  v_grand         bigint;
  v_order_id      uuid := gen_random_uuid();
  v_order_no      text;
  v_try           int := 0;
  v_placed_key    text;

  v_ship          record;
  v_ship_id       uuid;
  v_ship_ids      jsonb := '{}'::jsonb;
  v_ship_out      jsonb := '[]'::jsonb;
  v_item_id       uuid;
  v_l             record;
  v_s             record;
  v_loc           uuid;
  v_reserve       jsonb := '[]'::jsonb;
  v_seller_ids    jsonb;
  v_response      jsonb;
  v_prepaid       boolean;
  v_fees          jsonb := '{}'::jsonb;      -- seller id -> delivery fee (paise), 0118
  v_fee_total     bigint := 0;
  v_sfee          bigint;

  v_choice        jsonb := '{}'::jsonb;      -- 0109: the validated p_delivery
  v_cart_sellers  uuid[];
  v_plan          jsonb := '{}'::jsonb;      -- seller id -> { mode, slot, slot_label }
  v_offer         jsonb;
  v_pick          jsonb;
  v_sel           jsonb;
  v_slot          jsonb;
  v_ck            text;
  v_cv            jsonb;
  v_now_ts        timestamptz := now();
  v_cart_code     text;                      -- 0161: coupon
  v_quote         jsonb;
  v_disc          bigint := 0;
  v_coupon_id     uuid;
  v_coupon_code   text;
begin
  -- ---------- caller, input ----------
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_idempotency_key is null or length(p_idempotency_key) not between 1 and 128 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'idempotency key must be 1-128 characters';
  end if;
  if p_payment_method is null or p_payment_method not in ('cod', 'prepaid') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'payment_method must be cod or prepaid';
  end if;
  v_prepaid := (p_payment_method = 'prepaid');   -- 0041: prepaid is built (mock provider); the COD path below is unchanged

  -- ---------- 0109: shape of the delivery choice (strict; checked before anything is claimed or locked) ----------
  if p_delivery is not null then
    if jsonb_typeof(p_delivery) <> 'object' or length(p_delivery::text) > 2048 then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'delivery must be an object of at most 2048 characters';
    end if;
    for v_ck, v_cv in select * from jsonb_each(p_delivery) loop
      if v_ck !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or jsonb_typeof(v_cv) <> 'object' or v_cv = '{}'::jsonb
         or exists (select 1 from jsonb_object_keys(v_cv) k where k not in ('mode', 'slot')) then
        raise exception 'invalid_input' using errcode = 'P0001', detail = 'delivery entries are keyed by seller id and hold mode and/or slot';
      end if;
      if v_cv -> 'mode' is not null
         and (jsonb_typeof(v_cv -> 'mode') <> 'string' or (v_cv ->> 'mode') not in ('SELF', 'HYPERLOCAL', 'PICKUP', 'COURIER')) then
        raise exception 'invalid_input' using errcode = 'P0001', detail = 'unknown delivery mode';
      end if;
      if v_cv -> 'slot' is not null
         and (jsonb_typeof(v_cv -> 'slot') <> 'object'
              or exists (select 1 from jsonb_object_keys(v_cv -> 'slot') k where k not in ('day', 'index'))
              or jsonb_typeof(v_cv -> 'slot' -> 'day') is distinct from 'string'
              or jsonb_typeof(v_cv -> 'slot' -> 'index') is distinct from 'number'
              or (v_cv -> 'slot' ->> 'index') !~ '^[1-6]$') then
        raise exception 'invalid_input' using errcode = 'P0001', detail = 'slot is {day, index}';
      end if;
    end loop;
    v_choice := p_delivery;
  end if;

  -- ---------- idempotency: claim -> replay or conflict -> work -> store response (DBSCHEMA 4.1) ----------
  v_scope := 'place_order:' || v_uid::text;
  -- 0109: the delivery choice is part of the request; without one the hash is the old one (a replayed key keeps working)
  v_hash  := sha256(convert_to(
               (jsonb_build_object('payment_method', p_payment_method, 'address_id', p_address_id,
                                   'expected_total_paise', p_expected_total_paise)
                || case when p_delivery is null then '{}'::jsonb else jsonb_build_object('delivery', p_delivery) end)::text, 'UTF8'));
  insert into platform.idempotency_key (scope, key, request_hash, locked_until)
  values (v_scope, p_idempotency_key, v_hash, v_now + interval '60 seconds')
  on conflict (scope, key) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    select k.request_hash, k.status, k.response_body into v_old_hash, v_old_status, v_old_body
      from platform.idempotency_key k where k.scope = v_scope and k.key = p_idempotency_key;
    if v_old_hash is distinct from v_hash then
      raise exception 'idempotency_conflict' using errcode = 'P0001';
    end if;
    if v_old_status = 'completed' and v_old_body is not null then
      return v_old_body || jsonb_build_object('replayed', true);
    end if;
    raise exception 'request_in_progress' using errcode = 'P0001';
  end if;

  -- ---------- kill switch and config (read only rows that are approved and in force) ----------
  -- 0120: staff switches (platform.flag_on: a missing row or a read error means "not applied")
  if platform.flag_on('checkout.disabled') then
    raise exception 'checkout_disabled' using errcode = 'P0001';
  end if;
  if not v_prepaid and platform.flag_on('cod.disabled') then
    raise exception 'cod_not_available' using errcode = 'P0001';
  end if;

  select (c.value #>> '{}')::int, c.id into v_hold_minutes, v_hold_cfg_id
    from platform.config_value c
   where c.key = 'reservation.hold_minutes' and c.scope = 'global' and c.approved_by is not null and c.valid @> v_now
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,4}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_hold_cfg_id is null or v_hold_minutes <= 0 then
    v_hold_minutes := 15;                                  -- PRD 5.2 default
  else
    v_cfg_ids := v_cfg_ids || to_jsonb(v_hold_cfg_id);
  end if;

  select (c.value #>> '{}')::int, c.id into v_ret_days, v_ret_cfg_id
    from platform.config_value c
   where c.key = 'returns.window_days.default' and c.scope = 'global' and c.approved_by is not null and c.valid @> v_now
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,4}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_ret_cfg_id is not null then v_cfg_ids := v_cfg_ids || to_jsonb(v_ret_cfg_id); end if;   -- value stays null while [TBD]

  select (c.value #>> '{}')::bigint, c.id into v_cod_max, v_cod_max_id
    from platform.config_value c
   where c.key = 'cod.max_order_paise' and c.scope = 'global' and c.approved_by is not null and c.valid @> v_now
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,15}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_cod_max_id is not null then v_cfg_ids := v_cfg_ids || to_jsonb(v_cod_max_id); end if;

  -- ---------- cart (lock order: cart row first, then stock rows ascending inside inventory.reserve) ----------
  select c.id, c.version, c.coupon_code into v_cart_id, v_cart_ver, v_cart_code
    from cart.cart c where c.user_id = v_uid and c.status = 'active' for update;
  if not found or not exists (select 1 from cart.cart_item ci where ci.cart_id = v_cart_id) then
    raise exception 'cart_empty' using errcode = 'P0001';
  end if;
  v_placed_key := 'place:' || v_cart_id::text || ':' || v_cart_ver::text;     -- business key, DBSCHEMA 11.2

  -- 0109: the choice may only name sellers that are in this cart, and never more keys than sellers
  select array_agg(distinct ci.seller_id) into v_cart_sellers from cart.cart_item ci where ci.cart_id = v_cart_id;
  if (select count(*) from jsonb_object_keys(v_choice)) > cardinality(v_cart_sellers) then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'more delivery entries than sellers in the cart';
  end if;
  for v_ck in select jsonb_object_keys(v_choice) loop
    if not (v_ck::uuid = any (v_cart_sellers)) then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'delivery names a seller that is not in the cart';
    end if;
  end loop;

  -- ---------- ship-to address (own, not deleted); snapshot below ----------
  v_addr_id := p_address_id;
  if v_addr_id is null then
    select cp.default_address_id into v_addr_id from parties.customer_profile cp where cp.user_id = v_uid;
    if v_addr_id is null then
      raise exception 'address_required' using errcode = 'P0001';
    end if;
  end if;
  select a.* into v_addr from parties.customer_address a
   where a.id = v_addr_id and a.user_id = v_uid and a.deleted_at is null;
  if not found then
    raise exception 'address_not_found' using errcode = 'P0001';
  end if;
  v_state := v_addr.state_code::text;

  -- ---------- revalidate every line with LIVE data; never added_price_paise ----------
  for r in
    select ci.id as cart_item_id, ci.sku_id, ci.seller_id as cart_seller_id, ci.qty, ci.customisation,
           k.id as k_id, k.active as sku_active, k.product_id, k.stock_type, k.lead_time_days, k.variant, k.handling_flags,
           p.seller_id as product_seller_id, p.category_id, p.title, p.hsn_code, p.status as product_status,
           l.id as listing_id,
           s.status as seller_status, s.tax_segment, s.home_state_code, s.legal_name, s.display_name,
           s.gstin, s.enrolment_number, s.udyam_number, s.cod_status,
           pr.id as price_id, pr.selling_paise, pr.mrp_paise,
           ds.modes
      from cart.cart_item ci
      left join catalog.sku k       on k.id = ci.sku_id
      left join catalog.product p   on p.id = k.product_id
      left join catalog.listing l   on l.product_id = p.id and l.status = 'live'
      left join parties.seller s    on s.id = ci.seller_id
      left join pricing.price pr    on pr.sku_id = ci.sku_id and pr.valid @> v_now
      left join parties.seller_delivery_settings ds on ds.seller_id = ci.seller_id
     where ci.cart_id = v_cart_id
     order by ci.created_at, ci.id
  loop
    v_n := v_n + 1;
    if r.k_id is null or not r.sku_active or r.product_status is distinct from 'published' or r.listing_id is null
       or r.seller_status is distinct from 'approved' or r.product_seller_id is distinct from r.cart_seller_id
       or r.price_id is null then
      raise exception 'unavailable' using errcode = 'P0001', detail = 'sku ' || r.sku_id::text;
    end if;
    -- 0120: a category staff switched off (catalog.category.active, the flag search and the product page already obey)
    if not exists (select 1 from catalog.category cat where cat.id = r.category_id and cat.active) then
      raise exception 'unavailable' using errcode = 'P0001', detail = 'category of sku ' || r.sku_id::text;
    end if;
    -- 0120: COD switched off for this shop
    if not v_prepaid and platform.seller_switch_on('cod', r.cart_seller_id) then
      raise exception 'cod_not_available' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
    end if;

    v_customised := r.customisation <> '{}'::jsonb;
    if not v_prepaid and (r.stock_type = 'made_to_order' or v_customised) then
      raise exception 'cod_not_available' using errcode = 'P0001',
        detail = 'made-to-order or customised item is prepaid only (PRD 5.3); sku ' || r.sku_id::text;
    end if;
    -- 0083: the values are re-validated against the LIVE field definitions (required, choices, max_len); the delta is billed
    v_cust := catalog.validate_customisation(r.product_id, r.customisation);
    v_delta := (v_cust ->> 'delta_paise')::bigint;

    -- Segment B and C sellers sell intra-state only (DBSCHEMA 6 / 11 intra-state lock)
    if r.tax_segment in ('B', 'C') and r.home_state_code::text is distinct from v_state then
      raise exception 'interstate_not_allowed' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
    end if;

    v_tax_id := coalesce(r.gstin, r.enrolment_number, r.udyam_number);
    if v_tax_id is null then
      raise exception 'seller_tax_id_missing' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
    end if;

    -- delivery mode (0109, PRD 5.9): the one serviceability rule, once per seller. Never a silent fallback to a mode that was not offered.
    if v_plan -> r.cart_seller_id::text is null then
      v_offer := parties.delivery_offer(r.cart_seller_id, v_addr.pincode::text, v_now_ts);
      if v_offer ->> 'recommended' is null then
        raise exception 'delivery_mode_unavailable' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
      end if;
      v_sel  := v_choice -> r.cart_seller_id::text;
      v_mode := coalesce(v_sel ->> 'mode', v_offer ->> 'recommended');
      if not (v_offer -> 'offered' @> to_jsonb(v_mode)) then
        raise exception 'delivery_choice_invalid' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
      end if;
      v_pick := null;
      if v_sel -> 'slot' is not null then
        if v_mode <> 'SELF' then
          raise exception 'invalid_input' using errcode = 'P0001', detail = 'a delivery slot is only for SELF; seller ' || r.cart_seller_id::text;
        end if;
        v_pick := parties.resolve_delivery_slot(v_offer, v_sel -> 'slot' ->> 'day', (v_sel -> 'slot' ->> 'index')::int, v_now_ts);
        if v_pick is null then
          raise exception 'delivery_slot_invalid' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
        end if;
      end if;
      v_plan := v_plan || jsonb_build_object(r.cart_seller_id::text,
                  jsonb_build_object('mode', v_mode, 'slot', v_pick ->> 'range', 'slot_label', v_pick ->> 'label'));
    end if;
    v_mode := v_plan -> r.cart_seller_id::text ->> 'mode';
    if not v_prepaid and v_mode = 'SELF' and r.cod_status is distinct from 'enabled' then
      raise exception 'cod_not_available' using errcode = 'P0001',
        detail = 'seller ' || r.cart_seller_id::text || ' self-delivery COD is not enabled';
    end if;

    -- commission lookup (0130): the ONE function pricing.commission_rate_for = product -> per category level (nearest first: price band, then the
    -- category row) -> platform; approved rows, valid @> the order placed time. No row at all raises commission_rate_missing inside it (never a default).
    select x.rate_id, x.rate_bps into v_rate_id, v_rate_bps from pricing.commission_rate_for(r.product_id, r.category_id, v_now, r.selling_paise) x;
    if not v_rate_ids @> to_jsonb(v_rate_id) then v_rate_ids := v_rate_ids || to_jsonb(v_rate_id); end if;

    v_returnable := not ('perishable' = any (r.handling_flags));   -- PRD 4: perishable items are not returnable for change of mind

    v_line := jsonb_build_object(
      'line_no', v_n, 'seller_id', r.cart_seller_id, 'product_id', r.product_id, 'category_id', r.category_id, 'sku_id', r.sku_id, 'qty', r.qty,
      'title', r.title, 'variant', r.variant, 'customisation', v_cust -> 'snapshot', 'delta', v_delta,
      'legal_name', coalesce(r.legal_name, r.display_name), 'tax_id', v_tax_id, 'segment', r.tax_segment,
      'hsn', r.hsn_code, 'mrp', r.mrp_paise + v_delta, 'unit', r.selling_paise + v_delta, 'line_total', (r.selling_paise + v_delta) * r.qty,
      'commission_bps', v_rate_bps, 'commission_rate_id', v_rate_id,
      'stock_type', r.stock_type, 'lead_time_days', r.lead_time_days,
      'return_policy', jsonb_build_object('window_days', v_ret_days, 'returnable', v_returnable, 'reasons', '[]'::jsonb),
      'delivery_mode', v_mode);
    v_lines := v_lines || jsonb_build_array(v_line);
  end loop;

  -- ---------- totals. PLACEHOLDER [TBD]: no GST, COD fee 0, round_off 0; the delivery fee is real since 0118 ----------
  select sum((l ->> 'line_total')::bigint)::bigint into v_items_total from jsonb_array_elements(v_lines) l;
  -- delivery fee per shop (0118, PRD 5.9): the one rule parties.delivery_fee, the same number the checkout preview showed.
  for v_ship in
    select (l ->> 'seller_id')::uuid as seller_id, sum((l ->> 'line_total')::bigint)::bigint as total
      from jsonb_array_elements(v_lines) l group by 1 order by 1
  loop
    v_sfee := parties.delivery_fee(v_ship.seller_id, v_addr.pincode::text, v_plan -> v_ship.seller_id::text ->> 'mode', v_ship.total);
    v_fees := v_fees || jsonb_build_object(v_ship.seller_id::text, v_sfee);
    v_fee_total := v_fee_total + v_sfee;
  end loop;
  -- ---------- 0161: coupon. The one rule pricing.coupon_quote, the same lines in the same order as the cart preview. ----------
  select coalesce(jsonb_agg(jsonb_build_object('k', (t.l ->> 'line_no'), 'seller_id', t.l ->> 'seller_id', 'product_id', t.l ->> 'product_id',
                   'category_id', t.l ->> 'category_id', 'amount', (t.l ->> 'line_total')::bigint) order by t.o), '[]'::jsonb)
    into v_quote from jsonb_array_elements(v_lines) with ordinality as t(l, o);
  v_quote := pricing.coupon_quote(v_uid, v_cart_code, v_quote, v_now);
  if coalesce((v_quote ->> 'applied')::boolean, false) then
    -- lock the coupon row, then decide again on what is true now (budget and the per-user count can have moved)
    perform 1 from pricing.coupon where id = (v_quote ->> 'coupon_id')::uuid for update;
    select coalesce(jsonb_agg(jsonb_build_object('k', (t.l ->> 'line_no'), 'seller_id', t.l ->> 'seller_id', 'product_id', t.l ->> 'product_id',
                     'category_id', t.l ->> 'category_id', 'amount', (t.l ->> 'line_total')::bigint) order by t.o), '[]'::jsonb)
      into v_quote from jsonb_array_elements(v_lines) with ordinality as t(l, o);
    v_quote := pricing.coupon_quote(v_uid, v_cart_code, v_quote, v_now);
  end if;
  if v_cart_code is not null and not coalesce((v_quote ->> 'applied')::boolean, false) and p_expected_total_paise is null then
    raise exception 'coupon_unavailable' using errcode = 'P0001', detail = coalesce(v_quote ->> 'reason', 'invalid');
  end if;
  if coalesce((v_quote ->> 'applied')::boolean, false) then
    v_disc := (v_quote ->> 'discount_paise')::bigint;
    v_coupon_id := (v_quote ->> 'coupon_id')::uuid;
    v_coupon_code := v_quote ->> 'code';
    -- from here line_total is the NET amount of the line; gross_total keeps the old value
    select jsonb_agg(t.l || jsonb_build_object('gross_total', (t.l ->> 'line_total')::bigint,
                       'line_total', (t.l ->> 'line_total')::bigint - coalesce((q.v ->> 'd')::bigint, 0),
                       'discount', coalesce((q.v ->> 'd')::bigint, 0), 'dseller', coalesce((q.v ->> 'ds')::bigint, 0),
                       'dplat', coalesce((q.v ->> 'dp')::bigint, 0)) order by t.o)
      into v_lines
      from jsonb_array_elements(v_lines) with ordinality as t(l, o)
      left join jsonb_array_elements(v_quote -> 'lines') as q(v) on q.v ->> 'k' = t.l ->> 'line_no';
  end if;
  v_grand := v_items_total - v_disc + v_fee_total;   -- items - discount (0161) + delivery_fee (0118) + cod_fee(0, [TBD - client]) + round_off(0)
  if p_expected_total_paise is not null and p_expected_total_paise <> v_grand then
    raise exception 'price_changed' using errcode = 'P0001', detail = 'live total is ' || v_grand::text;
  end if;
  if not v_prepaid and v_cod_max is not null and v_grand > v_cod_max then
    raise exception 'cod_not_available' using errcode = 'P0001', detail = 'above cod.max_order_paise';
  end if;

  -- ---------- order number (collision-safe: existence check + retry, UNIQUE index is the backstop) ----------
  loop
    v_order_no := 'KZ-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
    exit when not exists (select 1 from oms."order" o where o.order_no = v_order_no);
    v_try := v_try + 1;
    if v_try >= 5 then
      raise exception 'order_no_generation_failed' using errcode = 'P0001';
    end if;
  end loop;

  -- ---------- order (status pending_payment; COD confirmation edge is [TBD], see header) ----------
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to,
                           items_total_paise, discount_paise, delivery_fee_paise, cod_fee_paise, round_off_paise, grand_total_paise,
                           fee_config_snapshot, placed_idem_key, placed_at, expires_at, coupon_id, coupon_code)
  values (v_order_id, v_order_no, v_uid, 'pending_payment', p_payment_method, v_state,
          jsonb_build_object('name', v_addr.name, 'phone_e164', v_addr.phone_e164, 'line1', v_addr.line1, 'line2', v_addr.line2,
                             'landmark', v_addr.landmark, 'city', v_addr.city, 'state_code', v_state,
                             'pincode', v_addr.pincode::text, 'address_id', v_addr.id),
          v_items_total, v_disc, v_fee_total, 0, 0, v_grand,
          jsonb_build_object('config_value_ids', v_cfg_ids, 'commission_rate_ids', v_rate_ids,
                             'hsn_rate_ids', '[]'::jsonb, 'fee_band_ids', '[]'::jsonb, 'tax_mode', 'placeholder_no_gst'),
          v_placed_key, v_now, v_now + (v_hold_minutes * interval '1 minute'), v_coupon_id, v_coupon_code);

  -- ---------- 0161: redemption. One guarded UPDATE is the budget gate (the coupon row is already locked by this transaction). ----------
  if v_coupon_id is not null then
    update pricing.coupon set used_paise = used_paise + v_disc
     where id = v_coupon_id and (budget_paise is null or used_paise + v_disc <= budget_paise);
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      raise exception 'price_changed' using errcode = 'P0001', detail = 'coupon budget';
    end if;
    insert into pricing.coupon_redemption (coupon_id, user_id, order_id, discount_paise, status)
    values (v_coupon_id, v_uid, v_order_id, v_disc, 'held');
  end if;

  -- ---------- one shipment per (order x seller); one delivery mode per seller, so per (seller x mode) ----------
  for v_ship in
    select (l ->> 'seller_id')::uuid as seller_id, min(l ->> 'delivery_mode') as delivery_mode,
           sum((l ->> 'line_total')::bigint)::bigint as total
      from jsonb_array_elements(v_lines) l
     group by 1 order by 1
  loop
    v_ship_id := gen_random_uuid();
    v_sfee := (v_fees ->> v_ship.seller_id::text)::bigint;
    insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, cod_amount_paise, slot, slot_label, delivery_fee_paise)
    values (v_ship_id, v_order_id, v_ship.seller_id, v_ship.delivery_mode, 'pending_payment', p_payment_method,
            case when v_prepaid then 0 else v_ship.total + v_sfee end,
            (v_plan -> v_ship.seller_id::text ->> 'slot')::tstzrange, v_plan -> v_ship.seller_id::text ->> 'slot_label', v_sfee);
    insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source)
    values (v_ship_id, null, 'pending_payment', v_uid, 'customer', 'order_placed', 'rpc');
    v_ship_ids := v_ship_ids || jsonb_build_object(v_ship.seller_id::text, v_ship_id);
    v_ship_out := v_ship_out || jsonb_build_array(jsonb_build_object(
      'shipment_id', v_ship_id, 'seller_id', v_ship.seller_id, 'delivery_mode', v_ship.delivery_mode,
      'status', 'pending_payment', 'cod_amount_paise', case when v_prepaid then 0 else v_ship.total + v_sfee end,
      'delivery_fee_paise', v_sfee,
      'slot', parties.slot_json((v_plan -> v_ship.seller_id::text ->> 'slot')::tstzrange, v_plan -> v_ship.seller_id::text ->> 'slot_label')));
  end loop;

  -- ---------- immutable item snapshot rows + shipment items ----------
  for v_l in select t.e as e from jsonb_array_elements(v_lines) with ordinality as t(e, n) order by t.n loop
    v_item_id := gen_random_uuid();
    insert into oms.order_item (
      id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, sku_attributes, customisation_values,
      seller_legal_name, seller_tax_id, tax_segment, hsn, gst_rate_bps, hsn_rate_id, place_of_supply_state,
      mrp_paise, unit_price_paise, discount_alloc_paise, taxable_value_paise, cgst_paise, sgst_paise, igst_paise,
      round_off_paise, line_total_paise, commission_rate_bps, commission_rate_id, fee_config_version,
      stock_type, lead_time_days, return_policy, delivery_mode, promise_at,
      discount_seller_paise, discount_platform_paise, coupon_id, coupon_code)
    values (
      v_item_id, v_order_id, (v_l.e ->> 'line_no')::smallint, (v_l.e ->> 'seller_id')::uuid,
      (v_l.e ->> 'product_id')::uuid, (v_l.e ->> 'sku_id')::uuid, (v_l.e ->> 'qty')::int,
      jsonb_build_object('en', v_l.e ->> 'title'), v_l.e -> 'variant', v_l.e -> 'customisation',
      v_l.e ->> 'legal_name', v_l.e ->> 'tax_id', v_l.e ->> 'segment', v_l.e ->> 'hsn',
      0, null, v_state,                                              -- PLACEHOLDER [VERIFY - CA]: gst_rate_bps 0, no hsn_rate row
      (v_l.e ->> 'mrp')::bigint, (v_l.e ->> 'unit')::bigint, coalesce((v_l.e ->> 'discount')::bigint, 0),
      (v_l.e ->> 'line_total')::bigint, 0, 0, 0,                      -- taxable = line total; cgst/sgst/igst = 0 (placeholder)
      0, (v_l.e ->> 'line_total')::bigint,
      (v_l.e ->> 'commission_bps')::int, (v_l.e ->> 'commission_rate_id')::bigint, 'm1-placeholder-no-gst',
      v_l.e ->> 'stock_type', (v_l.e ->> 'lead_time_days')::int, v_l.e -> 'return_policy', v_l.e ->> 'delivery_mode', null,
      coalesce((v_l.e ->> 'dseller')::bigint, 0), coalesce((v_l.e ->> 'dplat')::bigint, 0),
      case when coalesce((v_l.e ->> 'discount')::bigint, 0) > 0 then v_coupon_id end,
      case when coalesce((v_l.e ->> 'discount')::bigint, 0) > 0 then v_coupon_code end);
    insert into oms.shipment_item (shipment_id, order_item_id, qty)
    values ((v_ship_ids ->> (v_l.e ->> 'seller_id'))::uuid, v_item_id, (v_l.e ->> 'qty')::int);
  end loop;

  -- ---------- reserve stock (last: holds the stock row locks for the shortest time) ----------
  -- One reserve line per sku (qty summed over customisation variants); location = the seller's active warehouse with the
  -- most available stock. Sufficiency is decided atomically by inventory.reserve (out_of_stock rolls everything back).
  for v_s in
    select (l ->> 'sku_id')::uuid as sku_id, (l ->> 'seller_id')::uuid as seller_id, sum((l ->> 'qty')::int)::int as qty
      from jsonb_array_elements(v_lines) l group by 1, 2 order by 1
  loop
    select st.location_id into v_loc
      from inventory.stock st
      join parties.seller_warehouse w on w.id = st.location_id and w.seller_id = st.seller_id and w.active
     where st.sku_id = v_s.sku_id and st.seller_id = v_s.seller_id
     order by (st.on_hand - st.reserved) desc, st.location_id
     limit 1;
    if not found then
      raise exception 'out_of_stock' using errcode = 'P0001', detail = 'sku ' || v_s.sku_id::text;
    end if;
    v_reserve := v_reserve || jsonb_build_array(jsonb_build_object('sku_id', v_s.sku_id, 'location_id', v_loc, 'qty', v_s.qty));
  end loop;
  perform inventory.reserve(v_placed_key, v_order_id, v_reserve, v_hold_minutes);
  -- COD: reservations stay 'held'; inventory.commit happens at COD confirmation (PRD 5.3).
  -- PREPAID: reservations stay 'held' for the same hold minutes; api.apply_payment_captured (0039) commits them on capture, the
  -- sweeper expires them otherwise (api.expire_unpaid_prepaid_orders then moves the order to payment_expired). No ledger entry and
  -- no invoice here: both happen on capture.

  -- TODO(0032+): hook point for the two steps the owner deferred (C-25d).
  --   (1) invoice: tax.allocate_invoice_no(...) + tax.invoice rows, once the GST rounding rule is fixed [VERIFY - CA];
  --   (2) COD ledger entry via ledger.post_entry(...), once the COD accounting flow is specified.
  -- Neither runs here. Do not add them without the placeholder removal above.

  -- ---------- clear the cart: converted (items stay until retention deletes them) ----------
  update cart.cart set status = 'converted', version = version + 1, updated_at = v_now where id = v_cart_id;

  -- ---------- outbox (D7), same transaction; no PII in the payload ----------
  select jsonb_agg(distinct (l ->> 'seller_id')) into v_seller_ids from jsonb_array_elements(v_lines) l;
  perform platform.emit_outbox_event(
    'order', v_order_id::text, 'order.placed',
    jsonb_build_object('order_id', v_order_id, 'order_no', v_order_no, 'customer_id', v_uid, 'payment_method', p_payment_method,
                       'status', 'pending_payment', 'grand_total_paise', v_grand, 'seller_ids', v_seller_ids,
                       'shipment_ids', (select jsonb_agg(s ->> 'shipment_id') from jsonb_array_elements(v_ship_out) s),
                       'tax_mode', 'placeholder_no_gst'),
    v_uid);

  -- ---------- response, stored for replay ----------
  v_response := jsonb_build_object(
    'order_id', v_order_id, 'order_no', v_order_no, 'status', 'pending_payment', 'payment_method', p_payment_method,
    'items_total_paise', v_items_total, 'discount_paise', v_disc, 'coupon_code', v_coupon_code, 'delivery_fee_paise', v_fee_total, 'cod_fee_paise', 0,
    'round_off_paise', 0, 'grand_total_paise', v_grand, 'expires_at', v_now + (v_hold_minutes * interval '1 minute'),
    'tax_mode', 'placeholder_no_gst', 'shipments', v_ship_out);
  update platform.idempotency_key
     set status = 'completed', response_code = 200, response_body = v_response
   where scope = v_scope and key = p_idempotency_key;
  return v_response;
end $$;
