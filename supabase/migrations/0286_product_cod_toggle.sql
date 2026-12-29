-- 0286_product_cod_toggle.sql (DBSCHEMA C-286; owner request 2026-12-28, after the owner asked where in the seller app COD
-- could be switched off for one product and the answer was: nowhere — only the global kill switch cod.disabled and the
-- per-shop platform.seller_switch 'cod' (both admin-only, 0120), plus the automatic made-to-order / customised rule (0030,
-- 0083), decide cash on delivery today).
--
-- New: catalog.product.cod_allowed boolean, default true (nothing live changes). A seller-only toggle,
-- api.seller_set_product_cod(p_product_id, p_cod_allowed, p_idempotency_key): works in every product status except
-- archived (a payment preference, not catalog content, so it does not bump catalog.product.version or need re-review,
-- unlike api.seller_update_product); ownership and the row lock come from catalog.lock_product (excludes a delivery-agent-
-- only caller, 0089). catalog.seller_product_json (replaced from its LATEST text, 0279) carries cod_allowed and
-- can_edit_cod for the seller screen.
--
-- Enforcement: api.place_order (replaced from its LATEST text, 0197) refuses a COD order carrying a cod_allowed = false
-- line with cod_not_available, right beside the existing made-to-order / customised check (same error code, so no
-- storefront branch needed to tell them apart in the hard-failure case). api.checkout_preview (replaced from its LATEST
-- text, 0224) and cart.preview_for (replaced from its LATEST text, 0161) surface it BEFORE the customer presses Place
-- order: a new switches.cod_blocked_products list (same shape as the existing cod_blocked_sellers) and a cod_allowed flag
-- on every cart/preview line, the same place customisation already sits.
--
-- Not built: a reason the seller gives for turning it off, a notice to the customer naming it on the product page itself
-- (the gap this already has for made-to-order items), and a bulk toggle.
-- Error codes (P0001): cod_not_available (place_order), not_editable (seller_set_product_cod, archived product), invalid_input.
set lock_timeout = '5s';

alter table catalog.product add column cod_allowed boolean not null default true;

-- =====================================================================================================================
-- api.seller_set_product_cod
-- =====================================================================================================================
create function api.seller_set_product_cod(p_product_id uuid, p_cod_allowed boolean, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_product_id is null or p_cod_allowed is null or p_idempotency_key is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'seller_set_product_cod:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('p', p_product_id, 'c', p_cod_allowed)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  p := catalog.lock_product(p_product_id);
  if p.status = 'archived' then raise exception 'not_editable' using errcode = 'P0001'; end if;
  if p.cod_allowed is distinct from p_cod_allowed then
    update catalog.product set cod_allowed = p_cod_allowed, updated_at = now() where id = p.id;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (v_uid, 'seller', 'catalog.product.cod_allowed', 'catalog.product', p.id::text,
            nullif(current_setting('app.request_id', true), ''), jsonb_build_object('cod_allowed', p.cod_allowed),
            jsonb_build_object('cod_allowed', p_cod_allowed));
  end if;
  v_body := catalog.seller_product_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;
revoke all on function api.seller_set_product_cod(uuid, boolean, text) from public, anon, service_role;
grant execute on function api.seller_set_product_cod(uuid, boolean, text) to authenticated;

-- =====================================================================================================================
-- catalog.seller_product_json (0279 text + cod_allowed, can_edit_cod)
-- =====================================================================================================================
create or replace function catalog.seller_product_json(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare p catalog.product%rowtype; v_gaps text[];
begin
  select * into p from catalog.product where id = p_product_id;
  if not found then return null; end if;
  v_gaps := catalog.product_gaps(p.id);
  return jsonb_build_object(
    'product_id', p.id, 'seller_id', p.seller_id, 'title', p.title, 'description', p.description,
    'brand', (select jsonb_build_object('id', b.id, 'name', b.name, 'verified', b.verified) from catalog.brand b where b.id = p.brand_id),
    'category', (select jsonb_build_object('id', c.id, 'name', c.name) from catalog.category c where c.id = p.category_id),
    'hsn_code', p.hsn_code, 'origin_country', p.origin_country, 'is_maker_made', p.is_maker_made, 'attributes', p.attributes,
    'status', p.status, 'version', p.version, 'review_reason', p.review_reason,
    'listing_status', (select l.status from catalog.listing l where l.product_id = p.id order by l.created_at desc, l.id desc limit 1),
    'skus', coalesce((
      select jsonb_agg(jsonb_build_object(
               'sku_id', k.id, 'seller_sku', k.seller_sku, 'variant', k.variant, 'stock_type', k.stock_type,
               'lead_time_days', k.lead_time_days, 'handling_flags', to_jsonb(k.handling_flags), 'weight_g', k.weight_g,
               'dims_mm', to_jsonb(k.dims_mm), 'mrp_paise', k.mrp_paise, 'barcode', k.barcode, 'active', k.active, 'version', k.version,
               'selling_paise', pr.selling_paise,
               'stock', case when st.sku_id is null then null
                             else jsonb_build_object('on_hand', st.on_hand, 'reserved', st.reserved, 'available', st.on_hand - st.reserved,
                                                     'low_stock_threshold', st.low_stock_threshold) end)
             order by k.seller_sku)
        from catalog.sku k
        left join lateral (select x.selling_paise from pricing.price x where x.sku_id = k.id and x.valid @> now() limit 1) pr on true
        left join lateral (select s.sku_id, sum(s.on_hand)::int as on_hand, sum(s.reserved)::int as reserved,
                                  min(s.low_stock_threshold) as low_stock_threshold
                             from inventory.stock s where s.sku_id = k.id group by s.sku_id) st on true
       where k.product_id = p.id), '[]'::jsonb),
    'images', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'path', m.storage_path, 'alt', m.alt_text, 'position', m.position)
                       order by m.position, m.id)
        from catalog.media m
       where m.owner_type = 'product' and m.owner_id = p.id and m.kind = 'image' and m.status = 'ready'), '[]'::jsonb),
    'customisation_fields', catalog.customisation_fields_json(p.id),
    -- 0286: a payment preference, not catalog content; it has its own status gate (any status but archived), not can_edit's.
    'cod_allowed', p.cod_allowed, 'can_edit_cod', p.status <> 'archived',
    'can_edit', p.status in ('draft', 'rejected', 'paused'),
    'can_submit', p.status in ('draft', 'rejected') and cardinality(v_gaps) = 0,
    'missing', to_jsonb(v_gaps));
end $$;

-- =====================================================================================================================
-- cart.preview_for (0161 text + cod_allowed per line)
-- =====================================================================================================================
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
                 p.id as product_id, p.category_id, p.title, p.cod_allowed, s.stock_type, ci.customisation,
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
                'added_price_paise', l.added_price_paise, 'cod_allowed', coalesce(l.cod_allowed, true),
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

-- =====================================================================================================================
-- api.checkout_preview (0224 text + switches.cod_blocked_products)
-- =====================================================================================================================
create or replace function api.checkout_preview(p_address_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_cart_id uuid;
  v_prev    jsonb;
  v_pin     text;
  v_now     timestamptz := now();
  v_rows    jsonb;
  v_ok      boolean;
  v_sw      jsonb;
  v_off     jsonb;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select c.id into v_cart_id from cart.cart c where c.user_id = v_uid and c.status = 'active';
  v_prev := cart.preview_for(v_cart_id);
  -- 0120: what staff switched off, so the page can say it before the customer fills a form (additive key; the server enforces in place_order)
  v_sw := jsonb_build_object(
    'checkout_open', not platform.flag_on('checkout.disabled'),
    'cod_available', not platform.flag_on('cod.disabled'),
    'prepaid_open', not platform.flag_on('prepaid.disabled'),
    -- 0197: shops whose linked account cannot take prepaid money yet (empty unless the Route model is in force); place_order enforces the same rule
    'prepaid_blocked_sellers', parties.prepaid_blocked_sellers((select array_agg(distinct ci.seller_id) from cart.cart_item ci where ci.cart_id = v_cart_id)),
    'cod_blocked_sellers', coalesce((select jsonb_agg(jsonb_build_object('seller_id', s.id, 'seller_name', s.display_name) order by s.id)
                                       from (select distinct ci.seller_id from cart.cart_item ci where ci.cart_id = v_cart_id) x
                                       join parties.seller s on s.id = x.seller_id
                                      where platform.seller_switch_on('cod', x.seller_id)), '[]'::jsonb),
    -- 0286: products whose seller switched COD off for that item only (api.seller_set_product_cod); place_order enforces the same rule
    'cod_blocked_products', coalesce((select jsonb_agg(jsonb_build_object('product_id', pr.id, 'title', pr.title) order by pr.id)
                                        from (select distinct k.product_id from cart.cart_item ci
                                                join catalog.sku k on k.id = ci.sku_id
                                               where ci.cart_id = v_cart_id) x
                                        join catalog.product pr on pr.id = x.product_id and not pr.cod_allowed), '[]'::jsonb));
  -- 0224: a line whose category staff switched off cannot be ordered (place_order refuses it as 'unavailable'). Say so BEFORE checkout:
  -- the line gets the extra problem 'category_off', counts as blocking, and the cart is not ok. The line itself stays removable.
  select coalesce(jsonb_agg(l.o -> 'item_id'), '[]'::jsonb) into v_off
    from jsonb_array_elements(coalesce(v_prev -> 'lines', '[]'::jsonb)) as l(o)
    join catalog.sku sk on sk.id = (l.o ->> 'sku_id')::uuid
    join catalog.product pr on pr.id = sk.product_id
    join catalog.category cat on cat.id = pr.category_id
   where not cat.active;
  if jsonb_array_length(v_off) > 0 then
    select jsonb_set(v_prev, '{lines}', coalesce(jsonb_agg(
             case when v_off @> to_jsonb(l.o ->> 'item_id')
                  then l.o || jsonb_build_object('blocking', true,
                         'problems', case when (l.o -> 'problems') @> '"category_off"'::jsonb then l.o -> 'problems'
                                          else (l.o -> 'problems') || '"category_off"'::jsonb end)
                  else l.o end order by l.n), '[]'::jsonb))
      into v_prev
      from jsonb_array_elements(v_prev -> 'lines') with ordinality as l(o, n);
    v_prev := v_prev || jsonb_build_object('ok', false);
  end if;
  -- 0224: shops whose home delivery staff paused (platform.seller_switch 'self_delivery'); additive, the same shape as cod_blocked_sellers
  v_sw := v_sw || jsonb_build_object(
    'self_delivery_paused_sellers', coalesce((select jsonb_agg(jsonb_build_object('seller_id', s.id, 'seller_name', s.display_name) order by s.id)
                                       from (select distinct ci.seller_id from cart.cart_item ci where ci.cart_id = v_cart_id) x
                                       join parties.seller s on s.id = x.seller_id
                                      where platform.seller_switch_on('self_delivery', x.seller_id)), '[]'::jsonb));
  v_prev := v_prev || jsonb_build_object('switches', v_sw);
  if p_address_id is null then
    return v_prev;                                         -- the old answer plus the switches: no serviceability
  end if;
  -- the caller's own, live address; unknown, deleted and someone else's are one and the same answer
  select a.pincode::text into v_pin
    from parties.customer_address a where a.id = p_address_id and a.user_id = v_uid and a.deleted_at is null;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(f.o || jsonb_build_object('seller_name', s.display_name, 'subtotal_paise', sub.v, 'fee_paise', ff.fees) order by s.id), '[]'::jsonb),
         (count(*) > 0 and bool_and((f.o ->> 'recommended') is not null))
    into v_rows, v_ok
    from (select distinct ci.seller_id from cart.cart_item ci where ci.cart_id = v_cart_id) x
    join parties.seller s on s.id = x.seller_id
    cross join lateral (select coalesce((select (e ->> 'subtotal_paise')::bigint from jsonb_array_elements(v_prev -> 'sellers') e
                                          where (e ->> 'seller_id')::uuid = x.seller_id), 0) as v) sub
    cross join lateral (select parties.delivery_offer(x.seller_id, v_pin, v_now) as o) f
    -- 0118: what each offered mode would cost this shop, from the same rule place_order uses
    cross join lateral (select coalesce(jsonb_object_agg(m.mode, parties.delivery_fee(x.seller_id, v_pin, m.mode, sub.v)), '{}'::jsonb) as fees
                          from jsonb_array_elements_text(f.o -> 'offered') as m(mode)) ff;
  return v_prev || jsonb_build_object('delivery', jsonb_build_object(
    'address_id', p_address_id, 'pincode', v_pin, 'ok', coalesce(v_ok, false), 'sellers', v_rows));
end $$;

-- =====================================================================================================================
-- api.place_order (0197 text + the per-product cod_allowed column and check)
-- =====================================================================================================================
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
  v_pu_blocked    jsonb;                     -- 0197: shops that cannot take prepaid (Route model only)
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
  -- 0189: the prepaid switch (0184) also refuses the ORDER, not only the payment intent; cash on delivery is untouched
  if v_prepaid and platform.flag_on('prepaid.disabled') then
    raise exception 'prepaid_disabled' using errcode = 'P0001';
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

  -- 0197 (RAZORPAY-PLAN F4): when the Route model is in force a PREPAID order needs every shop's linked account to be activated and cooled.
  -- The rule is evaluated HERE (a linked account can be suspended between the preview and this call); nothing changes for cash on delivery,
  -- and nothing changes at all unless provider = razorpay AND payments.model = route (parties.shop_prepaid_state).
  if v_prepaid then
    v_pu_blocked := parties.prepaid_blocked_sellers(v_cart_sellers);
    if jsonb_array_length(v_pu_blocked) > 0 then
      raise exception 'prepaid_unavailable_shop' using errcode = 'P0001',
        detail = 'seller ' || (v_pu_blocked -> 0 ->> 'seller_id'), hint = v_pu_blocked -> 0 ->> 'seller_name';
    end if;
  end if;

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
           p.seller_id as product_seller_id, p.category_id, p.title, p.hsn_code, p.status as product_status, p.cod_allowed as product_cod_allowed,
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
    -- 0286: COD switched off for this product only (api.seller_set_product_cod)
    if not v_prepaid and not r.product_cod_allowed then
      raise exception 'cod_not_available' using errcode = 'P0001',
        detail = 'cash on delivery is not accepted for this product; sku ' || r.sku_id::text;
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
