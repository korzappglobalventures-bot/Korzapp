-- pgTAP: admin trust cases (migration 0206, DBSCHEMA C-206): api.trust_find_customer, trust_open_case, trust_act, trust_cases_list, trust_case_detail, and the two
-- enforced effects (COD freeze on oms.order, reviews suspension on reviews.review). Ids are hex uuids prefixed b2060000. Customers c1, c2 (01, 02); staff a1 super_admin,
-- a2 ops_admin, a3 support_agent (no fraud.review). All rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api', 'trust_act', array['uuid', 'text', 'text', 'integer'], 'trust_act exists');
select is(has_function_privilege(r.n, f.s, 'EXECUTE'), r.e, r.n || ' on ' || f.s)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(n, e),
       (values ('api.trust_act(uuid,text,text,integer)'), ('api.trust_open_case(uuid,text,text,text)'), ('api.trust_find_customer(text)'),
               ('api.trust_cases_list(text,text,integer,jsonb)'), ('api.trust_case_detail(uuid)')) f(s);
select is(has_function_privilege('authenticated', 'parties.trust_cod_frozen(uuid)', 'EXECUTE'), false, 'the helpers have no client grant');
select is(has_table_privilege('authenticated', 'parties.trust_case', 'SELECT'), false, 'no client reads the table');
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'fraud.review'),
          array['ops_admin', 'super_admin']::text[], 'fraud.review is held by ops_admin and super_admin only');

insert into auth.users (id, email)
select ('b2060000-0000-7000-8000-0000000000' || u)::uuid, 'pgt-0206-' || u || '@korza.internal' from unnest(array['01', '02', 'a1', 'a2', 'a3']) u;
insert into identity.user_profile (user_id, display_name, phone_e164) values
  ('b2060000-0000-7000-8000-000000000001', 'Zz0206 One', '+919920600001'), ('b2060000-0000-7000-8000-000000000002', 'Zz0206 Two', '+919920600002')
on conflict (user_id) do update set display_name = excluded.display_name, phone_e164 = excluded.phone_e164;
insert into parties.customer_profile (user_id) values ('b2060000-0000-7000-8000-000000000001'), ('b2060000-0000-7000-8000-000000000002');
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), ('b2060000-0000-7000-8000-0000000000' || u.k)::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('a1', 'super_admin'), ('a2', 'ops_admin'), ('a3', 'support_agent')) u(k, code) join identity.role r on r.code = u.code;
-- an order with one item (for the review checks) and a COD shipment that failed (for the facts)
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('b2060000-0000-7000-8000-000000000011', 'b2060000-0000-7000-8000-000000000002', 'Zz0206 Seller', 'zz0206-s', 'B', '29', 'approved', now(), '00000000-0000-7000-8000-0000000000ff');
insert into catalog.category (id, slug, name, path) values ('b2060000-0000-7000-8000-000000000021', 'zz0206-cat', 'Zz0206', 'zz0206-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values ('b2060000-0000-7000-8000-0000000000d1', 'b2060000-0000-7000-8000-000000000011', 'b2060000-0000-7000-8000-000000000021', 'Zz0206 lamp', '6913', 'published');
insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
values ('b2060000-0000-7000-8000-000000000031', 'ZZ0206-O1', 'b2060000-0000-7000-8000-000000000001', 'confirmed', 'cod', '07', '{}', 10000, 10000, '{}', 'zz0206:o1', now() + interval '15 minutes');
insert into oms.order_item (id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, seller_legal_name, seller_tax_id, tax_segment, hsn, gst_rate_bps,
                            place_of_supply_state, mrp_paise, unit_price_paise, taxable_value_paise, line_total_paise, commission_rate_bps, commission_rate_id,
                            fee_config_version, stock_type, return_policy, delivery_mode)
values ('b2060000-0000-7000-8000-000000000101', 'b2060000-0000-7000-8000-000000000031', 1, 'b2060000-0000-7000-8000-000000000011', 'b2060000-0000-7000-8000-0000000000d1',
        gen_random_uuid(), 1, '{}', 'x', 'y', 'A', '6911', 0, '07', 0, 0, 0, 0, 0, 7, 'v1', 'ready', '{}', 'SELF');
insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, cod_amount_paise)
values ('b2060000-0000-7000-8000-000000000041', 'b2060000-0000-7000-8000-000000000031', 'b2060000-0000-7000-8000-000000000011', 'SELF', 'delivery_failed', 'cod', 10000);
insert into reviews.review (id, order_item_id, product_id, seller_id, customer_id, rating, title, body, status)
values ('b2060000-0000-7000-8000-000000000201', 'b2060000-0000-7000-8000-000000000101', 'b2060000-0000-7000-8000-0000000000d1', 'b2060000-0000-7000-8000-000000000011',
        'b2060000-0000-7000-8000-000000000001', 4, 'Good', 'A good lamp', 'published');

create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
set local role authenticated;

-- who may not
select set_config('request.jwt.claims', '{"sub":"b2060000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.trust_cases_list()$$, 'P0001', 'forbidden', 'support has no fraud.review');
select set_config('request.jwt.claims', '{"sub":"b2060000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.trust_cases_list()$$, 'P0001', 'forbidden', 'without 2FA refused');
select set_config('request.jwt.claims', '{"sub":"b2060000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);

-- find
select is(api.trust_find_customer('9920600001') ->> 'name', 'Zz0206 One', 'found by a ten-digit number');
select is(api.trust_find_customer('+91 99206 00002') ->> 'phone', '••••••••02', 'and by +91, masked in the answer');
select is(api.trust_find_customer('9920699999') ->> 'found', 'false', 'an unknown number is an answer, not an error');
select throws_ok($$select api.trust_find_customer('123')$$, 'P0001', 'invalid_input', 'not a mobile number');

-- open
select throws_ok($$select api.trust_open_case('b2060000-0000-7000-8000-000000000001', 'cod_abuse', 'high', 'x')$$, 'P0001', 'note_required', 'a note is required');
select throws_ok($$select api.trust_open_case('b2060000-0000-7000-8000-000000000001', 'bogus', 'high', 'Refused three orders')$$, 'P0001', 'invalid_input', 'a known type');
select throws_ok($$select api.trust_open_case('b2060000-0000-7000-8000-0000000000a3', 'cod_abuse', 'high', 'Refused three orders')$$, 'P0001', 'not_found', 'only a customer');
insert into res select 'c1', api.trust_open_case('b2060000-0000-7000-8000-000000000001', 'cod_abuse', 'high', 'Refused three COD orders');
select is((select r ->> 'status' from res where tag = 'c1'), 'open', 'case opened');
select matches((select r ->> 'case_no' from res where tag = 'c1'), '^TC-[0-9]{4}-[0-9]{4}$', 'with a case number');
select throws_ok($$select api.trust_open_case('b2060000-0000-7000-8000-000000000001', 'cod_abuse', 'low', 'Same again')$$, 'P0001', 'case_exists', 'one live case per customer and type');
select is((select r ->> 'status' from res where tag = 'c1'), 'open', 'still open');

-- enforcement before any freeze: a COD order is fine
reset role;
select lives_ok($$insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
  values ('b2060000-0000-7000-8000-000000000032', 'ZZ0206-O2', 'b2060000-0000-7000-8000-000000000001', 'confirmed', 'cod', '07', '{}', 100, 100, '{}', 'zz0206:o2', now() + interval '15 minutes')$$, 'before a freeze COD works');
set local role authenticated;

-- act
select throws_ok(format($q$select api.trust_act(%L, 'freeze_cod', 'Pattern matches', 9)$q$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'stale_version', 'a stale version');
select throws_ok(format($q$select api.trust_act(%L, 'freeze_cod', 'x', 1)$q$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'note_required', 'a note for every action');
select throws_ok(format($q$select api.trust_act(%L, 'lift_cod', 'Nothing to lift', 1)$q$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'invalid_state', 'nothing to lift');
insert into res select 'c1f', api.trust_act((select (r ->> 'id')::uuid from res where tag = 'c1'), 'freeze_cod', 'Pattern matches abuse', 1);
select is((select r ->> 'cod_frozen' from res where tag = 'c1f'), 'true', 'COD frozen');
select is((select r ->> 'status' from res where tag = 'c1f'), 'flagged', 'and the case is flagged');
reset role;
select throws_ok($$insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
  values ('b2060000-0000-7000-8000-000000000033', 'ZZ0206-O3', 'b2060000-0000-7000-8000-000000000001', 'confirmed', 'cod', '07', '{}', 100, 100, '{}', 'zz0206:o3', now() + interval '15 minutes')$$,
  'P0001', 'cod_frozen', 'a COD order of a frozen customer is refused by the database');
set local role authenticated;
reset role;
select lives_ok($$insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
  values ('b2060000-0000-7000-8000-000000000034', 'ZZ0206-O4', 'b2060000-0000-7000-8000-000000000001', 'confirmed', 'prepaid', '07', '{}', 100, 100, '{}', 'zz0206:o4', now() + interval '15 minutes')$$,
  'a prepaid order still works');
set local role authenticated;
reset role;
select lives_ok($$insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
  values ('b2060000-0000-7000-8000-000000000035', 'ZZ0206-O5', 'b2060000-0000-7000-8000-000000000002', 'confirmed', 'cod', '07', '{}', 100, 100, '{}', 'zz0206:o5', now() + interval '15 minutes')$$,
  'another customer is not affected');
set local role authenticated;
select throws_ok(format($q$select api.trust_act(%L, 'freeze_cod', 'Again', 2)$q$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'invalid_state', 'no second freeze');

insert into res select 'c1s', api.trust_act((select (r ->> 'id')::uuid from res where tag = 'c1'), 'suspend_reviews', 'Review pattern looks bought', 2);
reset role;
select throws_ok($$update reviews.review set rating = 1 where id = 'b2060000-0000-7000-8000-000000000201'$$, 'P0001', 'reviews_suspended', 'a suspended customer cannot change a rating');
set local role authenticated;
reset role;
select throws_ok($$update reviews.review set body = 'Changed words' where id = 'b2060000-0000-7000-8000-000000000201'$$, 'P0001', 'reviews_suspended', 'nor the words');
set local role authenticated;
reset role;
select lives_ok($$update reviews.review set status = 'removed' where id = 'b2060000-0000-7000-8000-000000000201'$$, 'moderation still works');
set local role authenticated;
reset role;
select lives_ok($$update reviews.review set title = null, body = null where id = 'b2060000-0000-7000-8000-000000000201'$$, 'and blanking the words (erasure) works');
set local role authenticated;

insert into res select 'c1l', api.trust_act((select (r ->> 'id')::uuid from res where tag = 'c1'), 'lift_cod', 'Customer explained', 3);
select is((select r ->> 'cod_frozen' from res where tag = 'c1l'), 'false', 'COD lifted');
reset role;
select lives_ok($$insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
  values ('b2060000-0000-7000-8000-000000000036', 'ZZ0206-O6', 'b2060000-0000-7000-8000-000000000001', 'confirmed', 'cod', '07', '{}', 100, 100, '{}', 'zz0206:o6', now() + interval '15 minutes')$$, 'COD works again');
set local role authenticated;

-- detail and list
select is((api.trust_case_detail((select (r ->> 'id')::uuid from res where tag = 'c1')) -> 'facts' ->> 'failed_cod_deliveries')::int, 1, 'the page shows real counts: one failed COD delivery');
select is(jsonb_array_length(api.trust_case_detail((select (r ->> 'id')::uuid from res where tag = 'c1')) -> 'history'), 4, 'history: opened, frozen, suspended, lifted');
select is((api.trust_cases_list() -> 'counts' ->> 'flagged')::int, 1, 'counts by status');
select is(jsonb_array_length(api.trust_cases_list('dismissed') -> 'items'), 0, 'filter by status');

-- dismiss lifts what is left and is final
insert into res select 'c1d', api.trust_act((select (r ->> 'id')::uuid from res where tag = 'c1'), 'dismiss', 'Reviewed, no abuse', 4);
select is((select r ->> 'status' from res where tag = 'c1d'), 'dismissed', 'dismissed');
select is((select r ->> 'reviews_suspended' from res where tag = 'c1d'), 'false', 'and the review suspension went with it');
select throws_ok(format($q$select api.trust_act(%L, 'flag', 'Back again', 5)$q$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'invalid_state', 'a dismissed case is final');
select lives_ok($$select api.trust_open_case('b2060000-0000-7000-8000-000000000001', 'cod_abuse', 'low', 'A new problem later')$$, 'a new case can be opened after a dismissal');
reset role;

select is((select count(*)::int from audit.audit_log where action like 'parties.trust_case.%' and target_id in (select id::text from parties.trust_case where customer_id = 'b2060000-0000-7000-8000-000000000001')), 8,
          'every change and view is audited (two opens, 4 acts, dismiss, view)');
select is((select count(*)::int from audit.audit_log where action = 'trust.customer_lookup'), 3, 'each phone lookup is audited');
select lives_ok($$select parties.strip_trust_personal_data('b2060000-0000-7000-8000-000000000001')$$, 'the erasure step runs');
select is((select count(*)::int from parties.trust_case_event e join parties.trust_case c on c.id = e.case_id where c.customer_id = 'b2060000-0000-7000-8000-000000000001' and e.note <> '[removed]'), 0,
          'the staff notes about that customer are removed');

select * from finish();
rollback;
