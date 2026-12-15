-- 0111_admin_sellers_directory
-- Source: docs/DBSCHEMA.md section 6 (parties), section 25.3 (permissions), section 29.1 C-115 (this entry).
-- Depends on 0004 (api.has_permission, AAL2 rule), 0005 (identity.permission), 0006 / 0046 / 0053 (parties.seller, bank account,
-- application events), 0043 (seller_profile), 0066 (support.grievance), 0076 (support.ticket), 0105 (maker verification),
-- 0011 (oms.order_item, oms.shipment), 0007 (catalog.product).
--
-- Two read RPCs for the admin Sellers directory, replacing the UI-only mock in apps/admin (read only, no write RPC, no state edge):
--   api.admin_sellers_list(q, status, segment, sort, limit, after)   one page of the post-KYC directory, keyset paging, capped total
--   api.admin_seller_detail(seller_id)                               one seller; writes one audit row per open
--
-- Permission: a NEW key 'sellers.view' (owner decision 2026-12-15), seeded to super_admin and ops_admin only. It is NOT added to the admin entry gate
-- list (ADMIN_ENTRY_PERMISSIONS): both roles already pass the gate through other keys. api.has_permission requires an AAL2 token (0040).
--
-- Scope: the six post-KYC statuses (approved, live, warned, on_hold, suspended, closed). A seller still in applied / kyc_pending /
-- kyc_info_needed / rejected belongs to the KYC queue (0047), so the detail answers not_found for it, like an unknown id. NOTE: sellers sit in
-- 'approved' today; no edge leads to the other five (0046), and whether a seller must ever reach 'live' is an open owner question (PHASES 15).
--
-- Privacy (decided with the owner): the LIST returns no tax identifier and no legal name. The DETAIL returns tax identifiers and the bank account as
-- LAST FOUR only (GSTIN, Udyam, enrolment, PAN, bank), the legal name, the store profile text, counts and the history. Never returned: pan_enc,
-- a full bank account number, holder name, IFSC, any phone or email (the KYC screen shows none), the grievance contact on the store profile, a storage
-- path other than the public logo path, an actor id, an internal event detail. Opening a detail writes ONE audit row (action
-- parties.seller.directory_view, no before / after, so no personal value is stored); the list writes none.
--
-- Search: display name, slug and city by case-insensitive substring over a bounded scan (sellers are few; no trigram, status or city index is added
-- unless a measurement shows a need, see C-115). City is the active pickup warehouse's address city, exactly as the public shop read (0100) takes it.
-- Paging: keyset on (created_at desc, id desc) or (lower(display_name), id); the total is counted over at most 1001 rows and flagged total_capped.
--
-- Error codes (SQLSTATE P0001, message = stable code): not_authenticated, forbidden, invalid_input, not_found.
set lock_timeout = '5s';

-- ===== permission (draft mapping like 0005 / 0076; the owner reviews the role matrix) =====
insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-000000000005', 'sellers.view'),
  ('00000000-0000-7000-9000-000000000006', 'sellers.view')
on conflict do nothing;

-- ===== helpers (no client grant) =====
-- the seller's city, the same rule as api.get_shop (0100)
create function parties.seller_home_city(p_seller_id uuid) returns text
language sql stable set search_path = '' as $$
  select nullif(btrim(w.address ->> 'city'), '')
    from parties.seller_warehouse w
   where w.seller_id = p_seller_id and w.active and w.is_pickup and nullif(btrim(w.address ->> 'city'), '') is not null
   order by w.id
   limit 1
$$;

-- the Verified Maker badge is on: a passed row whose validity has not ended (IST), the same rule as api.get_shop (0100)
create function parties.seller_badge_on(p_seller_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from parties.seller_maker_verification v
                  where v.seller_id = p_seller_id and v.status = 'passed'
                    and v.badge_valid_to is not null and v.badge_valid_to >= (now() at time zone 'Asia/Kolkata')::date)
$$;

-- the rows the directory may show, after the filters; one place so the page and the total cannot disagree
create function parties.admin_sellers_match(p_like text, p_status text, p_segment text)
returns table (id uuid, created_at timestamptz, name_key text)
language sql stable set search_path = '' as $$
  select s.id, s.created_at, lower(s.display_name)
    from parties.seller s
   where s.status = any (case when p_status is null
                              then array['approved','live','warned','on_hold','suspended','closed']
                              else array[p_status] end)
     and (p_segment is null or s.tax_segment = p_segment)
     and (p_like is null
          or s.display_name ilike p_like
          or s.slug ilike p_like
          or coalesce(parties.seller_home_city(s.id), '') ilike p_like)
$$;
revoke all on function parties.seller_home_city(uuid) from public, anon, authenticated, service_role;
revoke all on function parties.seller_badge_on(uuid) from public, anon, authenticated, service_role;
revoke all on function parties.admin_sellers_match(text, text, text) from public, anon, authenticated, service_role;

-- =====================================================================================================================
-- api.admin_sellers_list
-- =====================================================================================================================
create function api.admin_sellers_list(
  p_q       text  default null,
  p_status  text  default null,
  p_segment text  default null,
  p_sort    text  default 'newest',
  p_limit   int   default 25,
  p_after   jsonb default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_q     text := nullif(btrim(coalesce(p_q, '')), '');
  v_like  text;
  v_ts    timestamptz;
  v_name  text;
  v_id    uuid;
  v_ids   uuid[];
  v_keys  jsonb;
  v_n     int;
  v_total int;
  v_items jsonb;
  v_next  jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if not (select api.has_permission('sellers.view')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 50
     or p_sort is null or p_sort not in ('newest', 'name')
     or (p_status is not null and p_status not in ('approved','live','warned','on_hold','suspended','closed'))
     or (p_segment is not null and p_segment not in ('A','B','C'))
     or (v_q is not null and char_length(v_q) > 80) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if v_q is not null then
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  if p_after is not null then
    begin
      v_id := (p_after ->> 'id')::uuid;
      if p_sort = 'newest' then v_ts := (p_after ->> 'k')::timestamptz; else v_name := p_after ->> 'k'; end if;
    exception when others then
      raise exception 'invalid_input' using errcode = 'P0001';
    end;
    if v_id is null or (p_sort = 'newest' and v_ts is null) or (p_sort = 'name' and v_name is null) then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
  end if;

  select count(*)::int into v_total
    from (select 1 from parties.admin_sellers_match(v_like, p_status, p_segment) limit 1001) c;

  -- one more row than asked for tells whether a next page exists
  if p_sort = 'newest' then
    select array_agg(x.id order by x.created_at desc, x.id desc), jsonb_agg(to_jsonb(x.created_at) order by x.created_at desc, x.id desc)
      into v_ids, v_keys
      from (select m.id, m.created_at from parties.admin_sellers_match(v_like, p_status, p_segment) m
             where p_after is null or (m.created_at, m.id) < (v_ts, v_id)
             order by m.created_at desc, m.id desc limit p_limit + 1) x;
  else
    select array_agg(x.id order by x.name_key, x.id), jsonb_agg(to_jsonb(x.name_key) order by x.name_key, x.id)
      into v_ids, v_keys
      from (select m.id, m.name_key from parties.admin_sellers_match(v_like, p_status, p_segment) m
             where p_after is null or (m.name_key, m.id) > (v_name, v_id)
             order by m.name_key, m.id limit p_limit + 1) x;
  end if;

  v_n := coalesce(cardinality(v_ids), 0);
  if v_n > p_limit then
    v_next := jsonb_build_object('k', v_keys -> (p_limit - 1), 'id', v_ids[p_limit]);
    v_ids := v_ids[1:p_limit];
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'seller_id', s.id, 'display_name', s.display_name, 'slug', s.slug, 'city', parties.seller_home_city(s.id),
           'tax_segment', s.tax_segment, 'status', s.status, 'created_at', s.created_at,
           'verified_maker', parties.seller_badge_on(s.id)) order by t.ord), '[]'::jsonb)
    into v_items
    from unnest(coalesce(v_ids, '{}'::uuid[])) with ordinality t(id, ord)
    join parties.seller s on s.id = t.id;

  return jsonb_build_object('items', v_items, 'next', v_next, 'total', least(v_total, 1000), 'total_capped', v_total > 1000);
end $$;
revoke all on function api.admin_sellers_list(text, text, text, text, int, jsonb) from public, anon, service_role;
grant execute on function api.admin_sellers_list(text, text, text, text, int, jsonb) to authenticated;

-- =====================================================================================================================
-- api.admin_seller_detail (volatile: one audit row per open)
-- =====================================================================================================================
create function api.admin_seller_detail(p_seller_id uuid) returns jsonb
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
    'tax_segment', s.tax_segment, 'status', s.status, 'created_at', s.created_at, 'approved_at', s.approved_at,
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
revoke all on function api.admin_seller_detail(uuid) from public, anon, service_role;
grant execute on function api.admin_seller_detail(uuid) to authenticated;
