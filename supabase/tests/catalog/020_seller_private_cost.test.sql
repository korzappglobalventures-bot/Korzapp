-- pgTAP: private cost price per variant (migration 0237, DBSCHEMA C-240) and its privacy functions. Rolled back. Ids prefixed 27.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

select has_table('catalog', 'sku_cost_private', 'table exists');
select is((select count(*)::int from catalog.sku_cost_private), 0, 'nothing seeded');
select is(has_function_privilege('anon', 'api.seller_set_sku_cost(uuid,bigint,text)', 'EXECUTE'), false, 'anon cannot set');
select is(has_function_privilege('authenticated', 'compliance.export_sku_costs(uuid)', 'EXECUTE'), false, 'export function not callable by clients');
select is(has_function_privilege('authenticated', 'compliance.strip_sku_costs_personal_data(uuid)', 'EXECUTE'), false, 'strip function not callable by clients');
select ok((select pg_get_functiondef('compliance.build_export(uuid)'::regprocedure)) like '%private_cost_prices%', 'build_export carries the new key');
select ok((select pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure)) like '%strip_sku_costs_personal_data%', 'erase_user calls the strip step');

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('52710000-0000-7000-8000-000000000001', '0a271000-0000-7000-8000-0000000000a1', 'Cst 1', 'Cst 1 Pvt Ltd', 'cst-s1', 'A', '08AAAAA2711A1Z5', '08', 'approved', 'enabled', now(), '0a271000-0000-7000-8000-0000000000a9'),
  ('52710000-0000-7000-8000-000000000002', '0a271000-0000-7000-8000-0000000000a2', 'Cst 2', 'Cst 2 Pvt Ltd', 'cst-s2', 'A', '08AAAAA2712A1Z5', '08', 'approved', 'enabled', now(), '0a271000-0000-7000-8000-0000000000a9');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a271000-0000-7000-8000-0000000000a1', '52710000-0000-7000-8000-000000000001'), ('0a271000-0000-7000-8000-0000000000a2', '52710000-0000-7000-8000-000000000002')) u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into catalog.category (id, slug, name, path) values ('72710000-0000-7000-8000-000000000001', 'cst-cat', 'Cst Category', 'cst-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d2710000-0000-7000-8000-000000000001', '52710000-0000-7000-8000-000000000001', '72710000-0000-7000-8000-000000000001', 'Cost pot', '6913', 'draft'),
  ('d2710000-0000-7000-8000-000000000002', '52710000-0000-7000-8000-000000000002', '72710000-0000-7000-8000-000000000001', 'Other pot', '6913', 'draft');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('e2710000-0000-7000-8000-000000000001', 'd2710000-0000-7000-8000-000000000001', 'A', 'ready', 10000),
  ('e2710000-0000-7000-8000-000000000002', 'd2710000-0000-7000-8000-000000000002', 'A', 'ready', 10000);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a271000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select api.seller_set_sku_cost('e2710000-0000-7000-8000-000000000002', 100, 'c1')$$, 'P0001', 'not_found', 'another shop: not_found');
select throws_ok($$select api.seller_set_sku_cost('e2710000-0000-7000-8000-0000000000ff', 100, 'c1')$$, 'P0001', 'not_found', 'unknown variant: not_found');
select throws_ok($$select api.seller_set_sku_cost('e2710000-0000-7000-8000-000000000001', -1, 'c1')$$, 'P0001', 'invalid_input', 'negative refused');
select throws_ok($$select api.seller_set_sku_cost('e2710000-0000-7000-8000-000000000001', 10000000001, 'c1')$$, 'P0001', 'invalid_input', 'over the sanity cap refused');
select throws_ok($$select api.seller_set_sku_cost('e2710000-0000-7000-8000-000000000001', 100, null)$$, 'P0001', 'invalid_input', 'key required');
insert into res select 'set', api.seller_set_sku_cost('e2710000-0000-7000-8000-000000000001', 12345, 'c2');
insert into res select 'get', api.seller_get_sku_costs('d2710000-0000-7000-8000-000000000001');
select throws_ok($$select api.seller_get_sku_costs('d2710000-0000-7000-8000-000000000002')$$, 'P0001', 'not_found', 'another shop cannot read');
reset role;
select is((select r ->> 'cost_paise' from res where tag = 'set'), '12345', 'stored');
select is((select r -> 'items' -> 0 ->> 'cost_paise' from res where tag = 'get'), '12345', 'read back');
select is((select count(*)::int from audit.audit_log where action = 'catalog.sku_cost.set' and target_id = 'e2710000-0000-7000-8000-000000000001' and (after::text like '%12345%')), 0, 'the audit row never holds the amount');
select is((select count(*)::int from audit.audit_log where action = 'catalog.sku_cost.set' and target_id = 'e2710000-0000-7000-8000-000000000001'), 1, 'one audit row');

-- a delivery agent gets nothing
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select '0a271000-0000-7000-8000-0000000000b1', r.id, '52710000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'seller_delivery_agent';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a271000-0000-7000-8000-0000000000b1","role":"authenticated"}', true);
select throws_ok($$select api.seller_get_sku_costs('d2710000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'delivery agent: not_found');
select throws_ok($$select api.seller_set_sku_cost('e2710000-0000-7000-8000-000000000001', 5, 'c9')$$, 'P0001', 'not_found', 'delivery agent cannot write');
reset role;

-- privacy functions
select is(jsonb_array_length(compliance.export_sku_costs('0a271000-0000-7000-8000-0000000000a1')), 1, 'export holds the owner''s cost');
select is(compliance.export_sku_costs('0a271000-0000-7000-8000-0000000000a1') -> 0 ->> 'cost_paise', '12345', 'with the amount');
select is(compliance.export_sku_costs('0a271000-0000-7000-8000-0000000000a2'), '[]'::jsonb, 'another owner exports nothing');
insert into catalog.sku_cost_private (sku_id, seller_id, cost_paise) values ('e2710000-0000-7000-8000-000000000002', '52710000-0000-7000-8000-000000000002', 777);
select compliance.strip_sku_costs_personal_data('0a271000-0000-7000-8000-0000000000a1');
select is((select count(*)::int from catalog.sku_cost_private where seller_id = '52710000-0000-7000-8000-000000000001'), 0, 'strip: the owner''s costs are gone');
select is((select count(*)::int from catalog.sku_cost_private where seller_id = '52710000-0000-7000-8000-000000000002'), 1, 'strip: another shop''s costs stay');

-- clearing
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a271000-0000-7000-8000-0000000000a2","role":"authenticated"}', true);
insert into res select 'clr', api.seller_set_sku_cost('e2710000-0000-7000-8000-000000000002', null, 'c3');
reset role;
select is((select count(*)::int from catalog.sku_cost_private), 0, 'null clears the cost');

select * from finish();
rollback;
