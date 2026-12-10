-- pgTAP: pricing schema, constraints, RLS and the platform commission seed (migration 0008).
-- docs/DBSCHEMA.md section 8; maker/checker per 05 section 23; seed per client decision 2026-12-10 (default 1%).
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- seed: exactly one commission row (asserted first, before any fixture insert) ----------
select is((select count(*)::int from pricing.commission_rate), 1, 'exactly one commission rate is seeded');
select is((select count(*)::int from pricing.commission_rate where scope = 'platform' and scope_id = 'platform'), 1,
          'that row is the platform default');
select is((select rate_bps from pricing.commission_rate where scope = 'platform' and scope_id = 'platform'), 100,
          'the platform default is 100 bps (1%)');
select is((select created_by from pricing.commission_rate where scope = 'platform'),
          '00000000-0000-7000-8000-000000000001'::uuid, 'seed created_by is system actor 1');
select is((select approved_by from pricing.commission_rate where scope = 'platform'),
          '00000000-0000-7000-8000-000000000002'::uuid, 'seed approved_by is system actor 2 (maker != checker)');
select ok((select upper_inf(valid) and lower_inc(valid) and not upper_inc(valid) and valid @> now()
             from pricing.commission_rate where scope = 'platform'),
          'the seed is open-ended, [) and live now');

select throws_ok(
  $$insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by)
    values ('platform', 'platform', 200, tstzrange('2026-01-01', '2099-01-01', '[)'),
            '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002')$$,
  '23P01', null, 'a second overlapping platform commission row is rejected');

-- ---------- structure ----------
select has_schema('pricing', 'schema pricing exists');
select has_table('pricing', t, 'pricing.' || t || ' exists')
  from unnest(array['price','price_history','commission_rate','commission_rate_request',
                    'coupon','coupon_redemption','promotion']) as t;

select ok(c.relrowsecurity, c.oid::regclass::text || ' has row level security enabled')
  from pg_class c
 where c.oid in ('pricing.price'::regclass, 'pricing.price_history'::regclass, 'pricing.commission_rate'::regclass,
                 'pricing.commission_rate_request'::regclass, 'pricing.coupon'::regclass,
                 'pricing.coupon_redemption'::regclass, 'pricing.promotion'::regclass);

-- ownership: schema and every table belong to r_pricing
select is(pg_get_userbyid(n.nspowner), 'r_pricing', 'schema pricing is owned by r_pricing')
  from pg_namespace n where n.nspname = 'pricing';
select is(pg_get_userbyid(c.relowner), 'r_pricing', c.oid::regclass::text || ' is owned by r_pricing')
  from pg_class c
 where c.relnamespace = 'pricing'::regnamespace and c.relkind = 'r';

-- no foreign key leaves the schema (docs/DBSCHEMA.md section 3.2)
select is((select count(*)::int from pg_constraint k
            where k.contype = 'f' and k.connamespace = 'pricing'::regnamespace
              and k.confrelid::regclass::text not like 'pricing.%'),
          0, 'no cross-schema foreign keys in pricing');

-- ---------- price: exclusion + bounds ----------
select lives_ok(
  $$insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
    values ('aaaaaaaa-1111-7000-8000-000000000001', 9900, 12000, tstzrange('2026-01-01', '2026-06-01', '[)'),
            '00000000-0000-7000-8000-000000000001')$$,
  'a first price row is accepted');
select throws_ok(
  $$insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
    values ('aaaaaaaa-1111-7000-8000-000000000001', 9500, 12000, tstzrange('2026-05-01', '2026-09-01', '[)'),
            '00000000-0000-7000-8000-000000000001')$$,
  '23P01', null, 'overlapping price ranges for the same SKU are rejected');
select lives_ok(
  $$insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
    values ('aaaaaaaa-1111-7000-8000-000000000001', 9500, 12000, tstzrange('2026-06-01', null, '[)'),
            '00000000-0000-7000-8000-000000000001')$$,
  'an adjacent (close and insert) price range is accepted');
select lives_ok(
  $$insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
    values ('aaaaaaaa-1111-7000-8000-000000000002', 9900, 12000, tstzrange('2026-01-01', '2026-06-01', '[)'),
            '00000000-0000-7000-8000-000000000001')$$,
  'the same range on a different SKU is accepted');
select throws_ok(
  $$insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
    values (gen_random_uuid(), 0, 100, tstzrange(now(), null), '00000000-0000-7000-8000-000000000001')$$,
  '23514', null, 'selling price must be positive');
select throws_ok(
  $$insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
    values (gen_random_uuid(), 500, 400, tstzrange(now(), null), '00000000-0000-7000-8000-000000000001')$$,
  '23514', null, 'MRP cannot be below the selling price');

-- ---------- commission_rate: exclusion, bounds, maker != checker ----------
select throws_ok(
  $$insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by)
    values ('category', 'cat-1', 500, tstzrange('2026-01-01', '2026-06-01', '[)'), gen_random_uuid(), gen_random_uuid()),
           ('category', 'cat-1', 600, tstzrange('2026-05-01', '2026-09-01', '[)'), gen_random_uuid(), gen_random_uuid())$$,
  '23P01', null, 'overlapping commission ranges for the same (scope, scope_id) are rejected');
select lives_ok(
  $$insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by)
    values ('category', 'cat-1', 500, tstzrange('2026-01-01', '2026-06-01', '[)'), gen_random_uuid(), gen_random_uuid()),
           ('category', 'cat-2', 600, tstzrange('2026-01-01', '2026-06-01', '[)'), gen_random_uuid(), gen_random_uuid())$$,
  'the same range under a different scope_id is accepted');
select throws_ok(
  $$insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by)
    values ('product', 'p-1', 300, tstzrange(now(), null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000001')$$,
  '23514', null, 'maker and checker cannot be the same user on commission_rate');
select lives_ok(
  $$insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by)
    values ('product', 'p-2', 300, tstzrange(now(), null), '00000000-0000-7000-8000-000000000001', null)$$,
  'a not-yet-approved row (NULL approver) passes the table check as specified');
select throws_ok(
  $$insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by)
    values ('product', 'p-3', 5001, tstzrange(now(), null), gen_random_uuid(), gen_random_uuid())$$,
  '23514', null, 'rate_bps above 5000 is rejected');
select throws_ok(
  $$insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by)
    values ('product', 'p-4', -1, tstzrange(now(), null), gen_random_uuid(), gen_random_uuid())$$,
  '23514', null, 'negative rate_bps is rejected');
select lives_ok(
  $$insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by)
    values ('product', 'p-5', 0, tstzrange(now(), null), gen_random_uuid(), gen_random_uuid()),
           ('product', 'p-6', 5000, tstzrange(now(), null), gen_random_uuid(), gen_random_uuid())$$,
  'the bounds 0 and 5000 bps are accepted');
select throws_ok(
  $$insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by)
    values ('bogus', 'x', 100, tstzrange(now(), null), gen_random_uuid(), gen_random_uuid())$$,
  '23514', null, 'commission scope is restricted to product/category_band/category/platform');

-- ---------- commission_rate_request ----------
select throws_ok(
  $$insert into pricing.commission_rate_request (id, scope, scope_id, proposed_bps, effective_from, requested_by, decided_by)
    values (gen_random_uuid(), 'platform', 'platform', 150, now(), '11111111-1111-7111-8111-111111111111', '11111111-1111-7111-8111-111111111111')$$,
  '23514', null, 'the requester cannot decide their own commission request');
select lives_ok(
  $$insert into pricing.commission_rate_request (id, scope, scope_id, proposed_bps, effective_from, requested_by, decided_by)
    values (gen_random_uuid(), 'platform', 'platform', 150, now(), '11111111-1111-7111-8111-111111111111', '22222222-2222-7222-8222-222222222222')$$,
  'a different user can decide the request');
select lives_ok(
  $$insert into pricing.commission_rate_request (id, scope, scope_id, proposed_bps, effective_from, requested_by)
    values (gen_random_uuid(), 'platform', 'platform', 120, now(), '11111111-1111-7111-8111-111111111111')$$,
  'an undecided request defaults to pending');
select is((select count(*)::int from pricing.commission_rate_request where status = 'pending' and decided_by is null), 1,
          'the default status is pending');
select throws_ok(
  $$insert into pricing.commission_rate_request (id, scope, scope_id, proposed_bps, effective_from, requested_by)
    values (gen_random_uuid(), 'platform', 'platform', 6000, now(), gen_random_uuid())$$,
  '23514', null, 'proposed_bps is bounded to 0..5000');
select throws_ok(
  $$insert into pricing.commission_rate_request (id, scope, scope_id, proposed_bps, effective_from, requested_by, status)
    values (gen_random_uuid(), 'platform', 'platform', 100, now(), gen_random_uuid(), 'nonsense')$$,
  '23514', null, 'request status is restricted');

-- ---------- coupon constraints ----------
select lives_ok(
  $$insert into pricing.coupon (id, code, kind, value_bps, funded_by, seller_id, valid)
    values ('c0000000-0000-7000-8000-000000000001', 'DIWALI10', 'percent', 1000, 'seller',
            'a1000000-0000-7000-8000-0000000000a1', tstzrange(now(), null))$$,
  'a valid percent coupon is accepted');
select lives_ok(
  $$insert into pricing.coupon (id, code, kind, value_paise, funded_by, seller_id, valid)
    values ('c0000000-0000-7000-8000-000000000002', 'FLAT50', 'flat', 5000, 'seller',
            'a2000000-0000-7000-8000-0000000000a2', tstzrange(now(), null))$$,
  'a valid flat coupon is accepted');
select lives_ok(
  $$insert into pricing.coupon (id, code, kind, value_paise, funded_by, valid)
    values ('c0000000-0000-7000-8000-000000000003', 'PLATFORM25', 'flat', 2500, 'platform', tstzrange(now(), null))$$,
  'a platform-wide coupon (NULL seller) is accepted');
select throws_ok(
  $$insert into pricing.coupon (id, code, kind, value_bps, value_paise, funded_by, valid)
    values (gen_random_uuid(), 'BOTH', 'percent', 1000, 5000, 'platform', tstzrange(now(), null))$$,
  '23514', null, 'a percent coupon cannot also carry value_paise');
select throws_ok(
  $$insert into pricing.coupon (id, code, kind, funded_by, valid)
    values (gen_random_uuid(), 'NOVALUE', 'percent', 'platform', tstzrange(now(), null))$$,
  '23514', null, 'a percent coupon needs value_bps');
select throws_ok(
  $$insert into pricing.coupon (id, code, kind, value_bps, funded_by, valid)
    values (gen_random_uuid(), 'FLATBPS', 'flat', 500, 'platform', tstzrange(now(), null))$$,
  '23514', null, 'a flat coupon cannot carry value_bps only');
select throws_ok(
  $$insert into pricing.coupon (id, code, kind, value_bps, funded_by, valid)
    values (gen_random_uuid(), 'TOOMUCH', 'percent', 10001, 'platform', tstzrange(now(), null))$$,
  '23514', null, 'value_bps above 10000 is rejected');
select throws_ok(
  $$insert into pricing.coupon (id, code, kind, value_paise, funded_by, valid)
    values (gen_random_uuid(), 'lowercase', 'flat', 100, 'platform', tstzrange(now(), null))$$,
  '23514', null, 'coupon codes must be upper case');
select throws_ok(
  $$insert into pricing.coupon (id, code, kind, value_paise, funded_by, valid)
    values (gen_random_uuid(), 'FLAT50', 'flat', 100, 'platform', tstzrange(now(), null))$$,
  '23505', null, 'coupon codes are unique');
select throws_ok(
  $$insert into pricing.coupon (id, code, kind, value_paise, funded_by, budget_paise, used_paise, valid)
    values (gen_random_uuid(), 'OVERBUDGET', 'flat', 100, 'platform', 1000, 1001, tstzrange(now(), null))$$,
  '23514', null, 'used_paise cannot exceed budget_paise');
select throws_ok(
  $$insert into pricing.coupon (id, code, kind, value_paise, funded_by, valid)
    values (gen_random_uuid(), 'BADFUND', 'flat', 100, 'nobody', tstzrange(now(), null))$$,
  '23514', null, 'funded_by is restricted to platform/seller');

-- ---------- coupon_redemption / promotion constraints ----------
select throws_ok(
  $$insert into pricing.coupon_redemption (coupon_id, user_id, discount_paise)
    values (gen_random_uuid(), gen_random_uuid(), 100)$$,
  '23503', null, 'a redemption must reference an existing coupon');
select throws_ok(
  $$insert into pricing.coupon_redemption (coupon_id, user_id, discount_paise)
    values ('c0000000-0000-7000-8000-000000000001', gen_random_uuid(), 0)$$,
  '23514', null, 'a redemption discount must be positive');
select lives_ok(
  $$insert into pricing.coupon_redemption (coupon_id, user_id, order_id, discount_paise)
    values ('c0000000-0000-7000-8000-000000000001', 'b1000000-0000-7000-8000-0000000000b1', gen_random_uuid(), 100),
           ('c0000000-0000-7000-8000-000000000001', 'b2000000-0000-7000-8000-0000000000b2', gen_random_uuid(), 200)$$,
  'redemptions for two users are accepted');
select is((select status from pricing.coupon_redemption limit 1), 'held', 'a redemption starts as held');
select throws_ok(
  $$insert into pricing.promotion (id, name, kind, rules, valid, funded_by)
    values (gen_random_uuid(), 'x', 'teleport', '{}', tstzrange(now(), null), 'platform')$$,
  '23514', null, 'promotion kind is restricted');
select lives_ok(
  $$insert into pricing.promotion (id, name, kind, seller_id, rules, valid, funded_by)
    values ('d0000000-0000-7000-8000-000000000001', 'Sale A', 'sale', 'a1000000-0000-7000-8000-0000000000a1', '{"pct":10}',
            tstzrange(now(), null), 'seller'),
           ('d0000000-0000-7000-8000-000000000002', 'Sale B', 'sale', 'a2000000-0000-7000-8000-0000000000a2', '{"pct":5}',
            tstzrange(now(), null), 'seller')$$,
  'promotions for two sellers are accepted');

-- ---------- policies (catalog) ----------
select policies_are('pricing', 'coupon', array['seller_reads_own_coupon']::name[], 'coupon has only the seller-read policy');
select policies_are('pricing', 'promotion', array['seller_reads_own_promo']::name[], 'promotion has only the seller-read policy');
select policies_are('pricing', 'coupon_redemption', array['own_redemptions']::name[], 'coupon_redemption has only the own-redemptions policy');
select policies_are('pricing', 'price', array[]::name[], 'price has no client policy');
select policies_are('pricing', 'price_history', array[]::name[], 'price_history has no client policy');
select policies_are('pricing', 'commission_rate', array[]::name[], 'commission_rate has no client policy');
select policies_are('pricing', 'commission_rate_request', array[]::name[], 'commission_rate_request has no client policy');

-- ---------- policies (behaviour) ----------
-- Fixtures: seller owner S1 (seller a1...), an unrelated user, redemption owners b1/b2.
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'aa000000-0000-7000-8000-0000000000aa'::uuid, id, 'a1000000-0000-7000-8000-0000000000a1'::uuid,
       '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'seller_owner';

-- No client grants exist on `pricing` (only `api` is exposed), so table privileges block clients first. To exercise the
-- RLS policies themselves, grant SELECT inside this rolled-back transaction only.
grant usage on schema pricing to authenticated;
-- fixture so the 'clients cannot read price_history' check below is not vacuous (0 rows would pass trivially)
insert into pricing.price_history (sku_id, selling_paise) values (gen_random_uuid(), 100);
grant select on pricing.price, pricing.price_history, pricing.commission_rate, pricing.commission_rate_request,
                pricing.coupon, pricing.coupon_redemption, pricing.promotion to authenticated;

set local role authenticated;

select set_config('request.jwt.claims', '{"sub":"aa000000-0000-7000-8000-0000000000aa","role":"authenticated"}', true);
select is((select array_agg(code order by code) from pricing.coupon), array['DIWALI10']::text[],
          'a seller sees only their own coupon (not other sellers'' or platform-wide ones)');
select is((select array_agg(name order by name) from pricing.promotion), array['Sale A']::text[],
          'a seller sees only their own promotion');
select is((select count(*)::int from pricing.coupon_redemption), 0, 'a seller does not see other users'' redemptions');

select set_config('request.jwt.claims', '{"sub":"b1000000-0000-7000-8000-0000000000b1","role":"authenticated"}', true);
select is((select array_agg(discount_paise) from pricing.coupon_redemption), array[100::bigint], 'a user sees only their own redemption');
select is((select count(*)::int from pricing.coupon), 0, 'a non-seller user sees no coupons');
select is((select count(*)::int from pricing.promotion), 0, 'a non-seller user sees no promotions');

select set_config('request.jwt.claims', '{"sub":"cc000000-0000-7000-8000-0000000000cc","role":"authenticated"}', true);
select is((select count(*)::int from pricing.coupon_redemption), 0, 'an unrelated user sees no redemptions');

-- deny-all tables stay empty for every client even with a table grant
select is((select count(*)::int from pricing.price), 0, 'clients cannot read price (no policy)');
select is((select count(*)::int from pricing.price_history), 0, 'clients cannot read price_history (no policy)');
select is((select count(*)::int from pricing.commission_rate), 0, 'clients cannot read commission_rate (no policy)');
select is((select count(*)::int from pricing.commission_rate_request), 0, 'clients cannot read commission_rate_request (no policy)');
select throws_ok(
  $$insert into pricing.coupon (id, code, kind, value_paise, funded_by, valid)
    values (gen_random_uuid(), 'HACK', 'flat', 100, 'platform', tstzrange(now(), null))$$,
  '42501', null, 'clients cannot write coupons directly');
reset role;

select * from finish();
rollback;
