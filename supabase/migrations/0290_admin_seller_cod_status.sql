-- 0290_admin_seller_cod_status.sql (DBSCHEMA C-290; found while debugging a storefront checkout failure this session)
-- Source: parties.seller.cod_status (migration 0006), read by every version of api.place_order since 0031
-- (`if v_mode = 'SELF' and r.cod_status is distinct from 'enabled' then raise cod_not_available`).
--
-- BUG FOUND: the column defaults to 'disabled' and NOTHING in the whole app -- no RPC, no admin screen, no seller
-- screen -- has ever set it to 'enabled'. Only the dev seed files (dev_demo*.sql) hand-pick a value for their
-- fixture sellers. Every seller who goes through the real self-serve onboarding + KYC approval flow is therefore
-- permanently stuck at 'disabled', so a SELF-delivery COD order can never be placed for them; the only way anyone
-- has ever unblocked one was a direct SQL UPDATE run by hand against hosted dev. This migration is the first real
-- control for the column.
--
-- New: api.admin_set_seller_cod_status(seller, cod_status, reason, key) sets parties.seller.cod_status to one of
-- its four existing CHECK values (disabled, eligible, enabled, blocked -- none invented here, all already in the
-- 0006 schema). Permission sellers.suspend (ops_admin, super_admin; AAL2) -- the same key already used for close
-- and delete (0176) and the licence checklist on this same seller detail screen, so no new permission key. A
-- reason of 3..500 characters; refused for the caller's own shop (same anti-self-approval idea as 0176's
-- lock_seller_for_removal, written fresh here because that helper is removal-specific: it also filters by a
-- removal-eligible status, which does not apply to this toggle); idempotent; one audit row; one outbox event
-- 'seller.cod_status_changed' (nothing consumes it yet). api.admin_seller_detail (replaced from its LATEST and
-- only text, 0111) now carries cod_status so the admin screen can show and edit it.
--
-- [OWNER DECISION NEEDED, DBSCHEMA 29.1]: 'eligible' and 'blocked' have no behaviour of their own today -- every
-- version of place_order's gate reads only `cod_status is distinct from 'enabled'`, so 'disabled', 'eligible' and
-- 'blocked' all block a SELF+COD order identically. The four-value CHECK constraint (0006) suggests a deliberate
-- review step ("eligible but not yet turned on") and an abuse state ("blocked") were intended, but neither was
-- ever wired into place_order or anywhere else. Staff can set any of the four values from this screen today; until
-- the owner decides whether 'eligible' and 'blocked' should behave differently, they are plain labels with the
-- same effect as 'disabled'.
-- Error codes (P0001): invalid_input, not_found, maker_checker, forbidden, not_authenticated.
set lock_timeout = '5s';

-- =====================================================================================================================
-- api.admin_set_seller_cod_status
-- =====================================================================================================================
create function api.admin_set_seller_cod_status(
  p_seller_id uuid, p_cod_status text, p_reason text, p_idempotency_key text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_replay jsonb; s parties.seller%rowtype; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('sellers.suspend')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_seller_id is null or p_idempotency_key is null
     or p_cod_status is null or p_cod_status not in ('disabled', 'eligible', 'enabled', 'blocked')
     or char_length(btrim(coalesce(p_reason, ''))) not between 3 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'admin_set_seller_cod_status:' || v_uid::text;
  v_replay := parties.idem_claim(v_scope, p_idempotency_key,
                sha256(convert_to(jsonb_build_object('s', p_seller_id, 'c', p_cod_status, 'r', p_reason)::text, 'UTF8')));
  if v_replay is not null then return v_replay; end if;

  select * into s from parties.seller where id = p_seller_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_uid in (s.owner_user_id, s.created_by) then raise exception 'maker_checker' using errcode = 'P0001'; end if;

  if s.cod_status is distinct from p_cod_status then
    update parties.seller set cod_status = p_cod_status, updated_at = now() where id = s.id;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (v_uid, 'staff', 'parties.seller.cod_status', 'parties.seller', s.id::text,
            nullif(current_setting('app.request_id', true), ''),
            jsonb_build_object('cod_status', s.cod_status), jsonb_build_object('cod_status', p_cod_status, 'reason', btrim(p_reason)));
    perform platform.emit_outbox_event('seller', s.id::text, 'seller.cod_status_changed',
      jsonb_build_object('seller_id', s.id, 'cod_status', p_cod_status), v_uid);
  end if;
  v_body := jsonb_build_object('seller_id', s.id, 'cod_status', p_cod_status);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;
revoke all on function api.admin_set_seller_cod_status(uuid, text, text, text) from public, anon, service_role;
grant execute on function api.admin_set_seller_cod_status(uuid, text, text, text) to authenticated;

-- =====================================================================================================================
-- api.admin_seller_detail (0111 text + cod_status)
-- =====================================================================================================================
create or replace function api.admin_seller_detail(p_seller_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  s         parties.seller%rowtype;
  v_p       parties.seller_profile%rowtype;
  v_bank    jsonb;
  v_today   date := (now() at time zone 'Asia/Kolkata')::date;
  v_badge   date;
  v_products jsonb;
  v_ships   jsonb;
  v_since   timestamptz := now() - interval '30 days';
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if not (select api.has_permission('sellers.view')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_seller_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into s from parties.seller x
   where x.id = p_seller_id and x.status in ('approved','live','warned','on_hold','suspended','closed');
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id)
  values (v_uid, 'staff', 'parties.seller.directory_view', 'parties.seller', s.id::text, nullif(current_setting('app.request_id', true), ''));

  select * into v_p from parties.seller_profile pr where pr.seller_id = s.id;

  select jsonb_build_object('status', b.status, 'last4', b.account_last4, 'is_primary', b.is_primary) into v_bank
    from parties.seller_bank_account b
   where b.seller_id = s.id and b.status <> 'retired'
   order by b.is_primary desc, b.created_at desc limit 1;

  select max(v.badge_valid_to) into v_badge
    from parties.seller_maker_verification v
   where v.seller_id = s.id and v.status = 'passed' and v.badge_valid_to is not null and v.badge_valid_to >= v_today;

  select coalesce(jsonb_object_agg(k.status, coalesce(c.n, 0)), '{}'::jsonb) into v_products
    from (values ('draft'),('in_review'),('published'),('paused'),('rejected'),('archived')) k(status)
    left join (select p.status, count(*)::int n from catalog.product p where p.seller_id = s.id group by p.status) c on c.status = k.status;

  select coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb) into v_ships
    from (select sh.status, count(*)::int n from oms.shipment sh where sh.seller_id = s.id and sh.created_at >= v_since group by sh.status) x;

  return jsonb_build_object(
    'seller_id', s.id, 'display_name', s.display_name, 'legal_name', s.legal_name, 'slug', s.slug,
    'city', parties.seller_home_city(s.id), 'home_state_code', s.home_state_code,
    'tax_segment', s.tax_segment, 'status', s.status, 'cod_status', s.cod_status,
    'created_at', s.created_at, 'approved_at', s.approved_at,
    'tax_ids', jsonb_build_object(
        'gstin_last4', right(s.gstin, 4), 'udyam_last4', right(s.udyam_number, 4),
        'enrolment_last4', right(s.enrolment_number, 4), 'pan_last4', s.pan_last4),
    'bank', v_bank,
    'maker', jsonb_build_object(
        'verified', v_badge is not null, 'badge_valid_to', v_badge,
        'open_request', exists (select 1 from parties.seller_maker_verification v where v.seller_id = s.id and v.status = 'pending')),
    'store', jsonb_build_object(
        'logo_path', case when v_p.logo_path is null then null else 'store-logos/' || v_p.logo_path end,
        'description', v_p.description, 'maker_story', v_p.maker_story, 'saved', coalesce(v_p.version, 0) > 0),
    'counts', jsonb_build_object(
        'products', v_products,
        'orders_30d', (select count(distinct i.order_id)::int from oms.order_item i where i.seller_id = s.id and i.created_at >= v_since),
        'shipments_30d', v_ships,
        'grievances_open', (select count(*)::int from support.grievance g where g.seller_id = s.id and g.status not in ('resolved', 'rejected')),
        'tickets_open_raised_by_seller', (select count(*)::int from support.ticket t
                                           where t.seller_id = s.id and t.requester_type = 'seller' and t.status not in ('resolved', 'closed'))),
    'application_events', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'from_status', e.from_status, 'to_status', e.to_status,
                                       'at', e.created_at, 'reason', e.reason) order by e.created_at desc, e.id desc)
                                      from (select * from parties.seller_application_event x where x.seller_id = s.id
                                             order by x.created_at desc, x.id desc limit 50) e), '[]'::jsonb),
    'maker_history', coalesce((select jsonb_agg(jsonb_build_object('status', h.status, 'method', h.method, 'requested_at', h.requested_at,
                                       'decided_at', coalesce(h.revoked_at, h.verified_at), 'reason', h.reason, 'badge_valid_to', h.badge_valid_to)
                                       order by h.requested_at desc, h.id desc)
                                 from (select * from parties.seller_maker_verification x where x.seller_id = s.id
                                        order by x.requested_at desc, x.id desc limit 20) h), '[]'::jsonb));
end $$;
