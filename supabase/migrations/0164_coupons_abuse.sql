-- Coupons, slice 4: abuse limits and signals (DBSCHEMA C-164).
-- Plan: PHASES §15 #119 to #122, CLIENT-DECISIONS A 81 to A 84. Depends on 0160 (keys, pricing.coupon), 0161 (apply_coupon, guest_set_coupon, kill switch coupons.disabled),
-- 0163 (pricing.coupon_cfg_num).
--
-- WHAT THIS DOES
--  1. A rate limit on code tries. A person who is signed in may try only so many codes a minute and only so many WRONG codes an hour; a guest may save only so
--     many codes a minute on one cart. The limits are TECHNICAL values chosen by the developer (they stop scripts, not people), each read from an approved config
--     row when one exists and otherwise a default. No row is seeded:
--       coupons.apply_per_minute        default 20   tries a minute, signed in
--       coupons.apply_failures_per_hour default 30   refused tries an hour, signed in
--       coupons.guest_set_per_minute    default 20   saves a minute, one guest cart
--       coupons.attempt_retention_hours default 24   how long a try is remembered (1 to 168)
--  2. api.apply_coupon now RETURNS a refusal ({applied:false, error, min_order_paise}) instead of raising it. Reason: a raised error rolls the whole call back, and
--     the try that failed would not be remembered, so a script could probe for ever. Not signed in and empty cart still raise (nothing to probe there). The too-many-
--     tries answer is the same shape ({applied:false, error:'too_many_attempts'}) and tells nothing about whether any code exists.
--  3. A count-only read for the admin desk: api.coupon_abuse_signals (no user id, no phone, no code a customer typed, only coupon codes staff made).
-- WHAT IT DOES NOT DO
--  * No per-IP limit. Every call reaches the database from the storefront server, so the address the database sees is the server's, not the customer's. A per-IP limit
--    here would throttle all customers together. It belongs at the edge (CDN or firewall rule) and is logged as an open decision. A guest cannot probe codes at all
--    (guest_set_coupon does not check a code).
--  * No automatic pause. Pausing a coupon is a staff decision.
--  * Signals have no stored table: they are read live from the redemptions and the try log. A burst flag turns on only when the approved row
--    coupons.signal_burst_per_hour exists (no row, no flag; the counts still show).

-- ===== the try log: no code, no phone, no address; key is 'u:<user id>' or 'g:<hash of the guest token>' =====
create table pricing.coupon_attempt (
  id  bigserial primary key,
  key text not null check (char_length(key) between 3 and 80),
  at  timestamptz not null default now(),
  ok  boolean not null
);
create index coupon_attempt_key_at on pricing.coupon_attempt (key, at desc);
create index coupon_attempt_at on pricing.coupon_attempt (at);
alter table pricing.coupon_attempt owner to r_pricing;
alter table pricing.coupon_attempt enable row level security;
revoke all on pricing.coupon_attempt from public, anon, authenticated, service_role;
revoke all on sequence pricing.coupon_attempt_id_seq from public, anon, authenticated, service_role;
comment on table pricing.coupon_attempt is 'Remembers that a person or guest cart tried a code, for the rate limit only. Never holds the code. Purged after coupons.attempt_retention_hours.';

-- one read for a technical limit: an approved row wins, else the default; never below 1
create function pricing.coupon_limit(p_key text, p_default int, p_max int default 100000) returns int
language sql stable security definer set search_path = '' as $$
  select least(greatest(coalesce(pricing.coupon_cfg_num(p_key), p_default), 1), p_max)::int
$$;
revoke all on function pricing.coupon_limit(text, int, int) from public, anon, authenticated, service_role;

-- ===== purge, every 10 minutes, in batches =====
create function pricing.purge_coupon_attempts() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_n int;
  v_h int := pricing.coupon_limit('coupons.attempt_retention_hours', 24, 168);
begin
  delete from pricing.coupon_attempt a
   where a.id in (select x.id from pricing.coupon_attempt x where x.at < now() - make_interval(hours => v_h) order by x.at limit 5000);
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function pricing.purge_coupon_attempts() from public, anon, authenticated, service_role;
select cron.schedule('purge-coupon-attempts', '*/10 * * * *', $$select pricing.purge_coupon_attempts()$$);

create index coupon_redemption_recent on pricing.coupon_redemption (created_at desc) where status in ('held', 'applied');

-- ===== api.apply_coupon (0161 text; the refusal is returned and the try is remembered) =====
create or replace function api.apply_coupon(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_code  text := upper(btrim(coalesce(p_code, '')));
  v_key   text;
  v_cart  uuid;
  v_old   text;
  v_prev  jsonb;
  v_c     jsonb;
  v_err   text;
  v_min   int;
  v_fail  int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_key := 'u:' || v_uid::text;
  -- the cart row lock also serialises one person's tries, so two parallel calls cannot both slip under the limit
  select c.id, c.coupon_code into v_cart, v_old from cart.cart c where c.user_id = v_uid and c.status = 'active' for update;
  if not found or not exists (select 1 from cart.cart_item ci where ci.cart_id = v_cart) then
    raise exception 'cart_empty' using errcode = 'P0001';
  end if;
  select count(*) filter (where a.at > now() - interval '1 minute'), count(*) filter (where not a.ok)
    into v_min, v_fail from pricing.coupon_attempt a where a.key = v_key and a.at > now() - interval '1 hour';
  if v_min >= pricing.coupon_limit('coupons.apply_per_minute', 20, 1000) or v_fail >= pricing.coupon_limit('coupons.apply_failures_per_hour', 30, 10000) then
    return jsonb_build_object('applied', false, 'error', 'too_many_attempts');
  end if;

  if v_code !~ '^[A-Z0-9]{4,20}$' then
    v_err := 'coupon_invalid';
  else
    update cart.cart set coupon_code = v_code, version = version + 1, updated_at = now() where id = v_cart;
    v_prev := cart.preview_for(v_cart);
    v_c := v_prev -> 'coupon';
    if not coalesce((v_c ->> 'applied')::boolean, false) then
      v_err := case v_c ->> 'reason'
          when 'min_order' then 'coupon_min_order' when 'used_up' then 'coupon_used_up' when 'first_order' then 'coupon_first_order'
          when 'not_for_items' then 'coupon_not_for_items' when 'coupons_off' then 'coupons_off' else 'coupon_invalid' end;
      -- a code that does not apply is never kept on the cart: put back what was there
      update cart.cart set coupon_code = v_old, version = version + 1, updated_at = now() where id = v_cart;
    end if;
  end if;

  if v_err is null then
    insert into pricing.coupon_attempt (key, ok) values (v_key, true);
    return jsonb_build_object('applied', true, 'code', v_c ->> 'code', 'discount_paise', (v_c ->> 'discount_paise')::bigint);
  end if;
  -- the switch being on is not the customer's doing: it is not counted against them
  if v_err <> 'coupons_off' then insert into pricing.coupon_attempt (key, ok) values (v_key, false); end if;
  return jsonb_build_object('applied', false, 'error', v_err,
                            'min_order_paise', case when v_err = 'coupon_min_order' then nullif(v_c ->> 'min_order_paise', '')::bigint end);
end $$;

-- ===== api.guest_set_coupon (0161 text + a per-cart limit) =====
create or replace function api.guest_set_coupon(p_token text, p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hash text := cart.token_hash(p_token);
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_cart uuid;
begin
  if v_code !~ '^[A-Z0-9]{4,20}$' then raise exception 'coupon_invalid' using errcode = 'P0001'; end if;
  select c.id into v_cart from cart.cart c where c.guest_token_hash = v_hash and c.user_id is null and c.status = 'active' for update;
  if not found or not exists (select 1 from cart.cart_item ci where ci.cart_id = v_cart) then
    raise exception 'cart_empty' using errcode = 'P0001';
  end if;
  if (select count(*) from pricing.coupon_attempt a where a.key = 'g:' || v_hash and a.at > now() - interval '1 minute')
       >= pricing.coupon_limit('coupons.guest_set_per_minute', 20, 1000) then
    raise exception 'too_many_attempts' using errcode = 'P0001';
  end if;
  insert into pricing.coupon_attempt (key, ok) values ('g:' || v_hash, true);
  update cart.cart set coupon_code = v_code, version = version + 1, updated_at = now() where id = v_cart;
  return jsonb_build_object('saved', true, 'code', v_code);
end $$;

-- ===== api.coupon_abuse_signals: counts only =====
create function api.coupon_abuse_signals() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_burst  bigint := pricing.coupon_cfg_num('coupons.signal_burst_per_hour');
  v_lim_f  int := pricing.coupon_limit('coupons.apply_failures_per_hour', 30, 10000);
  v_att    jsonb;
  v_rows   jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not ((select api.has_permission('coupons.manage')) or (select api.has_permission('coupons.approve'))) then raise exception 'forbidden' using errcode = 'P0001'; end if;

  select jsonb_build_object(
           'tries_hour', coalesce(sum(n) filter (where h), 0), 'refused_hour', coalesce(sum(f) filter (where h), 0),
           'sources_hour', count(*) filter (where h), 'at_limit_hour', count(*) filter (where h and f >= v_lim_f),
           'tries_day', coalesce(sum(n), 0), 'refused_day', coalesce(sum(f), 0), 'sources_day', count(*))
    into v_att
    from (select a.key, count(*) n, count(*) filter (where not a.ok) f, bool_or(a.at > now() - interval '1 hour') h
            from pricing.coupon_attempt a where a.at > now() - interval '24 hours' group by a.key) t;

  select coalesce(jsonb_agg(x order by (x ->> 'redemptions_day')::int desc, x ->> 'code'), '[]'::jsonb) into v_rows
    from (select jsonb_build_object(
                   'coupon_id', c.id, 'code', c.code, 'title', c.title, 'status', c.status, 'funded_by', c.funded_by,
                   'redemptions_hour', g.h, 'redemptions_day', g.d, 'people_day', g.p,
                   'budget_paise', c.budget_paise, 'used_paise', c.used_paise,
                   'used_pct', case when c.budget_paise is not null and c.budget_paise > 0 then least(round(c.used_paise * 100.0 / c.budget_paise), 999)::int end,
                   'burst', v_burst is not null and g.h >= v_burst) x
            from (select r.coupon_id, count(*) filter (where r.created_at > now() - interval '1 hour')::int h, count(*)::int d, count(distinct r.user_id)::int p
                    from pricing.coupon_redemption r where r.status in ('held', 'applied') and r.created_at > now() - interval '24 hours'
                   group by r.coupon_id order by count(*) desc, r.coupon_id limit 20) g
            join pricing.coupon c on c.id = g.coupon_id) s;

  return jsonb_build_object('tries', v_att, 'coupons', v_rows,
    'limits', jsonb_build_object('per_minute', pricing.coupon_limit('coupons.apply_per_minute', 20, 1000), 'failures_per_hour', v_lim_f,
                                 'guest_per_minute', pricing.coupon_limit('coupons.guest_set_per_minute', 20, 1000),
                                 'retention_hours', pricing.coupon_limit('coupons.attempt_retention_hours', 24, 168)),
    'burst_per_hour', v_burst, 'generated_at', now());
end $$;

revoke all on function api.apply_coupon(text), api.guest_set_coupon(text, text), api.coupon_abuse_signals() from public, anon, authenticated, service_role;
grant execute on function api.apply_coupon(text), api.coupon_abuse_signals() to authenticated;
grant execute on function api.guest_set_coupon(text, text) to anon, authenticated;
