-- pgTAP: api.my_seller_access (migration 0102, DBSCHEMA C-103; 0273 added is_owner and sellers, checked in parties/036, so they are removed before the comparison here). Ids prefixed 99 (file 012). S1 and S2: o1 owns S1; ag1 is an agent at S1; mix1 is an agent at S1 and staff at S2; nobody has no seller.
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api', 'my_seller_access', array[]::text[], 'the function exists');
select is(has_function_privilege('anon', 'api.my_seller_access()', 'EXECUTE'), false, 'anon cannot call it');

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
select ('56990000-0000-7000-8000-00000000000' || n)::uuid, '0a990000-0000-7000-8000-0000000000a1', 'Acc ' || n, 'Acc ' || n || ' Pvt Ltd', 'acc-s' || n, 'A', '08AAAAA990' || n || 'A1Z5', '08', 'approved', 'enabled', now(), '0a990000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a990000-0000-7000-8000-0000000000a1', 'seller_owner', '56990000-0000-7000-8000-000000000001'),
               ('0a990000-0000-7000-8000-0000000000a1', 'seller_owner', '56990000-0000-7000-8000-000000000002'),
               ('0a990000-0000-7000-8000-0000000000d1', 'seller_delivery_agent', '56990000-0000-7000-8000-000000000001'),
               ('0a990000-0000-7000-8000-0000000000d2', 'seller_delivery_agent', '56990000-0000-7000-8000-000000000001'),
               ('0a990000-0000-7000-8000-0000000000d2', 'seller_staff', '56990000-0000-7000-8000-000000000002')) as u(uid, code, sid)
  join identity.role r on r.code = u.code;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a990000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is(api.my_seller_access() - 'is_owner' - 'sellers', '{"seller_count": 2, "agent_only": false}'::jsonb, 'the owner of two sellers is not agent-only');
select set_config('request.jwt.claims', '{"sub":"0a990000-0000-7000-8000-0000000000d1","role":"authenticated"}', true);
select is(api.my_seller_access() - 'is_owner' - 'sellers', '{"seller_count": 1, "agent_only": true}'::jsonb, 'an agent at one seller is agent-only');
select set_config('request.jwt.claims', '{"sub":"0a990000-0000-7000-8000-0000000000d2","role":"authenticated"}', true);
select is(api.my_seller_access() - 'is_owner' - 'sellers', '{"seller_count": 2, "agent_only": false}'::jsonb, 'an agent at one seller and staff at another is not agent-only');
select set_config('request.jwt.claims', '{"sub":"0a990000-0000-7000-8000-0000000000ff","role":"authenticated"}', true);
select is(api.my_seller_access() - 'is_owner' - 'sellers', '{"seller_count": 0, "agent_only": false}'::jsonb, 'someone with no seller is not agent-only');

select * from finish();
rollback;
