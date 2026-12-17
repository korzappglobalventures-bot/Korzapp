-- pgTAP: coupons slice 4, abuse limits and signals (migration 0164, DBSCHEMA C-164).
-- One shop, one item (10000 paise). Customers 1..4 each hold a cart with that item; customer 5 has no cart. Staff a1 super_admin, a2 ops_admin, a4 plain customer.
-- Coupons: OKAY10 (flat 1000, applies), BIGMIN (needs 100000). Everything rolls back.
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated, anon;
create function public.t0164_u(t text) returns uuid language sql immutable as $$ select ('c0164000-0000-7000-8000-' || substr(md5(t), 1, 12))::uuid $$;
create function public.t0164_as(t text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated","aal":"aal2"}', public.t0164_u(t)), true) $$;
grant execute on function public.t0164_u(text), public.t0164_as(text) to authenticated;

-- ===== structure =====
select has_table('pricing'::name, 'coupon_attempt'::name, 'A. the try log exists');
select is(has_table_privilege(r, 'pricing.coupon_attempt', 'SELECT'), false, 'A. ' || r || ' cannot read the try log') from unnest(array['anon', 'authenticated', 'service_role']) r;
select is(has_function_privilege('anon', 'api.coupon_abuse_signals()', 'EXECUTE'), false, 'A. a guest cannot read signals');
select is(has_function_privilege('authenticated', 'api.coupon_abuse_signals()', 'EXECUTE'), true, 'A. a signed-in caller can call it (the key decides)');
select is(has_function_privilege('authenticated', 'pricing.purge_coupon_attempts()', 'EXECUTE'), false, 'A. the purge has no client grant');
select is(has_function_privilege('authenticated', 'pricing.coupon_limit(text,int,int)', 'EXECUTE'), false, 'A. the limit reader has no client grant');
select is((select count(*)::int from platform.config_value where key in ('coupons.apply_per_minute', 'coupons.apply_failures_per_hour', 'coupons.guest_set_per_minute',
          'coupons.attempt_retention_hours', 'coupons.signal_burst_per_hour')), 0, 'A. no limit or threshold row is seeded');
select is((select count(*)::int from cron.job where jobname = 'purge-coupon-attempts'), 1, 'A. the purge job is scheduled');

-- ===== fixtures =====
insert into auth.users (id, email) select public.t0164_u(t), 'pgt-0164-' || t || '@korza.internal' from unnest(array['a1', 'a2', 'a4', 'c1', 'c2', 'c3', 'c4', 'c5']) t;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), public.t0164_u(u.t), 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('a1', 'super_admin'), ('a2', 'ops_admin')) as u(t, code) join identity.role r on r.code = u.code;
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values (public.t0164_u('s1'), public.t0164_u('a4'), 'Abuse Seller', 'Abuse Seller Pvt Ltd', 'pgt-ab-1', 'A', '08AAAAA0164A1Z5', '08', 'approved', 'enabled', now(), public.t0164_u('a1'));
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values (public.t0164_u('w1'), public.t0164_u('s1'), 'W1', '{"line1":"1 Road"}'::jsonb, '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values (public.t0164_u('s1'), '{SELF}');
insert into catalog.category (id, slug, name, path) values (public.t0164_u('k1'), 'pgt-ab-c1', 'PGT Abuse C1', 'pgt-ab-c1');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values (public.t0164_u('p1'), public.t0164_u('s1'), public.t0164_u('k1'), 'Abuse item', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values (public.t0164_u('u1'), public.t0164_u('p1'), 'AB1', 'ready', 10000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values (public.t0164_u('l1'), public.t0164_u('p1'), public.t0164_u('s1'), 'pgt-abl-1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values (public.t0164_u('u1'), 10000, 10000, tstzrange(now() - interval '1 day', null, '[)'), public.t0164_u('a1'));
select inventory.receive_stock(public.t0164_u('u1'), public.t0164_u('w1'), public.t0164_u('s1'), 100, public.t0164_u('a1'));
insert into cart.cart (id, user_id, pincode) select public.t0164_u('cart' || t), public.t0164_u(t), '302001' from unnest(array['c1', 'c2', 'c3', 'c4']) t;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select gen_random_uuid(), public.t0164_u('cart' || t), public.t0164_u('u1'), public.t0164_u('s1'), 1, '{}', 10000 from unnest(array['c1', 'c2', 'c3', 'c4']) t;
insert into pricing.coupon (id, code, title, kind, value_bps, value_paise, max_discount_paise, min_order_paise, funded_by, seller_share_bps, budget_paise, per_user_limit, valid, status, created_via, category_ids, first_order_only, auto_apply) values
  (public.t0164_u('q1'), 'OKAY10', 'ten off', 'flat', null, 1000, null, 0, 'platform', 0, 100000, 5, tstzrange(now() - interval '1 hour', now() + interval '1 day'), 'active', 'staff', '{}', false, false),
  (public.t0164_u('q2'), 'BIGMIN', 'big minimum', 'flat', null, 1000, null, 100000, 'platform', 0, 100000, 5, tstzrange(now() - interval '1 hour', now() + interval '1 day'), 'active', 'staff', '{}', false, false);
-- a guest cart
insert into cart.cart (id, user_id, guest_token_hash, pincode) values (public.t0164_u('gcart'), null, cart.token_hash('pgt-guest-token-0164-aaaaaaaaaaaaaaaaaaaa'), '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values (gen_random_uuid(), public.t0164_u('gcart'), public.t0164_u('u1'), public.t0164_u('s1'), 1, '{}', 10000);

-- ===== B. a refusal is returned, remembered, and leaves the cart alone =====
set local role authenticated;
select public.t0164_as('c1');
insert into res select 'ok1', api.apply_coupon('OKAY10');
select is((select r ->> 'applied' from res where tag = 'ok1'), 'true', 'B. a good code still applies');
select is((api.apply_coupon('BIGMIN')) ->> 'error', 'coupon_min_order', 'B. a refusal is RETURNED, not raised');
select is((api.apply_coupon('BIGMIN')) ->> 'min_order_paise', '100000', 'B. and carries the minimum, as the old DETAIL did');
select is((api.apply_coupon('NOSUCH1')) ->> 'error', 'coupon_invalid', 'B. an unknown code is the generic refusal');
select is((api.apply_coupon('x')) ->> 'error', 'coupon_invalid', 'B. a malformed code is the same refusal');
reset role;
select is((select coupon_code from cart.cart where id = public.t0164_u('cartc1')), 'OKAY10', 'B. refused tries put back the code that was on the cart');
select is((select count(*)::int from pricing.coupon_attempt where key = 'u:' || public.t0164_u('c1')), 5, 'B. each try is remembered (1 good, 4 refused)');
select is((select count(*)::int from pricing.coupon_attempt where not ok and key = 'u:' || public.t0164_u('c1')), 4, 'B. four of them as refused');
select is((select count(*)::int from information_schema.columns where table_schema = 'pricing' and table_name = 'coupon_attempt' and column_name ~ 'code|phone|ip'), 0, 'B. the log has no column for a code, phone or address');

-- not signed in, and nothing to probe
set local role authenticated;
select public.t0164_as('c5');
select throws_ok($$select api.apply_coupon('OKAY10')$$, 'P0001', 'cart_empty', 'B. no cart: still raises cart_empty, nothing is logged');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select api.apply_coupon('OKAY10')$$, 'P0001', 'not_authenticated', 'B. signed out still raises');
reset role;
select is((select count(*)::int from pricing.coupon_attempt where key = 'u:' || public.t0164_u('c5')), 0, 'B. a person with no cart leaves no trace');

-- ===== C. limits =====
-- 30 refused tries an hour: customer 2 has used 29, the 30th is still answered, the 31st is refused
insert into pricing.coupon_attempt (key, at, ok) select 'u:' || public.t0164_u('c2'), now() - interval '30 minutes' - (n || ' seconds')::interval, false from generate_series(1, 29) n;
set local role authenticated;
select public.t0164_as('c2');
select is((api.apply_coupon('NOSUCH2')) ->> 'error', 'coupon_invalid', 'C. the 30th refused try in an hour is still answered normally');
select is((api.apply_coupon('OKAY10')) ->> 'error', 'too_many_attempts', 'C. the 31st is refused, even for a good code');
select is((api.apply_coupon('OKAY10')) ->> 'applied', 'false', 'C. the refusal is not an application');
reset role;
select is((select coupon_code from cart.cart where id = public.t0164_u('cartc2')), null, 'C. a limited try does not touch the cart');
select is((select count(*)::int from pricing.coupon_attempt where key = 'u:' || public.t0164_u('c2')), 30, 'C. limited tries are not logged (the log cannot grow under an attack)');
-- another person is not affected
set local role authenticated;
select public.t0164_as('c3');
select is((api.apply_coupon('OKAY10')) ->> 'applied', 'true', 'C. the limit is per person');
reset role;
-- per minute: 20 tries in the last minute
insert into pricing.coupon_attempt (key, at, ok) select 'u:' || public.t0164_u('c4'), now() - (n || ' seconds')::interval, true from generate_series(1, 20) n;
set local role authenticated;
select public.t0164_as('c4');
select is((api.apply_coupon('OKAY10')) ->> 'error', 'too_many_attempts', 'C. 20 tries in a minute stop the next one');
reset role;
-- an approved row changes the limit; a value of 0 can never lock everyone out
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('coupons.apply_per_minute', 'global', '25'::jsonb, 'int', tstzrange(now() - interval '1 hour', null), public.t0164_u('a1'), public.t0164_u('a2'), 'pgTAP');
set local role authenticated;
select public.t0164_as('c4');
select is((api.apply_coupon('OKAY10')) ->> 'applied', 'true', 'C. an approved row raises the per-minute limit');
reset role;
update platform.config_value set value = '0'::jsonb where key = 'coupons.apply_per_minute';
select is(pricing.coupon_limit('coupons.apply_per_minute', 20), 1, 'C. a 0 in the row means 1, never "no tries at all"');
delete from platform.config_value where key = 'coupons.apply_per_minute';
-- the kill switch is not counted against the person
update platform.feature_flag set enabled = true where key = 'coupons.disabled';
set local role authenticated;
select public.t0164_as('c1');
select is((api.apply_coupon('OKAY10')) ->> 'error', 'coupons_off', 'C. with the switch on the answer is coupons_off');
reset role;
select is((select count(*)::int from pricing.coupon_attempt where key = 'u:' || public.t0164_u('c1') and not ok), 4, 'C. and it is not logged as a refused try');
update platform.feature_flag set enabled = false where key = 'coupons.disabled';

-- ===== D. guest saves =====
select is(api.guest_set_coupon('pgt-guest-token-0164-aaaaaaaaaaaaaaaaaaaa', 'okay10') ->> 'saved', 'true', 'D. a guest can save a code');
insert into pricing.coupon_attempt (key, at, ok) select 'g:' || cart.token_hash('pgt-guest-token-0164-aaaaaaaaaaaaaaaaaaaa'), now() - (n || ' seconds')::interval, true from generate_series(1, 19) n;
select throws_ok($$select api.guest_set_coupon('pgt-guest-token-0164-aaaaaaaaaaaaaaaaaaaa', 'OKAY10')$$, 'P0001', 'too_many_attempts', 'D. 20 saves in a minute on one cart stop the next');
select throws_ok($$select api.guest_set_coupon('pgt-guest-token-0164-aaaaaaaaaaaaaaaaaaaa', 'x')$$, 'P0001', 'coupon_invalid', 'D. a malformed code is still coupon_invalid');

-- ===== E. purge =====
insert into pricing.coupon_attempt (key, at, ok) values ('u:old', now() - interval '3 days', true), ('u:old', now() - interval '23 hours', true);
select is(pricing.purge_coupon_attempts() >= 1, true, 'E. the purge removes old tries');
select is((select count(*)::int from pricing.coupon_attempt where key = 'u:old'), 1, 'E. and keeps the ones inside the retention');

-- ===== F. signals =====
set local role authenticated;
select public.t0164_as('a4');
select throws_ok($$select api.coupon_abuse_signals()$$, 'P0001', 'forbidden', 'F. a plain customer is refused');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select api.coupon_abuse_signals()$$, 'P0001', 'not_authenticated', 'F. signed out is refused');
select public.t0164_as('a2');
insert into res select 'sig', api.coupon_abuse_signals();
reset role;
select is((select (r -> 'tries' ->> 'refused_day')::int > 0 from res where tag = 'sig'), true, 'F. staff see the refused-try count');
select is((select (r -> 'tries' ->> 'at_limit_hour')::int from res where tag = 'sig'), 1, 'F. and how many sources are at the hourly limit (customer 2)');
select is((select r -> 'burst_per_hour' from res where tag = 'sig'), 'null'::jsonb, 'F. with no threshold row there is no burst threshold');
select is((select jsonb_array_length(r -> 'coupons') from res where tag = 'sig'), 0, 'F. no redemption yet, no coupon rows');
insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, placed_at, expires_at)
select public.t0164_u('o' || n), 'KZ-PGT164' || n, public.t0164_u('c' || n), 'confirmed', 'cod', '08', '{}'::jsonb, 1000, 1000, '{}'::jsonb, 'pgt-0164-' || n, now(), now() from generate_series(1, 3) n;
insert into pricing.coupon_redemption (coupon_id, user_id, order_id, discount_paise, status)
select public.t0164_u('q1'), public.t0164_u('c' || n), public.t0164_u('o' || n), 1000, 'applied' from generate_series(1, 3) n;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('coupons.signal_burst_per_hour', 'global', '3'::jsonb, 'int', tstzrange(now() - interval '1 hour', null), public.t0164_u('a1'), public.t0164_u('a2'), 'pgTAP');
set local role authenticated;
select public.t0164_as('a1');
insert into res select 'sig2', api.coupon_abuse_signals();
reset role;
select is((select r -> 'coupons' -> 0 ->> 'code' from res where tag = 'sig2'), 'OKAY10', 'F. a redeemed coupon is listed by its code');
select is((select (r -> 'coupons' -> 0 ->> 'redemptions_hour')::int from res where tag = 'sig2'), 3, 'F. with its redemptions in the last hour');
select is((select (r -> 'coupons' -> 0 ->> 'people_day')::int from res where tag = 'sig2'), 3, 'F. and a count of people (never who)');
select is((select (r -> 'coupons' -> 0 ->> 'burst')::boolean from res where tag = 'sig2'), true, 'F. three in an hour meets the approved burst threshold of 3');
select is((select r -> 'coupons' -> 0 ->> 'used_pct' from res where tag = 'sig2'), '0', 'F. budget used is shown in percent');
select is((select count(*)::int from jsonb_object_keys((select r -> 'coupons' -> 0 from res where tag = 'sig2')) k where k ~ 'user|phone|email|order'), 0, 'F. a coupon row carries no user, phone, email or order key');
select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'sig2')) k), array['burst_per_hour', 'coupons', 'generated_at', 'limits', 'tries'], 'F. the top-level key set is fixed');

select * from finish();
rollback;
