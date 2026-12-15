-- 0123_maker_marks: the Verified Maker mark on product cards, one batched read per list.
-- docs/DBSCHEMA.md C-127 (PRD 4.1 trust signals, DESIGN 6.5). Depends on 0006 (parties.seller, seller_maker_verification), 0100 (api.get_shop, whose
-- verified_maker rule this repeats), 0105 (the workflow that writes the badge).
--
-- api.maker_marks(p_seller_slugs text[]) -> jsonb array of the slugs, out of those given, whose badge is valid NOW. Same rule as api.get_shop:
--   seller.status = 'approved' AND a verification row with status = 'passed', badge_valid_to not null and >= today (Asia/Kolkata).
-- An expired, revoked, failed or pending badge, an unknown slug and a seller who is not approved are all simply left out. It returns slugs only (the
-- public shop slug the card already carries): no seller id, no person, no tax identifier. Up to 100 slugs per call (a page of cards), else invalid_input.
-- Not on search.live_rows on purpose: live_rows runs on up to 1000 candidates before paging and feeds search, wishlist, recently viewed and the home CMS.
--
-- Errors (SQLSTATE P0001, message = code): invalid_input.
set lock_timeout = '5s';

create function api.maker_marks(p_seller_slugs text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_seller_slugs is null or cardinality(p_seller_slugs) > 100 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  return coalesce((
    select jsonb_agg(s.slug order by s.slug)
      from parties.seller s
     where s.slug = any (p_seller_slugs) and s.status = 'approved'
       and exists (select 1
                     from parties.seller_maker_verification v
                    where v.seller_id = s.id and v.status = 'passed'
                      and v.badge_valid_to is not null
                      and v.badge_valid_to >= (now() at time zone 'Asia/Kolkata')::date)), '[]'::jsonb);
end $$;

revoke all on function api.maker_marks(text[]) from public, anon, authenticated, service_role;
grant execute on function api.maker_marks(text[]) to anon, authenticated;
