-- pgTAP: coupons slice 3, seller-funded discounts (migration 0163, DBSCHEMA C-163).
-- Staff: a1 super_admin, a2 ops_admin (coupons.manage), a3 finance_checker (coupons.approve). Shops: S1 (owner s1, manager m1, delivery agent g1), S2 (owner s2),
-- S3 and S4 (both owned by o3). Customer cu. Ids: public.t0163_u('xx'). Everything rolls back.
begin;
set local search_path to extensions, public;
select no_plan();

-- ===== A. structure =====
select has_function('api'::name, f, 'api.' || f || ' exists')
  from unnest(array['seller_coupon_list', 'seller_coupon_get', 'seller_coupon_save', 'seller_coupon_submit', 'seller_coupon_pause', 'seller_coupon_resume', 'seller_coupon_end',
                    'seller_coupon_withdraw', 'seller_coupon_duplicate', 'seller_coupon_delete_draft', 'seller_coupon_redemptions']) f;
select is(has_function_privilege(r.rname, 'api.seller_coupon_save(uuid, uuid, int, jsonb)', 'EXECUTE'), r.expected, r.rname || ' EXECUTE on seller_coupon_save')
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected);
select is(has_function_privilege('authenticated', f, 'EXECUTE'), false, f || ' has no client grant')
  from unnest(array['pricing.seller_coupon_shop(uuid)', 'pricing.seller_coupon_limits(pricing.coupon)', 'pricing.coupon_cfg_num(text)', 'pricing.coupon_cfg_true(text)',
                    'pricing.seller_coupon_move(uuid, uuid, int, text[], text, text, text, boolean)', 'pricing.coupon_release_hold(uuid, int, text)']) f;
select is((select count(*)::int from platform.config_value where key like 'coupons.seller%'), 0, 'no seller coupon limit or self-serve row is seeded');
select is((select count(*)::int from pricing.coupon where created_via = 'seller'), 0, 'no seller coupon is seeded');

-- ===== B. fixtures =====
create function public.t0163_u(t text) returns uuid language sql immutable as $$ select ('c0163000-0000-7000-8000-' || substr(md5(t), 1, 12))::uuid $$;
create function public.t0163_as(t text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated","aal":"aal2"}', public.t0163_u(t)), true) $$;
grant execute on function public.t0163_u(text), public.t0163_as(text) to authenticated;
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
insert into auth.users (id, email) select public.t0163_u(t), 'pgt-0163-' || t || '@korza.internal' from unnest(array['a1', 'a2', 'a3', 'a4', 's1', 's2', 'm1', 'g1', 'o3', 'cu']) t;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), public.t0163_u(u.t), 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('a1', 'super_admin'), ('a2', 'ops_admin'), ('a3', 'finance_checker')) as u(t, code) join identity.role r on r.code = u.code;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by, created_by)
select public.t0163_u(x.sid), public.t0163_u(x.own), 'Zz0163 ' || x.sid, 'zz0163-' || x.sid, 'B', '08', 'approved', now(), public.t0163_u('a1'), public.t0163_u(x.own)
  from (values ('e1', 's1'), ('e2', 's2'), ('e3', 'o3'), ('e4', 'o3')) as x(sid, own);
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select public.t0163_u(x.u), r.id, public.t0163_u('e1'), '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('m1', 'seller_owner'), ('g1', 'seller_delivery_agent')) as x(u, code) join identity.role r on r.code = x.code;
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select public.t0163_u(x.u), r.id, public.t0163_u(x.sid), '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('s1', 'e1'), ('s2', 'e2'), ('o3', 'e3'), ('o3', 'e4')) as x(u, sid) join identity.role r on r.code = 'seller_owner';
insert into catalog.category (id, parent_id, slug, name, path) values (public.t0163_u('d1'), null, 'zz0163-root', 'Zz0163 Root', 'zz0163-root');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  (public.t0163_u('f1'), public.t0163_u('e1'), public.t0163_u('d1'), 'Zz0163 lamp', '6913', 'published'),
  (public.t0163_u('f2'), public.t0163_u('e2'), public.t0163_u('d1'), 'Zz0163 mug', '6913', 'published');

-- ===== C. who may call =====
set local role authenticated;
select public.t0163_as('a4');
select throws_ok($$select api.seller_coupon_list()$$, 'P0001', 'not_found', 'a person with no shop gets not_found');
select public.t0163_as('m1');
select throws_ok($$select api.seller_coupon_list()$$, 'P0001', 'not_found', 'a manager of the shop (not the owner) gets not_found');
select public.t0163_as('g1');
select throws_ok($$select api.seller_coupon_list()$$, 'P0001', 'not_found', 'a delivery agent gets not_found');
select public.t0163_as('o3');
select throws_ok($$select api.seller_coupon_list()$$, 'P0001', 'seller_selection_required', 'an owner of two shops must say which');
select throws_ok($$select api.seller_coupon_list(public.t0163_u('e1'))$$, 'P0001', 'not_found', 'and cannot name a shop that is not theirs');
select lives_ok($$select api.seller_coupon_list(public.t0163_u('e3'))$$, 'but can name their own');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select api.seller_coupon_list()$$, 'P0001', 'not_authenticated', 'signed out is refused');

-- ===== D. save a draft =====
select public.t0163_as('s1');
insert into res select 'c1', api.seller_coupon_save(null, null, null, jsonb_build_object('code', 'shop10', 'title', 'Ten percent', 'kind', 'percent', 'value_bps', 1000,
  'max_discount_paise', 5000, 'budget_paise', 100000, 'per_user_limit', 1, 'valid_to', (now() + interval '10 days')::text));
select is((select r ->> 'status' from res where tag = 'c1'), 'draft', 'a new coupon is a draft');
select is((select r ->> 'code' from res where tag = 'c1'), 'SHOP10', 'the code is upper-cased');
select is((select r ->> 'funded_by' from res where tag = 'c1'), 'seller', 'it is funded by the shop');
select is((select (r ->> 'seller_share_bps')::int from res where tag = 'c1'), 10000, 'the shop pays 100 percent');
select is((select r ->> 'created_via' from res where tag = 'c1'), 'seller', 'created via the seller app');
select is((select r ->> 'seller_id' from res where tag = 'c1'), public.t0163_u('e1')::text, 'and bound to the caller''s shop');
select throws_ok($$select api.seller_coupon_save(null, null, null, jsonb_build_object('code', 'HACK1234', 'kind', 'flat', 'value_paise', 100, 'seller_id', public.t0163_u('e2')))$$,
  'P0001', 'invalid_input', 'a caller cannot send a shop');
select throws_ok($$select api.seller_coupon_save(null, null, null, jsonb_build_object('code', 'HACK1234', 'kind', 'flat', 'value_paise', 100, 'seller_share_bps', 0))$$,
  'P0001', 'invalid_input', 'nor a funding split');
select throws_ok($$select api.seller_coupon_save(null, null, null, jsonb_build_object('code', 'OTHERP1', 'kind', 'flat', 'value_paise', 100, 'product_ids', jsonb_build_array(public.t0163_u('f2'))))$$,
  'P0001', 'invalid_input', 'a product of another shop is refused at save');
select throws_ok($$select api.seller_coupon_save(null, null, null, jsonb_build_object('code', 'ab', 'kind', 'flat', 'value_paise', 100))$$, 'P0001', 'invalid_code', 'a bad code is refused');
select throws_ok($$select api.seller_coupon_save(null, null, null, jsonb_build_object('code', 'SHOP10', 'kind', 'flat', 'value_paise', 100))$$, 'P0001', 'code_taken', 'a taken code is refused');
select throws_ok(format($$select api.seller_coupon_save(null, %L, 5, '{"title":"x"}')$$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'version_conflict', 'a stale version is refused');
select public.t0163_as('s2');
select throws_ok(format($$select api.seller_coupon_get(null, %L)$$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'not_found', 'another shop cannot read it');
select throws_ok(format($$select api.seller_coupon_save(null, %L, 0, '{"title":"x"}')$$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'not_found', 'nor edit it');
select is((api.seller_coupon_list() -> 'items'), '[]'::jsonb, 'and their own list is empty');
select public.t0163_as('a2');
select throws_ok(format($$select api.coupon_save(%L, 0, '{"title":"x"}')$$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'forbidden', 'staff cannot edit a seller coupon');
select throws_ok(format($$select api.coupon_activate(%L, 0)$$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'forbidden', 'nor activate it');
select throws_ok(format($$select api.coupon_duplicate(%L, 'COPYCOPY')$$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'forbidden', 'nor duplicate it');
select throws_ok(format($$select api.coupon_delete_draft(%L, 0)$$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'forbidden', 'nor delete it');
select is((select count(*)::int from jsonb_array_elements(api.coupon_list() -> 'items') x where x ->> 'created_via' = 'seller'), 1, 'but the desk sees it, marked as a shop coupon');
select is((select x ->> 'seller_name' from jsonb_array_elements(api.coupon_list() -> 'items') x where x ->> 'created_via' = 'seller'), 'Zz0163 e1', 'with the shop name');

-- ===== E. submit, limits, approval =====
select public.t0163_as('s1');
insert into res select 'c2', api.seller_coupon_save(null, null, null, jsonb_build_object('code', 'NOBUDGET', 'kind', 'flat', 'value_paise', 100, 'valid_to', (now() + interval '3 days')::text));
select throws_ok(format($$select api.seller_coupon_submit(null, %L, 0)$$, (select r ->> 'id' from res where tag = 'c2')), 'P0001', 'not_complete', 'an incomplete draft is not submitted');
reset role;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('coupons.seller_max_percent_bps', 'global', '500', 'bps', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'fixture');
set local role authenticated;
select public.t0163_as('s1');
select throws_ok(format($$select api.seller_coupon_submit(null, %L, 0)$$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'over_limit', 'ten percent is over an approved five percent cap');
select is((api.seller_coupon_get(null, (select (r ->> 'id')::uuid from res where tag = 'c1')) -> 'limits'), '["percent_over_limit"]'::jsonb, 'and the screen can say so before the submit');
insert into res select 'c1b', api.seller_coupon_save(null, (select (r ->> 'id')::uuid from res where tag = 'c1'), 0, '{"value_bps": 500}');
select is((select (r ->> 'version')::int from res where tag = 'c1b'), 1, 'an edit raises the version');
insert into res select 'c1s', api.seller_coupon_submit(null, (select (r ->> 'id')::uuid from res where tag = 'c1'), 1);
select is((select r ->> 'status' from res where tag = 'c1s'), 'pending_approval', 'with no self-serve row a submit waits for a second person');
select throws_ok(format($$select api.seller_coupon_save(null, %L, 2, '{"title":"x"}')$$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'invalid_state', 'a submitted coupon cannot be edited');
insert into res select 'c1w', api.seller_coupon_withdraw(null, (select (r ->> 'id')::uuid from res where tag = 'c1'), 2);
select is((select r ->> 'status' from res where tag = 'c1w'), 'draft', 'the shop can withdraw it');
insert into res select 'c1s2', api.seller_coupon_submit(null, (select (r ->> 'id')::uuid from res where tag = 'c1'), 3);
select public.t0163_as('a3');
insert into res select 'c1r', api.coupon_reject((select (r ->> 'id')::uuid from res where tag = 'c1'), 4, 'wording unclear');
select is((select r ->> 'status' from res where tag = 'c1r'), 'draft', 'a rejection returns it to a draft');
select public.t0163_as('s1');
insert into res select 'c1s3', api.seller_coupon_submit(null, (select (r ->> 'id')::uuid from res where tag = 'c1'), 5);
select public.t0163_as('a3');
insert into res select 'c1a', api.coupon_approve((select (r ->> 'id')::uuid from res where tag = 'c1'), 6);
select is((select r ->> 'status' from res where tag = 'c1a' ), 'active', 'a staff approval makes it live');
reset role;
select is((select count(*)::int from notify.seller_notification where seller_id = public.t0163_u('e1') and kind = 'coupon_decided' and params ->> 'decision' = 'rejected'), 1, 'the shop was told of the rejection');
select is((select count(*)::int from notify.seller_notification where seller_id = public.t0163_u('e1') and kind = 'coupon_decided' and params ->> 'decision' = 'approved'), 1, 'and of the approval');
select is((select count(*)::int from audit.audit_log where target_type = 'coupon' and target_id = (select r ->> 'id' from res where tag = 'c1') and actor_role = 'seller'), 6, 'the shop''s own steps are audited as the seller');
select is((select actor_role from audit.audit_log where action = 'coupon.approve' and target_id = (select r ->> 'id' from res where tag = 'c1')), 'staff', 'the approval is audited as staff');

-- ===== F. staff pause is a hold =====
set local role authenticated;
select public.t0163_as('a2');
insert into res select 'h1', api.coupon_pause((select (r ->> 'id')::uuid from res where tag = 'c1'), 7, 'complaint about the wording');
select is((select r ->> 'status' from res where tag = 'h1'), 'paused', 'staff can pause a shop coupon');
select is((select (r ->> 'held_by_staff')::boolean from res where tag = 'h1'), true, 'and it is held');
select public.t0163_as('s1');
select throws_ok(format($$select api.seller_coupon_resume(null, %L, 8)$$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'held_by_staff', 'the shop cannot resume a held coupon');
select public.t0163_as('a2');
insert into res select 'h2', api.coupon_resume((select (r ->> 'id')::uuid from res where tag = 'c1'), 8, 'wording fixed');
select is((select r ->> 'status' from res where tag = 'h2'), 'paused', 'a staff resume only lifts the hold');
select is((select (r ->> 'held_by_staff')::boolean from res where tag = 'h2'), false, 'the hold is gone');
select public.t0163_as('s1');
insert into res select 'h3', api.seller_coupon_resume(null, (select (r ->> 'id')::uuid from res where tag = 'c1'), 9);
select is((select r ->> 'status' from res where tag = 'h3'), 'active', 'then the shop resumes it');
insert into res select 'h4', api.seller_coupon_pause(null, (select (r ->> 'id')::uuid from res where tag = 'c1'), 10, 'out of stock');
select is((select (r ->> 'held_by_staff')::boolean from res where tag = 'h4'), false, 'the shop''s own pause is not a hold');
select public.t0163_as('a2');
insert into res select 'h5', api.coupon_end((select (r ->> 'id')::uuid from res where tag = 'c1'), 11, 'shop asked');
select is((select r ->> 'status' from res where tag = 'h5'), 'expired', 'staff can end it');
select public.t0163_as('s1');
select throws_ok(format($$select api.seller_coupon_resume(null, %L, 12)$$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'invalid_state', 'an ended coupon stays ended');
select is((select count(*)::int from jsonb_array_elements(api.seller_coupon_get(null, (select (r ->> 'id')::uuid from res where tag = 'c1')) -> 'history') h where (h ->> 'by_staff')::boolean), 5,
  'the shop sees the staff steps in the history (reject, approve, pause, release hold, end)');

-- ===== G. self-serve row and the open-coupon cap =====
reset role;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('coupons.seller_self_serve', 'global', 'true', 'bool', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'fixture'),
  ('coupons.seller_max_open', 'global', '2', 'int', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'fixture');
set local role authenticated;
select public.t0163_as('s1');
insert into res select 'g1', api.seller_coupon_save(null, (select (r ->> 'id')::uuid from res where tag = 'c2'), 0, '{"budget_paise": 50000, "per_user_limit": 2}');
insert into res select 'g1s', api.seller_coupon_submit(null, (select (r ->> 'id')::uuid from res where tag = 'g1'), 1);
select is((select r ->> 'status' from res where tag = 'g1s'), 'active', 'with the approved self-serve row a submit goes live');
insert into res select 'g3', api.seller_coupon_save(null, null, null, jsonb_build_object('code', 'THIRD123', 'kind', 'flat', 'value_paise', 100));
select throws_ok($$select api.seller_coupon_save(null, null, null, '{"code":"FOURTH12","kind":"flat","value_paise":100}')$$, 'P0001', 'too_many_coupons', 'the open-coupon cap (2) stops a third live or draft coupon');
select throws_ok(format($$select api.seller_coupon_duplicate(null, %L, 'DUPCODE12')$$, (select r ->> 'id' from res where tag = 'g1')), 'P0001', 'too_many_coupons', 'a duplicate counts too');
insert into res select 'g3d', api.seller_coupon_delete_draft(null, (select (r ->> 'id')::uuid from res where tag = 'g3'), 0);
select is((select (r ->> 'deleted')::boolean from res where tag = 'g3d'), true, 'a draft can be deleted');
select is((api.seller_coupon_delete_draft(null, (select (r ->> 'id')::uuid from res where tag = 'g3'), 0) ->> 'deleted')::boolean, false, 'and deleting it again is harmless');
select throws_ok(format($$select api.seller_coupon_delete_draft(null, %L, 2)$$, (select r ->> 'id' from res where tag = 'g1')), 'P0001', 'invalid_state', 'a live coupon cannot be deleted');
select is(jsonb_array_length(api.seller_coupon_redemptions(null, (select (r ->> 'id')::uuid from res where tag = 'g1')) -> 'items'), 0, 'redemptions of a fresh coupon: none');
select public.t0163_as('s2');
select throws_ok(format($$select api.seller_coupon_redemptions(null, %L)$$, (select r ->> 'id' from res where tag = 'g1')), 'P0001', 'not_found', 'another shop cannot read redemptions');

-- ===== H. automatic coupons only count for a shop in the cart =====
reset role;
update pricing.coupon set auto_apply = true where id = (select (r ->> 'id')::uuid from res where tag = 'g1');
select is(pricing.coupon_quote(public.t0163_u('cu'), null,
  jsonb_build_array(jsonb_build_object('k', 'x', 'seller_id', public.t0163_u('e2'), 'amount', 10000, 'category_id', public.t0163_u('d1'), 'product_id', public.t0163_u('f2'))))
  ->> 'applied', 'false', 'a shop''s automatic coupon does not apply to a cart without that shop');
select is(pricing.coupon_quote(public.t0163_u('cu'), null,
  jsonb_build_array(jsonb_build_object('k', 'x', 'seller_id', public.t0163_u('e1'), 'amount', 10000, 'category_id', public.t0163_u('d1'), 'product_id', public.t0163_u('f1'))))
  ->> 'applied', 'true', 'and applies when the shop is in the cart');
select is((pricing.coupon_quote(public.t0163_u('cu'), null,
  jsonb_build_array(jsonb_build_object('k', 'x', 'seller_id', public.t0163_u('e1'), 'amount', 10000, 'category_id', public.t0163_u('d1'), 'product_id', public.t0163_u('f1'))))
  #>> '{lines,0,ds}')::int, 100, 'the shop pays the whole discount (flat 100 paise)');
select is((pricing.coupon_quote(public.t0163_u('cu'), null,
  jsonb_build_array(jsonb_build_object('k', 'x', 'seller_id', public.t0163_u('e1'), 'amount', 10000, 'category_id', public.t0163_u('d1'), 'product_id', public.t0163_u('f1'))))
  #>> '{lines,0,dp}')::int, 0, 'and the platform nothing');

-- ===== I. the auto-apply cap =====
reset role;
update platform.config_value set value = '5'::jsonb where key = 'coupons.seller_max_open';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('coupons.seller_max_auto', 'global', '1', 'int', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'fixture');
set local role authenticated;
select public.t0163_as('s1');
insert into res select 'i1', api.seller_coupon_save(null, null, null, jsonb_build_object('code', 'AUTOTWO1', 'kind', 'flat', 'value_paise', 100, 'budget_paise', 10000, 'per_user_limit', 1,
  'auto_apply', true, 'valid_to', (now() + interval '5 days')::text));
select throws_ok(format($$select api.seller_coupon_submit(null, %L, 0)$$, (select r ->> 'id' from res where tag = 'i1')), 'P0001', 'over_limit', 'a second automatic coupon is over the per-shop cap of one');
select public.t0163_as('s2');
insert into res select 'i2', api.seller_coupon_save(null, null, null, jsonb_build_object('code', 'AUTOTWO2', 'kind', 'flat', 'value_paise', 100, 'budget_paise', 10000, 'per_user_limit', 1,
  'auto_apply', true, 'valid_to', (now() + interval '5 days')::text));
select lives_ok(format($$select api.seller_coupon_submit(null, %L, 0)$$, (select r ->> 'id' from res where tag = 'i2')), 'the cap is per shop');

select * from finish();
rollback;
