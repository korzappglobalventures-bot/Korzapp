-- 0217_cart_line_cards: product photo, product link and shop name for the lines of a cart, one batched read.
-- docs/DBSCHEMA.md C-217 (DESIGN 2.1 cart, BRAND 8). Depends on 0007 (catalog.product, sku, listing, media), 0006 (parties.seller).
--
-- Why a separate read and not a change to cart.preview_for / api.get_cart: those carry prices, stock, coupons and feed place_order; adding
-- display fields there would mean replacing money code for a picture. This function returns display data only, for any cart (account or guest),
-- given the SKU ids the caller already holds from get_cart / guest_cart_preview.
--
-- api.cart_line_cards(p_sku_ids uuid[]) -> jsonb array, one object per known SKU (order by sku_id):
--   sku_id, seller_id,
--   seller_name   the shop's display name (public on every product card already),
--   seller_slug   only when the seller is 'approved' (the shop page exists), else null,
--   product_slug  only when the product page is public NOW, the same rule as api.get_product: listing 'live', product 'published', category
--                 active, seller 'approved'; else null (the line shows no link),
--   image         {path, alt} of the main ready photo (lowest position, as search.live_rows picks it), or null.
-- A SKU whose product was never public (status 'draft', 'in_review' or 'rejected') and an unknown id are left out, so no photo or name of an
-- unpublished product can be read by guessing ids. Paused and archived products were public once: a customer who has one in the cart still sees
-- its photo and shop name, without a link. Never returned: price, stock, seller id of anyone else, person, address or tax identifier.
-- Up to 100 ids per call (a guest cart holds at most cart.guest_max_lines, default 50), else invalid_input. Granted to anon (guest cart) and
-- authenticated; not to service_role or PUBLIC.
--
-- Errors (SQLSTATE P0001, message = code): invalid_input.
set lock_timeout = '5s';

create function api.cart_line_cards(p_sku_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_sku_ids is null or cardinality(p_sku_ids) > 100 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'sku_id', k.id,
             'seller_id', p.seller_id,
             'seller_name', s.display_name,
             'seller_slug', case when s.status = 'approved' then s.slug end,
             'product_slug', case when l.status = 'live' and p.status = 'published' and s.status = 'approved' and c.active
                                  then l.slug end,
             'image', case when img.storage_path is null then null
                           else jsonb_build_object('path', img.storage_path, 'alt', img.alt_text) end)
           order by k.id)
      from catalog.sku k
      join catalog.product p   on p.id = k.product_id and p.status in ('published', 'paused', 'archived')
      join parties.seller s    on s.id = p.seller_id
      left join catalog.category c on c.id = p.category_id
      -- the live listing when there is one, else the most recently published one (its slug is only used when live)
      left join lateral (
        select li.slug, li.status
          from catalog.listing li
         where li.product_id = p.id
         order by (li.status = 'live') desc, li.published_at desc nulls last, li.id
         limit 1
      ) l on true
      left join lateral (
        select m.storage_path, m.alt_text
          from catalog.media m
         where m.owner_type = 'product' and m.owner_id = p.id and m.kind = 'image' and m.status = 'ready'
         order by m.position, m.id
         limit 1
      ) img on true
     where k.id = any (p_sku_ids)), '[]'::jsonb);
end $$;

revoke all on function api.cart_line_cards(uuid[]) from public, anon, authenticated, service_role;
grant execute on function api.cart_line_cards(uuid[]) to anon, authenticated;
