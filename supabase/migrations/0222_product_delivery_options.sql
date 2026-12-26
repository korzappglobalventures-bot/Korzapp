-- 0222_product_delivery_options (DBSCHEMA C-225). Wave 3, lane 3A item 3: the product page's delivery card lists, for the visitor's pincode, every mode the
-- shop offers right now and its fee (rider and courier included), read from the ONE rule that checkout uses.
-- Source: docs/03-PRD.md 4.1 (delivery on the product page), 0109 / 0173 / 0211 (parties.delivery_offer, parties.delivery_fee), 0141 (api.delivery_availability).
--
-- api.product_delivery_options(p_seller_id, p_pincode) -> {seller_id, pincode, modes[], recommended, reason}
--   modes[]  = [{mode, fee_paise, free_above_paise}] in the order delivery_offer gives them (SELF, PICKUP, HYPERLOCAL, COURIER); empty when the shop offers
--              nothing to this pincode (then `reason` is the rule's own reason, e.g. outside_zone, hyperlocal_quote_pending) or when the seller is unknown or not
--              approved (then reason is null: the same answer as a shop with nothing to offer, so existence is not leaked).
--   fee_paise = parties.delivery_fee(seller, pincode, mode, 0): the fee for this shop ON ITS OWN. A cart that reaches the shop's free-delivery amount pays 0
--              at checkout; free_above_paise (SELF only, else null) tells the card so. The final fee is always the one checkout shows.
--   No promise date, no ETA and no cut-off or slot: those are not built for the product page (the card keeps its "timing is shown at checkout" line).
--   Rider (HYPERLOCAL) appears only when the rule already has a fresh serviceable quote for the route; the product page never asks for a quote.
-- Read only, no write, no audit row. EXECUTE: anon and authenticated (the product page is public). Errors (P0001): invalid_input (null seller, pincode that is not six
-- digits). Replaces nothing: parties.delivery_offer and parties.delivery_fee are only CALLED here (another lane owns them this wave).
set lock_timeout = '5s';

create function api.product_delivery_options(p_seller_id uuid, p_pincode text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_offer  jsonb;
  v_modes  jsonb := '[]'::jsonb;
  v_mode   text;
  v_free   bigint;
begin
  if p_seller_id is null or p_pincode is null or p_pincode !~ '^[1-9][0-9]{5}$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if not exists (select 1 from parties.seller s where s.id = p_seller_id and s.status = 'approved') then
    return jsonb_build_object('seller_id', p_seller_id, 'pincode', p_pincode, 'modes', '[]'::jsonb, 'recommended', null, 'reason', null);
  end if;

  v_offer := parties.delivery_offer(p_seller_id, p_pincode);
  select d.self_free_above_paise into v_free from parties.seller_delivery_settings d where d.seller_id = p_seller_id;

  for v_mode in select jsonb_array_elements_text(v_offer -> 'offered') loop
    v_modes := v_modes || jsonb_build_array(jsonb_build_object(
      'mode', v_mode,
      'fee_paise', parties.delivery_fee(p_seller_id, p_pincode, v_mode, 0),
      'free_above_paise', case when v_mode = 'SELF' then v_free end));
  end loop;

  return jsonb_build_object('seller_id', p_seller_id, 'pincode', p_pincode, 'modes', v_modes,
                            'recommended', v_offer -> 'recommended', 'reason', v_offer -> 'reason');
end $$;

revoke all on function api.product_delivery_options(uuid, text) from public, service_role;
grant execute on function api.product_delivery_options(uuid, text) to anon, authenticated;
