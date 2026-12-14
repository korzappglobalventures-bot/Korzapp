-- 0078_recently_viewed
-- Source: docs/03-PRD.md section 4.1 ("Home and discovery": recently viewed), docs/05-system-design.md section 9 (home route:
-- "recently viewed (private)"), docs/STOREFRONT-BACKLOG.md (home page row), docs/DBSCHEMA.md section 4.5 (config pattern),
-- 4.7 (writes only through RPCs), 29.1 (C-80).
-- Depends on 0001 (growth schema, r_growth), 0007 (catalog.product), 0050 (search.live_rows, the live price, stock, image and
-- seller projection that search and the wishlist also use), 0064 + 0068 + 0077 (compliance.build_export and
-- compliance.erase_user; both replaced below from the 0077 text with ONE added statement each).
--
-- What this adds (signed-in customers only; a guest version is a backlog idea, not built):
--   growth.recently_viewed_item (user_id, product_id, viewed_at), primary key (user_id, product_id)
--   api.record_product_view(product_id)          -> {recorded: boolean}   upsert, bumps viewed_at; silent no-op for a product
--                                                                         that is not for sale; skips a bump inside 60 seconds
--   api.recently_viewed_products(limit, exclude) -> {items[]}             newest first, live price/stock card, max 24
--   api.clear_recently_viewed()                  -> int                   rows deleted (the customer's "Clear" link)
-- EXECUTE: authenticated only. Not anon, not service_role, not PUBLIC. The caller is ALWAYS (select auth.uid()).
--
-- Reuse, not a second projection: the card (listing_id, product_id, slug, title, price_paise, mrp_paise, in_stock, image,
-- category, seller) comes from search.live_rows(), the same function behind the search results and the wishlist, so it has the
-- shape ProductList already renders. A viewed product that live_rows no longer returns is left out of the rail (history has no
-- use for an "unavailable" tombstone, unlike the wishlist).
--
-- Cap (global config, a storage-hygiene bound, NOT a business value, so not [TBD]):
--   recently_viewed.max_items   max products kept per customer; whole number 1..9999. NO ROW = 50. The oldest are pruned on
--                               write. There is deliberately NO time-based expiry: the retention period for browsing history
--                               is a client / DPDP decision (docs/PHASES.md section 15), nothing is invented here.
--
-- Error codes (SQLSTATE P0001, message = stable code): forbidden (no signed-in user), invalid_input.
--
-- Privacy: browsing history is personal data. compliance.erase_user deletes it; compliance.build_export includes it
-- ("recently_viewed"); the customer can clear it any time (api.clear_recently_viewed).
set lock_timeout = '5s';

-- ===== growth.recently_viewed_item =====
create table growth.recently_viewed_item (
  user_id    uuid        not null references identity.user_profile(user_id),
  product_id uuid        not null references catalog.product(id),
  viewed_at  timestamptz not null default now(),
  primary key (user_id, product_id)
);
-- the rail order: newest first, product id as the tie-break
create index recently_viewed_item_user_recent on growth.recently_viewed_item (user_id, viewed_at desc, product_id desc);
-- FK checks when a product is ever deleted
create index recently_viewed_item_product on growth.recently_viewed_item (product_id);

alter table growth.recently_viewed_item enable row level security;
create policy owner_reads_own on growth.recently_viewed_item for select to authenticated
  using (user_id = (select auth.uid()));                  -- no grant on the table: this only matters if one is ever added
alter table growth.recently_viewed_item owner to r_growth;

-- ===== recently_viewed.max_items: 50 when unset or malformed =====
create function growth.recently_viewed_cap() returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select (c.value #>> '{}')::int
      from platform.config_value c
     where c.key = 'recently_viewed.max_items' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
       and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[1-9][0-9]{0,3}$'
     order by lower(c.valid) desc, c.id desc limit 1), 50)
$$;
revoke all on function growth.recently_viewed_cap() from public, anon, authenticated, service_role;
alter function growth.recently_viewed_cap() owner to postgres;

-- =====================================================================================================================
-- api.record_product_view: fire-and-forget. Never raises for a product that is unknown or not for sale (returns recorded
-- false), so a stale tab or a delisted product cannot show an error. A second view inside 60 seconds does not write again.
-- =====================================================================================================================
create function api.record_product_view(p_product_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_n   int;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_product_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if not exists (select 1 from search.live_rows(array[p_product_id])) then
    return jsonb_build_object('recorded', false);
  end if;

  insert into growth.recently_viewed_item as r (user_id, product_id, viewed_at) values (v_uid, p_product_id, now())
  on conflict (user_id, product_id) do update set viewed_at = excluded.viewed_at
   where r.viewed_at < now() - interval '60 seconds';
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return jsonb_build_object('recorded', true);          -- viewed a moment ago: nothing to write
  end if;

  -- keep only the newest `cap` products for this customer
  delete from growth.recently_viewed_item d
   where d.user_id = v_uid
     and d.product_id not in (select k.product_id from growth.recently_viewed_item k
                               where k.user_id = v_uid order by k.viewed_at desc, k.product_id desc
                               limit growth.recently_viewed_cap());
  return jsonb_build_object('recorded', true);
end $$;

-- =====================================================================================================================
-- api.recently_viewed_products(p_limit, p_exclude_product_id)
--   {items: [{product_id, viewed_at, listing_id, slug, title, price_paise, mrp_paise, in_stock,
--             image: {path, alt} | null, category: {id, slug, name}, seller: {id, display_name, slug}}]}
-- One set-based statement: newest candidates -> search.live_rows(array of them) -> newest `limit` that are still for sale.
-- The candidate window (100) is a technical bound on the payload, larger than any cap that is likely to be configured.
-- =====================================================================================================================
create function api.recently_viewed_products(p_limit int default 12, p_exclude_product_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_max_limit constant int := 24;
  v_out       jsonb;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;

  with cand as (
    select r.product_id, r.viewed_at
      from growth.recently_viewed_item r
     where r.user_id = v_uid and (p_exclude_product_id is null or r.product_id <> p_exclude_product_id)
     order by r.viewed_at desc, r.product_id desc
     limit 100
  ),
  live as (select * from search.live_rows(array(select c.product_id from cand c))),
  res as (
    select c.product_id, c.viewed_at,
           jsonb_build_object(
             'product_id', c.product_id, 'viewed_at', c.viewed_at,
             'listing_id', l.listing_id, 'slug', l.slug, 'title', l.title,
             'price_paise', l.price_paise, 'mrp_paise', l.mrp_paise, 'in_stock', l.in_stock,
             'image', case when l.image_path is null then null else jsonb_build_object('path', l.image_path, 'alt', l.image_alt) end,
             'category', jsonb_build_object('id', l.category_id, 'slug', l.cat_slug, 'name', l.cat_name),
             'seller', jsonb_build_object('id', l.seller_id, 'display_name', l.seller_name, 'slug', l.seller_slug)) as item
      from cand c join live l on l.product_id = c.product_id
     order by c.viewed_at desc, c.product_id desc
     limit least(p_limit, v_max_limit)
  )
  select jsonb_build_object('items', coalesce((select jsonb_agg(r.item order by r.viewed_at desc, r.product_id desc) from res r), '[]'::jsonb))
    into v_out;
  return v_out;
end $$;

-- =====================================================================================================================
-- api.clear_recently_viewed: the customer's own delete. Returns how many rows went.
-- =====================================================================================================================
create function api.clear_recently_viewed() returns int
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_n   int;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  delete from growth.recently_viewed_item r where r.user_id = v_uid;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

revoke all on function api.record_product_view(uuid)                from public, anon, authenticated, service_role;
revoke all on function api.recently_viewed_products(int, uuid)      from public, anon, authenticated, service_role;
revoke all on function api.clear_recently_viewed()                  from public, anon, authenticated, service_role;
grant execute on function api.record_product_view(uuid)                to authenticated;
grant execute on function api.recently_viewed_products(int, uuid)      to authenticated;
grant execute on function api.clear_recently_viewed()                  to authenticated;

-- =====================================================================================================================
-- Privacy centre hooks (0064, as replaced by 0068 and 0077). Same signature, owner and grants; each function is the 0077
-- text with exactly ONE statement added: build_export gains "recently_viewed"; erase_user deletes the history.
-- Any later change to either function must start from THIS text (0078), not from 0064, 0068 or 0077.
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
    'recently_viewed', coalesce((select jsonb_agg(jsonb_build_object('title', p.title, 'viewed_at', rv0.viewed_at) order by rv0.viewed_at desc, rv0.product_id)
                  from growth.recently_viewed_item rv0 join catalog.product p on p.id = rv0.product_id where rv0.user_id = v_r.user_id), '[]'::jsonb),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('product', p.title, 'rating', rv.rating, 'title', rv.title, 'body', rv.body,
                    'language', rv.language, 'status', rv.status, 'seller_reply', rv.seller_reply, 'created_at', rv.created_at)
                    order by rv.created_at desc, rv.id)
                  from reviews.review rv join catalog.product p on p.id = rv.product_id where rv.customer_id = v_r.user_id), '[]'::jsonb),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('product', p.title, 'body', q.body, 'status', q.status, 'created_at', q.created_at)
                    order by q.created_at desc, q.id)
                  from reviews.question q join catalog.product p on p.id = q.product_id where q.customer_id = v_r.user_id), '[]'::jsonb),
    'answers', coalesce((select jsonb_agg(jsonb_build_object('type', a.answerer_type, 'body', a.body, 'status', a.status, 'created_at', a.created_at)
                    order by a.created_at desc, a.id)
                  from reviews.answer a where a.answered_by = v_r.user_id), '[]'::jsonb),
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
  -- 2b2. browsing history (recently viewed)
  delete from growth.recently_viewed_item where user_id = v_r.user_id;
  -- 2c. reviews, questions, answers: the words go, the rating stays (anonymised: the profile below becomes a tombstone).
  --     Rows are updated, not deleted, so the product's published aggregate is unchanged and a seller reply stays attached to
  --     a rating. A placeholder keeps the length checks of the question and answer tables satisfied.
  update reviews.review set title = null, body = null, media_ids = '{}', version = version + 1
   where customer_id = v_r.user_id and (title is not null or body is not null or cardinality(media_ids) > 0);
  update reviews.question set body = '[removed]', version = version + 1 where customer_id = v_r.user_id and body <> '[removed]';
  update reviews.answer set body = '[removed]', version = version + 1 where answered_by = v_r.user_id and body <> '[removed]';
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
