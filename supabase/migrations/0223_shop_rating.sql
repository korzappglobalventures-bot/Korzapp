-- 0223_shop_rating (DBSCHEMA C-226). Wave 3, lane 3A item 4: the seller's rating on the shop page.
-- Source: docs/03-PRD.md 4.1 (shop page), 0077 (reviews.review, rating_summary), 0106 (api.product_ratings: the card rounding), 0100 (api.get_shop: the visibility rule).
--
-- api.get_shop_rating(p_slug) -> {count, average}
--   count   = the number of PUBLISHED reviews of every product of the shop (reviews.review.status = 'published'; pending, rejected and removed reviews never count).
--   average = round(sum(rating)::numeric / count, 2), the SAME rounding api.product_ratings gives the cards (the storefront shows one decimal, like a card); null when count = 0.
--   The storefront shows a block only when count >= 1 ("none = no block"); a rating is never shown as zero stars.
--   Visibility is the rule of api.get_shop: only a shop with seller.status = 'approved'. An unknown, malformed or hidden slug all give the SAME `not_found`.
--   api.get_shop itself is NOT replaced (another lane owns it this wave); the shop page makes this one extra read. Nothing is written; EXECUTE: anon and authenticated.
--   Reviews stay the customers' own words: nothing but two numbers leaves here. A reviewer is never identifiable and a review's text is not returned.
set lock_timeout = '5s';

create function api.get_shop_rating(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_seller uuid;
  v_n      int;
  v_sum    bigint;
begin
  select s.id into v_seller from parties.seller s where s.slug = p_slug and s.status = 'approved';
  if v_seller is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select count(*)::int, coalesce(sum(r.rating), 0)::bigint into v_n, v_sum
    from reviews.review r where r.seller_id = v_seller and r.status = 'published';
  return jsonb_build_object('count', v_n, 'average', case when v_n > 0 then round(v_sum::numeric / v_n, 2) end);
end $$;

revoke all on function api.get_shop_rating(text) from public, service_role;
grant execute on function api.get_shop_rating(text) to anon, authenticated;
