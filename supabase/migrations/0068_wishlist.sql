-- 0068_wishlist
-- Source: docs/03-PRD.md section 4.1 ("Cart and wishlist": save for later; wishlist), docs/STOREFRONT-BACKLOG.md section 2
-- ("Wishlist, save for later"), docs/DBSCHEMA.md section 4.5 (config pattern), 4.7 (writes only through RPCs), 29.1 (C-69).
-- Depends on 0001 (growth schema, r_growth), 0006 (parties), 0007 (catalog.product), 0050 (search.live_rows, the live price,
-- stock, image and seller projection that api.list_products and api.search_products also use), 0064 (compliance.erase_user,
-- compliance.build_export, both replaced below with ONE added statement each).
--
-- What this adds (signed-in customers only; the guest case is a backlog item, not built):
--   growth.wishlist_item (user_id, product_id, created_at), primary key (user_id, product_id)
--   api.wishlist_add(product_id)       -> {product_id, saved: true}      idempotent; refuses a product that is not for sale
--   api.wishlist_remove(product_id)    -> boolean (a row was removed)    idempotent; works for a delisted product
--   api.wishlist_list(limit, before_at, before_id) -> {total, has_more, next, items[]}   keyset page, newest first
--   api.wishlist_product_ids()         -> {product_ids: [...]}           for the filled-heart state on cards
-- EXECUTE: authenticated only. Not anon, not service_role, not PUBLIC. The caller is ALWAYS (select auth.uid()).
--
-- Product level, not variant level (owner decision): "Move to cart" needs a SKU, so the list returns `sku_count` and, when
-- exactly one SKU is for sale, `sku_id`. A multi-variant product has sku_id null and the storefront sends the customer to the
-- product page to pick the variant.
--
-- Reuse, not a second projection: price, MRP, in_stock, image, title, slug and seller come from search.live_rows(), the same
-- function behind the search results. A saved product that live_rows no longer returns (unpublished, listing paused, seller
-- not approved, no priced SKU) comes back as {product_id, unavailable: true, saved_at} so the page can say so and offer Remove;
-- it is never dropped silently. Remove does not look at the catalog at all.
--
-- Config (global, approved, in force), same reading rule as parties.self_fee_cap (0061):
--   wishlist.max_items   [TBD] max saved products per customer. NO ROW = NO CAP (nothing is invented). A row must be a whole
--                        number >= 1. Adding an item already saved never counts against the cap.
--
-- Error codes (SQLSTATE P0001, message = stable code): forbidden (no signed-in user), invalid_input, not_found (add of a product
-- that is unknown or not for sale), wishlist_full (cap reached).
--
-- Privacy: a saved list is personal data. compliance.erase_user deletes it; compliance.build_export includes it ("wishlist").
set lock_timeout = '5s';

-- ===== growth.wishlist_item =====
-- growth is otherwise seller-side (cohorts, field visits); it is the schema the PRD "Wave 1 alerts" line belongs to, so the
-- table lives here as specified in the plan (C-69), even though the rows are customer data.
grant usage on schema growth to r_growth;
alter schema growth owner to r_growth;

create table growth.wishlist_item (
  user_id    uuid        not null references identity.user_profile(user_id),
  product_id uuid        not null references catalog.product(id),
  created_at timestamptz not null default now(),
  primary key (user_id, product_id)
);
-- the list order: newest first, product id as the tie-break (the keyset cursor)
create index wishlist_item_user_recent on growth.wishlist_item (user_id, created_at desc, product_id desc);
-- "who saved this product" (future back-in-stock alerts) and FK checks when a product is ever deleted
create index wishlist_item_product on growth.wishlist_item (product_id);

alter table growth.wishlist_item enable row level security;
create policy owner_reads_own on growth.wishlist_item for select to authenticated
  using (user_id = (select auth.uid()));                  -- no grant on the table: this only matters if one is ever added
alter table growth.wishlist_item owner to r_growth;

-- ===== wishlist.max_items: null when unset or malformed (= no cap) =====
create function growth.wishlist_cap() returns int
language sql stable security definer set search_path = '' as $$
  select (c.value #>> '{}')::int
    from platform.config_value c
   where c.key = 'wishlist.max_items' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[1-9][0-9]{0,5}$'
   order by lower(c.valid) desc, c.id desc limit 1
$$;
revoke all on function growth.wishlist_cap() from public, anon, authenticated, service_role;
alter function growth.wishlist_cap() owner to postgres;

-- =====================================================================================================================
-- api.wishlist_add
-- =====================================================================================================================
create function api.wishlist_add(p_product_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_cap int;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_product_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  -- one definition of "for sale": the same join the search results use
  if not exists (select 1 from search.live_rows(array[p_product_id])) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  -- serialise this customer's adds so two tabs cannot both pass the cap check
  perform pg_advisory_xact_lock(hashtextextended('growth.wishlist:' || v_uid::text, 0));
  if exists (select 1 from growth.wishlist_item w where w.user_id = v_uid and w.product_id = p_product_id) then
    return jsonb_build_object('product_id', p_product_id, 'saved', true);
  end if;
  v_cap := growth.wishlist_cap();
  if v_cap is not null and (select count(*) from growth.wishlist_item w where w.user_id = v_uid) >= v_cap then
    raise exception 'wishlist_full' using errcode = 'P0001';
  end if;
  insert into growth.wishlist_item (user_id, product_id) values (v_uid, p_product_id) on conflict do nothing;
  return jsonb_build_object('product_id', p_product_id, 'saved', true);
end $$;

-- =====================================================================================================================
-- api.wishlist_remove: true when a row was removed, false when it was not there. Never looks at the catalog.
-- =====================================================================================================================
create function api.wishlist_remove(p_product_id uuid) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_n   int;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_product_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  delete from growth.wishlist_item w where w.user_id = v_uid and w.product_id = p_product_id;
  get diagnostics v_n = row_count;
  return v_n > 0;
end $$;

-- =====================================================================================================================
-- api.wishlist_product_ids: the caller's saved product ids, newest first, at most 1000 (a technical bound on the payload, not
-- a business limit: the heart only needs to know about what is on the page).
-- =====================================================================================================================
create function api.wishlist_product_ids() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return jsonb_build_object('product_ids', coalesce((
    select jsonb_agg(x.product_id order by x.created_at desc, x.product_id desc)
      from (select w.product_id, w.created_at from growth.wishlist_item w
             where w.user_id = v_uid order by w.created_at desc, w.product_id desc limit 1000) x), '[]'::jsonb));
end $$;

-- =====================================================================================================================
-- api.wishlist_list(p_limit, p_before_at, p_before_id)
--   {tax_mode, currency, total, has_more, next: {before_at, before_id} | null,
--    items: [{product_id, saved_at, unavailable: false, listing_id, slug, title, price_paise, mrp_paise, in_stock,
--             image: {path, alt} | null, category: {id, slug, name}, seller: {id, display_name, slug},
--             sku_count, sku_id (only when sku_count = 1, else null)}
--          | {product_id, saved_at, unavailable: true}]}
-- Keyset paging on (created_at desc, product_id desc); pass next.before_at / next.before_id for the following page.
-- Everything is one set-based statement (no per-item queries): page rows -> search.live_rows(array of the page) -> SKU ids.
-- =====================================================================================================================
create function api.wishlist_list(p_limit int default 24, p_before_at timestamptz default null, p_before_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_max_limit constant int := 60;
  v_limit     int;
  v_out       jsonb;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_limit is null or p_limit < 1 or (p_before_at is null) <> (p_before_id is null) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, v_max_limit);

  with page as (
    select w.product_id, w.created_at
      from growth.wishlist_item w
     where w.user_id = v_uid
       and (p_before_at is null or (w.created_at, w.product_id) < (p_before_at, p_before_id))
     order by w.created_at desc, w.product_id desc
     limit v_limit + 1
  ),
  shown as (select * from page order by created_at desc, product_id desc limit v_limit),
  live as (select * from search.live_rows(array(select s.product_id from shown s))),
  sk as (
    select s.id as sku_id, s.product_id
      from catalog.sku s
     where s.active and s.product_id = any (array(select l.product_id from live l))
  ),
  priced as (
    select distinct pr.sku_id
      from pricing.price pr
     where pr.sku_id = any (array(select k.sku_id from sk k)) and coalesce(pr.valid @> now(), false)
  ),
  skus as (
    select k.product_id, count(*)::int as sku_count, (array_agg(k.sku_id order by k.sku_id))[1] as first_sku
      from sk k join priced p on p.sku_id = k.sku_id
     group by k.product_id
  ),
  res as (
    select s.product_id, s.created_at,
           case when l.product_id is null then jsonb_build_object('product_id', s.product_id, 'saved_at', s.created_at, 'unavailable', true)
                else jsonb_build_object(
                  'product_id', s.product_id, 'saved_at', s.created_at, 'unavailable', false,
                  'listing_id', l.listing_id, 'slug', l.slug, 'title', l.title,
                  'price_paise', l.price_paise, 'mrp_paise', l.mrp_paise, 'in_stock', l.in_stock,
                  'image', case when l.image_path is null then null else jsonb_build_object('path', l.image_path, 'alt', l.image_alt) end,
                  'category', jsonb_build_object('id', l.category_id, 'slug', l.cat_slug, 'name', l.cat_name),
                  'seller', jsonb_build_object('id', l.seller_id, 'display_name', l.seller_name, 'slug', l.seller_slug),
                  'sku_count', coalesce(k.sku_count, 0),
                  'sku_id', case when k.sku_count = 1 then k.first_sku end) end as item
      from shown s
      left join live l on l.product_id = s.product_id
      left join skus k on k.product_id = s.product_id
  )
  select jsonb_build_object(
           'tax_mode', 'placeholder_no_gst', 'currency', 'INR',
           'total', (select count(*) from growth.wishlist_item w where w.user_id = v_uid),
           'has_more', (select count(*) from page) > v_limit,
           'next', case when (select count(*) from page) > v_limit
                        then (select jsonb_build_object('before_at', r.created_at, 'before_id', r.product_id)
                                from res r order by r.created_at asc, r.product_id asc limit 1) end,
           'items', coalesce((select jsonb_agg(r.item order by r.created_at desc, r.product_id desc) from res r), '[]'::jsonb))
    into v_out;
  return v_out;
end $$;

revoke all on function api.wishlist_add(uuid)                      from public, anon, authenticated, service_role;
revoke all on function api.wishlist_remove(uuid)                   from public, anon, authenticated, service_role;
revoke all on function api.wishlist_product_ids()                  from public, anon, authenticated, service_role;
revoke all on function api.wishlist_list(int, timestamptz, uuid)   from public, anon, authenticated, service_role;
grant execute on function api.wishlist_add(uuid)                      to authenticated;
grant execute on function api.wishlist_remove(uuid)                   to authenticated;
grant execute on function api.wishlist_product_ids()                  to authenticated;
grant execute on function api.wishlist_list(int, timestamptz, uuid)   to authenticated;

-- =====================================================================================================================
-- Privacy centre hooks (0064). Each function below is the 0064 text, create or replace, same signature, owner and grants,
-- with exactly ONE statement added: erase_user deletes the saved list; build_export includes it.
-- =====================================================================================================================
create or replace function compliance.build_export(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_r     compliance.data_export_request%rowtype;
  v_phone text;
  v_out   jsonb;
begin
  select * into v_r from compliance.data_export_request e where e.id = p_request_id and e.status = 'building';
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select u.phone into v_phone from auth.users u where u.id = v_r.user_id;
  select jsonb_build_object(
    'generated_at', now(),
    'profile', (select jsonb_build_object('display_name', p.display_name, 'email', p.email, 'status', p.status, 'created_at', p.created_at)
                  from identity.user_profile p where p.user_id = v_r.user_id),
    'phone_e164', case when v_phone is null then null else '+' || ltrim(v_phone, '+') end,
    'addresses', coalesce((select jsonb_agg(jsonb_build_object(
                    'name', a.name, 'phone_e164', a.phone_e164, 'line1', a.line1, 'line2', a.line2, 'landmark', a.landmark,
                    'city', a.city, 'state_code', a.state_code::text, 'pincode', a.pincode::text,
                    'is_default', a.id = cp.default_address_id) order by a.name, a.id)
                  from parties.customer_address a
                  left join parties.customer_profile cp on cp.user_id = a.user_id
                 where a.user_id = v_r.user_id and a.deleted_at is null), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
                    'order_no', o.order_no, 'status', o.status, 'payment_method', o.payment_method, 'placed_at', o.placed_at,
                    'ship_to', o.ship_to - 'address_id',
                    'totals', jsonb_build_object('items_paise', o.items_total_paise, 'delivery_fee_paise', o.delivery_fee_paise,
                                                 'cod_fee_paise', o.cod_fee_paise, 'round_off_paise', o.round_off_paise,
                                                 'grand_total_paise', o.grand_total_paise),
                    'items', (select coalesce(jsonb_agg(jsonb_build_object(
                                'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'), 'qty', i.qty,
                                'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise,
                                'seller_legal_name', i.seller_legal_name) order by i.line_no), '[]'::jsonb)
                                from oms.order_item i where i.order_id = o.id),
                    'invoices', (select coalesce(jsonb_agg(jsonb_build_object('number', v.number, 'status', v.status, 'issued_at', v.issued_at,
                                'total_paise', v.total_paise) order by v.issued_at), '[]'::jsonb)
                                from tax.invoice v where v.order_id = o.id and v.doc_type in ('INV', 'BOS', 'SIM')),
                    'refunds', (select coalesce(jsonb_agg(jsonb_build_object('amount_paise', r.amount_paise, 'status', r.status,
                                'reason', r.reason, 'initiated_at', r.initiated_at, 'processed_at', r.processed_at) order by r.initiated_at), '[]'::jsonb)
                                from payments.refund r join payments.payment_intent pi on pi.id = r.intent_id where pi.order_id = o.id))
                  order by o.placed_at desc)
                  from oms."order" o where o.customer_id = v_r.user_id), '[]'::jsonb),
    'wishlist', coalesce((select jsonb_agg(jsonb_build_object('title', p.title, 'saved_at', w.created_at) order by w.created_at desc, w.product_id)
                  from growth.wishlist_item w join catalog.product p on p.id = w.product_id where w.user_id = v_r.user_id), '[]'::jsonb),
    'consents', coalesce((select jsonb_agg(jsonb_build_object('purpose', c.purpose, 'status', c.status, 'recorded_at', c.recorded_at,
                    'source', c.source, 'channel', c.channel) order by c.id)
                  from compliance.consent_record c where c.user_id = v_r.user_id), '[]'::jsonb))
    into v_out;
  perform compliance.audit(v_r.user_id, 'compliance.export.build', 'compliance.data_export_request', v_r.id::text, null, null);
  return v_out;
end $$;

create or replace function compliance.erase_user(p_request_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_r   compliance.erasure_request%rowtype;
  v_why text[];
  v_p   text;
begin
  select * into v_r from compliance.erasure_request e where e.id = p_request_id and e.status in ('pending', 'processing') for update;
  if not found then
    return false;                                                  -- cancelled, completed or unknown: nothing to do
  end if;
  v_why := compliance.erasure_blockers(v_r.user_id);
  if cardinality(v_why) > 0 then
    update compliance.erasure_request set last_block_reasons = v_why, attempts = attempts + 1 where id = v_r.id;
    return false;
  end if;
  update compliance.erasure_request set status = 'processing', last_block_reasons = null, attempts = attempts + 1 where id = v_r.id;

  -- 1. saved addresses and the default pointer (orders keep their own ship_to snapshot)
  delete from parties.customer_address where user_id = v_r.user_id;
  update parties.customer_profile set default_address_id = null, marketing_opt_in = false where user_id = v_r.user_id;
  -- 2. marketing and other consents: a withdrawal row for every purpose still granted (the ledger itself is kept)
  insert into compliance.consent_record (user_id, purpose, status, channel, source, proof)
  select c.user_id, c.purpose, 'withdrawn', 'erasure', 'system', jsonb_build_object('erasure_request', v_r.id)
    from compliance.consent_current c where c.user_id = v_r.user_id and c.status = 'granted';
  -- 2b. the saved list (wishlist)
  delete from growth.wishlist_item where user_id = v_r.user_id;
  -- 3. open carts (the customer's own, not orders)
  delete from cart.cart_item where cart_id in (select id from cart.cart where user_id = v_r.user_id);
  delete from cart.cart where user_id = v_r.user_id;
  -- 4. profile fields; the row stays as a tombstone with status erased
  insert into identity.user_profile (user_id, status) values (v_r.user_id, 'erased')
  on conflict (user_id) do update
     set display_name = null, email = null, phone_e164 = null, status = 'erased', version = identity.user_profile.version + 1, updated_at = now();
  -- 5. data exports: a ready file expires now (the worker deletes the file), a queued one fails
  update compliance.data_export_request set expires_at = now() where user_id = v_r.user_id and status = 'ready' and expires_at > now();
  update compliance.data_export_request set status = 'failed', error_code = 'user_erased' where user_id = v_r.user_id and status in ('requested', 'building');
  -- 6. the login: the old identity can no longer sign in, and the phone is free for a fresh account
  update auth.users
     set phone = null, email = null, banned_until = now() + interval '100 years', raw_user_meta_data = '{}'::jsonb, raw_app_meta_data = '{}'::jsonb,
         phone_change = '', email_change = '', confirmation_token = '', recovery_token = '', email_change_token_new = '',
         email_change_token_current = '', phone_change_token = '', reauthentication_token = '',
         phone_confirmed_at = null, email_confirmed_at = null, last_sign_in_at = null, updated_at = now()
   where id = v_r.user_id;
  delete from auth.one_time_tokens where user_id = v_r.user_id;
  -- search history: the free-text query may hold what the person typed (P3); unlink and blank it
  update search.query_log set user_id = null, session_hash = null, query = '' where user_id = v_r.user_id;
  delete from auth.sessions where user_id = v_r.user_id;            -- refresh tokens cascade
  delete from auth.refresh_tokens where user_id = v_r.user_id::text;
  delete from auth.identities where user_id = v_r.user_id;
  delete from auth.mfa_factors where user_id = v_r.user_id;

  update compliance.erasure_request set status = 'completed', completed_at = now(), last_error = null where id = v_r.id;
  perform compliance.audit(v_r.user_id, 'compliance.erasure.complete', 'compliance.erasure_request', v_r.id::text, null, null);
  perform platform.emit_outbox_event('user', v_r.user_id::text, 'user.erased', jsonb_build_object('user_id', v_r.user_id, 'request_id', v_r.id), null);
  return true;
end $$;
