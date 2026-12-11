-- 0041_prepaid_checkout
-- Source: docs/05-system-design.md section 28 (prepaid flow: steps 2-5) and 29 (failure branches), D8; docs/DBSCHEMA.md 4.1, 11, 12,
-- 29.1 C-25 / C-27; PRD 5.2 (15 minute hold), 5.3 (COD gate applies to COD only).
-- Depends on 0031 (place_order), 0009 (inventory), 0036 (order reads), 0039 (payment intents, apply_payment_captured / failed).
--
-- WHAT THIS ADDS
--   1. api.place_order gains the PREPAID branch (same signature, owner, grants). COD behaviour is unchanged. Prepaid: no COD gate
--      (made-to-order / customised lines, SELF cod_status, cod.disabled, cod.max_order_paise do not apply), no COD fee, order and
--      shipments pending_payment, shipment payment_method 'prepaid' with cod_amount_paise 0, reservations held for the same hold
--      minutes and NOT committed, no ledger entry and no invoice (both happen on capture, 0039). Outbox order.placed carries
--      payment_method. Other methods still raise invalid_input (as in 0031; payment_method_not_supported is no longer raised).
--   2. api.dev_simulate_payment(order, outcome): DEV ONLY mock-payment completion for the storefront and browser tests.
--   3. api.seller_orders / api.get_seller_order hide shipments of prepaid orders that are not paid yet.
--   4. api.expire_unpaid_prepaid_orders(limit): moves unpaid prepaid orders whose hold is gone to payment_expired (05 s29); pg_cron.
set lock_timeout = '5s';

-- ===== 1. api.place_order (prepaid branch) =====
create or replace function api.place_order(
  p_idempotency_key      text,
  p_payment_method       text   default 'cod',
  p_address_id           uuid   default null,
  p_expected_total_paise bigint default null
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

  -- ---------- idempotency: claim -> replay or conflict -> work -> store response (DBSCHEMA 4.1) ----------
  v_scope := 'place_order:' || v_uid::text;
  v_hash  := sha256(convert_to(
               jsonb_build_object('payment_method', p_payment_method, 'address_id', p_address_id,
                                  'expected_total_paise', p_expected_total_paise)::text, 'UTF8'));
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
  if exists (select 1 from platform.feature_flag f where f.key = 'checkout.disabled' and f.enabled) then
    raise exception 'checkout_disabled' using errcode = 'P0001';
  end if;
  if not v_prepaid and exists (select 1 from platform.feature_flag f where f.key = 'cod.disabled' and f.enabled) then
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
  select c.id, c.version into v_cart_id, v_cart_ver
    from cart.cart c where c.user_id = v_uid and c.status = 'active' for update;
  if not found or not exists (select 1 from cart.cart_item ci where ci.cart_id = v_cart_id) then
    raise exception 'cart_empty' using errcode = 'P0001';
  end if;
  v_placed_key := 'place:' || v_cart_id::text || ':' || v_cart_ver::text;     -- business key, DBSCHEMA 11.2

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

    v_customised := r.customisation <> '{}'::jsonb;
    if not v_prepaid and (r.stock_type = 'made_to_order' or v_customised) then
      raise exception 'cod_not_available' using errcode = 'P0001',
        detail = 'made-to-order or customised item is prepaid only (PRD 5.3); sku ' || r.sku_id::text;
    end if;

    -- Segment B and C sellers sell intra-state only (DBSCHEMA 6 / 11 intra-state lock)
    if r.tax_segment in ('B', 'C') and r.home_state_code::text is distinct from v_state then
      raise exception 'interstate_not_allowed' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
    end if;

    v_tax_id := coalesce(r.gstin, r.enrolment_number, r.udyam_number);
    if v_tax_id is null then
      raise exception 'seller_tax_id_missing' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
    end if;

    -- delivery mode, PRD 5.9 order SELF -> HYPERLOCAL -> PICKUP; zones / serviceability not built (see header)
    v_modes := r.modes;
    v_mode := case when v_modes is null then null
                   when 'SELF' = any (v_modes) then 'SELF'
                   when 'HYPERLOCAL' = any (v_modes) then 'HYPERLOCAL'
                   when 'PICKUP' = any (v_modes) then 'PICKUP'
                   else null end;
    if v_mode is null then
      raise exception 'delivery_mode_unavailable' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
    end if;
    if not v_prepaid and v_mode = 'SELF' and r.cod_status is distinct from 'enabled' then
      raise exception 'cod_not_available' using errcode = 'P0001',
        detail = 'seller ' || r.cart_seller_id::text || ' self-delivery COD is not enabled';
    end if;

    -- commission lookup: product -> category_band -> category -> platform, approved, valid @> order placed time.
    -- No row at all (in particular no platform row) is a stable error, never a default (DBSCHEMA 8).
    select cr.id, cr.rate_bps into v_rate_id, v_rate_bps
      from pricing.commission_rate cr
     where cr.approved_by is not null and cr.valid @> v_now
       and ( (cr.scope = 'product'  and cr.scope_id = r.product_id::text)
          or (cr.scope = 'category_band'
              and case when cr.scope_id ~ '^[0-9]{1,15}-[0-9]{1,15}$'
                       then r.selling_paise between split_part(cr.scope_id, '-', 1)::bigint
                                                and split_part(cr.scope_id, '-', 2)::bigint
                       else false end)
          or (cr.scope = 'category' and cr.scope_id = r.category_id::text)
          or (cr.scope = 'platform' and cr.scope_id = 'platform') )
     order by case cr.scope when 'product' then 1 when 'category_band' then 2 when 'category' then 3 else 4 end,
              lower(cr.valid) desc, cr.id desc
     limit 1;
    if not found then
      raise exception 'commission_rate_missing' using errcode = 'P0001', detail = 'sku ' || r.sku_id::text;
    end if;
    if not v_rate_ids @> to_jsonb(v_rate_id) then v_rate_ids := v_rate_ids || to_jsonb(v_rate_id); end if;

    v_returnable := not ('perishable' = any (r.handling_flags));   -- PRD 4: perishable items are not returnable for change of mind

    v_line := jsonb_build_object(
      'line_no', v_n, 'seller_id', r.cart_seller_id, 'product_id', r.product_id, 'sku_id', r.sku_id, 'qty', r.qty,
      'title', r.title, 'variant', r.variant, 'customisation', r.customisation,
      'legal_name', coalesce(r.legal_name, r.display_name), 'tax_id', v_tax_id, 'segment', r.tax_segment,
      'hsn', r.hsn_code, 'mrp', r.mrp_paise, 'unit', r.selling_paise, 'line_total', r.selling_paise * r.qty,
      'commission_bps', v_rate_bps, 'commission_rate_id', v_rate_id,
      'stock_type', r.stock_type, 'lead_time_days', r.lead_time_days,
      'return_policy', jsonb_build_object('window_days', v_ret_days, 'returnable', v_returnable, 'reasons', '[]'::jsonb),
      'delivery_mode', v_mode);
    v_lines := v_lines || jsonb_build_array(v_line);
  end loop;

  -- ---------- totals. PLACEHOLDER [TBD]: no GST, delivery fee 0, COD fee 0, round_off 0 ----------
  select sum((l ->> 'line_total')::bigint)::bigint into v_items_total from jsonb_array_elements(v_lines) l;
  v_grand := v_items_total;   -- items - discount(0) + delivery_fee(0, [TBD]) + cod_fee(0, [TBD - client]) + round_off(0)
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
                           fee_config_snapshot, placed_idem_key, placed_at, expires_at)
  values (v_order_id, v_order_no, v_uid, 'pending_payment', p_payment_method, v_state,
          jsonb_build_object('name', v_addr.name, 'phone_e164', v_addr.phone_e164, 'line1', v_addr.line1, 'line2', v_addr.line2,
                             'landmark', v_addr.landmark, 'city', v_addr.city, 'state_code', v_state,
                             'pincode', v_addr.pincode::text, 'address_id', v_addr.id),
          v_items_total, 0, 0, 0, 0, v_grand,
          jsonb_build_object('config_value_ids', v_cfg_ids, 'commission_rate_ids', v_rate_ids,
                             'hsn_rate_ids', '[]'::jsonb, 'fee_band_ids', '[]'::jsonb, 'tax_mode', 'placeholder_no_gst'),
          v_placed_key, v_now, v_now + (v_hold_minutes * interval '1 minute'));

  -- ---------- one shipment per (order x seller); one delivery mode per seller, so per (seller x mode) ----------
  for v_ship in
    select (l ->> 'seller_id')::uuid as seller_id, min(l ->> 'delivery_mode') as delivery_mode,
           sum((l ->> 'line_total')::bigint)::bigint as total
      from jsonb_array_elements(v_lines) l
     group by 1 order by 1
  loop
    v_ship_id := gen_random_uuid();
    insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, cod_amount_paise)
    values (v_ship_id, v_order_id, v_ship.seller_id, v_ship.delivery_mode, 'pending_payment', p_payment_method,
            case when v_prepaid then 0 else v_ship.total end);
    insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source)
    values (v_ship_id, null, 'pending_payment', v_uid, 'customer', 'order_placed', 'rpc');
    v_ship_ids := v_ship_ids || jsonb_build_object(v_ship.seller_id::text, v_ship_id);
    v_ship_out := v_ship_out || jsonb_build_array(jsonb_build_object(
      'shipment_id', v_ship_id, 'seller_id', v_ship.seller_id, 'delivery_mode', v_ship.delivery_mode,
      'status', 'pending_payment', 'cod_amount_paise', case when v_prepaid then 0 else v_ship.total end));
  end loop;

  -- ---------- immutable item snapshot rows + shipment items ----------
  for v_l in select t.e as e from jsonb_array_elements(v_lines) with ordinality as t(e, n) order by t.n loop
    v_item_id := gen_random_uuid();
    insert into oms.order_item (
      id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, sku_attributes, customisation_values,
      seller_legal_name, seller_tax_id, tax_segment, hsn, gst_rate_bps, hsn_rate_id, place_of_supply_state,
      mrp_paise, unit_price_paise, discount_alloc_paise, taxable_value_paise, cgst_paise, sgst_paise, igst_paise,
      round_off_paise, line_total_paise, commission_rate_bps, commission_rate_id, fee_config_version,
      stock_type, lead_time_days, return_policy, delivery_mode, promise_at)
    values (
      v_item_id, v_order_id, (v_l.e ->> 'line_no')::smallint, (v_l.e ->> 'seller_id')::uuid,
      (v_l.e ->> 'product_id')::uuid, (v_l.e ->> 'sku_id')::uuid, (v_l.e ->> 'qty')::int,
      jsonb_build_object('en', v_l.e ->> 'title'), v_l.e -> 'variant', v_l.e -> 'customisation',
      v_l.e ->> 'legal_name', v_l.e ->> 'tax_id', v_l.e ->> 'segment', v_l.e ->> 'hsn',
      0, null, v_state,                                              -- PLACEHOLDER [VERIFY - CA]: gst_rate_bps 0, no hsn_rate row
      (v_l.e ->> 'mrp')::bigint, (v_l.e ->> 'unit')::bigint, 0,
      (v_l.e ->> 'line_total')::bigint, 0, 0, 0,                      -- taxable = line total; cgst/sgst/igst = 0 (placeholder)
      0, (v_l.e ->> 'line_total')::bigint,
      (v_l.e ->> 'commission_bps')::int, (v_l.e ->> 'commission_rate_id')::bigint, 'm1-placeholder-no-gst',
      v_l.e ->> 'stock_type', (v_l.e ->> 'lead_time_days')::int, v_l.e -> 'return_policy', v_l.e ->> 'delivery_mode', null);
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
    'items_total_paise', v_items_total, 'discount_paise', 0, 'delivery_fee_paise', 0, 'cod_fee_paise', 0,
    'round_off_paise', 0, 'grand_total_paise', v_grand, 'expires_at', v_now + (v_hold_minutes * interval '1 minute'),
    'tax_mode', 'placeholder_no_gst', 'shipments', v_ship_out);
  update platform.idempotency_key
     set status = 'completed', response_code = 200, response_body = v_response
   where scope = v_scope and key = p_idempotency_key;
  return v_response;
end $$;

-- Privileges: authenticated only. The function is owned by the migrating role (postgres); anon/service_role/PUBLIC revoked.
revoke all on function api.place_order(text, text, uuid, bigint) from public, anon, service_role;
grant execute on function api.place_order(text, text, uuid, bigint) to authenticated;

-- The definer (postgres) reaches platform.emit_outbox_event through its r_platform membership; the explicit grants below
-- (same pattern as 0009 for inventory) remove any dependence on role inheritance for the function and schema.
grant usage on schema platform to postgres;
grant execute on function platform.emit_outbox_event(text, text, text, jsonb, uuid) to postgres;


-- ===== 2. api.dev_simulate_payment (DEV ONLY) =====
-- !!! DEV ONLY. DROP THIS FUNCTION BEFORE PRODUCTION (owner: log it in docs/DBSCHEMA.md 29.1) !!!
-- Why it exists: on the MOCK provider there is no payment page, no signed webhook and no worker path in the browser. This function lets
-- the storefront pay page (and Playwright tests) complete or fail a mock payment as the customer, by calling the SAME worker-only
-- functions the real webhook path will call (api.apply_payment_captured / api.apply_payment_failed, 0039, unchanged).
-- Guards, in order:
--   * authenticated only (anon / service_role / PUBLIC revoked); no user id parameter, the caller is auth.uid();
--   * dev_only: refuses unless platform.config_value has key 'env.name', scope 'global', value "dev", valid now (the marker that
--     supabase/seed/dev_demo.sql also requires). A production database has no such row, so the function is inert there even if
--     it were forgotten;
--   * not_found: the order must belong to the caller (another customer's order and a missing one look identical);
--   * invalid_state: the order must be prepaid and pending_payment;
--   * no_payment_intent: an open (created / pending) intent from api.create_payment_intent must exist (a failed intent is reopened by
--     calling create_payment_intent again);
--   * provider_not_supported: the intent must be a mock one.
-- 'captured' reports the intent's exact amount with a generated mock payment id; 'failed' reports a mock decline. The result is the
-- jsonb of the worker function plus 'outcome' and the resulting 'order_status'.
-- Error codes (P0001): not_authenticated, dev_only, invalid_input, not_found, invalid_state, no_payment_intent, provider_not_supported.
create or replace function api.dev_simulate_payment(p_order_id uuid, p_outcome text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_order   oms."order"%rowtype;
  v_pi      payments.payment_intent%rowtype;
  v_pay_id  text;
  v_res     jsonb;
  v_status  text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if not exists (select 1 from platform.config_value c
                  where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()) then
    raise exception 'dev_only' using errcode = 'P0001';
  end if;
  if p_order_id is null or p_outcome is null or p_outcome not in ('captured', 'failed') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'order id and outcome (captured or failed) are required';
  end if;

  select * into v_order from oms."order" o where o.id = p_order_id and o.customer_id = v_uid;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_order.payment_method <> 'prepaid' or v_order.status <> 'pending_payment' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'order is ' || v_order.payment_method || ' / ' || v_order.status;
  end if;

  select * into v_pi from payments.payment_intent i
   where i.order_id = p_order_id and i.status in ('created', 'pending')
   order by i.created_at desc limit 1;
  if not found then
    raise exception 'no_payment_intent' using errcode = 'P0001';
  end if;
  if v_pi.pa_provider <> 'mock' or v_pi.pa_order_id is null then
    raise exception 'provider_not_supported' using errcode = 'P0001';
  end if;

  v_pay_id := 'mock_pay_' || replace(gen_random_uuid()::text, '-', '');
  if p_outcome = 'captured' then
    v_res := api.apply_payment_captured(v_pi.pa_provider, v_pi.pa_order_id, v_pay_id, v_pi.amount_paise, 'upi');
  else
    v_res := api.apply_payment_failed(v_pi.pa_provider, v_pi.pa_order_id, v_pay_id, 'mock_declined');
  end if;

  select o.status into v_status from oms."order" o where o.id = p_order_id;
  return v_res || jsonb_build_object('outcome', p_outcome, 'order_status', v_status);
end $$;

revoke all on function api.dev_simulate_payment(uuid, text) from public, anon, authenticated, service_role;
grant execute on function api.dev_simulate_payment(uuid, text) to authenticated;

-- ===== 3. Seller visibility: unpaid prepaid orders are hidden (api.seller_orders, api.get_seller_order) =====
-- 0036 returned every shipment of the seller. A prepaid order stays pending_payment (and its shipments pending_payment) until capture,
-- so the seller would see, and be asked to act on, an order that may never be paid. Hidden: shipments of prepaid orders whose order is
-- pending_payment / payment_failed / payment_expired. COD behaviour is unchanged (the filter does not touch COD orders). Signatures,
-- volatility, owner and grants are those of 0036. api.seller_accept_shipment / reject (0038) already refuse any shipment that is not
-- 'confirmed' with invalid_state and change nothing, so they are not touched.
create or replace function api.seller_orders(p_limit int default 20, p_offset int default 0, p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_ids   uuid[];
  v_limit int;
  v_total bigint;
  v_items jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_limit is null or p_limit < 1 or p_offset is null or p_offset < 0
     or (p_status is not null and length(btrim(p_status)) = 0) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, 50);
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);

  select count(*) into v_total
    from oms.shipment s
    join oms."order" o on o.id = s.order_id
   where s.seller_id = any (v_ids) and (p_status is null or s.status = p_status)
     and not (o.payment_method = 'prepaid' and o.status in ('pending_payment', 'payment_failed', 'payment_expired'));

  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', p.id, 'order_no', p.order_no, 'status', p.status, 'delivery_mode', p.delivery_mode,
           'payment_method', p.payment_method, 'cod_amount_paise', p.cod_amount_paise,
           'total_paise', c.total, 'item_count', c.n, 'placed_at', p.placed_at)
         order by p.created_at desc, p.id desc), '[]'::jsonb)
    into v_items
    from (select s.id, s.created_at, s.status, s.delivery_mode, s.payment_method, s.cod_amount_paise,
                 o.order_no, o.placed_at
            from oms.shipment s
            join oms."order" o on o.id = s.order_id
           where s.seller_id = any (v_ids) and (p_status is null or s.status = p_status)
             and not (o.payment_method = 'prepaid' and o.status in ('pending_payment', 'payment_failed', 'payment_expired'))
           order by s.created_at desc, s.id desc
           limit v_limit offset p_offset) p
    left join lateral (
      select coalesce(sum(i.line_total_paise), 0)::bigint as total, coalesce(sum(si.qty), 0)::int as n
        from oms.shipment_item si
        join oms.order_item i on i.id = si.order_item_id
       where si.shipment_id = p.id) c on true;

  return jsonb_build_object('total', v_total, 'limit', v_limit, 'offset', p_offset, 'items', v_items);
end $$;

create or replace function api.get_seller_order(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_ids   uuid[];
  v_s     oms.shipment%rowtype;
  v_o     record;
  v_items jsonb;
  v_total bigint;
  v_n     int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_shipment_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);

  select * into v_s from oms.shipment s where s.id = p_shipment_id and s.seller_id = any (v_ids);
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select o.order_no, o.placed_at, o.payment_method, o.status into v_o from oms."order" o where o.id = v_s.order_id;
  -- 0041: a prepaid order that is not paid yet is invisible to the seller (same answer as a missing shipment)
  if v_o.payment_method = 'prepaid' and v_o.status in ('pending_payment', 'payment_failed', 'payment_expired') then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  -- only the items attached to THIS shipment (one seller by construction); i.seller_id = v_s.seller_id is belt and braces
  select coalesce(jsonb_agg(jsonb_build_object(
           'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'),
           'variant', i.sku_attributes, 'qty', si.qty,
           'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise)
         order by i.line_no), '[]'::jsonb),
         coalesce(sum(i.line_total_paise), 0)::bigint, coalesce(sum(si.qty), 0)::int
    into v_items, v_total, v_n
    from oms.shipment_item si
    join oms.order_item i on i.id = si.order_item_id
   where si.shipment_id = v_s.id and i.seller_id = v_s.seller_id;

  return jsonb_build_object(
    'shipment_id', v_s.id, 'order_no', v_o.order_no, 'status', v_s.status, 'delivery_mode', v_s.delivery_mode,
    'payment_method', v_s.payment_method, 'cod_amount_paise', v_s.cod_amount_paise,
    'total_paise', v_total, 'item_count', v_n, 'placed_at', v_o.placed_at, 'promise_at', v_s.promise_at,
    'items', v_items);
end $$;

revoke all on function api.seller_orders(int, int, text)   from public, anon, authenticated, service_role;
revoke all on function api.get_seller_order(uuid)          from public, anon, authenticated, service_role;
grant execute on function api.seller_orders(int, int, text) to authenticated;
grant execute on function api.get_seller_order(uuid)        to authenticated;

-- ===== 4. api.expire_unpaid_prepaid_orders (worker / cron) =====
-- 05 s29 "reservation expires before capture": inventory.sweep_expired_reservations (0009, every minute) expires the held reservations
-- of an unpaid order; this function then moves the ORDER to payment_expired. Picks prepaid orders still pending_payment that have no
-- 'held' reservation left (expired by the sweeper, or released). Per order, in one transaction: order -> payment_expired (version + 1),
-- the open payment intent (created / pending) -> expired, outbox order.payment_expired. A late capture still works afterwards
-- (0039 takes the late-capture path for payment_expired). Shipments are left pending_payment (the shipment machine has no expiry edge;
-- sellers never see them, section 3). Idempotent: only pending_payment orders are selected. Batched (p_limit, default 100); rows are
-- locked FOR UPDATE SKIP LOCKED so an overlapping run or a capture in progress is never blocked. Returns the number expired.
create or replace function api.expire_unpaid_prepaid_orders(p_limit int default 100) returns int
language plpgsql security definer set search_path = '' as $$
declare
  r   record;
  v_n int := 0;
begin
  if p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  for r in
    select o.id, o.order_no
      from oms."order" o
     where o.payment_method = 'prepaid' and o.status = 'pending_payment'
       and not exists (select 1 from inventory.reservation v where v.order_id = o.id and v.status = 'held')
     order by o.placed_at, o.id
     limit p_limit
       for update of o skip locked
  loop
    update oms."order" set status = 'payment_expired', version = version + 1 where id = r.id;
    update payments.payment_intent set status = 'expired', version = version + 1
     where order_id = r.id and status in ('created', 'pending');
    perform platform.emit_outbox_event('order', r.id::text, 'order.payment_expired',
      jsonb_build_object('order_id', r.id, 'order_no', r.order_no, 'payment_method', 'prepaid', 'status', 'payment_expired'), null);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

revoke all on function api.expire_unpaid_prepaid_orders(int) from public, anon, authenticated, service_role;
grant execute on function api.expire_unpaid_prepaid_orders(int) to r_worker, postgres;

-- pg_cron, every minute, same style as 'sweep-expired-reservations' (0009); cron.schedule by name replaces an existing job, so a rerun is safe.
select cron.schedule('expire-unpaid-prepaid-orders', '* * * * *', $$select api.expire_unpaid_prepaid_orders()$$);
