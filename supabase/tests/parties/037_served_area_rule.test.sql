-- pgTAP: the served-area rule (0289, DBSCHEMA C-289). parties.outside_service_area, parties.delivery_offer and search.delivery_states must agree.
-- The 'served' list is emptied first (rolled back), because hosted dev may already hold real pincodes.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- privileges ----------
select has_function('parties', 'outside_service_area', array['text']::name[], 'helper exists');
select is(has_function_privilege(r, 'parties.outside_service_area(text)', 'EXECUTE'), false, r || ' may not call the helper')
  from unnest(array['anon', 'authenticated', 'service_role']) r;

-- ---------- fixtures: one approved shop with SELF and no zone rows (serves every pincode), one PICKUP-only shop ----------
delete from platform.pincode_list where kind = 'served';
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('5ea60000-0000-7000-8000-000000000001', '0aa60000-0000-7000-8000-000000000001', 'Area Shop 1', 'area-shop-1', 'B', '08', 'approved', now(), '0aa60000-0000-7000-8000-0000000000ff'),
       ('5ea60000-0000-7000-8000-000000000002', '0aa60000-0000-7000-8000-000000000002', 'Area Shop 2', 'area-shop-2', 'B', '08', 'approved', now(), '0aa60000-0000-7000-8000-0000000000ff');
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('5ea60000-0000-7000-8000-000000000001', '{SELF}'),
  ('5ea60000-0000-7000-8000-000000000002', '{PICKUP}');

-- ---------- empty list: no rule ----------
select is(parties.outside_service_area('560001'), false, 'empty list: nothing is outside');
select is(parties.outside_service_area(null), false, 'null pincode: not outside');
select is(parties.delivery_offer('5ea60000-0000-7000-8000-000000000001', '560001') -> 'offered', '["SELF"]'::jsonb, 'empty list: SELF offered anywhere');
select is((select state from search.delivery_states(array['5ea60000-0000-7000-8000-000000000001']::uuid[], '560001')), 'area_unlisted', 'empty list: search label unchanged');

-- ---------- a list with Kota pincodes ----------
insert into platform.pincode_list (kind, pincode, created_by) values
  ('served', '324001', '0aa60000-0000-7000-8000-0000000000ff'),
  ('served', '324005', '0aa60000-0000-7000-8000-0000000000ff'),
  ('cod',    '560001', '0aa60000-0000-7000-8000-0000000000ff');   -- the cod list is NOT read
select is(parties.outside_service_area('324001'), false, 'listed pincode is inside');
select is(parties.outside_service_area('560001'), true, 'unlisted pincode is outside (a cod entry does not count)');
select is(parties.outside_service_area(null), false, 'null is still not outside');

select is(parties.delivery_offer('5ea60000-0000-7000-8000-000000000001', '324001') -> 'offered', '["SELF"]'::jsonb, 'inside: SELF offered');
select is(parties.delivery_offer('5ea60000-0000-7000-8000-000000000002', '324005') -> 'offered', '["PICKUP"]'::jsonb, 'inside: PICKUP offered');
select is(parties.delivery_offer('5ea60000-0000-7000-8000-000000000001', '560001') -> 'offered', '[]'::jsonb, 'outside: SELF not offered');
select is(parties.delivery_offer('5ea60000-0000-7000-8000-000000000002', '560001') -> 'offered', '[]'::jsonb, 'outside: PICKUP not offered');
select is(parties.delivery_offer('5ea60000-0000-7000-8000-000000000001', '560001') ->> 'reason', 'outside_area', 'outside: reason');
select is(parties.delivery_offer('5ea60000-0000-7000-8000-000000000001', '560001') ->> 'recommended', null, 'outside: nothing recommended');

-- ---------- search agrees with the offer ----------
select is((select state from search.delivery_states(array['5ea60000-0000-7000-8000-000000000001']::uuid[], '324001')), 'area_unlisted', 'search inside: SELF with no zones');
select is((select state from search.delivery_states(array['5ea60000-0000-7000-8000-000000000002']::uuid[], '324001')), 'pickup_only', 'search inside: pickup only');
select is((select state from search.delivery_states(array['5ea60000-0000-7000-8000-000000000001', '5ea60000-0000-7000-8000-000000000002']::uuid[], '560001') where state <> 'not_available'), null, 'search outside: every shop not_available');
select is((select count(*)::int from search.delivery_states(array['5ea60000-0000-7000-8000-000000000001', '5ea60000-0000-7000-8000-000000000002']::uuid[], '560001') where state = 'not_available'), 2, 'search outside: both shops are rows with not_available');

-- ---------- removing the last pincode switches the rule off ----------
delete from platform.pincode_list where kind = 'served';
select is(parties.outside_service_area('560001'), false, 'list emptied again: no rule');

select * from finish();
rollback;
