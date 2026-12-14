-- pgTAP: storage policies refuse a delivery-agent-only user for seller-side buckets (migration 0098, DBSCHEMA C-101): product-media insert, select and delete,
-- pack-proof insert; delivery-proof stays open to the agent. Ids are hex uuids prefixed 98. S1 owner o1, staff st1 (seller_staff), agent ag1. Fixtures roll back.
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('56980000-0000-7000-8000-000000000001', '0a980000-0000-7000-8000-0000000000a1', 'Sto 1', 'Sto 1 Pvt Ltd', 'sto-s1', 'A', '08AAAAA9801A1Z5', '08', 'approved', 'enabled', now(), '0a980000-0000-7000-8000-0000000000a2');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, '56980000-0000-7000-8000-000000000001'::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a980000-0000-7000-8000-0000000000a1', 'seller_owner'), ('0a980000-0000-7000-8000-0000000000e1', 'seller_staff'), ('0a980000-0000-7000-8000-0000000000d1', 'seller_delivery_agent')) as u(uid, code)
  join identity.role r on r.code = u.code;
insert into storage.objects (bucket_id, name) values ('product-media', 'sellers/56980000-0000-7000-8000-000000000001/products/e6980000-0000-7000-8000-0000000000f0.webp');

select is(has_function_privilege('authenticated', 'parties.seller_ids_full()', 'EXECUTE'), true, 'a policy runs as the caller, so authenticated may execute the helper');
select is(has_function_privilege('anon', 'parties.seller_ids_full()', 'EXECUTE'), false, 'anon may not');

set local role authenticated;
-- owner
select set_config('request.jwt.claims', '{"sub":"0a980000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select lives_ok($$insert into storage.objects (bucket_id, name) values ('product-media', 'sellers/56980000-0000-7000-8000-000000000001/products/e6980000-0000-7000-8000-0000000000a1.webp')$$, 'owner uploads a product photo');
select is((select count(*)::int from storage.objects where bucket_id = 'product-media' and name like 'sellers/56980000-0000-7000-8000-000000000001/%'), 2, 'owner sees both files');
-- staff
select set_config('request.jwt.claims', '{"sub":"0a980000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select lives_ok($$insert into storage.objects (bucket_id, name) values ('product-media', 'sellers/56980000-0000-7000-8000-000000000001/products/e6980000-0000-7000-8000-0000000000a2.webp')$$, 'staff uploads a product photo');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('pack-proof', 'sellers/56980000-0000-7000-8000-000000000001/shipments/e6980000-0000-7000-8000-0000000000b1/e6980000-0000-7000-8000-0000000000c1.webp')$$, 'staff uploads a pack photo');
-- agent
select set_config('request.jwt.claims', '{"sub":"0a980000-0000-7000-8000-0000000000d1","role":"authenticated"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-media', 'sellers/56980000-0000-7000-8000-000000000001/products/e6980000-0000-7000-8000-0000000000a3.webp')$$, '42501', null, 'agent cannot upload a product photo');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('pack-proof', 'sellers/56980000-0000-7000-8000-000000000001/shipments/e6980000-0000-7000-8000-0000000000b1/e6980000-0000-7000-8000-0000000000c2.webp')$$, '42501', null, 'agent cannot upload a pack photo');
select is((select count(*)::int from storage.objects where bucket_id = 'product-media'), 0, 'agent sees no product-media rows through storage');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('delivery-proof', 'sellers/56980000-0000-7000-8000-000000000001/shipments/e6980000-0000-7000-8000-0000000000b1/e6980000-0000-7000-8000-0000000000c3.webp')$$, 'agent can still upload the delivery photo');
create temp table gone (name text);
grant all on gone to authenticated;
reset role;
set local storage.allow_delete_query = 'true';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a980000-0000-7000-8000-0000000000d1","role":"authenticated"}', true);
with d as (delete from storage.objects where bucket_id = 'product-media' returning name) insert into gone select name from d;
select is((select count(*)::int from gone), 0, 'agent deletes no product photo');
reset role;
select is((select count(*)::int from storage.objects where bucket_id = 'product-media'), 3, 'all three product files are still there');

select * from finish();
rollback;
