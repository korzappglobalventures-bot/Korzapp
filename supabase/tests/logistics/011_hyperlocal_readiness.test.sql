-- pgTAP: the staff switch-on checklist (migration 0191, DBSCHEMA C-191). Read only; it must agree with checkout's own helpers. Rolled back. Ids prefixed 91.
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
select 'env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a910000-0000-7000-8000-0000000000a2', 'test dev marker'
 where not exists (select 1 from platform.config_value where key = 'env.name');
insert into auth.users (id, email) values ('f1910000-0000-7000-8000-000000000001', 'pgt-rdy-a1@korza.internal');
insert into identity.user_profile (user_id, display_name) values ('f1910000-0000-7000-8000-000000000001', 'Rdy Admin');
insert into identity.user_role (user_id, role_id, granted_by) select 'f1910000-0000-7000-8000-000000000001', r.id, '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'ops_admin';
create function pg_temp.as_admin(p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'f1910000-0000-7000-8000-000000000001', 'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.as_admin(text) to public;
create function pg_temp.chk(p_tag text, p_key text, p_field text) returns text language sql as $$
  select e ->> p_field from res, jsonb_array_elements(r -> 'checks') e where tag = p_tag and e ->> 'key' = p_key $$;

-- permissions
select is(has_function_privilege('anon', 'api.admin_hl_readiness()', 'EXECUTE'), false, 'anon cannot run it');
select throws_ok($$select api.admin_hl_readiness()$$, 'P0001', 'not_authenticated', 'signed out is refused');
select pg_temp.as_admin('aal1');
select throws_ok($$select api.admin_hl_readiness()$$, 'P0001', 'forbidden', 'staff at aal1 is refused');
reset role;

-- A. plain state: nothing seeded switches anything on
select pg_temp.as_admin('aal2');
insert into res select 'a', api.admin_hl_readiness();
reset role;
select is((select r ->> 'ready' from res where tag = 'a'), 'false', 'A. not ready with nothing configured');
select is((select r ->> 'offered_now' from res where tag = 'a'), 'false', 'A. and nothing is offered');
select is(pg_temp.chk('a', 'enabled_row', 'ok'), 'false', 'A. no enabled row');
select is(pg_temp.chk('a', 'fee_model', 'ok'), 'false', 'A. no fee model row');
select is(pg_temp.chk('a', 'kill_switch_off', 'ok'), 'true', 'A. the kill switch is seeded off');
select is(pg_temp.chk('a', 'prepaid_open', 'ok'), 'true', 'A. online payment is open');
select is(pg_temp.chk('a', 'retention_row', 'level'), 'advice', 'A. retention is advice only');
select is(pg_temp.chk('a', 'webhook_secret', 'manual'), 'true', 'A. the webhook secret is a manual step');
select is(pg_temp.chk('a', 'webhook_secret', 'ok'), null, 'A. never reported as passed');
select is((select count(*)::int from res, jsonb_array_elements(r -> 'checks') e where tag = 'a' and e ->> 'level' = 'required'), 7, 'A. seven required checks');

-- B. fixtures: provider, shop with mode and pickup point, approved rows
insert into logistics.provider_account (id, provider, status, priority, api_version, credentials_ref)
values ('a1910000-0000-7000-8000-000000000001', 'mock', 'sandbox', 1, 'mock-1', 'MOCK_HYPERLOCAL_SECRET');
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('57910000-0000-7000-8000-000000000001', '0a910000-0000-7000-8000-0000000000a1', 'Rdy 1', 'Rdy 1 Pvt Ltd', 'rdy-1', 'A', '08AAAAA9101A1Z5', '08', 'approved', 'enabled', now(), '0a910000-0000-7000-8000-0000000000a9');
insert into parties.seller_delivery_settings (seller_id, modes) values ('57910000-0000-7000-8000-000000000001', array['HYPERLOCAL']);
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('hyperlocal.enabled', 'global', 'true'::jsonb, 'bool', tstzrange(now() - interval '1 day', null, '[)'), '0a910000-0000-7000-8000-0000000000a2', '0a910000-0000-7000-8000-0000000000a1', 'test'),
       ('hyperlocal.fee_model', 'global', '"fare_plus_buffer"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a910000-0000-7000-8000-0000000000a2', '0a910000-0000-7000-8000-0000000000a1', 'test');
select pg_temp.as_admin('aal2');
insert into res select 'b', api.admin_hl_readiness();
reset role;
select is(pg_temp.chk('b', 'provider_account', 'ok'), 'true', 'B. provider found');
select is(pg_temp.chk('b', 'enabled_row', 'ok'), 'true', 'B. enabled row found');
select is(pg_temp.chk('b', 'fee_model', 'ok'), 'true', 'B. fee model found');
select is(pg_temp.chk('b', 'shop_with_mode', 'ok'), 'true', 'B. a shop has the mode');
select is(pg_temp.chk('b', 'shop_ready', 'ok'), 'false', 'B. but it has no pickup point yet');
select is((select r ->> 'ready' from res where tag = 'b'), 'false', 'B. so still not ready');
select is((select r ->> 'offered_now' from res where tag = 'b'), 'true', 'B. the platform chain itself is on (checkout still needs a pickup point and a quote)');

-- C. pickup point added: ready
insert into parties.seller_warehouse (id, seller_id, label, address, pincode, is_pickup, active)
values ('66910000-0000-7000-8000-000000000001', '57910000-0000-7000-8000-000000000001', 'Shop', '{"line1":"1 Road"}'::jsonb, '302001', true, true);
select pg_temp.as_admin('aal2');
insert into res select 'c', api.admin_hl_readiness();
reset role;
select is(pg_temp.chk('c', 'shop_ready', 'ok'), 'true', 'C. a shop with the mode and a pickup point');
select is((select r ->> 'ready' from res where tag = 'c'), 'true', 'C. ready');

-- D. an inactive pickup point does not count; the kill switch and the prepaid switch each break it
update parties.seller_warehouse set active = false where id = '66910000-0000-7000-8000-000000000001';
select pg_temp.as_admin('aal2');
insert into res select 'd1', api.admin_hl_readiness();
reset role;
select is(pg_temp.chk('d1', 'shop_ready', 'ok'), 'false', 'D. an inactive pickup point does not count');
update parties.seller_warehouse set active = true where id = '66910000-0000-7000-8000-000000000001';
update platform.feature_flag set enabled = true where key = 'hyperlocal.disabled';
select pg_temp.as_admin('aal2');
insert into res select 'd2', api.admin_hl_readiness();
reset role;
select is(pg_temp.chk('d2', 'kill_switch_off', 'ok'), 'false', 'D. kill switch applied is reported');
select is((select r ->> 'offered_now' from res where tag = 'd2'), 'false', 'D. and nothing is offered');
update platform.feature_flag set enabled = false where key = 'hyperlocal.disabled';
update platform.feature_flag set enabled = true where key = 'prepaid.disabled';
select pg_temp.as_admin('aal2');
insert into res select 'd3', api.admin_hl_readiness();
reset role;
select is(pg_temp.chk('d3', 'prepaid_open', 'ok'), 'false', 'D. online payment closed is reported (COD is refused for a rider)');
select is((select r ->> 'ready' from res where tag = 'd3'), 'false', 'D. and the list is not ready');

-- E. advice rows appear
update platform.feature_flag set enabled = false where key = 'prepaid.disabled';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('hyperlocal.raw_event_retention_days', 'global', '90'::jsonb, 'int', tstzrange(now() - interval '1 day', null, '[)'), '0a910000-0000-7000-8000-0000000000a2', '0a910000-0000-7000-8000-0000000000a1', 'test'),
       ('hyperlocal.fee_cap_paise', 'global', '20000'::jsonb, 'int', tstzrange(now() - interval '1 day', null, '[)'), '0a910000-0000-7000-8000-0000000000a2', '0a910000-0000-7000-8000-0000000000a1', 'test');
select pg_temp.as_admin('aal2');
insert into res select 'e', api.admin_hl_readiness();
reset role;
select is(pg_temp.chk('e', 'retention_row', 'ok'), 'true', 'E. retention row seen');
select is(pg_temp.chk('e', 'fee_cap_row', 'ok'), 'true', 'E. fee cap row seen');
select is(pg_temp.chk('e', 'fee_buffer_row', 'ok'), 'false', 'E. no buffer row');
select is((select r ->> 'ready' from res where tag = 'e'), 'true', 'E. advice never blocks');

select * from finish();
rollback;
