-- 0113_admin_seller_funnel
-- Source: docs/03-PRD.md section 4.3 "Seller Success console" (funnel: lead -> KYC -> first listing -> live with 5 products -> first sale),
-- docs/DBSCHEMA.md section 29.1 C-117 (this entry).
-- Depends on 0111 (permission sellers.view), 0004 (api.has_permission, AAL2 rule), 0006 / 0046 (parties.seller, seller_application_event),
-- 0007 (catalog.product, catalog.listing), 0011 (oms.shipment).
--
-- api.admin_seller_funnel(): how many sellers reached each stage of the Seller Success funnel. COUNTS ONLY: no seller id, no name, nothing personal.
-- Gated on sellers.view (AAL2 through has_permission), the same key as the directory (0111).
--
-- Stages, exactly as the PRD words them, and what each one reads:
--   lead             NOT AVAILABLE: no table records a lead. Returned as null; the screen says "not available yet". Never a made-up number.
--   kyc_submitted    distinct sellers with a parties.seller_application_event of kind 'submitted' or 'resubmitted'.            EVER reached
--   kyc_approved     sellers with parties.seller.approved_at not null (set at approval, kept if the status later changes).     EVER reached
--   first_listing    distinct sellers with at least one catalog.listing row (0057 creates it when a product is first sent
--                    for review, so "first product submitted for review").                                                      EVER reached
--   live_5_products  sellers whose status is 'approved' or 'live' (the two a shopper can see, 0100) with 5 OR MORE products
--                    in status 'published'. The 5 is the PRD wording; no other threshold exists.                                CURRENTLY in
--   first_sale       distinct sellers with a shipment that has delivered_at set, or status 'delivered' or 'picked_up_by_customer'. EVER reached
-- Because live_5_products is "currently" and the others are "ever", the stages are NOT strictly nested: a seller can sell before reaching five
-- published products, so first_sale can exceed live_5_products. The screen says so.
--
-- Cost: six plain aggregates over the tables above, each one scan; no per-seller work. The screen loads it once.
-- Error codes (SQLSTATE P0001): not_authenticated, forbidden.
set lock_timeout = '5s';

create function api.admin_seller_funnel() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if not (select api.has_permission('sellers.view')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'lead', null,
    'kyc_submitted', (select count(distinct e.seller_id)::int from parties.seller_application_event e where e.kind in ('submitted', 'resubmitted')),
    'kyc_approved', (select count(*)::int from parties.seller s where s.approved_at is not null),
    'first_listing', (select count(distinct l.seller_id)::int from catalog.listing l),
    'live_5_products', (select count(*)::int from (
                          select p.seller_id
                            from catalog.product p
                            join parties.seller s on s.id = p.seller_id and s.status in ('approved', 'live')
                           where p.status = 'published'
                           group by p.seller_id
                          having count(*) >= 5) x),
    'first_sale', (select count(distinct sh.seller_id)::int from oms.shipment sh
                    where sh.delivered_at is not null or sh.status in ('delivered', 'picked_up_by_customer')),
    'as_of', now());
end $$;
revoke all on function api.admin_seller_funnel() from public, anon, service_role;
grant execute on function api.admin_seller_funnel() to authenticated;
