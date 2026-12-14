-- 0100_shop_pages
-- Source: docs/03-PRD.md 4.1 ("Shop pages and maker stories"), 4.2 ("Store profile", "Verified Maker"), PRD line 119 (maker vs reseller);
-- docs/DESIGN.md 6.2 / 6.5 (seller identity, Verified Maker badge); docs/DBSCHEMA.md 29.1 C-36 (store profile), C-49 (live_rows reads
-- seller.status = 'approved'), C-105 (this file).
-- Depends on 0006 (parties.seller, seller_warehouse, seller_maker_verification), 0007 (catalog.product, listing),
-- 0043 (parties.seller_profile), 0050 (search.live_rows: NOT changed here).
--
-- WHAT THIS ADDS (two anonymous reads, no table, no write path)
--   api.get_shop(p_slug)                                   the public face of one shop.
--   api.list_shop_products(p_slug, p_sort, p_limit, p_after) that shop's products for sale now, keyset paged.
--
-- WHO IS VISIBLE: parties.seller.status = 'approved', the same literal as search.live_rows, api.get_product, list_products and the cart
-- (C-49). When the 'live' / 'warned' edge is built, widen THIS file's two reads together with those readers. An unknown slug, a
-- malformed slug, null and a seller in any other status all raise the same error ('not_found', P0001, no detail), so a hidden shop and a
-- shop that never existed cannot be told apart.
--
-- PUBLIC FIELDS of api.get_shop (fixed key set, pinned by supabase/tests/parties/011_shop_pages.test.sql):
--   slug, display_name, logo_path, description, maker_story, city, verified_maker.
--   * NOT returned: seller id, owner, grievance name / phone / email (0043 says "public" but the wording is [TBD]; owner decision
--     2026-12-14: left off), GSTIN, PAN, bank, KYC, address. City only, from the first active pickup warehouse (same rule as 0069).
--   * logo_path is the store-logos object path ('store-logos/sellers/{seller id}/logo/{uuid}.webp'); the bucket is public, and the
--     seller id inside the path is already public in every product card (seller.id).
--   * description and maker_story are text written by the seller. They are returned as written; clients must render them as plain text.
--   * A seller who never saved a profile still has a shop: the profile fields are null.
--
-- VERIFIED MAKER: a seller_maker_verification row with status 'passed' and badge_valid_to on or after today (India date). A null
-- badge_valid_to does not count (the PRD re-verifies yearly, so a badge always has an end date). Nothing in the database writes
-- this table yet (the sellers.verify_maker permission is seeded, the admin button is a mock), so the badge is dark until the
-- verification workflow exists (STOREFRONT-BACKLOG). This file does not build it.
--
-- PRODUCT LIST: the seller's published products with a live listing are picked first (index product_seller_status), newest first,
-- capped at c_max_candidates (500) BEFORE search.live_rows runs, so one very large seller cannot make the page slow. live_rows then
-- adds live price, stock and photo and drops anything not for sale now. Sorts: newest, price_asc, price_desc. The cursor is
-- '{sort key}:{listing id}' (sort key = published_at in microseconds, or price in paise), compared as a pair, so paging neither
-- skips nor repeats. For the price sorts the order covers the newest c_max_candidates products only. Items have the search item shape.
--
-- Errors (SQLSTATE P0001, message = code): not_found, invalid_input (bad sort, limit or cursor, checked after the slug).
set lock_timeout = '5s';

create function api.get_shop(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_body jsonb;
begin
  select jsonb_build_object(
           'slug',           s.slug,
           'display_name',   s.display_name,
           'logo_path',      case when pr.logo_path is null then null else 'store-logos/' || pr.logo_path end,
           'description',    pr.description,
           'maker_story',    pr.maker_story,
           'city',           (select nullif(btrim(w.address ->> 'city'), '')
                                from parties.seller_warehouse w
                               where w.seller_id = s.id and w.active and w.is_pickup
                                 and nullif(btrim(w.address ->> 'city'), '') is not null
                               order by w.id
                               limit 1),
           'verified_maker', exists (select 1
                                       from parties.seller_maker_verification v
                                      where v.seller_id = s.id and v.status = 'passed'
                                        and v.badge_valid_to is not null
                                        and v.badge_valid_to >= (now() at time zone 'Asia/Kolkata')::date))
    into v_body
    from parties.seller s
    left join parties.seller_profile pr on pr.seller_id = s.id
   where s.slug = p_slug and s.status = 'approved';
  if v_body is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return v_body;
end $$;

create function api.list_shop_products(p_slug text, p_sort text default 'newest', p_limit int default 24, p_after text default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c_max_limit      constant int := 60;
  c_max_candidates constant int := 500;
  v_sid     uuid;
  v_limit   int;
  v_asc     boolean;
  v_cur_sk  bigint;
  v_cur_id  uuid;
  v_items   jsonb;
  v_more    boolean;
  v_last_sk bigint;
  v_last_id uuid;
begin
  select s.id into v_sid from parties.seller s where s.slug = p_slug and s.status = 'approved';
  if v_sid is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  if p_sort is null or p_sort not in ('newest', 'price_asc', 'price_desc') or p_limit is null or p_limit < 1 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, c_max_limit);
  v_asc   := p_sort = 'price_asc';
  if p_after is not null then
    if p_after !~ '^-?[0-9]{1,18}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    v_cur_sk := split_part(p_after, ':', 1)::bigint;
    v_cur_id := split_part(p_after, ':', 2)::uuid;
  end if;

  with cand as (
    select l.product_id as pid
      from catalog.product p
      join catalog.listing l on l.product_id = p.id and l.status = 'live'
     where p.seller_id = v_sid and p.status = 'published'
     order by l.published_at desc, l.id desc
     limit c_max_candidates
  ),
  keyed as (
    select r.*, case when p_sort = 'newest' then (extract(epoch from r.published_at) * 1000000)::bigint
                     else r.price_paise end as sk
      from search.live_rows(array(select c.pid from cand c)) r
  ),
  ranked as (
    select k.*, row_number() over (
             order by case when v_asc then k.sk end asc, case when not v_asc then k.sk end desc,
                      case when v_asc then k.listing_id end asc, case when not v_asc then k.listing_id end desc) as rn
      from keyed k
     where v_cur_id is null
        or case when v_asc then (k.sk, k.listing_id) > (v_cur_sk, v_cur_id)
                else (k.sk, k.listing_id) < (v_cur_sk, v_cur_id) end
  ),
  pg as (select * from ranked where rn <= v_limit + 1)
  select
    (select coalesce(jsonb_agg(jsonb_build_object(
        'listing_id', g.listing_id, 'product_id', g.product_id, 'slug', g.slug, 'title', g.title,
        'price_paise', g.price_paise, 'mrp_paise', g.mrp_paise, 'in_stock', g.in_stock,
        'image', case when g.image_path is null then null else jsonb_build_object('path', g.image_path, 'alt', g.image_alt) end,
        'category', jsonb_build_object('id', g.category_id, 'slug', g.cat_slug, 'name', g.cat_name),
        'seller', jsonb_build_object('id', g.seller_id, 'display_name', g.seller_name, 'slug', g.seller_slug))
        order by g.rn), '[]'::jsonb) from pg g where g.rn <= v_limit),
    (select count(*) > v_limit from pg),
    (select g.sk from pg g where g.rn = v_limit),
    (select g.listing_id from pg g where g.rn = v_limit)
  into v_items, v_more, v_last_sk, v_last_id;

  return jsonb_build_object('items', v_items,
                            'next_cursor', case when v_more then v_last_sk::text || ':' || v_last_id::text else null end);
end $$;

revoke all on function api.get_shop(text)                           from public, anon, authenticated, service_role;
revoke all on function api.list_shop_products(text, text, int, text) from public, anon, authenticated, service_role;
grant execute on function api.get_shop(text)                           to anon, authenticated;
grant execute on function api.list_shop_products(text, text, int, text) to anon, authenticated;
