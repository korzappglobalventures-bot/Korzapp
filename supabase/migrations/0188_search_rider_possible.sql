-- 0188_search_rider_possible (DBSCHEMA C-188). HYPERLOCAL slice T2 (docs/HYPERLOCAL-PLAN.md).
-- Search's pincode label (0141) knew only SELF and PICKUP, so a shop whose only mode is a rider showed "not available" even when checkout would offer a rider.
-- New state 'rider_possible': "a rider may deliver here; confirm at checkout". It is NOT a promise: search never asks a partner for a quote (no load, no cost), so it
-- only uses what is already known, with the same chain as parties.delivery_offer (0173):
--   the shop has HYPERLOCAL AND logistics.hyperlocal_on() AND logistics.fee_model_ok() AND an active pickup warehouse
--   AND there is no FRESH quote that says "unserviceable" for (that warehouse pincode, the visitor's pincode).
--   (a fresh serviceable quote, an expired quote or no quote at all all mean "possible")
-- Order of the answer: SELF ('delivers' or 'area_unlisted') > 'rider_possible' > 'pickup_only' > 'not_available'.
-- The deliverable_only filter (0141) is NOT widened: it keeps only 'delivers' and 'area_unlisted', because it must not promise what a quote may refuse.
-- search.delivery_state(offer) (the mapping of one offer) and search.delivery_states(ids, pincode) (the set-based form) are replaced from the 0141 text; signatures
-- are unchanged. pgTAP search/012 proves the two agree for every case, as search/006 does for SELF and PICKUP.
-- The global chain is evaluated ONCE per call (a scalar subquery), and the per-shop quote lookup runs only for shops that have the mode and only when the chain is on:
-- with no provider configured (today) the cost is one cheap boolean.
set lock_timeout = '5s';

create or replace function search.delivery_state(p_offer jsonb) returns text
language sql immutable parallel safe security definer set search_path = '' as $$
  select case
           when coalesce(p_offer -> 'offered', '[]'::jsonb) ? 'SELF'
             then case when coalesce((p_offer ->> 'zones_not_set')::boolean, false) then 'area_unlisted' else 'delivers' end
           when (p_offer #>> '{hyperlocal,state}') in ('offered', 'quote_pending') then 'rider_possible'
           when coalesce(p_offer -> 'offered', '[]'::jsonb) ? 'PICKUP' then 'pickup_only'
           else 'not_available' end
$$;

create or replace function search.delivery_states(p_seller_ids uuid[], p_pincode text) returns table (seller_id uuid, state text)
language sql stable security definer set search_path = '' as $$
  with ids as (select distinct x as id from unnest(coalesce(p_seller_ids, '{}'::uuid[])) x where x is not null),
  g as (select (logistics.hyperlocal_on() and logistics.fee_model_ok()) as on),
  zz as (
    select z.seller_id, count(*)::int as n, coalesce(bool_or(z.active and p_pincode = any (z.pincodes)), false) as m
      from parties.self_delivery_zone z
     where z.seller_id in (select id from ids)
     group by z.seller_id
  ),
  d as (
    select i.id,
           coalesce(ds.modes is not null and cardinality(ds.modes) > 0, false) as has,
           coalesce('SELF' = any (ds.modes), false) as self_mode,
           coalesce('PICKUP' = any (ds.modes), false) as pickup,
           coalesce('HYPERLOCAL' = any (ds.modes), false) as rider,
           coalesce(zz.n, 0) as zones, coalesce(zz.m, false) as matched
      from ids i
      left join parties.seller_delivery_settings ds on ds.seller_id = i.id
      left join zz on zz.seller_id = i.id
  ),
  t as (
    select d.id, d.has, d.pickup, d.zones, d.matched,
           (d.has and d.self_mode and not platform.seller_switch_on('self_delivery', d.id)
            and (d.zones = 0 or d.matched)) as self_ok,
           (d.has and d.rider and (select g.on from g)) as rider_candidate
      from d
  ),
  r as (
    select t.*, p.pin,
           case when t.rider_candidate and p.pin is not null then logistics.fresh_quote(p.pin, p_pincode) end as q
      from t
      left join lateral (
        select w.pincode::text as pin from parties.seller_warehouse w
         where t.rider_candidate and w.seller_id = t.id and w.active and w.is_pickup
         order by w.version desc, w.label limit 1) p on true
  )
  select r.id,
         case when r.self_ok then case when r.zones = 0 then 'area_unlisted' else 'delivers' end
              when r.rider_candidate and r.pin is not null and not (r.q is not null and not (r.q ->> 'serviceable')::boolean) then 'rider_possible'
              when r.has and r.pickup then 'pickup_only'
              else 'not_available' end
    from r
$$;
