-- pgTAP: coupons slice 1 (migration 0160, DBSCHEMA C-160): model, draft rules, activation gate, approval, pause / end, duplicate, grants.
-- Staff: a1 super_admin, a2 ops_admin (coupons.manage), a3 finance_checker (coupons.approve), a4 nobody. Seller e1 (owner b0). Ids: public.t0160_u('xx').
-- Everything is rolled back. No coupon, flag or config row is seeded by the migration (checked below).
begin;
set local search_path to extensions, public;
select no_plan();

-- ===== A. structure =====
select has_function('api'::name, f, 'api.' || f || ' exists')
  from unnest(array['coupon_list', 'coupon_get', 'coupon_save', 'coupon_activate', 'coupon_approve', 'coupon_reject', 'coupon_pause', 'coupon_resume', 'coupon_end',
                    'coupon_duplicate', 'coupon_delete_draft', 'coupon_redemptions']) f;
select is(has_function_privilege(r.rname, 'api.coupon_save(uuid, int, jsonb)', 'EXECUTE'), r.expected, r.rname || ' EXECUTE on coupon_save')
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected);
select is(has_function_privilege('authenticated', f, 'EXECUTE'), false, f || ' has no client grant')
  from unnest(array['pricing.coupon_missing(pricing.coupon)', 'pricing.coupon_needs_approval(pricing.coupon)', 'pricing.coupon_json(pricing.coupon, uuid)',
                    'pricing.coupon_actor(boolean)', 'pricing.coupon_move(uuid, int, text[], text, text, text, boolean)']) f;
select is((select count(*)::int from pricing.coupon), 0, 'no coupon is seeded');
select is((select count(*)::int from platform.config_value where key like 'coupons.%'), 0, 'no coupons config row is seeded (no approval threshold)');

-- ===== B. fixtures =====
create function public.t0160_u(t text) returns uuid language sql immutable as $$ select ('c0160000-0000-7000-8000-0000000000' || t)::uuid $$;
create function public.t0160_as(t text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated","aal":"aal2"}', public.t0160_u(t)), true) $$;
grant execute on function public.t0160_u(text), public.t0160_as(text) to authenticated;
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
insert into auth.users (id, email) select public.t0160_u(t), 'pgt-0160-' || t || '@korza.internal' from unnest(array['a1', 'a2', 'a3', 'a4', 'b0']) t;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), public.t0160_u(u.t), 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('a1', 'super_admin'), ('a2', 'ops_admin'), ('a3', 'finance_checker')) as u(t, code) join identity.role r on r.code = u.code;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by, created_by) values
  (public.t0160_u('e1'), public.t0160_u('b0'), 'Zz0160 Shop', 'zz0160-shop', 'B', '08', 'approved', now(), public.t0160_u('a1'), public.t0160_u('b0'));
insert into catalog.category (id, parent_id, slug, name, path) values (public.t0160_u('d1'), null, 'zz0160-root', 'Zz0160 Root', 'zz0160-root');

-- ===== C. who may call =====
set local role authenticated;
select public.t0160_as('a4');
select throws_ok($$select api.coupon_list()$$, 'P0001', 'forbidden', 'a person with no coupon key cannot list');
select throws_ok($$select api.coupon_save(null, null, '{"code":"WELCOME10"}')$$, 'P0001', 'forbidden', 'nor create');
select public.t0160_as('a3');
select throws_ok($$select api.coupon_save(null, null, '{"code":"WELCOME10"}')$$, 'P0001', 'forbidden', 'an approver alone cannot create');
select lives_ok($$select api.coupon_list()$$, 'but an approver can read the desk');
set local request.jwt.claims to '{"role":"authenticated"}';
select throws_ok($$select api.coupon_list()$$, 'P0001', 'not_authenticated', 'signed out is refused');

-- ===== D. create and draft rules =====
select public.t0160_as('a2');
select throws_ok($$select api.coupon_save(null, null, '{"code":"ab","kind":"flat","value_paise":500,"valid_from":"2030-01-01T00:00:00+05:30"}')$$, 'P0001', 'invalid_code', 'a short code is refused');
select throws_ok($$select api.coupon_save(null, null, '{"code":"SAVE 10","kind":"flat","value_paise":500,"valid_from":"2030-01-01T00:00:00+05:30"}')$$, 'P0001', 'invalid_code', 'a code with a space is refused');
select throws_ok($$select api.coupon_save(null, null, '{"code":"WELCOME10","kind":"percent","value_bps":0,"valid_from":"2030-01-01T00:00:00+05:30"}')$$, 'P0001', 'invalid_input', 'percent 0 is refused');
select throws_ok($$select api.coupon_save(null, null, '{"code":"WELCOME10","kind":"percent","value_bps":10001,"valid_from":"2030-01-01T00:00:00+05:30"}')$$, 'P0001', 'invalid_input', 'percent above 100 is refused');
select throws_ok($$select api.coupon_save(null, null, '{"code":"WELCOME10","kind":"flat","value_paise":-5,"valid_from":"2030-01-01T00:00:00+05:30"}')$$, 'P0001', 'invalid_input', 'a negative flat value is refused');
select throws_ok($$select api.coupon_save(null, null, '{"code":"WELCOME10","kind":"flat","value_paise":"abc","valid_from":"2030-01-01T00:00:00+05:30"}')$$, 'P0001', 'invalid_input', 'a value of the wrong type is a plain invalid_input, not a crash');
select throws_ok($$select api.coupon_save(null, null, '{"code":"WELCOME10","kind":"flat","value_paise":500,"valid_from":"2030-02-01T00:00:00+05:30","valid_to":"2030-01-01T00:00:00+05:30"}')$$, 'P0001', 'invalid_input', 'an end before the start is refused');
select throws_ok($$select api.coupon_save(null, null, '{"code":"WELCOME10","kind":"flat","value_paise":500,"valid_from":"2030-01-01T00:00:00+05:30","seller_share_bps":10000}')$$, 'P0001', 'invalid_input', 'an unknown field (staff cannot set a seller share) is refused');
select throws_ok($$select api.coupon_save(null, null, '{"code":"WELCOME10","kind":"flat","value_paise":500,"valid_from":"2030-01-01T00:00:00+05:30","category_ids":"x"}')$$, 'P0001', 'invalid_input', 'a non-list scope is refused');
insert into res select 'c1', api.coupon_save(null, null, '{"code":" welcome10 ","title":"Welcome","kind":"percent","value_bps":1000,"valid_from":"2030-01-01T00:00:00+05:30","valid_to":"2030-02-01T00:00:00+05:30"}');
select is((select r ->> 'code' from res where tag = 'c1'), 'WELCOME10', 'the code is trimmed and upper-cased');
select is((select r ->> 'status' from res where tag = 'c1'), 'draft', 'a new coupon is a draft');
select is((select r ->> 'funded_by' from res where tag = 'c1'), 'platform', 'a staff coupon is platform-funded');
select is((select r -> 'missing' from res where tag = 'c1'), '["budget", "per_user_limit", "max_discount"]'::jsonb, 'the desk is told exactly what is missing (no default was invented)');
select throws_ok($$select api.coupon_save(null, null, '{"code":"WELCOME10","kind":"flat","value_paise":500,"valid_from":"2030-01-01T00:00:00+05:30"}')$$, 'P0001', 'code_taken', 'a taken code is code_taken');
select throws_ok($$select api.coupon_activate((select (r ->> 'id')::uuid from res where tag = 'c1'), 0)$$, 'P0001', 'not_complete', 'an incomplete draft cannot be activated');
select throws_ok($$select api.coupon_save((select (r ->> 'id')::uuid from res where tag = 'c1'), 7, '{"title":"x"}')$$, 'P0001', 'version_conflict', 'a stale version is refused');
insert into res select 'c1b', api.coupon_save((select (r ->> 'id')::uuid from res where tag = 'c1'), 0,
  '{"budget_paise":1000000,"per_user_limit":1,"max_discount_paise":20000,"min_order_paise":50000}');
select is((select r ->> 'version' from res where tag = 'c1b'), '1', 'an update bumps the version');
select is((select r -> 'missing' from res where tag = 'c1b'), '[]'::jsonb, 'a complete draft misses nothing');
-- a flat coupon becomes a percent one without sending both values; flat -> percent clears the other value
insert into res select 'c2', api.coupon_save(null, null, '{"code":"FLAT100","kind":"flat","value_paise":10000,"budget_paise":500,"per_user_limit":2,"valid_from":"2030-01-01T00:00:00+05:30","valid_to":"2030-03-01T00:00:00+05:30"}');
select is((select r -> 'missing' from res where tag = 'c2'), '["budget_below_value"]'::jsonb, 'a flat value above the whole budget is flagged');
insert into res select 'c2b', api.coupon_save((select (r ->> 'id')::uuid from res where tag = 'c2'), 0, '{"kind":"percent","value_bps":500,"max_discount_paise":5000}');
select is((select r ->> 'value_paise' from res where tag = 'c2b'), null, 'switching to percent clears the flat value');
-- scope must exist
insert into res select 'c3', api.coupon_save(null, null, jsonb_build_object('code', 'SCOPEBAD', 'kind', 'flat', 'value_paise', 100, 'budget_paise', 100000, 'per_user_limit', 1,
  'valid_from', '2030-01-01T00:00:00+05:30', 'valid_to', '2030-03-01T00:00:00+05:30', 'category_ids', jsonb_build_array(public.t0160_u('99')), 'seller_id', public.t0160_u('e1')));
select is((select r -> 'missing' from res where tag = 'c3'), '["category_invalid"]'::jsonb, 'an unknown category is flagged');
insert into res select 'c3b', api.coupon_save((select (r ->> 'id')::uuid from res where tag = 'c3'), 0,
  jsonb_build_object('category_ids', jsonb_build_array(public.t0160_u('d1')), 'product_ids', jsonb_build_array(public.t0160_u('98'))));
select is((select r -> 'missing' from res where tag = 'c3b'), '["product_invalid"]'::jsonb, 'an unknown product of that shop is flagged');
select is((select r ->> 'seller_id' from res where tag = 'c3b'), public.t0160_u('e1')::text, 'a coupon can be scoped to one shop');

-- ===== E. the database itself refuses what the desk should never produce =====
reset role;
select throws_ok($$insert into pricing.coupon (id, code, kind, value_bps, funded_by, seller_share_bps, budget_paise, per_user_limit, valid, created_via)
  values (gen_random_uuid(), 'SELLERFUND', 'percent', 500, 'seller', 10000, 1000, 1, tstzrange(now(), now() + interval '1 day'), 'staff')$$, '23514', null, 'a staff coupon cannot be seller-funded (check)');
select throws_ok($$insert into pricing.coupon (id, code, kind, value_bps, funded_by, seller_share_bps, budget_paise, per_user_limit, valid, created_via)
  values (gen_random_uuid(), 'NOSELLER', 'percent', 500, 'seller', 10000, 1000, 1, tstzrange(now(), now() + interval '1 day'), 'seller')$$, '23514', null, 'a seller share needs a seller (check)');
select throws_ok($$insert into pricing.coupon (id, code, kind, value_bps, funded_by, seller_share_bps, per_user_limit, valid, status)
  values (gen_random_uuid(), 'NOBUDGET', 'percent', 500, 'platform', 0, 1, tstzrange(now(), now() + interval '1 day'), 'active')$$, '23514', null, 'an active coupon without a budget is refused by the table');
select throws_ok($$insert into pricing.coupon (id, code, kind, value_paise, funded_by, seller_share_bps, budget_paise, per_user_limit, valid, status)
  values (gen_random_uuid(), 'openend1', 'flat', 100, 'platform', 0, 1000, 1, tstzrange(now(), null), 'draft')$$, '23514', null, 'a lower-case code is refused by the table');

-- ===== F. activation and the second person =====
set local role authenticated;
select public.t0160_as('a2');
insert into res select 'a1', api.coupon_activate((select (r ->> 'id')::uuid from res where tag = 'c1b'), 1);
select is((select r ->> 'status' from res where tag = 'a1'), 'pending_approval', 'with no approved threshold a platform-funded coupon waits for a second person');
select throws_ok($$select api.coupon_save((select (r ->> 'id')::uuid from res where tag = 'c1'), 2, '{"title":"x"}')$$, 'P0001', 'invalid_state', 'a pending coupon cannot be edited');
select throws_ok($$select api.coupon_approve((select (r ->> 'id')::uuid from res where tag = 'c1'), 2)$$, 'P0001', 'forbidden', 'the requester has no approve key');
select public.t0160_as('a1');   -- super_admin holds both keys but made nothing here: still not allowed to approve a stale version
select throws_ok($$select api.coupon_approve((select (r ->> 'id')::uuid from res where tag = 'c1'), 1)$$, 'P0001', 'version_conflict', 'a stale version cannot be approved');
select public.t0160_as('a3');
select throws_ok($$select api.coupon_reject((select (r ->> 'id')::uuid from res where tag = 'c1'), 2, '  ')$$, 'P0001', 'invalid_input', 'a rejection needs a reason');
insert into res select 'ap', api.coupon_approve((select (r ->> 'id')::uuid from res where tag = 'c1'), 2);
select is((select r ->> 'status' from res where tag = 'ap'), 'active', 'a different person approves');
select throws_ok($$select api.coupon_approve((select (r ->> 'id')::uuid from res where tag = 'c1'), 3)$$, 'P0001', 'invalid_state', 'approving twice is refused (the first decision stands)');
reset role;
select is((select count(*)::int from audit.audit_log where target_type = 'coupon' and target_id = (select r ->> 'id' from res where tag = 'c1')), 4, 'create, update, request and approve each wrote one audit row');
set local role authenticated;
select public.t0160_as('a3');
-- same person: a super_admin who requested cannot approve their own
select public.t0160_as('a1');
insert into res select 'd1', api.coupon_save(null, null, '{"code":"SELFAPPR","kind":"flat","value_paise":100,"budget_paise":10000,"per_user_limit":1,"valid_from":"2030-01-01T00:00:00+05:30","valid_to":"2030-03-01T00:00:00+05:30"}');
insert into res select 'd1a', api.coupon_activate((select (r ->> 'id')::uuid from res where tag = 'd1'), 0);
select throws_ok($$select api.coupon_approve((select (r ->> 'id')::uuid from res where tag = 'd1'), 1)$$, 'P0001', 'same_person', 'the person who asked cannot approve their own coupon');
select throws_ok($$select api.coupon_reject((select (r ->> 'id')::uuid from res where tag = 'd1'), 1, 'no')$$, 'P0001', 'same_person', 'nor reject it');
select public.t0160_as('a3');
insert into res select 'd1r', api.coupon_reject((select (r ->> 'id')::uuid from res where tag = 'd1'), 1, 'budget too large for a launch');
select is((select r ->> 'status' from res where tag = 'd1r'), 'draft', 'a rejection returns the coupon to a draft');

-- ===== G. below an approved threshold one person is enough =====
reset role;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('coupons.approval_threshold_paise', 'global', '20000', 'paise', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'fixture');
set local role authenticated;
select public.t0160_as('a2');
insert into res select 'd2', api.coupon_activate((select (r ->> 'id')::uuid from res where tag = 'd1'), 2);
select is((select r ->> 'status' from res where tag = 'd2'), 'active', 'a budget at or under the threshold activates with one person');
select is((select r -> 'redemptions' from res where tag = 'd2'), '{"held": 0, "applied": 0, "released": 0}'::jsonb, 'and starts with no redemption');

-- ===== H. pause, resume, end, duplicate, delete =====
select throws_ok($$select api.coupon_pause((select (r ->> 'id')::uuid from res where tag = 'd1'), 3, '')$$, 'P0001', 'invalid_input', 'pausing needs a reason');
insert into res select 'p1', api.coupon_pause((select (r ->> 'id')::uuid from res where tag = 'd1'), 3, 'abuse suspected');
select is((select r ->> 'status' from res where tag = 'p1'), 'paused', 'pause');
select throws_ok($$select api.coupon_pause((select (r ->> 'id')::uuid from res where tag = 'd1'), 4, 'again')$$, 'P0001', 'invalid_state', 'pausing a paused coupon is refused');
insert into res select 'p2', api.coupon_resume((select (r ->> 'id')::uuid from res where tag = 'd1'), 4, 'checked, fine');
select is((select r ->> 'status' from res where tag = 'p2'), 'active', 'resume');
insert into res select 'e1', api.coupon_end((select (r ->> 'id')::uuid from res where tag = 'd1'), 5, 'campaign over');
select is((select r ->> 'state' from res where tag = 'e1'), 'expired', 'end');
select throws_ok($$select api.coupon_resume((select (r ->> 'id')::uuid from res where tag = 'd1'), 6, 'oops')$$, 'P0001', 'invalid_state', 'an ended coupon cannot be resumed');
select throws_ok($$select api.coupon_duplicate((select (r ->> 'id')::uuid from res where tag = 'd1'), 'bad code!')$$, 'P0001', 'invalid_code', 'a duplicate needs a valid new code');
select throws_ok($$select api.coupon_duplicate((select (r ->> 'id')::uuid from res where tag = 'd1'), 'WELCOME10')$$, 'P0001', 'code_taken', 'and a free one');
insert into res select 'dup', api.coupon_duplicate((select (r ->> 'id')::uuid from res where tag = 'd1'), 'SELFAPPR2');
select is((select r ->> 'status' from res where tag = 'dup'), 'draft', 'a duplicate is a draft: a raised budget goes through the same approval');
select is((select r ->> 'used_paise' from res where tag = 'dup'), '0', 'and starts unused');
select throws_ok($$select api.coupon_delete_draft((select (r ->> 'id')::uuid from res where tag = 'd1'), 6)$$, 'P0001', 'invalid_state', 'a coupon that went live cannot be deleted');
select lives_ok($$select api.coupon_delete_draft((select (r ->> 'id')::uuid from res where tag = 'dup'), 0)$$, 'a draft can be deleted');
select is((api.coupon_delete_draft((select (r ->> 'id')::uuid from res where tag = 'dup'), 0)) ->> 'deleted', 'false', 'deleting it again is a no-op, not an error');

-- ===== I. reads =====
select is((api.coupon_list('active')) -> 'items' -> 0 ->> 'code', 'WELCOME10', 'the list filters by state');
select is(jsonb_array_length((api.coupon_list('all', 'SELF')) -> 'items'), 1, 'search by code prefix');
select is(jsonb_array_length((api.coupon_list('all', '%')) -> 'items'), 0, 'a wildcard character is matched literally, not as a pattern');
select throws_ok($$select api.coupon_list('weird')$$, 'P0001', 'invalid_input', 'an unknown state is refused');
select is((api.coupon_list('all', null, 1)) -> 'has_more', 'true'::jsonb, 'paging says there is more');
select is(jsonb_array_length((api.coupon_get((select (r ->> 'id')::uuid from res where tag = 'c1'))) -> 'history'), 4, 'the detail carries its history');
select ok(not (api.coupon_get((select (r ->> 'id')::uuid from res where tag = 'c1'))::text ~ 'created_by"|requested_by"|approved_by"'), 'no staff id is returned');
select throws_ok($$select api.coupon_get(public.t0160_u('77'))$$, 'P0001', 'not_found', 'an unknown id is not_found');
select is((api.coupon_redemptions((select (r ->> 'id')::uuid from res where tag = 'c1'))) -> 'items', '[]'::jsonb, 'redemptions: none yet');

select * from finish();
rollback;
