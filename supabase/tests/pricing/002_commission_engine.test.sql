-- pgTAP: commission engine, slice 1 (migration 0130, DBSCHEMA C-134): the lookup, the money rule, rate rows with bands, proposals with maker-checker,
-- the notice period, the staff RPCs and the seller reads. Real callers: `authenticated` plus request.jwt.claims. Ids are hex uuids prefixed c0130000.
--   Staff: a1 super_admin, a3 finance_maker, a4 finance_checker, a5 ops_admin (no fees key). Seller owner b0 (shop e1); stranger b1 (no shop).
-- The seeded platform row (id 1, 100 bps) is never changed: every rate below sits on fixture categories and products. All rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

-- ===== A. structure, privileges, seeds =====
select has_function('api'::name, f, 'api.' || f || ' exists')
  from unnest(array['fees_categories', 'fees_find_products', 'fees_list_rates', 'fees_proposals', 'fees_preview_change', 'fees_propose', 'fees_withdraw',
                    'fees_decide', 'seller_commission_rates', 'commission_quote']) f;
select is(has_function_privilege(r.rname, f.sig, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.sig)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected),
       (values ('api.fees_categories()'), ('api.fees_find_products(text)'), ('api.fees_list_rates(text, text, int, jsonb)'), ('api.fees_proposals(text, int)'),
               ('api.fees_preview_change(text, uuid, uuid, bigint, bigint, int, timestamptz)'),
               ('api.fees_propose(text, uuid, uuid, bigint, bigint, int, timestamptz, text)'), ('api.fees_withdraw(bigint)'),
               ('api.fees_decide(bigint, text, text)'), ('api.seller_commission_rates(uuid[])'), ('api.commission_quote(uuid, uuid, bigint, int)')) f(sig);
select is(has_function_privilege('authenticated', f, 'EXECUTE'), false, f || ' has no client grant')
  from unnest(array['pricing.commission_paise(bigint, int)', 'pricing.commission_rate_for(uuid, uuid, timestamptz, bigint)',
                    'pricing.commission_rate_try(uuid, uuid, timestamptz, bigint)', 'pricing.notice_days(timestamptz)',
                    'pricing.fee_effect(text, text, uuid, bigint, bigint, int, timestamptz)', 'pricing.fee_target(text, uuid, uuid, bigint, bigint)',
                    'pricing.fee_check_change(text, text, uuid, bigint, bigint, int, timestamptz, boolean)', 'pricing.fee_check_shape(text, text, uuid, bigint, bigint, int, timestamptz)', 'pricing.upcoming_rate(uuid, uuid, bigint)']) f;
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'fees.approve'),
          array['finance_checker', 'super_admin']::text[], 'fees.approve: super_admin and finance_checker');
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'fees.edit'),
          array['finance_maker', 'super_admin']::text[], 'fees.edit is unchanged: super_admin and finance_maker');
select is((select count(*)::int from pricing.commission_rate where approved_by is not null), 1, 'the only live rate is the seeded platform row (a dev database holds no other)');
select is((select rate_bps from pricing.commission_rate where scope = 'platform'), 100, 'which is 1 percent (C-17)');
select is((select count(*)::int from platform.config_value where key like 'commission.%'), 0, 'no commission config row is seeded (no notice days, no min, no max)');

-- ===== B. the money rule: floor, integers, bounded =====
select is(pricing.commission_paise(0, 100), 0::bigint, '0 base: 0');
select is(pricing.commission_paise(99, 100), 0::bigint, '99 paise at 1%: floor 0');
select is(pricing.commission_paise(100, 100), 1::bigint, '100 paise at 1%: 1');
select is(pricing.commission_paise(150, 100), 1::bigint, '150 paise at 1%: 1.5 floors to 1');
select is(pricing.commission_paise(100000, 800), 8000::bigint, 'PRD 6.3: 1,000.00 at 8% is 80.00');
select is(pricing.commission_paise(10000000000, 5000), 5000000000::bigint, 'the largest base at the largest rate does not overflow');
select is(pricing.commission_paise(12345, 0), 0::bigint, 'a 0 bps rate is 0');
select throws_ok($$select pricing.commission_paise(-1, 100)$$, 'P0001', 'invalid_input', 'a negative base is refused');
select throws_ok($$select pricing.commission_paise(100, 5001)$$, 'P0001', 'invalid_input', 'a rate above 5000 is refused');
select throws_ok($$select pricing.commission_paise(null, 100)$$, 'P0001', 'invalid_input', 'a null base is refused');
select throws_ok($$select pricing.commission_paise(100, null)$$, 'P0001', 'invalid_input', 'a null rate is refused');

-- ===== C. fixtures (as the migrating role) =====
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
insert into auth.users (id, email)
select u.id::uuid, 'pgt-0130-' || right(u.id, 2) || '@korza.internal'
  from (values ('c0130000-0000-7000-8000-0000000000a1'), ('c0130000-0000-7000-8000-0000000000a3'), ('c0130000-0000-7000-8000-0000000000a4'),
               ('c0130000-0000-7000-8000-0000000000a5'), ('c0130000-0000-7000-8000-0000000000b0'), ('c0130000-0000-7000-8000-0000000000b1')) u(id);
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('c0130000-0000-7000-8000-0000000000a1', 'super_admin'), ('c0130000-0000-7000-8000-0000000000a3', 'finance_maker'),
               ('c0130000-0000-7000-8000-0000000000a4', 'finance_checker'), ('c0130000-0000-7000-8000-0000000000a5', 'ops_admin')) as u(uid, code)
  join identity.role r on r.code = u.code;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by, created_by) values
  ('c0130000-0000-7000-8000-0000000000e1', 'c0130000-0000-7000-8000-0000000000b0', 'Zz0130 Shop', 'zz0130-shop', 'B', '08', 'approved', now(),
   'c0130000-0000-7000-8000-0000000000a1', 'c0130000-0000-7000-8000-0000000000b0');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'c0130000-0000-7000-8000-0000000000b0'::uuid, r.id, 'c0130000-0000-7000-8000-0000000000e1'::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role r where r.code = 'seller_owner';
-- categories: root > child; other (own tree); empty (no products)
insert into catalog.category (id, parent_id, slug, name, path) values
  ('c0130000-0000-7000-8000-0000000000d1', null, 'zz0130-root', 'Zz0130 Root', 'zz0130-root'),
  ('c0130000-0000-7000-8000-0000000000d2', 'c0130000-0000-7000-8000-0000000000d1', 'zz0130-child', 'Zz0130 Child', 'zz0130-root/zz0130-child'),
  ('c0130000-0000-7000-8000-0000000000d3', null, 'zz0130-other', 'Zz0130 Other', 'zz0130-other'),
  ('c0130000-0000-7000-8000-0000000000d4', null, 'zz0130-empty', 'Zz0130 Empty', 'zz0130-empty'),
  ('c0130000-0000-7000-8000-0000000000d5', null, 'zz0130-empty2', 'Zz0130 Empty Two', 'zz0130-empty2');
-- products: p1 (child, own product row), p2 (child, 15000 paise), p3 (child, 50000), p4 (child, draft, no price), p5 (other), p6 (root, live), p7 (root, draft)
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('c0130000-0000-7000-8000-0000000000c1', 'c0130000-0000-7000-8000-0000000000e1', 'c0130000-0000-7000-8000-0000000000d2', 'Zz0130 Lamp', '9403', 'published'),
  ('c0130000-0000-7000-8000-0000000000c2', 'c0130000-0000-7000-8000-0000000000e1', 'c0130000-0000-7000-8000-0000000000d2', 'Zz0130 Mid', '9403', 'published'),
  ('c0130000-0000-7000-8000-0000000000c3', 'c0130000-0000-7000-8000-0000000000e1', 'c0130000-0000-7000-8000-0000000000d2', 'Zz0130 High', '9403', 'published'),
  ('c0130000-0000-7000-8000-0000000000c4', 'c0130000-0000-7000-8000-0000000000e1', 'c0130000-0000-7000-8000-0000000000d2', 'Zz0130 Unpriced', '9403', 'draft'),
  ('c0130000-0000-7000-8000-0000000000c5', 'c0130000-0000-7000-8000-0000000000e1', 'c0130000-0000-7000-8000-0000000000d3', 'Zz0130 Other', '9403', 'published'),
  ('c0130000-0000-7000-8000-0000000000c6', 'c0130000-0000-7000-8000-0000000000e1', 'c0130000-0000-7000-8000-0000000000d1', 'Zz0130 Root Live', '9403', 'published'),
  ('c0130000-0000-7000-8000-0000000000c7', 'c0130000-0000-7000-8000-0000000000e1', 'c0130000-0000-7000-8000-0000000000d1', 'Zz0130 Draft', '9403', 'draft');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('c0130000-0000-7000-8000-00000000010' || n)::uuid, ('c0130000-0000-7000-8000-0000000000c' || n)::uuid, 'S' || n, 'ready', 1000000 from unnest(array['1', '2', '3', '4', '5', '6', '7']) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select s.sku, s.sell, s.sell, tstzrange(now() - interval '1 day', null), 'c0130000-0000-7000-8000-0000000000b0'
  from (values ('c0130000-0000-7000-8000-000000000101'::uuid, 100000), ('c0130000-0000-7000-8000-000000000102'::uuid, 15000), ('c0130000-0000-7000-8000-000000000103'::uuid, 50000),
               ('c0130000-0000-7000-8000-000000000105'::uuid, 20000), ('c0130000-0000-7000-8000-000000000106'::uuid, 20000),
               ('c0130000-0000-7000-8000-000000000107'::uuid, 20000)) s(sku, sell);
-- no price for sku 104 (p4)

-- the assertions below read tables directly as `authenticated`; give that role read access for this rolled-back test only
grant usage on schema pricing, audit to authenticated;
grant select on pricing.commission_rate, pricing.commission_rate_proposal, audit.audit_log to authenticated;
create policy t0130_read on pricing.commission_rate for select to authenticated using (true);
create policy t0130_read on pricing.commission_rate_proposal for select to authenticated using (true);
create policy t0130_read on audit.audit_log for select to authenticated using (true);

-- ===== D. the lookup =====
-- D1. only the platform row exists: everyone pays 1 percent, and the answer is the OLD inline query's answer
select is((select rate_bps from pricing.commission_rate_for('c0130000-0000-7000-8000-0000000000c1', 'c0130000-0000-7000-8000-0000000000d2', now())), 100, 'only the platform row: 100 bps');
select is((select scope from pricing.commission_rate_for('c0130000-0000-7000-8000-0000000000c1', 'c0130000-0000-7000-8000-0000000000d2', now())), 'platform', 'from the platform scope');
select is((select rate_id from pricing.commission_rate_for(null, 'c0130000-0000-7000-8000-0000000000d3', now())), (select id from pricing.commission_rate where scope = 'platform'), 'and the platform row id');
-- the row the sellers' orders point at (id 1) stays the platform default
-- D2. category, product and platform rows (no bands yet): new = old inline query for every product
insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by, reason) values
  ('category', 'c0130000-0000-7000-8000-0000000000d1', 200, tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'root'),
  ('product', 'c0130000-0000-7000-8000-0000000000c1', 300, tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'one product');
select is((select count(*)::int from catalog.product p
            where p.id::text like 'c0130000%'
              and (select cr.rate_bps from pricing.commission_rate cr
                    where cr.approved_by is not null and cr.valid @> now()
                      and ((cr.scope = 'product' and cr.scope_id = p.id::text) or (cr.scope = 'category' and cr.scope_id = p.category_id::text) or (cr.scope = 'platform' and cr.scope_id = 'platform'))
                    order by case cr.scope when 'product' then 1 when 'category_band' then 2 when 'category' then 3 else 4 end, lower(cr.valid) desc, cr.id desc limit 1)
                  is distinct from (select f.rate_bps from pricing.commission_rate_try(p.id, p.category_id, now()) f)
              and p.category_id <> 'c0130000-0000-7000-8000-0000000000d2'),
          0, 'for products whose category has no ancestor row, the new lookup returns exactly the old inline query''s answer');
select is((select f.rate_bps from pricing.commission_rate_for('c0130000-0000-7000-8000-0000000000c1', 'c0130000-0000-7000-8000-0000000000d2', now()) f), 300, 'a product row wins over its category');
select is((select f.scope from pricing.commission_rate_for('c0130000-0000-7000-8000-0000000000c1', 'c0130000-0000-7000-8000-0000000000d2', now()) f), 'product', 'scope product');
select is((select f.rate_bps from pricing.commission_rate_for('c0130000-0000-7000-8000-0000000000c2', 'c0130000-0000-7000-8000-0000000000d2', now()) f), 200, 'a child with no row of its own inherits the root category row (nearest ancestor)');
select is((select f.rate_bps from pricing.commission_rate_for('c0130000-0000-7000-8000-0000000000c5', 'c0130000-0000-7000-8000-0000000000d3', now()) f), 100, 'an unrelated category pays the platform default');
select is((select f.rate_bps from pricing.commission_rate_for('c0130000-0000-7000-8000-0000000000c6', 'c0130000-0000-7000-8000-0000000000d1', now()) f), 200, 'a product on the root itself pays the root row');
-- D3. the nearest ancestor wins: a child row beats the root row
insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by, reason) values
  ('category', 'c0130000-0000-7000-8000-0000000000d2', 250, tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'child');
select is((select f.rate_bps from pricing.commission_rate_for('c0130000-0000-7000-8000-0000000000c2', 'c0130000-0000-7000-8000-0000000000d2', now()) f), 250, 'the nearest category row wins');
select is((select f.rate_bps from pricing.commission_rate_for('c0130000-0000-7000-8000-0000000000c6', 'c0130000-0000-7000-8000-0000000000d1', now()) f), 200, 'the parent is unaffected by a child row');
-- D4. bands: [10000, 20000] on the child, 400 bps; a price counts at both edges; a band beats the category row of the SAME level
insert into pricing.commission_rate (scope, scope_id, category_id, band_min_paise, band_max_paise, rate_bps, valid, created_by, approved_by, reason) values
  ('category_band', 'c0130000-0000-7000-8000-0000000000d2:10000-20000', 'c0130000-0000-7000-8000-0000000000d2', 10000, 20000, 400,
   tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'band');
select is((select f.rate_bps from pricing.commission_rate_for('c0130000-0000-7000-8000-0000000000c2', 'c0130000-0000-7000-8000-0000000000d2', now()) f), 400, 'p2 is 15000 paise: inside the band');
select is((select f.scope from pricing.commission_rate_for('c0130000-0000-7000-8000-0000000000c2', 'c0130000-0000-7000-8000-0000000000d2', now()) f), 'category_band', 'scope category_band');
select is((select f.rate_bps from pricing.commission_rate_for('c0130000-0000-7000-8000-0000000000c3', 'c0130000-0000-7000-8000-0000000000d2', now()) f), 250, 'p3 is 50000 paise: above the band, the child category row');
select is((select f.rate_bps from pricing.commission_rate_for(null, 'c0130000-0000-7000-8000-0000000000d2', now(), 10000) f), 400, 'the lower edge is inclusive');
select is((select f.rate_bps from pricing.commission_rate_for(null, 'c0130000-0000-7000-8000-0000000000d2', now(), 20000) f), 400, 'the upper edge is inclusive');
select is((select f.rate_bps from pricing.commission_rate_for(null, 'c0130000-0000-7000-8000-0000000000d2', now(), 9999) f), 250, 'one paisa below the band: not in it');
select is((select f.rate_bps from pricing.commission_rate_for(null, 'c0130000-0000-7000-8000-0000000000d2', now(), 20001) f), 250, 'one paisa above the band: not in it');
select is((select f.rate_bps from pricing.commission_rate_for('c0130000-0000-7000-8000-0000000000c1', 'c0130000-0000-7000-8000-0000000000d2', now(), 15000) f), 300, 'a product row still beats a band');
select throws_ok($$select * from pricing.commission_rate_for(null, 'c0130000-0000-7000-8000-0000000000d2', now())$$, 'P0001', 'price_required', 'a band in force and no price: price_required, never a guess');
select throws_ok($$select * from pricing.commission_rate_for('c0130000-0000-7000-8000-0000000000c4', 'c0130000-0000-7000-8000-0000000000d2', now())$$, 'P0001', 'price_required', 'an unpriced product with a band in force: price_required');
select is((select count(*)::int from pricing.commission_rate_try('c0130000-0000-7000-8000-0000000000c4', 'c0130000-0000-7000-8000-0000000000d2', now())), 0, 'the display wrapper returns no row instead of raising');
-- open-ended band
insert into pricing.commission_rate (scope, scope_id, category_id, band_min_paise, band_max_paise, rate_bps, valid, created_by, approved_by, reason) values
  ('category_band', 'c0130000-0000-7000-8000-0000000000d3:30000-', 'c0130000-0000-7000-8000-0000000000d3', 30000, null, 600,
   tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'open band');
select is((select f.rate_bps from pricing.commission_rate_for(null, 'c0130000-0000-7000-8000-0000000000d3', now(), 9999999999) f), 600, 'a band with no upper edge covers every higher price');
-- D5. time: scheduled, expired and unapproved rows
insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by, reason) values
  ('category', 'c0130000-0000-7000-8000-0000000000d4', 700, tstzrange(now() + interval '10 days', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'scheduled');
insert into pricing.commission_rate (scope, scope_id, category_id, band_min_paise, band_max_paise, rate_bps, valid, created_by, approved_by, reason) values
  ('category_band', 'c0130000-0000-7000-8000-0000000000d4:1-5', 'c0130000-0000-7000-8000-0000000000d4', 1, 5, 800, tstzrange(now() + interval '5 days', null),
   '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'a scheduled band that does not touch a 1000.00 price');
select is((select f.rate_bps from pricing.commission_rate_for(null, 'c0130000-0000-7000-8000-0000000000d4', now()) f), 100, 'a scheduled row does not apply yet');
select is((select f.rate_bps from pricing.commission_rate_for(null, 'c0130000-0000-7000-8000-0000000000d4', now() + interval '10 days', 100000) f), 700, 'it applies from its first instant (lower bound inclusive)');
select is((select f.rate_bps from pricing.commission_rate_for(null, 'c0130000-0000-7000-8000-0000000000d4', now() + interval '10 days' - interval '1 microsecond', 100000) f), 100, 'and not a microsecond before');
insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by) values
  ('category', 'c0130000-0000-7000-8000-0000000000d3', 900, tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001');
select is((select f.rate_bps from pricing.commission_rate_for('c0130000-0000-7000-8000-0000000000c5', 'c0130000-0000-7000-8000-0000000000d3', now()) f), 100, 'an unapproved row is ignored');
-- D6. overlaps are impossible
select throws_ok($$insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by)
  values ('category', 'c0130000-0000-7000-8000-0000000000d1', 111, tstzrange(now(), null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002')$$,
  '23P01', null, 'two open rows for one category cannot exist (exclusion)');
select throws_ok($$insert into pricing.commission_rate (scope, scope_id, category_id, band_min_paise, band_max_paise, rate_bps, valid, created_by, approved_by)
  values ('category_band', 'c0130000-0000-7000-8000-0000000000d2:15000-30000', 'c0130000-0000-7000-8000-0000000000d2', 15000, 30000, 111, tstzrange(now(), null),
          '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002')$$, '23P01', null, 'two different bands of one category cannot overlap (exclusion)');
select lives_ok($$insert into pricing.commission_rate (scope, scope_id, category_id, band_min_paise, band_max_paise, rate_bps, valid, created_by, approved_by)
  values ('category_band', 'c0130000-0000-7000-8000-0000000000d2:20001-30000', 'c0130000-0000-7000-8000-0000000000d2', 20001, 30000, 450, tstzrange(now(), null),
          '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002')$$, 'an adjacent band is fine');
select lives_ok($$insert into pricing.commission_rate (scope, scope_id, category_id, band_min_paise, band_max_paise, rate_bps, valid, created_by, approved_by)
  values ('category_band', 'c0130000-0000-7000-8000-0000000000d5:10000-20000', 'c0130000-0000-7000-8000-0000000000d5', 10000, 20000, 450, tstzrange(now(), null),
          '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002')$$, 'the same range in another category is fine');
select throws_ok($$insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by)
  values ('category_band', 'x', 100, tstzrange(now(), null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002')$$, '23514', null, 'a band row without its category and range is refused (shape check)');
select throws_ok($$insert into pricing.commission_rate (scope, scope_id, category_id, rate_bps, valid, created_by, approved_by)
  values ('category', 'c0130000-0000-7000-8000-0000000000d4', 'c0130000-0000-7000-8000-0000000000d4', 100, tstzrange(now() - interval '5 days', now() - interval '4 days'), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002')$$,
  '23514', null, 'a non-band row must not carry a category column (shape check)');
select throws_ok($$insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by)
  values ('platform', 'platform', 100, tstzrange(now() + interval '1 day', now() + interval '2 days'), 'c0130000-0000-7000-8000-0000000000a1', 'c0130000-0000-7000-8000-0000000000a1')$$,
  '23514', null, 'maker and checker must differ (table check)');

-- the engine's internals have no client grant (checked above); these wrappers let the test read them while acting as `authenticated`
create function public.t0130_rate(p_product uuid, p_category uuid, p_at timestamptz, p_price bigint default null) returns table (rate_id bigint, rate_bps int, scope text)
language sql security definer set search_path = '' as $$ select * from pricing.commission_rate_for(p_product, p_category, p_at, p_price) $$;
create function public.t0130_notice(p_at timestamptz) returns int language sql security definer set search_path = '' as $$ select pricing.notice_days(p_at) $$;
grant execute on function public.t0130_rate(uuid, uuid, timestamptz, bigint), public.t0130_notice(timestamptz) to authenticated;

-- ===== E. who may call what =====
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.fees_categories()$$, 'P0001', 'not_authenticated', 'no token: not_authenticated');
select throws_ok($$select api.commission_quote(null, 'c0130000-0000-7000-8000-0000000000d2', 1000, 1)$$, 'P0001', 'not_authenticated', 'no token: quote not_authenticated');
select set_config('request.jwt.claims', '{"sub":"c0130000-0000-7000-8000-0000000000a5","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.fees_list_rates('current', null, 10, null)$$, 'P0001', 'forbidden', 'ops_admin holds no fees key');
select set_config('request.jwt.claims', '{"sub":"c0130000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.fees_list_rates('current', null, 10, null)$$, 'P0001', 'forbidden', 'super_admin at aal1 is refused (AAL2 rule)');
select throws_ok($$select api.fees_propose('platform', null, null, null, null, 150, null, 'try')$$, 'P0001', 'forbidden', 'a write at aal1 is refused');
select set_config('request.jwt.claims', '{"sub":"c0130000-0000-7000-8000-0000000000a4","role":"authenticated","aal":"aal2"}', true);
select lives_ok($$select api.fees_list_rates('current', null, 10, null)$$, 'finance_checker may read');
select throws_ok($$select api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000d5', null, null, 150, null, 'checker cannot propose')$$, 'P0001', 'forbidden', 'finance_checker cannot propose');
select set_config('request.jwt.claims', '{"sub":"c0130000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.fees_decide(1, 'approve', null)$$, 'P0001', 'forbidden', 'finance_maker cannot decide');

-- ===== F. propose: validation =====
select throws_ok($$select api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000d4', null, null, 5001, null, 'too high')$$, 'P0001', 'invalid_input', 'a rate above 5000 is refused');
select throws_ok($$select api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000d4', null, null, -1, null, 'negative')$$, 'P0001', 'invalid_input', 'a negative rate is refused');
select throws_ok($$select api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000d4', null, null, 150, null, 'ab')$$, 'P0001', 'invalid_input', 'a reason of 2 characters is refused');
select throws_ok($$select api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000d4', null, null, 150, now() - interval '1 hour', 'in the past')$$, 'P0001', 'valid_from_passed', 'a start in the past is refused');
select throws_ok($$select api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000d4', null, null, 150, now() + interval '3 years', 'too far')$$, 'P0001', 'invalid_input', 'a start more than two years away is refused');
select throws_ok($$select api.fees_propose('nonsense', null, null, null, null, 150, null, 'bad scope')$$, 'P0001', 'invalid_input', 'an unknown scope is refused');
select throws_ok($$select api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000ff', null, null, 150, null, 'no such category')$$, 'P0001', 'not_found', 'an unknown category is refused');
select throws_ok($$select api.fees_propose('product', 'c0130000-0000-7000-8000-0000000000ff', null, null, null, 150, null, 'no such product')$$, 'P0001', 'not_found', 'an unknown product is refused');
select throws_ok($$select api.fees_propose('platform', 'c0130000-0000-7000-8000-0000000000c1', null, null, null, 150, null, 'stray target')$$, 'P0001', 'invalid_input', 'a platform proposal with a product is refused');
select throws_ok($$select api.fees_propose('category_band', null, 'c0130000-0000-7000-8000-0000000000d2', 5000, 4000, 150, null, 'max below min')$$, 'P0001', 'invalid_input', 'a band whose max is below its min is refused');
select throws_ok($$select api.fees_propose('category_band', null, 'c0130000-0000-7000-8000-0000000000d2', 15000, 30000, 150, null, 'overlapping band')$$, 'P0001', 'band_overlaps', 'a band overlapping another band of the category is refused');
select throws_ok($$select api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000d1', null, null, 200, null, 'same rate')$$, 'P0001', 'no_change', 'the rate already in force is refused (no_change)');
select throws_ok($$select api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000d4', null, null, 150, now() + interval '5 days', 'before the scheduled row')$$, 'P0001', 'overlaps_existing', 'a start before an already scheduled row is refused');

-- ===== G. propose and decide: a decrease applies at once, by a different person =====
insert into res select 'p_dec', api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000d1', null, null, 150, null, 'lower the root');
select is((select r ->> 'status' from res where tag = 'p_dec'), 'pending', 'a decrease is pending');
select is((select r ->> 'increase' from res where tag = 'p_dec'), 'false', 'and is not an increase');
select is((select (r ->> 'rising_listings')::int from res where tag = 'p_dec'), 0, 'none would pay more');
select throws_ok($$select api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000d1', null, null, 120, null, 'second one')$$, 'P0001', 'proposal_pending', 'one pending proposal per target');
select is((select count(*)::int from audit.audit_log where action = 'pricing.commission.propose' and target_id = (select r ->> 'id' from res where tag = 'p_dec')), 1, 'the proposal wrote one audit row');
select throws_ok($$select api.fees_decide((select (r ->> 'id')::bigint from res where tag = 'p_dec'), 'approve', null)$$, 'P0001', 'forbidden', 'the maker role cannot decide');
select throws_ok($$select api.fees_withdraw(0)$$, 'P0001', 'not_found', 'withdrawing an unknown proposal: not_found');
-- a1 (super_admin holds both keys) decides someone else's proposal; own proposal is refused
select set_config('request.jwt.claims', '{"sub":"c0130000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.fees_withdraw((select (r ->> 'id')::bigint from res where tag = 'p_dec'))$$, 'P0001', 'not_found', 'only the proposer can withdraw');
insert into res select 'p_own', api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000d5', null, null, 150, null, 'own proposal');
select throws_ok($$select api.fees_decide((select (r ->> 'id')::bigint from res where tag = 'p_own'), 'approve', null)$$, 'P0001', 'maker_checker', 'a person cannot approve their own proposal even when they hold both keys');
select throws_ok($$select api.fees_decide((select (r ->> 'id')::bigint from res where tag = 'p_own'), 'maybe', null)$$, 'P0001', 'invalid_input', 'an unknown decision is refused');
select is((select api.fees_withdraw((select (r ->> 'id')::bigint from res where tag = 'p_own')) ->> 'status'), 'withdrawn', 'the proposer withdraws');
select throws_ok($$select api.fees_withdraw((select (r ->> 'id')::bigint from res where tag = 'p_own'))$$, 'P0001', 'invalid_state', 'a withdrawn proposal cannot be withdrawn again');
-- finance_checker approves p_dec
select set_config('request.jwt.claims', '{"sub":"c0130000-0000-7000-8000-0000000000a4","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.fees_decide((select (r ->> 'id')::bigint from res where tag = 'p_dec'), 'reject', null)$$, 'P0001', 'reason_required', 'a rejection needs a reason');
insert into res select 'd_dec', api.fees_decide((select (r ->> 'id')::bigint from res where tag = 'p_dec'), 'approve', 'looks right');
select is((select r ->> 'status' from res where tag = 'd_dec'), 'approved', 'approved by a different person');
select is((select f.rate_bps from public.t0130_rate('c0130000-0000-7000-8000-0000000000c6', 'c0130000-0000-7000-8000-0000000000d1', clock_timestamp()) f), 150, 'the new rate applies at once (from the moment the approval won the lock)');
select is((select count(*)::int from pricing.commission_rate where scope = 'category' and scope_id = 'c0130000-0000-7000-8000-0000000000d1' and valid @> clock_timestamp()), 1, 'exactly one row is in force for the category');
select is((select count(*)::int from pricing.commission_rate where scope = 'category' and scope_id = 'c0130000-0000-7000-8000-0000000000d1'), 2, 'the old row was closed, not edited, and the new one inserted');
select is((select upper(valid) from pricing.commission_rate where scope = 'category' and scope_id = 'c0130000-0000-7000-8000-0000000000d1' and rate_bps = 200), (select lower(valid) from pricing.commission_rate where scope = 'category' and scope_id = 'c0130000-0000-7000-8000-0000000000d1' and rate_bps = 150), 'the old row ends exactly where the new row starts');
select is((select (approved_by = 'c0130000-0000-7000-8000-0000000000a4'::uuid) and (created_by = 'c0130000-0000-7000-8000-0000000000a1'::uuid or created_by = 'c0130000-0000-7000-8000-0000000000a3'::uuid) from pricing.commission_rate where scope = 'category' and rate_bps = 150 and scope_id = 'c0130000-0000-7000-8000-0000000000d1'), true, 'the live row carries the maker and the checker');
select is((select reason from pricing.commission_rate where scope = 'category' and rate_bps = 150 and scope_id = 'c0130000-0000-7000-8000-0000000000d1'), 'lower the root', 'and the reason');
select throws_ok($$select api.fees_decide((select (r ->> 'id')::bigint from res where tag = 'p_dec'), 'approve', null)$$, 'P0001', 'invalid_state', 'a decided proposal cannot be decided again');
select is((select count(*)::int from audit.audit_log where action = 'pricing.commission.approve'), 1, 'the approval wrote one audit row');
select is((select jsonb_object_keys(r) from res where tag = 'd_dec' order by 1 limit 1), 'id', 'the answer has a fixed key set (first key)');

-- ===== H. increases need notice =====
select set_config('request.jwt.claims', '{"sub":"c0130000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000d1', null, null, 260, now() + interval '30 days', 'raise the root')$$, 'P0001', 'notice_period_not_set', 'an increase on live listings with no notice-days row cannot be scheduled');
select throws_ok($$select api.fees_propose('product', 'c0130000-0000-7000-8000-0000000000c5', null, null, null, 500, null, 'raise one product')$$, 'P0001', 'notice_period_not_set', 'an increase for one live product: same');
select is((select r ->> 'increase' from (select api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000d5', null, null, 4000, null, 'empty category, any change') as r) q), 'false', 'a category with no live listing is not an increase, whatever the number');
select is((select api.fees_propose('product', 'c0130000-0000-7000-8000-0000000000c7', null, null, null, 120, null, 'draft only: lower than root 150') ->> 'increase'), 'false', 'a decrease for a draft product is not an increase');
select is((select api.fees_propose('product', 'c0130000-0000-7000-8000-0000000000c4', null, null, null, 3000, null, 'draft product, higher') ->> 'increase'), 'false', 'a rise for a DRAFT product is not an increase (nothing live pays it)');
reset role;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('commission.notice_days', 'global', '14'::jsonb, 'int', tstzrange(now() - interval '1 hour', null), 'c0130000-0000-7000-8000-0000000000a1', 'c0130000-0000-7000-8000-0000000000a4', 'test');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0130000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select is(public.t0130_notice(now()), 14, 'the notice period is read from the approved config row');
select throws_ok($$select api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000d1', null, null, 260, now() + interval '3 days', 'too soon')$$, 'P0001', 'notice_too_short', 'a start inside the notice period is refused');
select throws_ok($$select api.fees_propose('product', 'c0130000-0000-7000-8000-0000000000c5', null, null, null, 500, null, 'now')$$, 'P0001', 'notice_too_short', 'an increase with no start date is refused');
insert into res select 'p_inc', api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000d1', null, null, 260, now() + interval '15 days', 'raise the root, with notice');
select is((select r ->> 'increase' from res where tag = 'p_inc'), 'true', 'an increase with notice is accepted and flagged');
select ok((select (r ->> 'rising_listings')::int from res where tag = 'p_inc') >= 1, 'with the count of listings that would pay more');
select set_config('request.jwt.claims', '{"sub":"c0130000-0000-7000-8000-0000000000a4","role":"authenticated","aal":"aal2"}', true);
select is((select api.fees_decide((select (r ->> 'id')::bigint from res where tag = 'p_inc'), 'approve', null) ->> 'status'), 'approved', 'approved');
select is((select f.rate_bps from public.t0130_rate('c0130000-0000-7000-8000-0000000000c6', 'c0130000-0000-7000-8000-0000000000d1', clock_timestamp()) f), 150, 'the root still pays 150 today');
select is((select f.rate_bps from public.t0130_rate('c0130000-0000-7000-8000-0000000000c6', 'c0130000-0000-7000-8000-0000000000d1', now() + interval '16 days') f), 260, 'and 260 after the notice');
select is((select f.rate_bps from public.t0130_rate('c0130000-0000-7000-8000-0000000000c6', 'c0130000-0000-7000-8000-0000000000d1', now() + interval '15 days' - interval '1 microsecond') f), 150, 'one instant before the start, still 150');
-- a notice that has become too short between proposal and approval is refused at approval
select set_config('request.jwt.claims', '{"sub":"c0130000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
insert into res select 'p_late', api.fees_propose('category', null, 'c0130000-0000-7000-8000-0000000000d4', null, null, 30, now() + interval '20 days', 'later than the scheduled row');
select is((select r ->> 'status' from res where tag = 'p_late'), 'pending', 'a decrease scheduled after an existing scheduled row is accepted');

-- ===== I. preview writes nothing =====
reset role;
create temp table cnt as select count(*)::int as n from pricing.commission_rate;
grant all on cnt to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0130000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
insert into res select 'prev', api.fees_preview_change('platform', null, null, null, null, 400, now() + interval '20 days');
select is((select array(select jsonb_object_keys(r) order by 1) from res where tag = 'prev'),
          array['affected', 'capped', 'falling', 'increase', 'max_rise_bps', 'notice_days', 'rising', 'unknown'], 'the preview has a fixed key set');
select is((select r ->> 'increase' from res where tag = 'prev'), 'true', 'a platform rise over live listings is an increase');
select is((select r ->> 'notice_days' from res where tag = 'prev'), '14', 'it reports the notice days in force');
select is((select count(*)::int from pricing.commission_rate), (select n from cnt), 'the preview left no row behind (the simulation was rolled back)');
select is((select count(*)::int from pricing.commission_rate where valid @> now() and scope = 'platform'), 1, 'and the live platform row is intact');
select is((select f.rate_bps from public.t0130_rate(null, 'c0130000-0000-7000-8000-0000000000d3', now() + interval '20 days', 100) f), 100, 'a lookup after the preview sees the real rows only');
select throws_ok($$select api.fees_preview_change('category', null, 'c0130000-0000-7000-8000-0000000000d4', null, null, 123, now() + interval '3 days')$$, 'P0001', 'overlaps_existing', 'a preview that collides with a later scheduled row says overlaps_existing, not a raw constraint error');
select throws_ok($$select api.fees_preview_change('platform', null, null, null, null, 6000, null)$$, 'P0001', 'invalid_input', 'preview refuses a rate above 5000');
select set_config('request.jwt.claims', '{"sub":"c0130000-0000-7000-8000-0000000000a4","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.fees_preview_change('platform', null, null, null, null, 400, null)$$, 'P0001', 'forbidden', 'the preview is a maker tool (fees.edit)');

-- ===== J. reads =====
select set_config('request.jwt.claims', '{"sub":"c0130000-0000-7000-8000-0000000000a4","role":"authenticated","aal":"aal2"}', true);
insert into res select 'rates', api.fees_list_rates('all', null, 50, null);
select is((select array(select jsonb_object_keys(x) order by 1) from res, jsonb_array_elements(r -> 'items') x where tag = 'rates' limit 1),
          array['approved_by_you', 'band_max_paise', 'band_min_paise', 'category_id', 'id', 'made_by', 'rate_bps', 'reason', 'scope', 'scope_id', 'scope_label', 'status', 'valid_from', 'valid_to'],
          'a rate row has the fixed key set and no staff id');
select is((select x ->> 'status' from res, jsonb_array_elements(r -> 'items') x where tag = 'rates' and x ->> 'scope_id' = 'platform'), 'active', 'the platform row is active');
select is((select x ->> 'made_by' from res, jsonb_array_elements(r -> 'items') x where tag = 'rates' and x ->> 'scope_id' = 'platform'), 'system', 'seeded by the system actors');
select is((select count(*)::int from res, jsonb_array_elements(r -> 'items') x where tag = 'rates' and x ->> 'status' = 'scheduled'), 4, 'four rows start after the transaction clock (d4 row and d4 band, the root increase, and the root decrease that started at the approval instant, later than now() inside this one transaction)');
select is((select x ->> 'scope_label' from res, jsonb_array_elements(r -> 'items') x where tag = 'rates' and x ->> 'scope' = 'product'), 'Zz0130 Lamp', 'a product row is labelled with the title');
select is((select count(*)::int from jsonb_array_elements(api.fees_list_rates('expired', null, 50, null) -> 'items')), 0, 'none is expired yet (the closed root row ends at the approval instant, later than now() inside this one transaction)');
select is((select count(*)::int from jsonb_array_elements(api.fees_list_rates('all', 'category_band', 50, null) -> 'items')), 5, 'the scope filter finds the 5 band rows');
insert into res select 'pg1', api.fees_list_rates('all', null, 2, null);
select is((select jsonb_array_length(r -> 'items') from res where tag = 'pg1'), 2, 'paging: a page of 2');
select isnt((select r -> 'next' from res where tag = 'pg1'), null::jsonb, 'with a next cursor');
select is((select (x ->> 'id') from jsonb_array_elements(api.fees_list_rates('all', null, 2, (select r -> 'next' from res where tag = 'pg1')) -> 'items') x limit 1)
          not in (select x ->> 'id' from res, jsonb_array_elements(r -> 'items') x where tag = 'pg1'), true, 'the next page starts after the first');
select throws_ok($$select api.fees_list_rates('bogus', null, 10, null)$$, 'P0001', 'invalid_input', 'an unknown status is refused');
select throws_ok($$select api.fees_list_rates('all', null, 0, null)$$, 'P0001', 'invalid_input', 'a limit below 1 is refused');
select throws_ok($$select api.fees_list_rates('all', null, 10, '{"from":"x","id":1}'::jsonb)$$, 'P0001', 'invalid_input', 'a bad cursor is refused');
select is((select count(*)::int from jsonb_array_elements(api.fees_proposals('pending', 50) -> 'items')), 4, 'four pending proposals (the draft and empty-category ones, and p_late)');
select is((select x ->> 'mine' from jsonb_array_elements(api.fees_proposals('pending', 50) -> 'items') x limit 1), 'false', 'none is the checker''s own');
select is((select x ->> 'current_bps' from jsonb_array_elements(api.fees_proposals('pending', 50) -> 'items') x where x ->> 'scope_id' = 'c0130000-0000-7000-8000-0000000000d4'), '700', 'with the rate in force for its target on its start date');
select is((select count(*)::int from jsonb_array_elements(api.fees_categories() -> 'items') x where x ->> 'name' like 'Zz0130%'), 5, 'the category list carries the fixture categories');
select is((select count(*)::int from jsonb_array_elements(api.fees_find_products('zz0130') -> 'items')), 7, 'product search by title prefix');
select is((select x ->> 'rate_bps' from jsonb_array_elements(api.fees_find_products('zz0130 lamp') -> 'items') x), '300', 'it shows the rate each product pays');
select is((select x ->> 'rate_bps' from jsonb_array_elements(api.fees_find_products('zz0130 unpriced') -> 'items') x), null, 'a product with no price and a band in force shows no rate instead of failing');
select throws_ok($$select api.fees_find_products('z')$$, 'P0001', 'invalid_input', 'a one-character search is refused');
select is((select count(*)::int from jsonb_array_elements(api.fees_find_products('%%') -> 'items')), 0, 'a wildcard character is matched literally, not as a pattern');

-- ===== K. the seller side =====
select set_config('request.jwt.claims', '{"sub":"c0130000-0000-7000-8000-0000000000b0","role":"authenticated","aal":"aal1"}', true);
insert into res select 'sr', api.seller_commission_rates(array['c0130000-0000-7000-8000-0000000000c1', 'c0130000-0000-7000-8000-0000000000c2', 'c0130000-0000-7000-8000-0000000000ff']::uuid[]);
select is((select jsonb_array_length(r -> 'items') from res where tag = 'sr'), 2, 'one batched read: the shop''s own products only (an unknown id is skipped)');
select is((select x ->> 'rate_bps' from res, jsonb_array_elements(r -> 'items') x where tag = 'sr' and x ->> 'product_id' = 'c0130000-0000-7000-8000-0000000000c1'), '300', 'p1 pays its product row');
select is((select x ->> 'rate_bps' from res, jsonb_array_elements(r -> 'items') x where tag = 'sr' and x ->> 'product_id' = 'c0130000-0000-7000-8000-0000000000c2'), '400', 'p2 pays its band');
select is((select x -> 'upcoming' ->> 'rate_bps' from res, jsonb_array_elements(r -> 'items') x where tag = 'sr' and x ->> 'product_id' = 'c0130000-0000-7000-8000-0000000000c2'), null, 'p2 has no upcoming change (the band row is its rate)');
select throws_ok($$select api.seller_commission_rates(array(select gen_random_uuid() from generate_series(1, 101)))$$, 'P0001', 'invalid_input', 'more than 100 ids are refused');
select is((select r from (select api.commission_quote('c0130000-0000-7000-8000-0000000000c1', null, 100000, 3) r) q) ->> 'commission_paise', '9000', 'quote: 3 x 1,000.00 at 3% = 90.00');
select is((select api.commission_quote('c0130000-0000-7000-8000-0000000000c1', null, 100000, 3)) ->> 'take_home_paise', '291000', 'take-home = base - commission');
select is((select api.commission_quote('c0130000-0000-7000-8000-0000000000c1', null, 100000, 3)) -> 'not_included', '["gst", "tcs", "tds", "delivery"]'::jsonb, 'the quote names what it leaves out');
select is((select array(select jsonb_object_keys(api.commission_quote('c0130000-0000-7000-8000-0000000000c1', null, 100000, 1)) order by 1)),
          array['base_paise', 'commission_paise', 'not_included', 'qty', 'rate_bps', 'rate_scope', 'rounding', 'take_home_paise', 'upcoming'], 'the quote has a fixed key set');
select is((select api.commission_quote(null, 'c0130000-0000-7000-8000-0000000000d2', 15000, 1)) ->> 'rate_bps', '400', 'a NEW listing in the child category at 150.00 sits in the band');
select is((select api.commission_quote(null, 'c0130000-0000-7000-8000-0000000000d2', 15000, 1)) ->> 'rate_scope', 'category_band', 'and says so');
select is((select api.commission_quote('c0130000-0000-7000-8000-0000000000c3', null, 15000, 1)) ->> 'rate_bps', '400', 'repricing p3 (50000) down to 15000 would move it into the band');
select is((select api.commission_quote('c0130000-0000-7000-8000-0000000000c2', null, 90000, 1)) ->> 'rate_bps', '250', 'repricing p2 (its only SKU) up to 900.00 leaves the band');
select is((select api.commission_quote(null, 'c0130000-0000-7000-8000-0000000000d1', 1, 1)) ->> 'commission_paise', '0', 'a 1-paisa item has 0 commission (floor)');
select throws_ok($$select api.commission_quote(null, 'c0130000-0000-7000-8000-0000000000d1', 0, 1)$$, 'P0001', 'invalid_input', 'a zero price is refused');
select throws_ok($$select api.commission_quote(null, 'c0130000-0000-7000-8000-0000000000d1', 100, 0)$$, 'P0001', 'invalid_input', 'a zero quantity is refused');
select throws_ok($$select api.commission_quote(null, 'c0130000-0000-7000-8000-0000000000d1', 100, 10001)$$, 'P0001', 'invalid_input', 'more than 10000 units is refused');
select throws_ok($$select api.commission_quote(null, null, 100, 1)$$, 'P0001', 'invalid_input', 'no product and no category is refused');
select throws_ok($$select api.commission_quote(null, 'c0130000-0000-7000-8000-0000000000ff', 100, 1)$$, 'P0001', 'not_found', 'an unknown category: not_found');
-- a quote reads the upcoming change
select is((select api.commission_quote(null, 'c0130000-0000-7000-8000-0000000000d4', 100000, 1)) -> 'upcoming' ->> 'rate_bps', '700', 'the quote carries the next change that really changes the rate (a no-op start at +5 days does not hide the +10 days row)');
-- another shop's seller and a stranger
select set_config('request.jwt.claims', '{"sub":"c0130000-0000-7000-8000-0000000000b1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.seller_commission_rates(array['c0130000-0000-7000-8000-0000000000c1']::uuid[])$$, 'P0001', 'not_found', 'a person with no shop gets not_found');
select throws_ok($$select api.commission_quote(null, 'c0130000-0000-7000-8000-0000000000d1', 100, 1)$$, 'P0001', 'forbidden', 'and no calculator');
-- staff quote any product
select set_config('request.jwt.claims', '{"sub":"c0130000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select is((select api.commission_quote('c0130000-0000-7000-8000-0000000000c5', null, 20000, 1)) ->> 'rate_bps', '100', 'staff may quote any product');

-- ===== L. no row at all is an error, never zero =====
reset role;
delete from pricing.commission_rate where scope = 'platform';
select throws_ok($$select * from public.t0130_rate('c0130000-0000-7000-8000-0000000000c5', 'c0130000-0000-7000-8000-0000000000d3', now())$$, 'P0001', 'commission_rate_missing', 'with no platform row and nothing else: commission_rate_missing');

select * from finish();
rollback;
