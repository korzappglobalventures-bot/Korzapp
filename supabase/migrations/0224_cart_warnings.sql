-- 0224_cart_warnings.sql (C-227, wave 3 lane 3A item 5): the cart says, before checkout, which lines cannot be ordered
-- because their category is switched off, and which shops paused home delivery.
--
-- Replaces api.checkout_preview from its LATEST text (0197; signature, owner and grants unchanged). Changes, both additive:
--   * a line whose catalog.category.active is false gets the extra problem 'category_off', blocking = true, and the preview's ok = false
--     (place_order already refuses such a line as 'unavailable', 0120, so this only moves the warning forward);
--   * switches.self_delivery_paused_sellers: [{seller_id, seller_name}] for cart shops with the per-shop 'self_delivery' switch on.
-- No config value, no price change, api.place_order and parties.delivery_offer untouched. api.get_cart is NOT replaced (the preview carries the problems).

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
                                      where platform.seller_switch_on('cod', x.seller_id)), '[]'::jsonb));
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
