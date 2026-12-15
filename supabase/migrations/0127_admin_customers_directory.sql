-- 0127_admin_customers_directory
-- Source: docs/DBSCHEMA.md section 5 (identity), section 6 (parties), section 20 (compliance), section 25.3 (permissions),
-- section 29.1 C-131 (this entry).
-- Depends on 0004 / 0040 (api.has_permission, AAL2 rule), 0005 (roles), 0006 (parties.customer_profile, customer_address),
-- 0011 (oms.order, oms.shipment), 0064 (compliance.consent_record, erasure_request), 0066 (support.grievance), 0068 (growth.wishlist_item),
-- 0076 (support.ticket), 0077 / 0106 (reviews.review), 0112 (identity.staff_normalise_phone, identity.staff_config_int).
--
-- Two read RPCs for the admin Customers desk, replacing the UI-only mock in apps/admin (read only: no write RPC, no state change):
--   api.admin_customers_list(q, status, sort, limit, after)   one page of the directory, keyset paging, capped total, audited lookups
--   api.admin_customer_detail(customer_id)                    one customer; writes one audit row per open
--
-- Permission: a NEW key 'customers.view' (owner decision 2026-12-15), seeded to super_admin, ops_admin and support_agent (draft mapping, the
-- owner reviews it). It is NOT added to the admin entry gate list (ADMIN_ENTRY_PERMISSIONS): all three roles already pass the gate through
-- 'orders.view'. api.has_permission requires an AAL2 token for platform roles (0040) and is not changed.
--
-- Who is in the directory: a user with a parties.customer_profile row. That row is created when a person first saves an address, and checkout
-- needs an address, so every person who has ordered has one. A person who is only staff or only a seller has none and is not found
-- (their accounts live in /admin-users and /sellers); a person who is both appears with customer data only. A signed-in person who has
-- never saved an address (browsing, wishlist) is not in the directory.
--
-- Privacy (decided with the owner). The LIST returns: customer id, display name (if stored), phone MASKED to its last two digits, city and state
-- of the default address, order count, account status, created date. The DETAIL adds: consent ledger lines (purpose, granted, date), counts,
-- the last 10 orders (order number, date, status, total, id), the last 10 tickets (number, category, status, date, id) and the erasure state.
-- NEVER returned: the full phone, any email, street address, pincode, GPS pin, delivery code, payment detail, ticket / grievance / review text,
-- ticket subject, wishlist contents, browsing history, device, IP, consent channel / source / proof. There is no "reveal full phone".
-- An erased account returns only its id, status, created date and the erasure dates.
--
-- Search, no substring scan over personal data. Exactly one of: a full phone number (normalised as login does), an exact order number
-- (KZ-...), an exact ticket number (T-YYYY-nnnnnn), an exact grievance number (GRV-YYYY-nnnnnn), a customer id, or a name PREFIX of at least 3
-- characters. A phone, order, ticket or grievance lookup writes one audit row (customers.directory_lookup, only the kind is stored, never the
-- value or a hash) and counts against a per-staff hourly limit (config key customers.lookup_rate_per_hour, technical default 60, no seeded
-- row; the same idea as staff.lookup_rate_per_hour in 0112). A miss is audited and counted too, so it cannot be used to probe numbers for free.
-- A name prefix or a customer id is not a lookup of a personal value and writes no audit row. A partial phone number is refused (invalid_input),
-- never matched as a fragment. The list therefore is VOLATILE (it can write an audit row); the client must not refetch it on focus.
--
-- Indexes: two small ones, measured (C-131): parties.customer_profile (created_at desc, user_id desc) for newest-first paging and
-- identity.user_profile (lower(display_name) text_pattern_ops) for the name-prefix range scan.
-- Paging: keyset on (created_at desc, id desc) or (lower(name), id); the total is counted over at most 1001 rows and flagged total_capped.
-- Error codes (SQLSTATE P0001, message = stable code): not_authenticated, forbidden, invalid_input, not_found, rate_limited.
set lock_timeout = '5s';

-- ===== permission (draft mapping like 0005 / 0076 / 0111; the owner reviews the role matrix) =====
insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-000000000005', 'customers.view'),
  ('00000000-0000-7000-9000-000000000006', 'customers.view'),
  ('00000000-0000-7000-9000-00000000000a', 'customers.view')
on conflict do nothing;

-- ===== indexes (measured on 10,000 customers, see C-131) =====
-- newest-first paging walks this index and stops after one page; without it every page sorted all customers.
create index customer_profile_created_idx on parties.customer_profile (created_at desc, user_id desc);
-- a name PREFIX search is a range scan on the lower-cased name; without it every search scanned all profiles.
create index user_profile_name_prefix_idx on identity.user_profile (lower(display_name) text_pattern_ops) where display_name is not null;

-- ===== helper (no client grant) =====
-- Last two digits only, a fixed-width mask so the length of the number is not shown. Null when there is no usable number (erased account).
create function parties.mask_phone(p_phone text) returns text
language sql immutable set search_path = '' as $$
  select case when length(x.d) >= 2 then '********' || right(x.d, 2) end
    from (select regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g') as d) x
$$;

-- (The filter is written out in the list RPC and not in a helper: a function with its own search_path setting is never inlined, so a helper
-- was measured scanning every customer on each call, see C-131.)
revoke all on function parties.mask_phone(text) from public, anon, authenticated, service_role;

-- =====================================================================================================================
-- api.admin_customers_list
-- =====================================================================================================================
create function api.admin_customers_list(
  p_q      text  default null,
  p_status text  default null,
  p_sort   text  default 'newest',
  p_limit  int   default 25,
  p_after  jsonb default null
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_q      text := nullif(btrim(coalesce(p_q, '')), '');
  v_kind   text;                 -- null (no search) | id | name | phone | order | ticket | grievance
  v_user   uuid;                 -- the customer a lookup points at
  v_prefix text;
  v_phone  text;
  v_limit  int := identity.staff_config_int('customers.lookup_rate_per_hour', 1, 1000, 60);
  v_ts     timestamptz;
  v_name   text;
  v_id     uuid;
  v_ids    uuid[];
  v_keys   jsonb;
  v_n      int;
  v_total  int;
  v_items  jsonb;
  v_next   jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if not (select api.has_permission('customers.view')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 50
     or p_sort is null or p_sort not in ('newest', 'name')
     or (p_status is not null and p_status not in ('active', 'suspended', 'deletion_requested', 'erased'))
     or (v_q is not null and char_length(v_q) > 80) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  -- what kind of search is it? exactly one kind, never a fragment of a phone number
  if v_q is not null then
    if v_q ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_kind := 'id';
    elsif v_q ~ '^[+0-9][0-9 ()+-]*$' then
      v_kind := 'phone';
      v_phone := identity.staff_normalise_phone(v_q);
      if v_phone is null then
        raise exception 'invalid_input' using errcode = 'P0001', detail = 'phone_incomplete';
      end if;
    elsif upper(v_q) ~ '^KZ-[0-9A-F]{10}$' then
      v_kind := 'order';
    elsif upper(v_q) ~ '^T-[0-9]{4}-[0-9]{6}$' then
      v_kind := 'ticket';
    elsif upper(v_q) ~ '^GRV-[0-9]{4}-[0-9]{6}$' then
      v_kind := 'grievance';
    elsif char_length(v_q) >= 3 then
      v_kind := 'name';
      v_prefix := lower(replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_')) || '%';
    else
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'name_too_short';
    end if;
  end if;

  if v_kind in ('phone', 'order', 'ticket', 'grievance') then
    -- one lock per staff member makes the hourly limit exact under parallel calls
    perform pg_advisory_xact_lock(hashtextextended('customers.lookup:' || v_uid::text, 0));
    if (select count(*) from audit.audit_log a
         where a.target_type = 'customers.directory' and a.target_id = v_uid::text
           and a.action = 'customers.directory_lookup' and a.at > now() - interval '1 hour') >= v_limit then
      raise exception 'rate_limited' using errcode = 'P0001';
    end if;
    -- recorded before the answer, hit or miss: the kind only, no value, no hash, no result
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
    values (v_uid, 'staff', 'customers.directory_lookup', 'customers.directory', v_uid::text,
            nullif(current_setting('app.request_id', true), ''), jsonb_build_object('kind', v_kind));
    if v_kind = 'phone' then
      select u.id into v_user from auth.users u where u.phone = any (array[substr(v_phone, 2), v_phone]);
    elsif v_kind = 'order' then
      select o.customer_id into v_user from oms."order" o where o.order_no = upper(v_q);
    elsif v_kind = 'ticket' then
      select t.requester_id into v_user from support.ticket t where t.ticket_no = upper(v_q) and t.requester_type = 'customer';
    else
      select g.complainant_id into v_user from support.grievance g where g.grievance_no = upper(v_q);
    end if;
    if v_user is null then
      return jsonb_build_object('items', '[]'::jsonb, 'next', null, 'total', 0, 'total_capped', false);
    end if;
  elsif v_kind = 'id' then
    v_user := v_q::uuid;
  end if;

  if p_after is not null and v_user is null then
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

  -- the same filter in all three queries: one customer (a lookup), a name prefix, an account status
  select count(*)::int into v_total
    from (select 1 from parties.customer_profile cp
            left join identity.user_profile up on up.user_id = cp.user_id
           where (v_user is null or cp.user_id = v_user)
             and (v_prefix is null or lower(up.display_name) like v_prefix)
             and (p_status is null or coalesce(up.status, 'active') = p_status)
           limit 1001) c;

  -- one more row than asked for tells whether a next page exists
  if p_sort = 'newest' then
    select array_agg(x.id order by x.created_at desc, x.id desc), jsonb_agg(to_jsonb(x.created_at) order by x.created_at desc, x.id desc)
      into v_ids, v_keys
      from (select cp.user_id as id, cp.created_at from parties.customer_profile cp
              left join identity.user_profile up on up.user_id = cp.user_id
             where (v_user is null or cp.user_id = v_user)
               and (v_prefix is null or lower(up.display_name) like v_prefix)
               and (p_status is null or coalesce(up.status, 'active') = p_status)
               and (v_id is null or (cp.created_at, cp.user_id) < (v_ts, v_id))
             order by cp.created_at desc, cp.user_id desc limit p_limit + 1) x;
  else
    select array_agg(x.id order by x.name_key, x.id), jsonb_agg(to_jsonb(x.name_key) order by x.name_key, x.id)
      into v_ids, v_keys
      from (select cp.user_id as id, lower(coalesce(up.display_name, '')) as name_key from parties.customer_profile cp
              left join identity.user_profile up on up.user_id = cp.user_id
             where (v_user is null or cp.user_id = v_user)
               and (v_prefix is null or lower(up.display_name) like v_prefix)
               and (p_status is null or coalesce(up.status, 'active') = p_status)
               and (v_id is null or (lower(coalesce(up.display_name, '')), cp.user_id) > (v_name, v_id))
             order by lower(coalesce(up.display_name, '')), cp.user_id limit p_limit + 1) x;
  end if;

  v_n := coalesce(cardinality(v_ids), 0);
  if v_n > p_limit then
    v_next := jsonb_build_object('k', v_keys -> (p_limit - 1), 'id', v_ids[p_limit]);
    v_ids := v_ids[1:p_limit];
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'customer_id', cp.user_id,
           'display_name', up.display_name,
           'phone_masked', parties.mask_phone(au.phone),
           'city', a.city,
           'state_code', a.state_code::text,
           'orders', (select count(*)::int from oms."order" o
                       where o.customer_id = cp.user_id and o.status not in ('pending_payment', 'payment_failed', 'payment_expired')),
           'status', coalesce(up.status, 'active'),
           'created_at', cp.created_at) order by t.ord), '[]'::jsonb)
    into v_items
    from unnest(coalesce(v_ids, '{}'::uuid[])) with ordinality t(id, ord)
    join parties.customer_profile cp on cp.user_id = t.id
    left join identity.user_profile up on up.user_id = cp.user_id
    left join auth.users au on au.id = cp.user_id
    left join parties.customer_address a on a.id = cp.default_address_id and a.deleted_at is null;

  return jsonb_build_object('items', v_items, 'next', v_next, 'total', least(v_total, 1000), 'total_capped', v_total > 1000);
end $$;
revoke all on function api.admin_customers_list(text, text, text, int, jsonb) from public, anon, service_role;
grant execute on function api.admin_customers_list(text, text, text, int, jsonb) to authenticated;

-- =====================================================================================================================
-- api.admin_customer_detail (volatile: one audit row per open)
-- =====================================================================================================================
create function api.admin_customer_detail(p_customer_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  cp       parties.customer_profile%rowtype;
  up       identity.user_profile%rowtype;
  v_status text;
  v_er     compliance.erasure_request%rowtype;
  v_erasure jsonb;
  v_addr   jsonb;
  v_counts jsonb;
  v_orders jsonb;
  v_tickets jsonb;
  v_consents jsonb;
  v_marketing boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if not (select api.has_permission('customers.view')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_customer_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into cp from parties.customer_profile x where x.user_id = p_customer_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id)
  values (v_uid, 'staff', 'customers.directory_view', 'parties.customer', cp.user_id::text, nullif(current_setting('app.request_id', true), ''));

  select * into up from identity.user_profile x where x.user_id = cp.user_id;
  v_status := coalesce(up.status, 'active');
  select * into v_er from compliance.erasure_request e where e.user_id = cp.user_id order by e.requested_at desc limit 1;

  -- an erased account: only the id, the status and the dates
  if v_status = 'erased' then
    return jsonb_build_object(
      'customer_id', cp.user_id, 'status', 'erased', 'created_at', cp.created_at,
      'erasure', jsonb_build_object('state', 'erased', 'requested_at', v_er.requested_at, 'runs_at', null, 'completed_at', v_er.completed_at));
  end if;

  v_erasure := case when v_er.status in ('pending', 'processing')
                    then jsonb_build_object('state', 'requested', 'requested_at', v_er.requested_at, 'runs_at', v_er.due_at, 'completed_at', null)
                    else jsonb_build_object('state', 'none', 'requested_at', null, 'runs_at', null, 'completed_at', null) end;

  select jsonb_build_object('city', a.city, 'state_code', a.state_code::text) into v_addr
    from parties.customer_address a where a.id = cp.default_address_id and a.deleted_at is null;

  select jsonb_build_object(
           'orders',    count(*) filter (where o.status not in ('pending_payment', 'payment_failed', 'payment_expired'))::int,
           'delivered', count(*) filter (where o.status not in ('pending_payment', 'payment_failed', 'payment_expired')
                                           and exists (select 1 from oms.shipment s where s.order_id = o.id
                                                        and s.status in ('delivered', 'picked_up_by_customer', 'settlement_eligible')))::int,
           'cancelled', count(*) filter (where o.status in ('cancelled', 'cancelled_late_capture'))::int)
    into v_counts from oms."order" o where o.customer_id = cp.user_id;
  v_counts := v_counts || jsonb_build_object(
    'tickets_open', (select count(*)::int from support.ticket t
                      where t.requester_id = cp.user_id and t.requester_type = 'customer' and t.status not in ('resolved', 'closed')),
    'grievances_open', (select count(*)::int from support.grievance g
                         where g.complainant_id = cp.user_id and g.status not in ('resolved', 'rejected')),
    'reviews', (select count(*)::int from reviews.review r where r.customer_id = cp.user_id and r.author_removed_at is null),
    'wishlist', (select count(*)::int from growth.wishlist_item w where w.user_id = cp.user_id));

  select coalesce(jsonb_agg(jsonb_build_object('order_id', x.id, 'order_no', x.order_no, 'placed_at', x.placed_at,
                                               'status', x.status, 'total_paise', x.grand_total_paise) order by x.placed_at desc, x.id desc), '[]'::jsonb)
    into v_orders
    from (select o.id, o.order_no, o.placed_at, o.status, o.grand_total_paise from oms."order" o
           where o.customer_id = cp.user_id order by o.placed_at desc, o.id desc limit 10) x;

  select coalesce(jsonb_agg(jsonb_build_object('ticket_id', x.id, 'ticket_no', x.ticket_no, 'category', x.category,
                                               'status', x.status, 'created_at', x.created_at) order by x.created_at desc, x.id desc), '[]'::jsonb)
    into v_tickets
    from (select t.id, t.ticket_no, t.category, t.status, t.created_at from support.ticket t
           where t.requester_id = cp.user_id and t.requester_type = 'customer' order by t.created_at desc, t.id desc limit 10) x;

  -- marketing consent = any marketing purpose whose LATEST ledger line is a grant
  select coalesce(bool_or(x.status = 'granted'), false) into v_marketing
    from (select distinct on (c.purpose) c.status from compliance.consent_record c
           where c.user_id = cp.user_id and c.purpose like 'marketing\_%' order by c.purpose, c.id desc) x;
  select coalesce(jsonb_agg(jsonb_build_object('purpose', x.purpose, 'granted', x.status = 'granted', 'at', x.recorded_at)
                            order by x.id desc), '[]'::jsonb)
    into v_consents
    from (select c.id, c.purpose, c.status, c.recorded_at from compliance.consent_record c
           where c.user_id = cp.user_id order by c.id desc limit 30) x;

  return jsonb_build_object(
    'customer_id', cp.user_id,
    'display_name', up.display_name,
    'phone_masked', parties.mask_phone((select u.phone from auth.users u where u.id = cp.user_id)),
    'status', v_status,
    'created_at', cp.created_at,
    'marketing_consent', v_marketing,
    'consents', v_consents,
    'default_address', v_addr,
    'counts', v_counts,
    'recent_orders', v_orders,
    'recent_tickets', v_tickets,
    'erasure', v_erasure);
end $$;
revoke all on function api.admin_customer_detail(uuid) from public, anon, service_role;
grant execute on function api.admin_customer_detail(uuid) to authenticated;
