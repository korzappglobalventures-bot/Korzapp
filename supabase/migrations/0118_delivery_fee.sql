-- 0118_delivery_fee (DBSCHEMA C-122). Part B of checkout delivery: the delivery fee, per shop, for SELF (PICKUP is always free).
-- Source: PRD 5.9, docs/03 decision log, 0061 / 0082 (seller fee, free-above, zone fee, the Korza cap), 0109 (Part A).
-- Rule (parties.delivery_fee, the ONE place): SELF fee = the fee of the active zone that holds the pincode when it has one, else the
-- seller's self_fee_paise, else 0; 0 when the shop's items subtotal is at or above self_free_above_paise; capped by the approved config
-- delivery.self_fee_cap_paise when that row exists (no row = no cap, [TBD client]); PICKUP 0; HYPERLOCAL and COURIER are never offered.
-- Owner answers (recommended, all [TBD client] / [VERIFY CA] where marked): the fee is refunded when an order is cancelled before dispatch
-- and when a seller rejects the shipment; a RETURN does not refund it (returns rules do not exist, not touched); COD collects it at the door
-- (shipment cod amount = items + fee); it is a separate invoice line with 0 tax [VERIFY - CA]; it passes to the seller for SELF with no
-- commission. GST on the fee stays the 0 placeholder (C-25).
-- Stored: oms.shipment.delivery_fee_paise (new, default 0) and oms.order.delivery_fee_paise = the sum; order_total_identity already allows it.
-- With a fee of 0 everywhere (every seller today) every total, cod amount, refund and ledger line is exactly what it was.
-- Replaced functions (each from its LATEST text): api.place_order (0109), api.checkout_preview (0109), api.get_my_order (0109),
-- api.get_seller_order (0109), api.admin_order_detail (0113), api.seller_reject_shipment (0090), api.seller_earnings (0089),
-- parties.finance_on_delivered (0073). New: parties.delivery_fee, tax.invoice fee triggers. Old callers keep working: no signature changes.
-- Old storefront + new database: an order for a shop that now has a fee is refused with price_changed (its expected total has no fee).
set lock_timeout = '5s';

alter table oms.shipment add column delivery_fee_paise bigint not null default 0 check (delivery_fee_paise >= 0);

create function parties.delivery_fee(p_seller_id uuid, p_pincode text, p_mode text, p_subtotal bigint) returns bigint
language plpgsql stable security definer set search_path = '' as $$
declare
  d      parties.seller_delivery_settings%rowtype;
  v_zfee bigint;
  v_fee  bigint;
  v_cap  bigint;
begin
  if p_mode is distinct from 'SELF' then return 0; end if;          -- PICKUP is free; HYPERLOCAL and COURIER are never offered
  select * into d from parties.seller_delivery_settings where seller_id = p_seller_id;
  if not found then return 0; end if;
  select z.fee_paise into v_zfee
    from parties.self_delivery_zone z
   where z.seller_id = p_seller_id and z.active and p_pincode = any (z.pincodes)
   order by z.id limit 1;                                            -- overlapping pincodes are refused when zones are saved
  v_fee := coalesce(v_zfee, d.self_fee_paise, 0);
  if d.self_free_above_paise is not null and coalesce(p_subtotal, 0) >= d.self_free_above_paise then
    return 0;
  end if;
  v_cap := parties.self_fee_cap();                                   -- no approved row = no cap
  if v_cap is not null then v_fee := least(v_fee, v_cap); end if;
  return greatest(v_fee, 0);
end $$;
alter function parties.delivery_fee(uuid, text, text, bigint) owner to postgres;
revoke all on function parties.delivery_fee(uuid, text, text, bigint) from public, anon, authenticated, service_role;

-- Invoice (0118): a sale document for a shipment with a fee carries it as one extra line with 0 tax, and the document totals include it.
-- Done by trigger so the two functions that issue invoices (COD confirmation, prepaid capture) stay as they are. [VERIFY - CA]: whether and how
-- the fee is taxed, and its HSN/SAC (the line carries an empty hsn until the CA decides).
create function parties.invoice_add_delivery_fee() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_fee bigint;
begin
  if new.doc_type in ('INV', 'BOS', 'SIM') and new.shipment_id is not null then
    select s.delivery_fee_paise into v_fee from oms.shipment s where s.id = new.shipment_id;
    if coalesce(v_fee, 0) > 0 then
      new.taxable_paise := new.taxable_paise + v_fee;
      new.total_paise := new.total_paise + v_fee;
    end if;
  end if;
  return new;
end $$;
create function parties.invoice_add_delivery_fee_line() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_fee bigint;
begin
  if new.doc_type in ('INV', 'BOS', 'SIM') and new.shipment_id is not null then
    select s.delivery_fee_paise into v_fee from oms.shipment s where s.id = new.shipment_id;
    if coalesce(v_fee, 0) > 0 then
      insert into tax.invoice_line (invoice_id, order_item_id, description, hsn, qty, taxable_paise, gst_rate_bps)
      values (new.id, null, 'Delivery charge', '', 1, v_fee, 0);
    end if;
  end if;
  return null;
end $$;
alter function parties.invoice_add_delivery_fee() owner to postgres;
alter function parties.invoice_add_delivery_fee_line() owner to postgres;
revoke all on function parties.invoice_add_delivery_fee() from public, anon, authenticated, service_role;
revoke all on function parties.invoice_add_delivery_fee_line() from public, anon, authenticated, service_role;
create trigger invoice_add_delivery_fee before insert on tax.invoice for each row execute function parties.invoice_add_delivery_fee();
create trigger invoice_add_delivery_fee_line after insert on tax.invoice for each row execute function parties.invoice_add_delivery_fee_line();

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
  v_grand := v_items_total + v_fee_total;   -- items - discount(0) + delivery_fee (0118) + cod_fee(0, [TBD - client]) + round_off(0)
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
          v_items_total, 0, v_fee_total, 0, 0, v_grand,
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
    'items_total_paise', v_items_total, 'discount_paise', 0, 'delivery_fee_paise', v_fee_total, 'cod_fee_paise', 0,
    'round_off_paise', 0, 'grand_total_paise', v_grand, 'expires_at', v_now + (v_hold_minutes * interval '1 minute'),
    'tax_mode', 'placeholder_no_gst', 'shipments', v_ship_out);
  update platform.idempotency_key
     set status = 'completed', response_code = 200, response_body = v_response
   where scope = v_scope and key = p_idempotency_key;
  return v_response;
end $$;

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
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select c.id into v_cart_id from cart.cart c where c.user_id = v_uid and c.status = 'active';
  v_prev := cart.preview_for(v_cart_id);
  if p_address_id is null then
    return v_prev;                                         -- exactly the old answer: no serviceability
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

create or replace function api.get_my_order(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_o         oms."order"%rowtype;
  v_items     jsonb;
  v_shipments jsonb;
  v_invoices  jsonb;
  v_refunds   jsonb;
  v_can       boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_order_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select * into v_o from oms."order" o where o.id = p_order_id and o.customer_id = v_uid;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';          -- unknown and someone else's look identical
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'),
           'sku_id', i.sku_id, 'variant', i.sku_attributes, 'customisation', i.customisation_values, 'qty', i.qty,
           'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise)
         order by i.line_no), '[]'::jsonb)
    into v_items
    from oms.order_item i where i.order_id = v_o.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', s.id, 'seller_name', sl.display_name, 'status', s.status, 'delivery_mode', s.delivery_mode,
           'slot', parties.slot_json(s.slot, s.slot_label), 'delivery_fee_paise', s.delivery_fee_paise)
         order by s.created_at, s.id), '[]'::jsonb)
    into v_shipments
    from oms.shipment s
    left join parties.seller sl on sl.id = s.seller_id
   where s.order_id = v_o.id;

  -- sale invoices only (INV / BOS / SIM); platform FEE invoices are addressed to sellers. Empty until issuing exists.
  select coalesce(jsonb_agg(jsonb_build_object('number', v.number, 'status', v.status)
                            order by v.issued_at, v.number), '[]'::jsonb)
    into v_invoices
    from tax.invoice v
   where v.order_id = v_o.id and v.doc_type in ('INV', 'BOS', 'SIM');

  -- refunds of the order's payment intent(s), newest first
  select coalesce(jsonb_agg(jsonb_build_object(
           'refund_id', f.id, 'amount_paise', f.amount_paise, 'status', f.status, 'reason', f.reason,
           'initiated_at', f.initiated_at, 'processed_at', f.processed_at)
         order by f.initiated_at desc, f.id), '[]'::jsonb)
    into v_refunds
    from payments.refund f
    join payments.payment_intent i on i.id = f.intent_id
   where i.order_id = v_o.id;

  -- mirrors the checks of api.cancel_my_order
  v_can := case
    when v_o.status = 'pending_payment' then
      exists (select 1 from oms.shipment s where s.order_id = v_o.id)
      and not exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status <> 'pending_payment')
    when v_o.status = 'confirmed' and v_o.payment_method in ('cod', 'prepaid') then
      exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status = 'confirmed')
      and not exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status not in ('confirmed', 'cancelled'))
      and (v_o.payment_method = 'cod'
           or exists (select 1 from payments.payment_intent i
                       where i.order_id = v_o.id and i.status in ('captured', 'refunded_partial')))
    else false
  end;

  return jsonb_build_object(
    'order_id', v_o.id, 'order_no', v_o.order_no, 'status', v_o.status, 'payment_method', v_o.payment_method,
    'placed_at', v_o.placed_at, 'tax_mode', 'placeholder_no_gst',
    'totals', jsonb_build_object(
      'items_paise', v_o.items_total_paise, 'delivery_fee_paise', v_o.delivery_fee_paise,
      'cod_fee_paise', v_o.cod_fee_paise, 'round_off_paise', v_o.round_off_paise,
      'grand_total_paise', v_o.grand_total_paise),
    'items', v_items, 'shipments', v_shipments, 'invoices', v_invoices, 'can_cancel', v_can, 'refunds', v_refunds);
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
  v_full  uuid[];
  v_money boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_shipment_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);
  v_full := parties.seller_ids_full();

  select * into v_s from oms.shipment s where s.id = p_shipment_id and s.seller_id = any (v_ids);
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  -- a delivery agent sees the delivery stages only, and no prices (0005: no prices, no payouts); COD cash to collect stays
  v_money := v_s.seller_id = any (v_full);
  if not v_money and v_s.status not in ('packed', 'out_for_delivery', 'ready_for_pickup', 'picked_up_by_customer', 'delivered', 'delivery_failed', 'returned_to_seller') then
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
           'variant', i.sku_attributes, 'customisation', case when v_money then i.customisation_values end, 'qty', si.qty,
           'unit_price_paise', case when v_money then i.unit_price_paise end, 'line_total_paise', case when v_money then i.line_total_paise end)
         order by i.line_no), '[]'::jsonb),
         coalesce(sum(i.line_total_paise), 0)::bigint, coalesce(sum(si.qty), 0)::int
    into v_items, v_total, v_n
    from oms.shipment_item si
    join oms.order_item i on i.id = si.order_item_id
   where si.shipment_id = v_s.id and i.seller_id = v_s.seller_id;

  return jsonb_build_object(
    'shipment_id', v_s.id, 'order_no', v_o.order_no, 'status', v_s.status, 'delivery_mode', v_s.delivery_mode,
    'payment_method', v_s.payment_method, 'cod_amount_paise', v_s.cod_amount_paise,
    'delivery_fee_paise', case when v_money then v_s.delivery_fee_paise end,
    'total_paise', case when v_money then v_total end, 'item_count', v_n, 'placed_at', v_o.placed_at, 'promise_at', v_s.promise_at,
    'slot', parties.slot_json(v_s.slot, v_s.slot_label),
    'items', v_items);
end $$;

create or replace function api.admin_order_detail(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_o         oms."order"%rowtype;
  v_customer  record;
  v_items     jsonb;
  v_shipments jsonb;
  v_invoices  jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_order_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if not (select api.has_permission('orders.view')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  select * into v_o from oms."order" o where o.id = p_order_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  select up.display_name, up.phone_e164 into v_customer
    from identity.user_profile up where up.user_id = v_o.customer_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'),
           'variant', i.sku_attributes, 'qty', i.qty, 'seller_id', i.seller_id, 'seller_name', sl.display_name,
           'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise)
         order by i.line_no), '[]'::jsonb)
    into v_items
    from oms.order_item i
    left join parties.seller sl on sl.id = i.seller_id
   where i.order_id = v_o.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', s.id, 'seller_id', s.seller_id, 'seller_name', sl.display_name, 'status', s.status,
           'delivery_mode', s.delivery_mode, 'payment_method', s.payment_method, 'cod_amount_paise', s.cod_amount_paise,
           'promise_at', s.promise_at, 'delivered_at', s.delivered_at, 'created_at', s.created_at,
           'slot', parties.slot_json(s.slot, s.slot_label), 'delivery_fee_paise', s.delivery_fee_paise)
         order by s.created_at, s.id), '[]'::jsonb)
    into v_shipments
    from oms.shipment s
    left join parties.seller sl on sl.id = s.seller_id
   where s.order_id = v_o.id;

  select coalesce(jsonb_agg(jsonb_build_object('number', v.number, 'status', v.status)
                            order by v.issued_at, v.number), '[]'::jsonb)
    into v_invoices
    from tax.invoice v
   where v.order_id = v_o.id and v.doc_type in ('INV', 'BOS', 'SIM');

  return jsonb_build_object(
    'order_id', v_o.id, 'order_no', v_o.order_no, 'status', v_o.status, 'payment_method', v_o.payment_method,
    'placed_at', v_o.placed_at, 'tax_mode', 'placeholder_no_gst',
    'customer', jsonb_build_object('name', v_customer.display_name, 'phone_e164', v_customer.phone_e164),
    'ship_to', v_o.ship_to,
    'totals', jsonb_build_object(
      'items_paise', v_o.items_total_paise, 'delivery_fee_paise', v_o.delivery_fee_paise,
      'cod_fee_paise', v_o.cod_fee_paise, 'round_off_paise', v_o.round_off_paise,
      'grand_total_paise', v_o.grand_total_paise),
    'items', v_items, 'shipments', v_shipments, 'invoices', v_invoices);
end $$;

create or replace function api.seller_reject_shipment(p_shipment_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_ids     uuid[];
  v_reason  text := btrim(p_reason);
  v_order   uuid;
  v_s       oms.shipment%rowtype;
  v_res     record;
  v_body    jsonb;
  v_live    int;
  v_pi      payments.payment_intent%rowtype;
  v_refunded bigint := 0;
  v_amt     bigint := 0;
  v_rf      jsonb;
  v_rf_id   uuid := null;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_shipment_id is null or v_reason is null or length(v_reason) = 0 or length(v_reason) > 200 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);

  select s.order_id into v_order from oms.shipment s where s.id = p_shipment_id and s.seller_id = any (v_ids);
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  -- lock order (order row first, as the confirmation does), then the shipment
  perform 1 from oms."order" o where o.id = v_order for update;
  select * into v_s from oms.shipment s where s.id = p_shipment_id and s.seller_id = any (v_ids) for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  v_body := jsonb_build_object('shipment_id', v_s.id, 'status', 'cancelled');
  if v_s.status = 'cancelled' and exists (select 1 from oms.cancellation c where c.shipment_id = v_s.id and c.cancelled_by = 'seller') then
    return v_body;                                  -- idempotent replay
  end if;
  -- confirmed -> cancelled is defined in the spec text but not seeded in oms.transition (C-23): enforced here in code
  if v_s.status <> 'confirmed' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || v_s.status;
  end if;
  if v_s.payment_method not in ('cod', 'prepaid') then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'unknown payment method ' || v_s.payment_method;
  end if;

  -- live shipments left after this reject (decides whether the order closes, and the size of a prepaid refund)
  select count(*)::int into v_live from oms.shipment s where s.order_id = v_s.order_id and s.status <> 'cancelled' and s.id <> v_s.id;

  if v_s.payment_method = 'prepaid' then
    -- the captured intent of the order is locked (same lock api.request_refund takes); the refund is this shipment's order lines,
    -- or the whole remainder when this is the last live shipment
    select * into v_pi from payments.payment_intent i
     where i.order_id = v_s.order_id and i.status in ('captured', 'refunded_partial')
     order by i.created_at desc, i.id limit 1
       for update;
    if not found then
      raise exception 'invalid_state' using errcode = 'P0001', detail = 'prepaid shipment has no captured payment';
    end if;
    select coalesce(sum(f.amount_paise), 0)::bigint into v_refunded
      from payments.refund f where f.intent_id = v_pi.id and f.status <> 'failed';
    if v_live = 0 then
      v_amt := v_pi.amount_paise - v_refunded;
    else
      -- this shipment's items plus its own delivery fee (0118); the last live shipment refunds the whole remainder above
      select coalesce(sum(oi.line_total_paise), 0)::bigint + v_s.delivery_fee_paise into v_amt
        from oms.shipment_item si join oms.order_item oi on oi.id = si.order_item_id
       where si.shipment_id = v_s.id;
    end if;
  end if;

  -- stock: release the order's reservations for this shipment's SKUs, locked in the sweeper's order first
  perform 1 from inventory.reservation r
   where r.order_id = v_s.order_id
     and r.sku_id in (select oi.sku_id from oms.shipment_item si join oms.order_item oi on oi.id = si.order_item_id where si.shipment_id = v_s.id)
   order by r.sku_id, r.location_id, r.id
     for update;
  for v_res in
    select r.id from inventory.reservation r
     where r.order_id = v_s.order_id
       and r.sku_id in (select oi.sku_id from oms.shipment_item si join oms.order_item oi on oi.id = si.order_item_id where si.shipment_id = v_s.id)
     order by r.sku_id, r.location_id, r.id
  loop
    perform inventory.release(v_res.id);
  end loop;

  if v_s.payment_method = 'cod' then
    -- ledger: void the pending COD entry of 0035 (nothing was posted). No entry exists when the commission rounded to 0.
    begin
      perform ledger.resolve_entry_by_key('cod_pending:' || v_s.id::text, 'voided', v_uid);
    exception when sqlstate 'P0001' then
      if sqlerrm not like 'not_found: key%' then
        raise;
      end if;
    end;
  elsif v_amt > 0 then
    -- money: proportional refund of the captured payment (two-phase: refund row + pending ledger entry now, provider call later)
    begin
      v_rf := api.request_refund(v_pi.id, 'cancel', v_amt, v_s.id, 'rf_reject_' || v_s.id::text);
    exception when sqlstate 'P0001' then
      if sqlerrm like 'refund_exceeds_captured%' then
        raise exception 'invalid_state' using errcode = 'P0001', detail = 'refund exceeds the captured amount';
      end if;
      raise;
    end;
    v_rf_id := (v_rf ->> 'refund_id')::uuid;
  end if;

  update oms.shipment set status = 'cancelled', version = version + 1 where id = v_s.id;
  insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
  values (v_s.id, 'confirmed', 'cancelled', v_uid, 'seller', v_reason, 'rpc', jsonb_build_object('seller_id', v_s.seller_id));
  insert into oms.cancellation (id, shipment_id, cancelled_by, reason_code, reason_text, stock_released, refund_id, seller_penalty)
  values (gen_random_uuid(), v_s.id, 'seller', 'seller_rejected', v_reason, true, v_rf_id, true);

  -- order: cancelled only when no shipment of it is left alive (order machine [TBD], enforced in code)
  if v_live = 0 then
    update oms."order" set status = 'cancelled', version = version + 1 where id = v_s.order_id and status = 'confirmed';
  end if;

  perform platform.emit_outbox_event(
    'shipment', v_s.id::text, 'shipment.seller_rejected',
    jsonb_build_object('shipment_id', v_s.id, 'order_id', v_s.order_id, 'seller_id', v_s.seller_id, 'status', 'cancelled',
                       'reason', v_reason, 'seller_penalty', true, 'order_cancelled', v_live = 0),
    v_uid);

  return v_body;
end $$;

create or replace function api.seller_earnings(p_limit int default 25, p_after jsonb default null, p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_ids uuid[]; v_id uuid; v_limit int; v_ts timestamptz; v_sid uuid;
  v_bal jsonb; v_tot jsonb; v_items jsonb; v_next jsonb; v_n int;
  c_progress constant text[] := array['confirmed','seller_accepted','in_production','ready','packed','out_for_delivery','partner_booked',
                                      'partner_assigned','mode_changed','ready_for_pickup','ready_to_ship','picked_up','in_transit'];
  c_delivered constant text[] := array['delivered','picked_up_by_customer','settlement_eligible'];
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin
      v_ts := (p_after ->> 'created_at')::timestamptz; v_sid := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001';
    end;
    if v_ts is null or v_sid is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  if cardinality(v_ids) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_seller_id is null then
    if cardinality(v_ids) > 1 then
      raise exception 'seller_selection_required' using errcode = 'P0001', detail = array_to_string(v_ids, ',');
    end if;
    v_id := v_ids[1];
  elsif not (p_seller_id = any (v_ids)) then
    raise exception 'invalid_input' using errcode = 'P0001';
  else
    v_id := p_seller_id;
  end if;

  select coalesce(jsonb_object_agg(x.code, jsonb_build_object('posted_paise', x.posted, 'pending_paise', x.pending)), '{}'::jsonb) into v_bal
    from (select a.code, coalesce(sum(b.posted_paise), 0)::bigint as posted, coalesce(sum(b.pending_paise), 0)::bigint as pending
            from ledger.account a left join ledger.account_balance b on b.account_id = a.id
           where a.owner_type = 'seller' and a.owner_id = v_id group by a.code) x;

  with sh as (
    select s.id, s.status, s.delivery_fee_paise as fee,
           coalesce(sum(i.line_total_paise), 0)::bigint as sales,
           coalesce(sum((i.line_total_paise * i.commission_rate_bps::bigint) / 10000), 0)::bigint as commission
      from oms.shipment s
      left join oms.shipment_item si on si.shipment_id = s.id
      left join oms.order_item i on i.id = si.order_item_id and i.seller_id = s.seller_id
     where s.seller_id = v_id group by s.id, s.status, s.delivery_fee_paise
  )
  select jsonb_build_object(
           'in_progress', jsonb_build_object('shipments', count(*) filter (where status = any (c_progress)),
              'sales_paise', coalesce(sum(sales) filter (where status = any (c_progress)), 0),
              'commission_paise', coalesce(sum(commission) filter (where status = any (c_progress)), 0),
              'net_paise', coalesce(sum(sales - commission) filter (where status = any (c_progress)), 0),
               'delivery_fee_paise', coalesce(sum(fee) filter (where status = any (c_progress)), 0)),
           'delivered', jsonb_build_object('shipments', count(*) filter (where status = any (c_delivered)),
              'sales_paise', coalesce(sum(sales) filter (where status = any (c_delivered)), 0),
              'commission_paise', coalesce(sum(commission) filter (where status = any (c_delivered)), 0),
              'net_paise', coalesce(sum(sales - commission) filter (where status = any (c_delivered)), 0),
               'delivery_fee_paise', coalesce(sum(fee) filter (where status = any (c_delivered)), 0)),
           'not_counted', count(*) filter (where not (status = any (c_progress) or status = any (c_delivered)))) into v_tot
    from sh;

  with page as (
    select s.id, s.created_at, s.status, s.payment_method, s.delivery_mode, s.order_id, s.delivery_fee_paise
      from oms.shipment s
     where s.seller_id = v_id and (p_after is null or (s.created_at, s.id) < (v_ts, v_sid))
     order by s.created_at desc, s.id desc limit v_limit + 1
  ), shown as (select * from page order by created_at desc, id desc limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', p.id, 'order_no', o.order_no, 'status', p.status, 'payment_method', p.payment_method,
           'delivery_mode', p.delivery_mode, 'counted', p.status = any (c_progress) or p.status = any (c_delivered),
           'sales_paise', m.sales, 'commission_paise', m.commission, 'net_paise', m.sales - m.commission,
           'delivery_fee_paise', p.delivery_fee_paise,
           'created_at', p.created_at) order by p.created_at desc, p.id desc), '[]'::jsonb),
         (select count(*) from page)
    into v_items, v_n
    from shown p
    join oms."order" o on o.id = p.order_id
    cross join lateral (
      select coalesce(sum(i.line_total_paise), 0)::bigint as sales,
             coalesce(sum((i.line_total_paise * i.commission_rate_bps::bigint) / 10000), 0)::bigint as commission
        from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id and i.seller_id = v_id
       where si.shipment_id = p.id) m;

  if v_n > v_limit then
    v_next := jsonb_build_object('created_at', v_items -> (v_limit - 1) ->> 'created_at', 'id', v_items -> (v_limit - 1) ->> 'shipment_id');
  end if;
  return jsonb_build_object('seller_id', v_id, 'balances', v_bal, 'totals', v_tot, 'items', v_items, 'next', v_next);
end $$;

create or replace function parties.finance_on_delivered() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  s oms.shipment%rowtype; o oms."order"%rowtype; v_sales bigint; v_comm bigint; v_actor uuid; v_fee bigint;
  v_key text; v_status text;
begin
  if new.to_status not in ('delivered', 'picked_up_by_customer') then return null; end if;
  select * into s from oms.shipment where id = new.shipment_id;
  if not found then return null; end if;
  select * into o from oms."order" where id = s.order_id;
  v_actor := coalesce(new.actor_id, '00000000-0000-7000-8000-000000000001'::uuid);
  select coalesce(sum(i.line_total_paise), 0)::bigint, coalesce(sum((i.line_total_paise * i.commission_rate_bps::bigint) / 10000), 0)::bigint
    into v_sales, v_comm
    from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id where si.shipment_id = s.id;
  v_fee := s.delivery_fee_paise;   -- 0118: a prepaid fee was captured with the order, so it leaves the customer liability and reaches the seller (no commission on it)
  perform ledger.ensure_seller_accounts(s.seller_id);

  if s.payment_method = 'cod' then
    if v_comm > 0 then
      v_key := 'cod_pending:' || s.id::text;
      select e.status into v_status from ledger.journal_key k
        join ledger.journal_entry e on e.id = k.entry_id and e.created_at = k.entry_created_at where k.idempotency_key = v_key;
      if v_status = 'pending' then
        perform ledger.resolve_entry_by_key(v_key, 'posted', v_actor);
      elsif v_status is null then
        v_key := 'cod_delivered:' || s.id::text;
        perform ledger.post_entry(v_key, 'fee', 'posted', now(), 'shipment', s.id::text,
          jsonb_build_array(jsonb_build_object('account', 'seller_receivable', 'owner_id', s.seller_id, 'd', v_comm),
                            jsonb_build_object('account', 'commission_revenue', 'c', v_comm)), v_actor);
      end if;
      insert into ledger.seller_receivable (seller_id, shipment_id, commission_paise, outstanding_paise, since, journal_key)
      values (s.seller_id, s.id, v_comm, v_comm, now(), v_key) on conflict (shipment_id) do nothing;
    end if;
  else
    if v_sales + v_fee > 0 then
      perform ledger.ensure_customer_account(o.customer_id);
      perform ledger.post_entry('delivered:' || s.id::text, 'sale', 'posted', now(), 'shipment', s.id::text,
        (select jsonb_agg(l) from (
           select jsonb_build_object('account', 'customer_order_liability', 'owner_id', o.customer_id, 'd', v_sales + v_fee) as l
           union all select jsonb_build_object('account', 'seller_payable', 'owner_id', s.seller_id, 'c', v_sales + v_fee - v_comm) where v_sales + v_fee - v_comm > 0
           union all select jsonb_build_object('account', 'commission_revenue', 'c', v_comm) where v_comm > 0) q), v_actor);
    end if;
  end if;
  return null;
end $$;

-- owners and grants restated (create or replace keeps them; stated so the file is self-contained)
alter function api.place_order(text, text, uuid, bigint, jsonb)            owner to postgres;
alter function api.checkout_preview(uuid)                                  owner to postgres;
alter function api.get_my_order(uuid)                                      owner to postgres;
alter function api.get_seller_order(uuid)                                  owner to postgres;
alter function api.admin_order_detail(uuid)                                owner to postgres;
alter function parties.finance_on_delivered()                              owner to postgres;
revoke all on function api.place_order(text, text, uuid, bigint, jsonb)    from public, anon, service_role;
grant execute on function api.place_order(text, text, uuid, bigint, jsonb) to authenticated;
revoke all on function api.checkout_preview(uuid)                          from public, anon, service_role;
grant execute on function api.checkout_preview(uuid)                       to authenticated;
