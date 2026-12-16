-- pgTAP: admin close and delete of a seller (migration 0176, DBSCHEMA C-171): api.admin_close_seller, api.admin_delete_seller.
-- Ids are hex uuids prefixed b1760000. Users: 01..05 owners of sellers a1..a5, a1 super_admin, a2 ops_admin, a3 support_agent. All rolled back.
-- Sellers: a1 approved with a product (history), a2 approved without history, a3 kyc_pending with application rows, a4 rejected, a5 approved (own-shop check).
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api', 'admin_close_seller', array['uuid', 'text', 'text'], 'close exists');
select has_function('api', 'admin_delete_seller', array['uuid', 'text', 'text'], 'delete exists');
select is(has_function_privilege(r.n, f.s, 'EXECUTE'), r.e, r.n || ' on ' || f.s)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(n, e),
       (values ('api.admin_close_seller(uuid,text,text)'), ('api.admin_delete_seller(uuid,text,text)')) f(s);
select is(has_function_privilege('authenticated', 'parties.lock_seller_for_removal(uuid,text)', 'EXECUTE'), false, 'the helper has no client grant');

insert into auth.users (id, email)
select ('b1760000-0000-7000-8000-0000000000' || u)::uuid, 'pgt-0176-' || u || '@korza.internal' from unnest(array['01','02','03','04','05','a1','a2','a3']) u;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), ('b1760000-0000-7000-8000-0000000000' || u.k)::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('a1', 'super_admin'), ('a2', 'ops_admin'), ('a3', 'support_agent'), ('05', 'ops_admin')) u(k, code)
  join identity.role r on r.code = u.code;
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
select ('b1760000-0000-7000-8000-000000000a0' || n)::uuid, ('b1760000-0000-7000-8000-00000000000' || n)::uuid, 'Zz0176 ' || n, 'Zz0176 ' || n, 'zz0176-' || n, 'B', '08', st,
       case when st = 'approved' then now() end, case when st = 'approved' then 'b1760000-0000-7000-8000-0000000000a1'::uuid end
  from (values (1, 'approved'), (2, 'approved'), (3, 'kyc_pending'), (4, 'rejected'), (5, 'approved')) v(n, st);
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select ('b1760000-0000-7000-8000-00000000000' || n)::uuid, r.id, ('b1760000-0000-7000-8000-000000000a0' || n)::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from generate_series(1, 5) n cross join identity.role r where r.code = 'seller_owner';
insert into parties.seller_application_event (id, seller_id, kind, to_status, actor_user_id)
values (gen_random_uuid(), 'b1760000-0000-7000-8000-000000000a03', 'created', 'applied', 'b1760000-0000-7000-8000-000000000003');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
values (gen_random_uuid(), 'b1760000-0000-7000-8000-000000000a03', 'W', '{"line1":"1 Road"}', '302001');
insert into catalog.category (id, slug, name, path) values ('b1760000-0000-7000-8000-0000000000c1', 'zz0176-cat', 'Zz0176', 'zz0176-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values ('b1760000-0000-7000-8000-0000000000d1', 'b1760000-0000-7000-8000-000000000a01', 'b1760000-0000-7000-8000-0000000000c1', 'Test pot', '6913', 'draft');

select throws_ok($$delete from parties.seller_application_event where seller_id = 'b1760000-0000-7000-8000-000000000a03'$$, 'P0001', null, 'the history is still append-only');

set local role authenticated;
-- who may not
select set_config('request.jwt.claims', '{"sub":"b1760000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_close_seller('b1760000-0000-7000-8000-000000000a02', 'testing', 'k-176-close-01')$$, 'P0001', 'forbidden', 'support cannot close');
select throws_ok($$select api.admin_delete_seller('b1760000-0000-7000-8000-000000000a02', 'testing', 'k-176-del-001')$$, 'P0001', 'forbidden', 'support cannot delete');
select set_config('request.jwt.claims', '{"sub":"b1760000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_delete_seller('b1760000-0000-7000-8000-000000000a02', 'testing', 'k-176-del-002')$$, 'P0001', 'forbidden', 'without 2FA refused');
select set_config('request.jwt.claims', '{"sub":"b1760000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_close_seller('b1760000-0000-7000-8000-000000000a05', 'testing', 'k-176-own-001')$$, 'P0001', 'maker_checker', 'not your own shop');

select set_config('request.jwt.claims', '{"sub":"b1760000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_close_seller('b1760000-0000-7000-8000-000000000a02', ' ', 'k-176-rsn-001')$$, 'P0001', 'reason_required', 'a reason is required');
select throws_ok($$select api.admin_close_seller('b1760000-0000-7000-8000-000000000a03', 'testing', 'k-176-st-0001')$$, 'P0001', 'invalid_state', 'an application is not closed');
select throws_ok($$select api.admin_delete_seller('b1760000-0000-7000-8000-000000000a01', 'testing', 'k-176-his-001')$$, 'P0001', 'has_history', 'a seller with a product is not deleted');

-- close
select is(api.admin_close_seller('b1760000-0000-7000-8000-000000000a01', 'Closed on request', 'k-176-cl-0001') ->> 'status', 'closed', 'closed');
select is(api.admin_close_seller('b1760000-0000-7000-8000-000000000a01', 'Closed on request', 'k-176-cl-0001') ->> 'status', 'closed', 'same key replays');
select throws_ok($$select api.admin_close_seller('b1760000-0000-7000-8000-000000000a01', 'again', 'k-176-cl-0002')$$, 'P0001', 'invalid_state', 'no second close');

-- delete: approved with no history, an application with rows, a rejected one
select is(api.admin_delete_seller('b1760000-0000-7000-8000-000000000a02', 'Test account', 'k-176-ok-0001') ->> 'deleted', 'true', 'approved, no history');
select is(api.admin_delete_seller('b1760000-0000-7000-8000-000000000a03', 'Test account', 'k-176-ok-0002') ->> 'deleted', 'true', 'pending application with rows');
select is(api.admin_delete_seller('b1760000-0000-7000-8000-000000000a04', 'Test account', 'k-176-ok-0003') ->> 'deleted', 'true', 'rejected');
select throws_ok($$select api.admin_delete_seller('b1760000-0000-7000-8000-000000000a02', 'Test account', 'k-176-ok-0004')$$, 'P0001', 'not_found', 'gone');
reset role;

select is((select status from parties.seller where id = 'b1760000-0000-7000-8000-000000000a01'), 'closed', 'the closed seller remains');
select is((select count(*)::int from parties.seller where id::text like 'b1760000-%'), 2, 'three sellers are gone');
select is((select count(*)::int from identity.user_role where seller_id in ('b1760000-0000-7000-8000-000000000a02','b1760000-0000-7000-8000-000000000a03','b1760000-0000-7000-8000-000000000a04')), 0, 'their role rows too');
select is((select count(*)::int from parties.seller_application_event where seller_id = 'b1760000-0000-7000-8000-000000000a03'), 0, 'and their application rows');
select is((select count(*)::int from audit.audit_log where action = 'parties.seller.delete' and target_id like 'b1760000-%'), 3, 'each delete is audited');
select is((select count(*)::int from audit.audit_log where action = 'parties.seller.close' and target_id like 'b1760000-%'), 1, 'the close is audited once');

select * from finish();
rollback;
