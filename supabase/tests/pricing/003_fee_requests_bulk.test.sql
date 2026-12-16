-- pgTAP: fee engine slice 2 (migration 0131, DBSCHEMA C-135): guardrails, seller rate requests, bulk batches, notifications.
-- Real callers: `authenticated` plus request.jwt.claims. Ids come from public.t0131_u('xx') = c0131000-0000-7000-8000-0000000000xx.
--   Staff: a1 super_admin, a3 finance_maker (proposes), a4 finance_checker (approves), a5 ops_admin (no fees key). Shop owners: b0 (shop e1), b1 (shop e2).
-- The seeded platform row (100 bps) is never changed. Category d1 pays 500 bps (fixture row); all rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

-- ===== A. structure =====
select has_function('api'::name, f, 'api.' || f || ' exists')
  from unnest(array['fees_bulk_preview', 'fees_bulk_propose', 'fees_bulk_withdraw', 'fees_bulk_decide', 'fees_batches', 'fees_batch_items', 'seller_request_rate_change',
                    'seller_withdraw_rate_request', 'seller_rate_requests', 'fees_requests', 'fees_decide_request']) f;
select is(has_function_privilege(r.rname, f.sig, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.sig)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected),
       (values ('api.fees_bulk_preview(text, uuid, int, timestamptz)'), ('api.fees_bulk_propose(text, uuid, int, timestamptz, text)'), ('api.fees_bulk_withdraw(uuid)'),
               ('api.fees_bulk_decide(uuid, text, text)'), ('api.fees_batches(text, int)'), ('api.fees_batch_items(uuid)'),
               ('api.seller_request_rate_change(uuid, int, text)'), ('api.seller_withdraw_rate_request(bigint)'), ('api.seller_rate_requests(int)'),
               ('api.fees_requests(text, int)'), ('api.fees_decide_request(bigint, text, text)')) f(sig);
select is(has_function_privilege('authenticated', f, 'EXECUTE'), false, f || ' has no client grant')
  from unnest(array['pricing.cfg_int(text, text, timestamptz)', 'pricing.guardrail(uuid)', 'pricing.fee_check_guardrail(text, text, uuid, int)',
                    'pricing.fee_apply_rate(text, text, uuid, bigint, bigint, int, timestamptz, boolean, uuid, uuid, text)', 'pricing.notify_rate_change(bigint)',
                    'pricing.bulk_targets(text, uuid, int)', 'pricing.bulk_run(text, uuid, int, timestamptz, boolean, boolean, uuid, uuid, text)',
                    'pricing.owner_seller_ids()']) f;
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'pricing' and c.relname in ('commission_batch', 'seller_rate_request') and c.relrowsecurity), 2, 'both new tables have RLS on');
select is((select count(*)::int from pg_policy p where p.polrelid in ('pricing.commission_batch'::regclass, 'pricing.seller_rate_request'::regclass)), 0, 'and no policy (no client access)');
select is((select count(*)::int from platform.config_value where key like 'commission.%'), 0, 'no commission config row is seeded (no min, no max, no cap)');

-- ===== C. fixtures =====
create function public.t0131_u(t text) returns uuid language sql immutable as $$ select ('c0131000-0000-7000-8000-0000000000' || t)::uuid $$;
create function public.t0131_as(t text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated","aal":"aal2"}', public.t0131_u(t)), true) $$;
grant execute on function public.t0131_u(text), public.t0131_as(text) to authenticated;
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
insert into auth.users (id, email) select public.t0131_u(t), 'pgt-0131-' || t || '@korza.internal' from unnest(array['a1', 'a3', 'a4', 'a5', 'b0', 'b1']) t;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), public.t0131_u(u.t), 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('a1', 'super_admin'), ('a3', 'finance_maker'), ('a4', 'finance_checker'), ('a5', 'ops_admin')) as u(t, code) join identity.role r on r.code = u.code;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by, created_by) values
  (public.t0131_u('e1'), public.t0131_u('b0'), 'Zz0131 Shop', 'zz0131-shop', 'B', '08', 'approved', now(), public.t0131_u('a1'), public.t0131_u('b0')),
  (public.t0131_u('e2'), public.t0131_u('b1'), 'Zz0131 Shop Two', 'zz0131-shop-two', 'B', '08', 'approved', now(), public.t0131_u('a1'), public.t0131_u('b1'));
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select public.t0131_u(x.u), r.id, public.t0131_u(x.s), '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('b0', 'e1'), ('b1', 'e2')) x(u, s), identity.role r where r.code = 'seller_owner';
insert into catalog.category (id, parent_id, slug, name, path) values
  (public.t0131_u('d1'), null, 'zz0131-root', 'Zz0131 Root', 'zz0131-root'),
  (public.t0131_u('d2'), public.t0131_u('d1'), 'zz0131-child', 'Zz0131 Child', 'zz0131-root/zz0131-child'),
  (public.t0131_u('d3'), null, 'zz0131-other', 'Zz0131 Other', 'zz0131-other');
insert into catalog.brand (id, name, seller_id, verified) values (public.t0131_u('f1'), 'Zz0131 Brand', null, false);
-- c1, c2, c3 live in the child (c3 has the brand), c4 live in d3 (shop e1, brand), c5 draft in the child, c6 live in the root, c7 live in d3 (shop e2)
insert into catalog.product (id, seller_id, category_id, brand_id, title, hsn_code, status) values
  (public.t0131_u('c1'), public.t0131_u('e1'), public.t0131_u('d2'), null, 'Zz0131 One', '9403', 'published'),
  (public.t0131_u('c2'), public.t0131_u('e1'), public.t0131_u('d2'), null, 'Zz0131 Two', '9403', 'published'),
  (public.t0131_u('c3'), public.t0131_u('e1'), public.t0131_u('d2'), public.t0131_u('f1'), 'Zz0131 Three', '9403', 'published'),
  (public.t0131_u('c4'), public.t0131_u('e1'), public.t0131_u('d3'), public.t0131_u('f1'), 'Zz0131 Four', '9403', 'published'),
  (public.t0131_u('c5'), public.t0131_u('e1'), public.t0131_u('d2'), null, 'Zz0131 Draft', '9403', 'draft'),
  (public.t0131_u('c6'), public.t0131_u('e1'), public.t0131_u('d1'), null, 'Zz0131 Six', '9403', 'published'),
  (public.t0131_u('c7'), public.t0131_u('e2'), public.t0131_u('d3'), null, 'Zz0131 Seven', '9403', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select public.t0131_u('1' || right(p, 1)), public.t0131_u(p), 'S' || p, 'ready', 1000000 from unnest(array['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7']) p;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select public.t0131_u('1' || right(p, 1)), 100000, 100000, tstzrange(now() - interval '1 day', null), public.t0131_u('b0') from unnest(array['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7']) p;
insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by, reason) values
  ('category', public.t0131_u('d1')::text, 500, tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'fixture');
grant usage on schema pricing, audit, notify to authenticated;
grant select on pricing.commission_rate, pricing.commission_rate_proposal, pricing.commission_batch, pricing.seller_rate_request, audit.audit_log, notify.seller_notification to authenticated;
create policy t0131_read on pricing.commission_rate for select to authenticated using (true);
create policy t0131_read on pricing.commission_rate_proposal for select to authenticated using (true);
create policy t0131_read on pricing.commission_batch for select to authenticated using (true);
create policy t0131_read on pricing.seller_rate_request for select to authenticated using (true);
create policy t0131_read on audit.audit_log for select to authenticated using (true);
alter table notify.seller_notification enable row level security;
create policy t0131_read on notify.seller_notification for select to authenticated using (true);
create function public.t0131_rate(p_product uuid, p_category uuid, p_price bigint default 100000) returns int language sql security definer set search_path = '' as $$
  select f.rate_bps from pricing.commission_rate_for(p_product, p_category, clock_timestamp(), p_price) f $$;
grant execute on function public.t0131_rate(uuid, uuid, bigint) to authenticated;
-- ===== B. guardrails =====
reset role;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('commission.min_bps', 'category:' || public.t0131_u('d1')::text, '200', 'bps', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'fixture'),
  ('commission.max_bps', 'category:' || public.t0131_u('d1')::text, '1500', 'bps', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'fixture');
select is((select g.min_bps from pricing.guardrail(public.t0131_u('d2')) g), 200, 'the child inherits the parent min');
select is((select g.max_bps from pricing.guardrail(public.t0131_u('d2')) g), 1500, 'and the parent max');
select is((select g.min_bps from pricing.guardrail(public.t0131_u('d3')) g), null, 'an unrelated category has no min');
set local role authenticated;
select public.t0131_as('a3');
select throws_ok($$select api.fees_propose('product', public.t0131_u('c1'), null, null, null, 100, null, 'too low for the floor')$$, 'P0001', 'rate_outside_guardrail', 'a rate below the category min is refused');
select throws_ok($$select api.fees_propose('product', public.t0131_u('c1'), null, null, null, 1600, null, 'too high for the cap')$$, 'P0001', 'rate_outside_guardrail', 'a rate above the category max is refused');
select throws_ok($$select api.fees_preview_change('category', null, public.t0131_u('d2'), null, null, 100, null)$$, 'P0001', 'rate_outside_guardrail', 'the preview refuses the same way');
select lives_ok($$select api.fees_propose('category', null, public.t0131_u('d3'), null, null, 50, null, 'no guardrail in this tree')$$, 'a category with no guardrail takes any rate');
insert into res select 'g1', api.fees_propose('product', public.t0131_u('c1'), null, null, null, 300, null, 'inside the guardrail');
-- the guardrail is checked again at approval (it may have changed since the proposal)
reset role;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('commission.min_bps', 'category:' || public.t0131_u('d2')::text, '400', 'bps', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'tighter, nearer');
select is((select g.min_bps from pricing.guardrail(public.t0131_u('d2')) g), 400, 'the nearest level wins for the min');
select is((select g.max_bps from pricing.guardrail(public.t0131_u('d2')) g), 1500, 'while the max still comes from the parent');
set local role authenticated;
select public.t0131_as('a4');
select throws_ok(format('select api.fees_decide(%s, ''approve'', null)', (select (r ->> 'id')::bigint from res where tag = 'g1')), 'P0001', 'rate_outside_guardrail', 'approval re-checks the guardrail');
select lives_ok(format('select api.fees_decide(%s, ''reject'', ''guardrail moved'')', (select (r ->> 'id')::bigint from res where tag = 'g1')), 'and the proposal can still be rejected');
reset role;
delete from platform.config_value where key like 'commission.%';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('commission.min_bps', 'category:' || public.t0131_u('d3')::text, '900', 'bps', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'misconfigured'),
  ('commission.max_bps', 'category:' || public.t0131_u('d3')::text, '100', 'bps', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'misconfigured');
set local role authenticated;
select public.t0131_as('a3');
select throws_ok($$select api.fees_propose('product', public.t0131_u('c4'), null, null, null, 500, null, 'min is above max')$$, 'P0001', 'guardrail_misconfigured', 'min above max refuses everything and says why');
reset role;
delete from platform.config_value where key like 'commission.%';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('commission.max_bps', 'global', '4000', 'bps', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'global cap');
set local role authenticated;
select public.t0131_as('a3');
select throws_ok($$select api.fees_propose('platform', null, null, null, null, 4500, null, 'above the global cap')$$, 'P0001', 'rate_outside_guardrail', 'a global guardrail covers the platform rate');
reset role;
delete from platform.config_value where key like 'commission.%';
-- rows that were pending from the checks above are cleared so the later counts are exact
delete from pricing.commission_rate_proposal;

-- ===== D. seller rate requests =====
-- d1 pays 500 (c1, c2, c3, c6 inherit it). c1 gets a guardrail floor of 200 for this block.
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('commission.min_bps', 'category:' || public.t0131_u('d1')::text, '200', 'bps', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'floor');
set local role authenticated;
select public.t0131_as('b0');
insert into res select 'q1', api.seller_request_rate_change(public.t0131_u('c1'), 300, 'my customers compare prices');
select is((select r ->> 'status' from res where tag = 'q1'), 'pending', 'the owner can ask for a lower rate');
select is((select r ->> 'current_bps' from res where tag = 'q1'), '500', 'the request records the rate it was made against');
select is((select array(select jsonb_object_keys(r) order by 1) from res where tag = 'q1'), array['current_bps', 'id', 'proposed_bps', 'status'], 'the answer has a fixed key set');
select throws_ok($$select api.seller_request_rate_change(public.t0131_u('c1'), 250, 'asking again')$$, 'P0001', 'request_pending', 'one open request per product');
select throws_ok($$select api.seller_request_rate_change(public.t0131_u('c2'), 600, 'a rise is not a request')$$, 'P0001', 'not_a_decrease', 'a higher rate is refused');
select throws_ok($$select api.seller_request_rate_change(public.t0131_u('c2'), 500, 'same rate as now')$$, 'P0001', 'no_change', 'the same rate is refused');
select throws_ok($$select api.seller_request_rate_change(public.t0131_u('c2'), 100, 'below the floor')$$, 'P0001', 'rate_outside_guardrail', 'a rate below the guardrail is refused');
select throws_ok($$select api.seller_request_rate_change(public.t0131_u('c5'), 300, 'this one is a draft')$$, 'P0001', 'invalid_state', 'a draft product has no rate to ask about');
select throws_ok($$select api.seller_request_rate_change(public.t0131_u('c7'), 100, 'someone else''s product')$$, 'P0001', 'not_found', 'another shop''s product is not found');
select throws_ok($$select api.seller_request_rate_change(public.t0131_u('c2'), 5001, 'too large')$$, 'P0001', 'invalid_input', 'a rate above 5000 is refused');
select throws_ok($$select api.seller_request_rate_change(public.t0131_u('c2'), 300, 'ab')$$, 'P0001', 'invalid_input', 'a reason under 3 characters is refused');
select throws_ok($$select api.seller_request_rate_change(null, 300, 'no product')$$, 'P0001', 'invalid_input', 'no product is refused');
select public.t0131_as('b1');
select throws_ok($$select api.seller_request_rate_change(public.t0131_u('c1'), 300, 'not my product')$$, 'P0001', 'not_found', 'another shop owner cannot ask for this product');
select throws_ok($$select api.seller_withdraw_rate_request((select id from pricing.seller_rate_request limit 1))$$, 'P0001', 'not_found', 'nor withdraw this request');
select public.t0131_as('a3');
select throws_ok($$select api.seller_request_rate_change(public.t0131_u('c1'), 300, 'staff have no shop')$$, 'P0001', 'not_found', 'a staff member with no shop is told there is no shop');
select throws_ok($$select api.seller_rate_requests(10)$$, 'P0001', 'not_found', 'and has no seller list');
-- a staff proposal on the product blocks the request
insert into res select 'sp3', api.fees_propose('product', public.t0131_u('c3'), null, null, null, 350, null, 'staff proposal on c3');
select public.t0131_as('b0');
select throws_ok($$select api.seller_request_rate_change(public.t0131_u('c3'), 300, 'a proposal is open')$$, 'P0001', 'proposal_pending', 'an open staff proposal blocks the request');
select public.t0131_as('a3');
select lives_ok(format('select api.fees_withdraw(%s)', (select (r ->> 'id')::bigint from res where tag = 'sp3')), 'staff proposal withdrawn');
-- withdraw and re-ask
select public.t0131_as('b0');
insert into res select 'q3', api.seller_request_rate_change(public.t0131_u('c3'), 300, 'second product');
select is((api.seller_withdraw_rate_request((select (r ->> 'id')::bigint from res where tag = 'q3'))) ->> 'status', 'withdrawn', 'the owner can withdraw');
select throws_ok(format('select api.seller_withdraw_rate_request(%s)', (select (r ->> 'id')::bigint from res where tag = 'q3')), 'P0001', 'invalid_state', 'a withdrawn request cannot be withdrawn again');
select lives_ok($$select api.seller_request_rate_change(public.t0131_u('c3'), 300, 'second product, again')$$, 'a new request after a withdrawal is fine');
-- the cap on open requests (technical default 20, set to 2 here)
reset role;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('commission.request_max_pending', 'global', '2', 'int', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'cap');
set local role authenticated;
select public.t0131_as('b0');
select throws_ok($$select api.seller_request_rate_change(public.t0131_u('c6'), 300, 'a third open request')$$, 'P0001', 'too_many_requests', 'the open-request cap holds');
reset role;
delete from platform.config_value where key = 'commission.request_max_pending';
set local role authenticated;
select public.t0131_as('b0');
select is(jsonb_array_length(api.seller_rate_requests(20) -> 'items'), 3, 'the owner sees their requests (3 incl. the withdrawn one)');
select is((select array(select jsonb_object_keys(x) order by 1) from jsonb_array_elements(api.seller_rate_requests(20) -> 'items') x limit 1),
          array['created_at', 'current_bps', 'decided_at', 'decision_reason', 'id', 'product_id', 'product_title', 'proposed_bps', 'reason', 'status'], 'a fixed key set, no staff identity');
-- staff queue and decisions
select public.t0131_as('a5');
select throws_ok($$select api.fees_requests('pending', 10)$$, 'P0001', 'forbidden', 'ops_admin has no fees key: no queue');
select public.t0131_as('a3');
select is(jsonb_array_length(api.fees_requests('pending', 10) -> 'items'), 2, 'finance_maker reads the queue (2 pending)');
select is((select array(select jsonb_object_keys(x) order by 1) from jsonb_array_elements(api.fees_requests('pending', 10) -> 'items') x limit 1),
          array['created_at', 'current_bps', 'decided_at', 'decision_reason', 'id', 'product_id', 'product_title', 'proposed_bps', 'rate_now_bps', 'reason', 'seller_id', 'seller_name', 'status'], 'a fixed key set for the staff queue');
select throws_ok(format('select api.fees_decide_request(%s, ''approve'', null)', (select (r ->> 'id')::bigint from res where tag = 'q1')), 'P0001', 'forbidden', 'finance_maker cannot decide');
select public.t0131_as('a4');
select throws_ok(format('select api.fees_decide_request(%s, ''reject'', null)', (select (r ->> 'id')::bigint from res where tag = 'q1')), 'P0001', 'reason_required', 'a rejection needs a reason');
select throws_ok($$select api.fees_decide_request(999999999, 'approve', null)$$, 'P0001', 'not_found', 'an unknown request is not found');
select throws_ok(format('select api.fees_decide_request(%s, ''maybe'', null)', (select (r ->> 'id')::bigint from res where tag = 'q1')), 'P0001', 'invalid_input', 'an unknown decision is refused');
insert into res select 'd1', api.fees_decide_request((select (r ->> 'id')::bigint from res where tag = 'q1'), 'approve', 'fair');
select is((select r ->> 'status' from res where tag = 'd1'), 'approved', 'finance_checker approves');
select is(public.t0131_rate(public.t0131_u('c1'), public.t0131_u('d2')), 300, 'the product now pays the requested rate (from the moment of approval)');
select is(public.t0131_rate(public.t0131_u('c2'), public.t0131_u('d2')), 500, 'its siblings are untouched');
select throws_ok(format('select api.fees_decide_request(%s, ''approve'', null)', (select (r ->> 'id')::bigint from res where tag = 'q1')), 'P0001', 'invalid_state', 'a request is decided once');
reset role;
select is((select created_by from pricing.commission_rate where scope = 'product' and scope_id = public.t0131_u('c1')::text), public.t0131_u('b0'), 'the rate row names the shop owner as maker');
select is((select approved_by from pricing.commission_rate where scope = 'product' and scope_id = public.t0131_u('c1')::text), public.t0131_u('a4'), 'and the approver as checker');
select is((select count(*)::int from notify.seller_notification where seller_id = public.t0131_u('e1') and kind = 'commission_request_decided'), 1, 'the shop is told of the decision');
select is((select params ->> 'decision' from notify.seller_notification where seller_id = public.t0131_u('e1') and kind = 'commission_request_decided'), 'approved', 'with the outcome');
select is((select count(*)::int from audit.audit_log where action = 'pricing.commission.request'), 3, 'each request wrote an audit row');
select is((select count(*)::int from audit.audit_log where action in ('pricing.commission.request_approve', 'pricing.commission.request_withdraw')), 2, 'so did the withdrawal and the approval');
-- an approval starts at clock_timestamp(), later than now() inside this one transaction; a committed approval would be in the past for the next caller
update pricing.commission_rate set valid = tstzrange(now() - interval '1 hour', null) where scope = 'product' and scope_id = public.t0131_u('c1')::text and rate_bps = 300;
-- the rate moved after the request was made: the request can no longer be a decrease
insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by, reason)
values ('product', public.t0131_u('c3')::text, 250, tstzrange(now() - interval '1 hour', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'staff moved it');
set local role authenticated;
select public.t0131_as('a4');
select throws_ok(format('select api.fees_decide_request(%s, ''approve'', null)', (select id from pricing.seller_rate_request where product_id = public.t0131_u('c3') and status = 'pending')),
                 'P0001', 'not_a_decrease', 'a request that would now RAISE the rate is refused at approval');
select lives_ok(format('select api.fees_decide_request(%s, ''reject'', ''rate already lower'')', (select id from pricing.seller_rate_request where product_id = public.t0131_u('c3') and status = 'pending')), 'and can be rejected');
reset role;
select is((select params ->> 'decision' from notify.seller_notification where kind = 'commission_request_decided' and params ->> 'decision' = 'rejected'), 'rejected', 'the rejection reaches the shop');
delete from pricing.commission_rate where scope = 'product' and scope_id = public.t0131_u('c3')::text;
delete from platform.config_value where key like 'commission.%';

-- ===== E. bulk =====
-- state: d1 pays 500; c1 has its own product row at 300. Live products: c1 c2 c3 c6 (d1 tree), c4 (d3), c7 (shop e2, d3).
set local role authenticated;
select public.t0131_as('a5');
select throws_ok($$select api.fees_bulk_preview('category', public.t0131_u('d1'), 250, null)$$, 'P0001', 'forbidden', 'ops_admin: no bulk preview');
select public.t0131_as('a3');
select throws_ok($$select api.fees_bulk_preview('colour', public.t0131_u('d1'), 250, null)$$, 'P0001', 'invalid_input', 'an unknown kind is refused');
select throws_ok($$select api.fees_bulk_preview('category', public.t0131_u('f9'), 250, null)$$, 'P0001', 'not_found', 'an unknown target is not found');
select throws_ok($$select api.fees_bulk_preview('category', public.t0131_u('d1'), 6000, null)$$, 'P0001', 'invalid_input', 'a rate above 5000 is refused');
insert into res select 'pv', api.fees_bulk_preview('category', public.t0131_u('d1'), 250, null);
select is((select (r ->> 'total')::int from res where tag = 'pv'), 4, 'the category and its sub-category: 4 live products (the draft is not covered)');
select is((select (r ->> 'ok')::int from res where tag = 'pv'), 4, 'all 4 would change');
select is((select (r ->> 'falling')::int from res where tag = 'pv'), 4, 'all 4 fall');
select is((select (r ->> 'increase')::boolean from res where tag = 'pv'), false, 'not an increase');
select is((select array(select jsonb_object_keys(r) order by 1) from res where tag = 'pv'),
          array['blocked', 'cap', 'falling', 'increase', 'notice_blocked', 'notice_days', 'ok', 'outside_guardrail', 'rising', 'sample', 'total', 'unchanged', 'unknown'], 'a fixed key set');
select is((select array(select jsonb_object_keys(x) order by 1) from res, jsonb_array_elements(r -> 'sample') x where tag = 'pv' limit 1),
          array['current_bps', 'price_paise', 'product_id', 'proposed_bps', 'take_home_after_paise', 'take_home_before_paise', 'title'], 'sample rows carry before and after take-home');
select is((select (x ->> 'take_home_after_paise')::bigint - (x ->> 'take_home_before_paise')::bigint from res, jsonb_array_elements(r -> 'sample') x
            where tag = 'pv' and x ->> 'product_id' = public.t0131_u('c2')::text), 2500::bigint, 'c2: 1,000.00 from 5% to 2.5% leaves 25.00 more');
select is((select (x ->> 'current_bps')::int from res, jsonb_array_elements(r -> 'sample') x where tag = 'pv' and x ->> 'product_id' = public.t0131_u('c1')::text), 300, 'c1 shows its own rate as the current one');
select is((select (api.fees_bulk_preview('seller', public.t0131_u('e2'), 250, null) ->> 'total')::int), 1, 'a seller selects its own live products');
select is((select (api.fees_bulk_preview('brand', public.t0131_u('f1'), 250, null) ->> 'total')::int), 2, 'a brand selects its products across categories');
select is((select (api.fees_bulk_preview('category', public.t0131_u('d1'), 300, null) ->> 'unchanged')::int), 1, 'a product already at the rate is counted as unchanged (c1)');
select is((select count(*)::int from pricing.commission_batch), 0, 'a preview writes nothing');
-- increases need notice
select is((select (api.fees_bulk_preview('category', public.t0131_u('d1'), 900, null) ->> 'notice_blocked')::int), 4, 'with no notice-days row every rising product is blocked in the preview');
select throws_ok($$select api.fees_bulk_propose('category', public.t0131_u('d1'), 900, null, 'a bulk rise')$$, 'P0001', 'notice_period_not_set', 'and the real run refuses');
reset role;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('commission.notice_days', 'global', '3', 'int', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'notice');
set local role authenticated;
select public.t0131_as('a3');
select throws_ok($$select api.fees_bulk_propose('category', public.t0131_u('d1'), 900, now() + interval '1 day', 'too soon')$$, 'P0001', 'notice_too_short', 'a start inside the notice period is refused');
insert into res select 'inc', api.fees_bulk_propose('category', public.t0131_u('d1'), 900, now() + interval '5 days', 'a scheduled bulk rise');
select is((select (r ->> 'increase')::boolean from res where tag = 'inc'), true, 'a rise with enough notice is accepted and marked');
select lives_ok(format('select api.fees_bulk_withdraw(%L)', (select r ->> 'batch_id' from res where tag = 'inc')), 'withdrawn');
reset role;
delete from platform.config_value where key like 'commission.%';
set local role authenticated;
-- guardrail and cap
reset role;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('commission.min_bps', 'category:' || public.t0131_u('d1')::text, '200', 'bps', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'floor'),
  ('commission.bulk_max_rows', 'global', '3', 'int', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'cap');
set local role authenticated;
select public.t0131_as('a3');
select throws_ok($$select api.fees_bulk_preview('category', public.t0131_u('d1'), 250, null)$$, 'P0001', 'bulk_too_large', 'over the cap the run is refused, never cut short');
select throws_ok($$select api.fees_bulk_propose('category', public.t0131_u('d1'), 250, null, 'over the cap')$$, 'P0001', 'bulk_too_large', 'for the real run too');
select is((select (api.fees_bulk_preview('brand', public.t0131_u('f1'), 100, null) ->> 'outside_guardrail')::int), 1, 'the preview counts products outside the guardrail (c3 is in d1)');
select throws_ok($$select api.fees_bulk_propose('brand', public.t0131_u('f1'), 100, null, 'under the floor')$$, 'P0001', 'rate_outside_guardrail', 'the real run refuses it');
select is((select count(*)::int from pricing.commission_batch), 1, 'and a refused run leaves no batch behind (only the withdrawn one)');
select is((select count(*)::int from pricing.commission_rate_proposal where status = 'pending'), 0, 'nor a pending proposal');
reset role;
delete from platform.config_value where key like 'commission.%';
-- the real batch
set local role authenticated;
select public.t0131_as('a3');
insert into res select 'b1', api.fees_bulk_propose('category', public.t0131_u('d1'), 250, null, 'seasonal reduction for the home category');
select is((select r ->> 'status' from res where tag = 'b1'), 'pending', 'a batch is created pending');
select is((select (r ->> 'members')::int from res where tag = 'b1'), 4, 'with 4 members');
select is((select array(select jsonb_object_keys(r) order by 1) from res where tag = 'b1'), array['batch_id', 'blocked', 'increase', 'members', 'status', 'unchanged'], 'a fixed key set');
select throws_ok($$select api.fees_bulk_propose('category', public.t0131_u('d1'), 260, null, 'a second batch over the same products')$$, 'P0001', 'nothing_to_change', 'products with an open proposal are skipped, so a second batch has nothing to do');
select is(jsonb_array_length(api.fees_proposals('pending', 50) -> 'items'), 0, 'batch members are not in the single-proposal list');
select is(jsonb_array_length(api.fees_batches('pending', 10) -> 'items'), 1, 'they are in the batch list');
select is((select array(select jsonb_object_keys(x) order by 1) from jsonb_array_elements(api.fees_batches('pending', 10) -> 'items') x limit 1),
          array['created_at', 'decided_at', 'decision_reason', 'id', 'increase', 'kind', 'members', 'mine', 'proposed_bps', 'reason', 'skipped', 'status', 'target_id', 'target_label', 'valid_from'], 'a fixed key set');
select is(jsonb_array_length(api.fees_batch_items((select (r ->> 'batch_id')::uuid from res where tag = 'b1')) -> 'items'), 4, 'the approver can read every product of the batch');
select throws_ok(format('select api.fees_withdraw(%s)', (select id from pricing.commission_rate_proposal where batch_id is not null limit 1)), 'P0001', 'in_batch', 'a member cannot be withdrawn on its own');
select public.t0131_as('a4');
select throws_ok(format('select api.fees_decide(%s, ''approve'', null)', (select id from pricing.commission_rate_proposal where batch_id is not null limit 1)), 'P0001', 'in_batch', 'nor decided on its own');
select public.t0131_as('a3');
select throws_ok(format('select api.fees_bulk_decide(%L, ''approve'', null)', (select r ->> 'batch_id' from res where tag = 'b1')), 'P0001', 'forbidden', 'finance_maker cannot decide a batch');
select public.t0131_as('a4');
select throws_ok(format('select api.fees_bulk_decide(%L, ''reject'', null)', (select r ->> 'batch_id' from res where tag = 'b1')), 'P0001', 'reason_required', 'a batch rejection needs a reason');
select throws_ok($$select api.fees_bulk_decide(gen_random_uuid(), 'approve', null)$$, 'P0001', 'not_found', 'an unknown batch is not found');
-- a creator holding both keys cannot decide their own batch
select public.t0131_as('a1');
insert into res select 'b2', api.fees_bulk_propose('seller', public.t0131_u('e2'), 60, null, 'one shop, proposed by a super admin');
select throws_ok(format('select api.fees_bulk_decide(%L, ''approve'', null)', (select r ->> 'batch_id' from res where tag = 'b2')), 'P0001', 'maker_checker', 'maker is not checker for a batch');
select is((api.fees_bulk_withdraw((select (r ->> 'batch_id')::uuid from res where tag = 'b2'))) ->> 'status', 'withdrawn', 'the creator withdraws it');
select public.t0131_as('a3');
select public.t0131_as('a4');
select throws_ok(format('select api.fees_bulk_withdraw(%L)', (select r ->> 'batch_id' from res where tag = 'b1')), 'P0001', 'forbidden', 'a checker without fees.edit cannot withdraw');
-- approve
insert into res select 'ap', api.fees_bulk_decide((select (r ->> 'batch_id')::uuid from res where tag = 'b1'), 'approve', 'agreed');
select is((select r ->> 'status' from res where tag = 'ap'), 'approved', 'the batch is approved in one decision');
select is((select (r ->> 'members')::int from res where tag = 'ap'), 4, 'all 4 members');
select is(public.t0131_rate(public.t0131_u('c1'), public.t0131_u('d2')), 250, 'c1 pays 2.5% (its own row was closed and replaced)');
select is(public.t0131_rate(public.t0131_u('c2'), public.t0131_u('d2')), 250, 'c2 pays 2.5%');
select is(public.t0131_rate(public.t0131_u('c6'), public.t0131_u('d1')), 250, 'c6 pays 2.5%');
select is(public.t0131_rate(public.t0131_u('c4'), public.t0131_u('d3')), 100, 'a product outside the batch is untouched (platform default)');
select throws_ok(format('select api.fees_bulk_decide(%L, ''approve'', null)', (select r ->> 'batch_id' from res where tag = 'b1')), 'P0001', 'invalid_state', 'a batch is decided once');
reset role;
select is((select count(*)::int from pricing.commission_rate where scope = 'product' and scope_id like 'c0131000%' and valid @> clock_timestamp() and rate_bps = 250), 4, 'four open product rows at 250');
select is((select count(*)::int from pricing.commission_rate where scope = 'product' and scope_id = public.t0131_u('c1')::text), 2, 'c1 has its old row (closed) and the new one: nothing was edited, only closed');
select is((select count(*)::int from pricing.commission_rate_proposal where batch_id is not null and status = 'approved' and rate_id is not null), 4, 'every proposal points at its rate row');
select is((select count(*)::int from notify.seller_notification where kind = 'commission_change' and dedupe_key like 'commission_change:batch:%'), 1, 'one notification per seller for the whole batch (only shop e1 is in it)');
select is((select (params ->> 'listings')::int from notify.seller_notification where kind = 'commission_change' and dedupe_key like 'commission_change:batch:%'), 4, 'saying how many listings');
select is((select count(*)::int from audit.audit_log where action in ('pricing.commission.bulk_propose', 'pricing.commission.bulk_approve', 'pricing.commission.bulk_withdraw')), 6, '3 proposals, 1 approval and 2 withdrawals wrote one audit row each (not one per product)');
-- a rejected batch
set local role authenticated;
select public.t0131_as('a3');
insert into res select 'b3', api.fees_bulk_propose('seller', public.t0131_u('e2'), 40, null, 'one shop reduction');
select public.t0131_as('a4');
select is((api.fees_bulk_decide((select (r ->> 'batch_id')::uuid from res where tag = 'b3'), 'reject', 'not now')) ->> 'status', 'rejected', 'a whole batch can be rejected');
reset role;
select is((select count(*)::int from pricing.commission_rate_proposal where status = 'rejected' and batch_id is not null), 1, 'its proposals are rejected with it');
select is(public.t0131_rate(public.t0131_u('c3'), public.t0131_u('d2')), 250, 'and no rate moved');

-- ===== F. single approvals notify the sellers a category or platform rate can touch =====
set local role authenticated;
select public.t0131_as('a3');
insert into res select 's1', api.fees_propose('category', null, public.t0131_u('d3'), null, null, 50, null, 'other category cut');
select public.t0131_as('a4');
select lives_ok(format('select api.fees_decide(%s, ''approve'', null)', (select (r ->> 'id')::bigint from res where tag = 's1')), 'a single category change is approved');
reset role;
select is((select count(*)::int from notify.seller_notification where kind = 'commission_change' and dedupe_key like 'commission_change:%' and dedupe_key not like '%batch%'), 2, 'both shops with a live listing in the category are told (c4 of e1, c7 of e2)');
select is((select string_agg(distinct (params ->> 'listings'), ',') from notify.seller_notification where kind = 'commission_change' and dedupe_key not like '%batch%'), '1', 'one listing each');
select is((select count(*)::int from notify.seller_notification where kind = 'commission_change' and seller_id not in (public.t0131_u('e1'), public.t0131_u('e2'))), 0, 'nobody else is told');
select is((select count(*)::int from pg_constraint where conrelid = 'notify.seller_notification'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%commission_request_decided%'), 1, 'the kinds list carries both new kinds');

-- ===== G. review fixes =====
-- rows approved earlier in this one transaction start at clock_timestamp(), after now(); a committed approval would be in the past, so back-date them
reset role;
update pricing.commission_rate set valid = tstzrange(now() - interval '3 hours', now() - interval '2 hours') where scope = 'product' and scope_id = public.t0131_u('c1')::text and rate_bps = 300;
update pricing.commission_rate set valid = tstzrange(now() - interval '2 hours', null) where scope = 'product' and scope_id like 'c0131000%' and rate_bps = 250;
update pricing.commission_rate set valid = tstzrange(now() - interval '2 hours', null) where scope = 'category' and scope_id = public.t0131_u('d3')::text and rate_bps = 50;
-- G1. a seller reason of 500 characters can still be approved (the rate row's own reason is capped at 500)
set local role authenticated;
select public.t0131_as('b0');
insert into res select 'long', api.seller_request_rate_change(public.t0131_u('c6'), 200, repeat('x', 500));
select public.t0131_as('a4');
select is((api.fees_decide_request((select (r ->> 'id')::bigint from res where tag = 'long'), 'approve', null)) ->> 'status', 'approved', 'a 500-character seller reason does not break the approval');
reset role;
select is((select char_length(reason) from pricing.commission_rate where scope = 'product' and scope_id = public.t0131_u('c6')::text and rate_bps = 200), 500, 'the rate row keeps its reason, cut to 500');
-- G2. a product already paying the rate by inheritance is "unchanged" in a bulk run, so no product row is pinned
set local role authenticated;
select public.t0131_as('a3');
select is((api.fees_bulk_preview('seller', public.t0131_u('e2'), 50, null) ->> 'unchanged')::int, 1, 'c7 already pays 0.5% through its category: unchanged');
select is((api.fees_bulk_preview('seller', public.t0131_u('e2'), 50, null) ->> 'ok')::int, 0, 'so nothing would be written');
select throws_ok($$select api.fees_bulk_propose('seller', public.t0131_u('e2'), 50, null, 'a change that changes nothing')$$, 'P0001', 'nothing_to_change', 'and the run says so');
-- G3. null and unknown arguments are validated up front
select throws_ok($$select api.fees_bulk_propose(null, public.t0131_u('e2'), 40, null, 'no kind')$$, 'P0001', 'invalid_input', 'a null kind is invalid_input');
select throws_ok($$select api.fees_bulk_propose('seller', null, 40, null, 'no target')$$, 'P0001', 'invalid_input', 'a null target is invalid_input');
select throws_ok($$select api.fees_bulk_propose('colour', public.t0131_u('e2'), 40, null, 'bad kind')$$, 'P0001', 'invalid_input', 'an unknown kind is invalid_input');
select is((api.fees_batch_items((select (r ->> 'batch_id')::uuid from res where tag = 'b1')) ->> 'total')::int, 4, 'batch items say how many products the batch holds');
-- G4. guardrails also look BELOW a category or platform rate (the products that inherit it)
reset role;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('commission.min_bps', 'category:' || public.t0131_u('d2')::text, '600', 'bps', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'child floor');
set local role authenticated;
select public.t0131_as('a3');
select throws_ok($$select api.fees_preview_change('category', null, public.t0131_u('d1'), null, null, 300, null)$$, 'P0001', 'rate_outside_guardrail', 'a parent rate under a child''s floor is refused');
select throws_ok($$select api.fees_propose('platform', null, null, null, null, 300, null, 'platform under a category floor')$$, 'P0001', 'rate_outside_guardrail', 'a platform rate under any category floor is refused');
do $$ declare d text; begin
  begin perform api.fees_propose('platform', null, null, null, null, 300, null, 'detail for staff');
  exception when others then get stacked diagnostics d = pg_exception_detail; end;
  insert into res values ('dstaff', to_jsonb(coalesce(d, 'none')));
end $$;
select is((select r #>> '{}' from res where tag = 'dstaff'), 'min 600 max -', 'staff are told the limit');
select public.t0131_as('b0');
do $$ declare d text; begin
  begin perform api.seller_request_rate_change(public.t0131_u('c1'), 100, 'ask below the child floor');
  exception when others then get stacked diagnostics d = pg_exception_detail; end;
  insert into res values ('dseller', to_jsonb(coalesce(d, 'none')));
end $$;
select is((select r #>> '{}' from res where tag = 'dseller'), '', 'a shop is never told the limit');
reset role;
delete from platform.config_value where key like 'commission.%';
-- G5. a limit row that cannot be read stops the change (fail closed)
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('commission.max_bps', 'global', '"abc"', 'text', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'garbage');
set local role authenticated;
select public.t0131_as('a3');
select throws_ok($$select api.fees_preview_change('category', null, public.t0131_u('d3'), null, null, 40, null)$$, 'P0001', 'guardrail_misconfigured', 'a malformed limit stops every change');
reset role;
delete from platform.config_value where key like 'commission.%';
-- G6. the hourly cap on requests (technical default 10; 1 here)
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('commission.request_rate_per_hour', 'global', '1', 'int', tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'cap');
set local role authenticated;
select public.t0131_as('b0');
select throws_ok($$select api.seller_request_rate_change(public.t0131_u('c2'), 100, 'one too many this hour')$$, 'P0001', 'too_many_requests', 'create and withdraw in a loop is limited per hour');
reset role;
delete from platform.config_value where key like 'commission.%';
-- G7. a product under price bands: asking for the cheapest SKU's own rate still lowers the dearer SKU, and must not break the insert
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values (public.t0131_u('2a'), public.t0131_u('c4'), 'S-c4-big', 'ready', 1000000);
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
values (public.t0131_u('2a'), 200000, 200000, tstzrange(now() - interval '1 day', null), public.t0131_u('b0'));
insert into pricing.commission_rate (scope, scope_id, category_id, band_min_paise, band_max_paise, rate_bps, valid, created_by, approved_by, reason) values
  ('category_band', public.t0131_u('d3')::text || ':0-150000', public.t0131_u('d3'), 0, 150000, 500, tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'low band'),
  ('category_band', public.t0131_u('d3')::text || ':150001-', public.t0131_u('d3'), 150001, null, 800, tstzrange(now() - interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'high band');
set local role authenticated;
select public.t0131_as('b0');
select lives_ok($$select api.seller_request_rate_change(public.t0131_u('c4'), 500, 'the dearer variant pays too much')$$, 'a request that only lowers the dearer SKU is accepted (no raw check violation)');
-- G8. a member that stopped passing names its product
reset role;
set local role authenticated;
select public.t0131_as('a3');
insert into res select 'b4', api.fees_bulk_propose('seller', public.t0131_u('e1'), 30, null, 'one shop, bps 30');
reset role;
update pricing.commission_rate set valid = tstzrange(lower(valid), now() + interval '1 day') where scope = 'product' and scope_id = public.t0131_u('c2')::text and upper_inf(valid);
insert into pricing.commission_rate (scope, scope_id, rate_bps, valid, created_by, approved_by, reason)
values ('product', public.t0131_u('c2')::text, 20, tstzrange(now() + interval '1 day', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'scheduled after the batch was made');
set local role authenticated;
select public.t0131_as('a4');
do $$ declare d text; m text; begin
  begin perform api.fees_bulk_decide((select (r ->> 'batch_id')::uuid from res where tag = 'b4'), 'approve', null);
  exception when others then get stacked diagnostics d = pg_exception_detail; m = sqlerrm; end;
  insert into res values ('bfail', jsonb_build_object('m', m, 'd', coalesce(d, 'none')));
end $$;
select is((select r ->> 'm' from res where tag = 'bfail'), 'overlaps_existing', 'the batch fails with the same code');
select ok((select r ->> 'd' from res where tag = 'bfail') like 'product c0131000%', 'and names the product that stopped it');
select is((select count(*)::int from pricing.commission_rate_proposal where batch_id = (select (r ->> 'batch_id')::uuid from res where tag = 'b4') and status = 'pending'), 4, 'nothing was half applied');


select * from finish();
rollback;
