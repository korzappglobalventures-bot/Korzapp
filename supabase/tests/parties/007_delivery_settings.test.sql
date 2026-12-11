-- pgTAP: seller delivery settings (migration 0061, DBSCHEMA C-60): api.get_delivery_settings, api.set_delivery_settings.
-- Users (hex uuids, rolled back): 01 owner of S1 (approved, has a warehouse), 02 owner of S2 (approved, NO warehouse), 03 owner of S3 (applied), 05 customer.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by) values
  ('5e600000-0000-7000-8000-000000000001', '0a600000-0000-7000-8000-000000000001', 'Del One', 'pgt-del-one', 'B', '08', 'approved', now(), '0a600000-0000-7000-8000-0000000000ff'),
  ('5e600000-0000-7000-8000-000000000002', '0a600000-0000-7000-8000-000000000002', 'Del Two', 'pgt-del-two', 'B', '08', 'approved', now(), '0a600000-0000-7000-8000-0000000000ff');
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status) values
  ('5e600000-0000-7000-8000-000000000003', '0a600000-0000-7000-8000-000000000003', 'Del Three', 'pgt-del-three', 'B', '08', 'applied');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('f6000000-0000-7000-8000-0000000000f1', '5e600000-0000-7000-8000-000000000001', 'Main', '{"line1":"1 Road"}'::jsonb, '302001');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a600000-0000-7000-8000-000000000001', '5e600000-0000-7000-8000-000000000001'),
               ('0a600000-0000-7000-8000-000000000002', '5e600000-0000-7000-8000-000000000002'),
               ('0a600000-0000-7000-8000-000000000003', '5e600000-0000-7000-8000-000000000003')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';

select has_function('api', 'get_delivery_settings', array['uuid']::name[], 'get_delivery_settings exists');
select has_function('api', 'set_delivery_settings', array['uuid', 'integer', 'jsonb', 'text']::name[], 'set_delivery_settings exists');
select is(has_function_privilege(r, 'api.set_delivery_settings(uuid,integer,jsonb,text)', 'EXECUTE'), e, r || ' EXECUTE = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a600000-0000-7000-8000-000000000001","role":"authenticated"}', true);

-- defaults
select is(api.get_delivery_settings() ->> 'version', '0', 'no row yet: version 0');
select is(api.get_delivery_settings() ->> 'self_enabled', 'false', 'SELF off by default');
select is(api.get_delivery_settings() -> 'self_fee_cap_paise', 'null'::jsonb, 'no cap while the client has not decided');
select is(api.get_delivery_settings() ->> 'has_pickup_address', 'true', 'has a pickup address');
select is(api.get_delivery_settings() ->> 'can_edit', 'true', 'an approved seller can edit');

-- SELF
select throws_ok($$select api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 0, '{"self_enabled":true}', 'd-1')$$, 'P0001', 'fee_required', 'SELF needs a fee (0 is a valid fee)');
select is(api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 0, '{"self_enabled":true,"self_fee_paise":4000,"self_free_above_paise":50000}', 'd-2') ->> 'self_enabled', 'true', 'SELF on');
select is((api.get_delivery_settings() ->> 'version')::int, 1, 'version 1');
select is(api.get_delivery_settings() ->> 'self_fee_paise', '4000', 'fee saved');
select is(api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 0, '{"self_enabled":true,"self_fee_paise":4000,"self_free_above_paise":50000}', 'd-2') ->> 'replayed', 'true', 'same key replays');
select throws_ok($$select api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 0, '{"self_fee_paise":1}', 'd-3')$$, 'P0001', 'stale_version', 'stale version');
select throws_ok($$select api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 1, '{"mode":"X"}', 'd-4')$$, 'P0001', 'invalid_input', 'unknown key');
select throws_ok($$select api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 1, '{"self_fee_paise":-5}', 'd-5')$$, 'P0001', 'invalid_input', 'negative fee');
select throws_ok($$select api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 1, '{"self_enabled":"yes"}', 'd-6')$$, 'P0001', 'invalid_input', 'a flag must be a boolean');
select is(api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 1, '{"self_fee_paise":0}', 'd-7') ->> 'self_fee_paise', '0', 'a free-delivery fee of 0 is allowed');

-- PICKUP
select throws_ok($$select api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 2, '{"pickup_enabled":true}', 'd-8')$$, 'P0001', 'pickup_hours_required', 'PICKUP needs hours');
select throws_ok($$select api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 2, '{"pickup_hours":{"mon":{"open":"19:00","close":"10:00"}}}', 'd-9')$$, 'P0001', 'invalid_input', 'close must be after open');
select throws_ok($$select api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 2, '{"pickup_hours":{"mon":null}}', 'd-10')$$, 'P0001', 'invalid_input', 'at least one open day');
select throws_ok($$select api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 2, '{"pickup_hours":{"funday":{"open":"10:00","close":"11:00"}}}', 'd-11')$$, 'P0001', 'invalid_input', 'unknown weekday');
select throws_ok($$select api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 2, '{"pickup_hours":{"mon":{"open":"25:00","close":"26:00"}}}', 'd-12')$$, 'P0001', 'invalid_input', 'bad time');
select is(api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 2,
  '{"pickup_enabled":true,"pickup_hours":{"mon":{"open":"10:00","close":"19:00"},"tue":{"open":"10:00","close":"19:00"},"sun":null}}', 'd-13') ->> 'pickup_enabled', 'true', 'PICKUP on with hours');
select is(api.get_delivery_settings() -> 'pickup_hours' -> 'mon' ->> 'open', '10:00', 'hours saved');
select is(api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 3, '{"self_enabled":false}', 'd-14') ->> 'self_enabled', 'false', 'SELF off again');
select is(api.get_delivery_settings() ->> 'pickup_enabled', 'true', 'PICKUP unaffected');

-- platform-owned modes are left alone
reset role;
update parties.seller_delivery_settings set modes = array_append(modes, 'HYPERLOCAL') where seller_id = '5e600000-0000-7000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a600000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select lives_ok($$select api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 4, '{"pickup_enabled":false}', 'd-15')$$, 'PICKUP switched off');
reset role;
select ok('HYPERLOCAL' = any (modes) and not 'PICKUP' = any (modes), 'HYPERLOCAL stays, PICKUP removed') from parties.seller_delivery_settings where seller_id = '5e600000-0000-7000-8000-000000000001';

-- the Korza cap, once the client sets one
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('delivery.self_fee_cap_paise', 'global', '5000', 'paise', tstzrange(now() - interval '1 hour', null, '[)'),
        '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a600000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.get_delivery_settings() ->> 'self_fee_cap_paise', '5000', 'the cap is shown when configured');
select throws_ok($$select api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 5, '{"self_fee_paise":5001}', 'd-16')$$, 'P0001', 'fee_above_cap', 'a fee above the cap is refused');
select is(api.set_delivery_settings('5e600000-0000-7000-8000-000000000001', 5, '{"self_fee_paise":5000}', 'd-17') ->> 'self_fee_paise', '5000', 'a fee at the cap is fine');

-- who can do what
select throws_ok($$select api.set_delivery_settings('5e600000-0000-7000-8000-000000000002', 0, '{"self_enabled":true,"self_fee_paise":1}', 'd-18')$$, 'P0001', 'not_found', 'another seller: not_found');
select set_config('request.jwt.claims', '{"sub":"0a600000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.set_delivery_settings('5e600000-0000-7000-8000-000000000002', 0, '{"self_enabled":true,"self_fee_paise":1}', 'd-19')$$, 'P0001', 'no_warehouse', 'no pickup address: no_warehouse');
select is(api.set_delivery_settings('5e600000-0000-7000-8000-000000000002', 0, '{"self_fee_paise":100}', 'd-20') ->> 'self_enabled', 'false', 'a fee can be saved while SELF is off');
select set_config('request.jwt.claims', '{"sub":"0a600000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok($$select api.set_delivery_settings('5e600000-0000-7000-8000-000000000003', 0, '{"self_fee_paise":1}', 'd-21')$$, 'P0001', 'seller_not_active', 'a seller who is not approved cannot change settings');
select is(api.get_delivery_settings() ->> 'can_edit', 'false', 'but can read them, read only');
select set_config('request.jwt.claims', '{"sub":"0a600000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select throws_ok($$select api.get_delivery_settings()$$, 'P0001', 'not_found', 'a customer has no settings');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select api.get_delivery_settings()$$, 'P0001', 'not_authenticated', 'no user: not_authenticated');

select * from finish();
rollback;
