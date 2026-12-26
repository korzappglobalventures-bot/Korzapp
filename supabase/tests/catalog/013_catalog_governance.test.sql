-- pgTAP: catalog governance (migrations 0128 and 0129, DBSCHEMA C-132, C-133): categories, attributes, HSN rates with maker-checker.
-- Real callers: `authenticated` plus request.jwt.claims. Ids are hex uuids prefixed c0128000. HSN codes 9997xxxx are test-only. All rolled back.
--   Staff: a1 super_admin, a2 catalog_moderator, a3 finance_maker, a4 finance_checker, a5 ops_admin (none of the new keys), a6 second super_admin.
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure, privileges, seeds
-- ============================================================================
select has_function('api'::name, f, 'api.' || f || ' exists')
  from unnest(array['admin_categories_list', 'admin_category_detail', 'admin_category_create', 'admin_category_update', 'admin_category_attributes',
                    'admin_attribute_save', 'admin_attribute_delete', 'admin_hsn_rates', 'admin_hsn_proposals', 'admin_hsn_propose',
                    'admin_hsn_decide', 'admin_hsn_withdraw']) f;
select is(has_function_privilege(r.rname, f.sig, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.sig)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected),
       (values ('api.admin_categories_list()'), ('api.admin_category_detail(uuid)'),
               ('api.admin_category_create(uuid, text, text, int, boolean, text[])'), ('api.admin_category_update(uuid, jsonb, text)'),
               ('api.admin_category_attributes(uuid)'), ('api.admin_attribute_save(uuid, uuid, text, text, text, text[], boolean, boolean, text, text[])'),
               ('api.admin_attribute_delete(uuid, text)'), ('api.admin_hsn_rates(text, text, int, jsonb)'), ('api.admin_hsn_proposals(text)'),
               ('api.admin_hsn_propose(text, int, int, timestamptz, text)'), ('api.admin_hsn_decide(bigint, text, text)'),
               ('api.admin_hsn_withdraw(bigint)')) f(sig);
select is(has_function_privilege('authenticated', f, 'EXECUTE'), false, f || ' has no client grant')
  from unnest(array['catalog.licence_codes()', 'catalog.category_subtree(uuid)', 'catalog.category_usage(uuid)', 'catalog.gov_category_rows(uuid)',
                    'catalog.attribute_values_in_use(uuid, text)', 'catalog.hsn_can_read()']) f;
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'catalog.govern'),
          array['catalog_moderator', 'super_admin']::text[], 'catalog.govern: super_admin and catalog_moderator');
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'hsn.edit'),
          array['finance_maker', 'super_admin']::text[], 'hsn.edit: super_admin and finance_maker');
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'hsn.approve'),
          array['finance_checker', 'super_admin']::text[], 'hsn.approve: super_admin and finance_checker');
select is((select count(*)::int from catalog.hsn_rate), 0, 'no HSN rate is seeded (a dev database holds none)');
select is(catalog.licence_codes(), array['bis', 'cosmetics', 'drug_licence', 'fssai', 'legal_metrology', 'toys']::text[], 'the licence vocabulary is the PRD words only');

-- ============================================================================
-- B. Fixtures (as the migrating role)
-- ============================================================================
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into auth.users (id, email)
select u.id::uuid, 'pgt-0128-' || right(u.id, 2) || '@korza.internal'
  from (values ('c0128000-0000-7000-8000-0000000000a1'), ('c0128000-0000-7000-8000-0000000000a2'), ('c0128000-0000-7000-8000-0000000000a3'),
               ('c0128000-0000-7000-8000-0000000000a4'), ('c0128000-0000-7000-8000-0000000000a5'), ('c0128000-0000-7000-8000-0000000000a6'),
               ('c0128000-0000-7000-8000-0000000000b0')) u(id);
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('c0128000-0000-7000-8000-0000000000a1', 'super_admin'), ('c0128000-0000-7000-8000-0000000000a2', 'catalog_moderator'),
               ('c0128000-0000-7000-8000-0000000000a3', 'finance_maker'), ('c0128000-0000-7000-8000-0000000000a4', 'finance_checker'),
               ('c0128000-0000-7000-8000-0000000000a5', 'ops_admin'), ('c0128000-0000-7000-8000-0000000000a6', 'super_admin')) as u(uid, code)
  join identity.role r on r.code = u.code;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by, created_by) values
  ('c0128000-0000-7000-8000-0000000000e1', 'c0128000-0000-7000-8000-0000000000b0', 'Zz0128 Shop', 'zz0128-shop', 'B', '08', 'approved', now(),
   'c0128000-0000-7000-8000-0000000000a1', 'c0128000-0000-7000-8000-0000000000b0');


-- the assertions below read tables directly as `authenticated`; give that role read access for this rolled-back test only
grant usage on schema catalog, audit to authenticated;
grant select on catalog.category, catalog.attribute, catalog.product, catalog.hsn_rate, catalog.hsn_rate_change, audit.audit_log to authenticated;
create policy t0128_read on catalog.category for select to authenticated using (true);
create policy t0128_read on catalog.attribute for select to authenticated using (true);
create policy t0128_read on catalog.product for select to authenticated using (true);
create policy t0128_read on catalog.hsn_rate for select to authenticated using (true);
create policy t0128_read on catalog.hsn_rate_change for select to authenticated using (true);
create policy t0128_read on audit.audit_log for select to authenticated using (true);

-- ============================================================================
-- C. Who may call what
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_categories_list()$$, 'P0001', 'not_authenticated', 'no token: not_authenticated');
select throws_ok($$select api.admin_hsn_proposals(null)$$, 'P0001', 'not_authenticated', 'no token: hsn not_authenticated');
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a5","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_categories_list()$$, 'P0001', 'forbidden', 'ops_admin holds no catalog.govern');
select throws_ok($$select api.admin_hsn_rates(null, null, 10, null)$$, 'P0001', 'forbidden', 'ops_admin cannot read the HSN rates');
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_categories_list()$$, 'P0001', 'forbidden', 'super_admin at aal1 is refused (AAL2 rule)');
select throws_ok($$select api.admin_hsn_propose('99970001', 500, 0, now() + interval '30 days', 'ref')$$, 'P0001', 'forbidden', 'hsn write at aal1 is refused');
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_categories_list()$$, 'P0001', 'forbidden', 'finance_maker holds no catalog.govern');
select lives_ok($$select api.admin_hsn_rates(null, null, 10, null)$$, 'finance_maker may read the HSN rates');
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select lives_ok($$select api.admin_categories_list()$$, 'catalog_moderator may list categories');
select throws_ok($$select api.admin_hsn_rates(null, null, 10, null)$$, 'P0001', 'forbidden', 'catalog_moderator cannot read the HSN rates');

-- ============================================================================
-- D. Categories
-- ============================================================================
-- catalog_moderator (a2) works on categories
insert into res select 'root', api.admin_category_create(null, 'zz0128-root', 'Zz0128 Root', 1, false, array['fssai']);
select is((select r #>> '{category,slug}' from res where tag = 'root'), 'zz0128-root', 'a root category is created');
select is((select r #>> '{category,required_licences}' from res where tag = 'root'), '["fssai"]', 'with its licence');
select is((select r #>> '{category,depth}' from res where tag = 'root'), '1', 'at depth 1');
insert into res select 'child', api.admin_category_create((select (r #>> '{category,id}')::uuid from res where tag = 'root'), 'zz0128-child', 'Zz0128 Child', 2, false, '{}');
insert into res select 'other', api.admin_category_create(null, 'zz0128-other', 'Zz0128 Other', 1, false, '{}');
select is((select r #>> '{category,depth}' from res where tag = 'child'), '2', 'a child is at depth 2');
select throws_ok($$select api.admin_category_create(null, 'zz0128-root', 'Again', 1, false, '{}')$$, 'P0001', 'slug_taken', 'a taken slug is refused');
select throws_ok($$select api.admin_category_create(null, 'Bad Slug', 'Bad', 1, false, '{}')$$, 'P0001', 'invalid_input', 'a bad slug is refused');
select throws_ok($$select api.admin_category_create(null, 'zz0128-w', 'W', 4, false, '{}')$$, 'P0001', 'invalid_input', 'wave 4 is refused');
select throws_ok($$select api.admin_category_create(null, 'zz0128-l', 'L', 1, false, array['made_up'])$$, 'P0001', 'invalid_input', 'a licence outside the vocabulary is refused');
select throws_ok($$select api.admin_category_create('c0128000-0000-7000-8000-0000000000ff', 'zz0128-p', 'Pp', 1, false, '{}')$$, 'P0001', 'not_found', 'an unknown parent is refused');
select is((select path from catalog.category where id = (select (r #>> '{category,id}')::uuid from res where tag = 'child')), 'zz0128-root/zz0128-child', 'the path is parent path plus slug');

-- a live product in the child, owned by the shop
reset role;
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status, attributes) values
  ('c0128000-0000-7000-8000-0000000000c1', 'c0128000-0000-7000-8000-0000000000e1', (select (r #>> '{category,id}')::uuid from res where tag = 'child'),
   'Zz0128 Lamp', '9403', 'published', '{"colour":"red"}');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);

insert into res select 'list', api.admin_categories_list();
select is((select jsonb_array_length(r -> 'licence_codes') from res where tag = 'list'), 6, 'the list carries the licence vocabulary');
select is((select (x ->> 'live_products')::int from res, jsonb_array_elements(r -> 'categories') x where tag = 'list' and x ->> 'slug' = 'zz0128-child'), 1, 'the list counts live products');
select is((select (x ->> 'live_sellers')::int from res, jsonb_array_elements(r -> 'categories') x where tag = 'list' and x ->> 'slug' = 'zz0128-child'), 1, 'and live sellers');
select is((select (x ->> 'child_count')::int from res, jsonb_array_elements(r -> 'categories') x where tag = 'list' and x ->> 'slug' = 'zz0128-root'), 1, 'and children');
select is((select array(select jsonb_object_keys(x) order by 1) from res, jsonb_array_elements(r -> 'categories') x where tag = 'list' and x ->> 'slug' = 'zz0128-root'),
          array['active', 'attribute_count', 'child_count', 'depth', 'id', 'live_products', 'live_sellers', 'name', 'name_hi', 'parent_id', 'required_licences', 'restricted', 'slug', 'sort_order', 'wave'],
          'a category row has the fixed key set');

-- updates
select throws_ok(format($$select api.admin_category_update(%L, '{"wave":3}', null)$$, (select r #>> '{category,id}' from res where tag = 'child')), 'P0001', 'reason_required', 'a wave change needs a reason');
select throws_ok(format($$select api.admin_category_update(%L, '{"slug":"x"}', 'because')$$, (select r #>> '{category,id}' from res where tag = 'child')), 'P0001', 'invalid_input', 'an unknown key is refused (the slug is fixed)');
select throws_ok(format($$select api.admin_category_update(%L, '{}', 'because')$$, (select r #>> '{category,id}' from res where tag = 'child')), 'P0001', 'invalid_input', 'an empty patch is refused');
select throws_ok(format($$select api.admin_category_update(%L, '{"required_licences":["made_up"]}', 'because')$$, (select r #>> '{category,id}' from res where tag = 'child')), 'P0001', 'invalid_input', 'a new licence outside the vocabulary is refused');
select lives_ok(format($$select api.admin_category_update(%L, '{"name":"Zz0128 Child Renamed"}', null)$$, (select r #>> '{category,id}' from res where tag = 'child')), 'a rename needs no reason');
select is((select name from catalog.category where id = (select (r #>> '{category,id}')::uuid from res where tag = 'child')), 'Zz0128 Child Renamed', 'and is applied');
insert into res select 'wave', api.admin_category_update((select (r #>> '{category,id}')::uuid from res where tag = 'child'), '{"wave":3,"restricted":true}', 'client asked');
select is((select r #>> '{category,wave}' from res where tag = 'wave'), '3', 'a wave change with a reason is applied');
select is((select r #>> '{impact,live_products}' from res where tag = 'wave'), '1', 'restricting returns the impact counts and keeps the listing live');
select is((select status from catalog.product where id = 'c0128000-0000-7000-8000-0000000000c1'), 'published', 'the live product is untouched');
select is((select (after ->> 'wave') || '/' || (before ->> 'wave') || '/' || reason from audit.audit_log
            where action = 'catalog.category.update' and target_id = (select r #>> '{category,id}' from res where tag = 'child') and reason is not null order by id desc limit 1),
          '3/2/client asked', 'the audit row has before, after and the reason');
select is((select (after #>> '{impact,live_products}')::int from audit.audit_log where action = 'catalog.category.update' and reason = 'client asked' order by id desc limit 1), 1, 'and the impact');

-- deactivate / move rules
select throws_ok(format($$select api.admin_category_update(%L, '{"active":false}', 'close it')$$, (select r #>> '{category,id}' from res where tag = 'child')), 'P0001', 'category_has_live_products', 'deactivating a category with a live product is refused');
select throws_ok(format($$select api.admin_category_update(%L, '{"active":false}', 'close it')$$, (select r #>> '{category,id}' from res where tag = 'root')), 'P0001', 'category_has_live_products', 'so is its parent (the subtree is checked)');
select throws_ok(format($$select api.admin_category_update(%L, '{"parent_id":null}', 'move it')$$, (select r #>> '{category,id}' from res where tag = 'child')), 'P0001', 'category_has_live_products', 'moving a category with a live product is refused');
select throws_ok(format($$select api.admin_category_update(%L, jsonb_build_object('parent_id', %L), 'cycle')$$, (select r #>> '{category,id}' from res where tag = 'root'), (select r #>> '{category,id}' from res where tag = 'child')),
                 'P0001', 'parent_cycle', 'a move under its own child is a cycle, with or without live products');
reset role;
update catalog.product set status = 'archived' where id = 'c0128000-0000-7000-8000-0000000000c1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_category_update(%L, '{"active":false}', 'close it')$$, (select r #>> '{category,id}' from res where tag = 'root')), 'P0001', 'category_has_active_children', 'a category with an active child cannot be deactivated');
select lives_ok(format($$select api.admin_category_update(%L, '{"active":false}', 'close it')$$, (select r #>> '{category,id}' from res where tag = 'child')), 'an empty category can be deactivated (an archived product does not count)');
select lives_ok(format($$select api.admin_category_update(%L, '{"active":false}', 'close it')$$, (select r #>> '{category,id}' from res where tag = 'root')), 'then its parent too');
select throws_ok(format($$select api.admin_category_update(%L, '{"active":true}', 'reopen')$$, (select r #>> '{category,id}' from res where tag = 'child')), 'P0001', 'parent_inactive', 'a child cannot be activated under an inactive parent');
select lives_ok(format($$select api.admin_category_update(%L, '{"active":true}', 'reopen')$$, (select r #>> '{category,id}' from res where tag = 'root')), 'the parent can be reactivated');
select lives_ok(format($$select api.admin_category_update(%L, '{"active":true}', 'reopen')$$, (select r #>> '{category,id}' from res where tag = 'child')), 'then the child');
insert into res select 'moved', api.admin_category_update((select (r #>> '{category,id}')::uuid from res where tag = 'root'), jsonb_build_object('parent_id', (select r #>> '{category,id}' from res where tag = 'other')), 'regroup');
select is((select path from catalog.category where slug = 'zz0128-root'), 'zz0128-other/zz0128-root', 'an empty subtree can move and its path follows');
select is((select path from catalog.category where slug = 'zz0128-child'), 'zz0128-other/zz0128-root/zz0128-child', 'including the descendants');
select is((select r #>> '{category,depth}' from res where tag = 'moved'), '2', 'the returned depth is new');
select throws_ok(format($$select api.admin_category_update('c0128000-0000-7000-8000-0000000000ff', '{"name":"Nope"}', null)$$), 'P0001', 'not_found', 'an unknown category is not_found');

-- detail and history
insert into res select 'detail', api.admin_category_detail((select (r #>> '{category,id}')::uuid from res where tag = 'child'));
select is((select array(select jsonb_object_keys(r) order by 1) from res where tag = 'detail'), array['category', 'history', 'usage'], 'the detail has a fixed key set');
select ok((select jsonb_array_length(r -> 'history') from res where tag = 'detail') >= 5, 'the history lists the changes made through the RPCs');
select is((select r #>> '{history,0,by_you}' from res where tag = 'detail'), 'true', 'and says whether the change was by the caller');
select is((select array(select jsonb_object_keys(r #> '{history,0}') order by 1) from res where tag = 'detail'), array['action', 'actor_role', 'after', 'at', 'before', 'by_you', 'reason'], 'a history row names no staff member');

-- ============================================================================
-- E. Attributes
-- ============================================================================
insert into res select 'attr_enum', api.admin_attribute_save((select (r #>> '{category,id}')::uuid from res where tag = 'root'), null, 'colour', 'Colour', 'enum', array['red', 'blue'], true, true);
select is((select r #>> '{attribute,code}' from res where tag = 'attr_enum'), 'colour', 'an enum attribute is created');
select is((select r #>> '{attribute,enum_values}' from res where tag = 'attr_enum'), '["red", "blue"]', 'with its options in order');
select throws_ok(format($$select api.admin_attribute_save(%L, null, 'colour', 'Again', 'text', null, false, false)$$, (select r #>> '{category,id}' from res where tag = 'root')), 'P0001', 'attribute_code_taken', 'a duplicate code is refused');
select throws_ok(format($$select api.admin_attribute_save(%L, null, 'colour', 'Child colour', 'text', null, false, false)$$, (select r #>> '{category,id}' from res where tag = 'child')), 'P0001', 'attribute_code_conflict', 'the same code on a child is refused');
select throws_ok(format($$select api.admin_attribute_save(%L, null, 'Bad Code', 'x', 'text', null, false, false)$$, (select r #>> '{category,id}' from res where tag = 'root')), 'P0001', 'invalid_input', 'a bad code is refused');
select throws_ok(format($$select api.admin_attribute_save(%L, null, 'title_hi', 'x', 'text', null, false, false)$$, (select r #>> '{category,id}' from res where tag = 'root')), 'P0001', 'invalid_input', 'a key the search reads is reserved');
select throws_ok(format($$select api.admin_attribute_save(%L, null, 'size', 'Size', 'enum', array['a', 'a'], false, false)$$, (select r #>> '{category,id}' from res where tag = 'root')), 'P0001', 'invalid_input', 'duplicate enum options are refused');
select throws_ok(format($$select api.admin_attribute_save(%L, null, 'size', 'Size', 'enum', null, false, false)$$, (select r #>> '{category,id}' from res where tag = 'root')), 'P0001', 'invalid_input', 'an enum with no options is refused');
select throws_ok(format($$select api.admin_attribute_save(%L, null, 'size', 'Size', 'colour', null, false, false)$$, (select r #>> '{category,id}' from res where tag = 'root')), 'P0001', 'invalid_input', 'an unknown type is refused');
-- Hindi label and Hindi words of the choices (0282)
insert into res select 'attr_hi', api.admin_attribute_save((select (r #>> '{category,id}')::uuid from res where tag = 'root'), (select (r #>> '{attribute,id}')::uuid from res where tag = 'attr_enum'), 'colour', 'Colour', 'enum', array['red', 'blue'], true, true, 'रंग', array['लाल', 'नीला']);
select is((select r #>> '{attribute,label_hi}' from res where tag = 'attr_hi'), 'रंग', 'the Hindi label is saved');
select is((select r #>> '{attribute,enum_values_hi}' from res where tag = 'attr_hi'), '["लाल", "नीला"]', 'and the Hindi words of the choices, in order');
insert into res select 'attr_keep', api.admin_attribute_save((select (r #>> '{category,id}')::uuid from res where tag = 'root'), (select (r #>> '{attribute,id}')::uuid from res where tag = 'attr_enum'), 'colour', 'Colour', 'enum', array['red', 'blue'], true, true);
select is((select r #>> '{attribute,label_hi}' from res where tag = 'attr_keep'), 'रंग', 'a save that sends no Hindi (the old eight arguments) keeps the Hindi label');
select is((select r #>> '{attribute,enum_values_hi}' from res where tag = 'attr_keep'), '["लाल", "नीला"]', 'and the Hindi words');
select ok(api.admin_category_attributes((select (r #>> '{category,id}')::uuid from res where tag = 'root')) -> 'own' -> 0 ? 'label_hi' and api.admin_category_attributes((select (r #>> '{category,id}')::uuid from res where tag = 'root')) -> 'own' -> 0 ? 'enum_values_hi', 'the attribute list carries both Hindi keys');
select throws_ok(format($$select api.admin_attribute_save(%L, %L, 'colour', 'Colour', 'enum', array['red', 'blue'], true, true, null, array['लाल'])$$, (select r #>> '{category,id}' from res where tag = 'root'), (select r #>> '{attribute,id}' from res where tag = 'attr_enum')), 'P0001', 'invalid_input', 'a Hindi list of another length is refused');
select throws_ok(format($$select api.admin_attribute_save(%L, %L, 'colour', 'Colour', 'enum', array['red', 'blue'], true, true, null, array['लाल', ''])$$, (select r #>> '{category,id}' from res where tag = 'root'), (select r #>> '{attribute,id}' from res where tag = 'attr_enum')), 'P0001', 'invalid_input', 'an empty Hindi word is refused');
select throws_ok(format($$select api.admin_attribute_save(%L, null, 'note_x', 'Note', 'text', null, false, false, null, array['एक'])$$, (select r #>> '{category,id}' from res where tag = 'root')), 'P0001', 'invalid_input', 'Hindi choices on a text attribute are refused');
select throws_ok(format($$select api.admin_attribute_save(%L, null, 'note_y', 'Note', 'text', null, false, false, %L)$$, (select r #>> '{category,id}' from res where tag = 'root'), repeat('क', 81)), 'P0001', 'invalid_input', 'a Hindi label over 80 characters is refused');
insert into res select 'attr_change', api.admin_attribute_save((select (r #>> '{category,id}')::uuid from res where tag = 'root'), (select (r #>> '{attribute,id}')::uuid from res where tag = 'attr_enum'), 'colour', 'Colour', 'enum', array['red', 'blue', 'green'], true, true);
select is((select r #>> '{attribute,enum_values_hi}' from res where tag = 'attr_change'), null, 'changing the choices without a new Hindi list clears the old Hindi list');
select is((select r #>> '{attribute,label_hi}' from res where tag = 'attr_change'), 'रंग', 'but the Hindi label stays');
insert into res select 'attr_clear', api.admin_attribute_save((select (r #>> '{category,id}')::uuid from res where tag = 'root'), (select (r #>> '{attribute,id}')::uuid from res where tag = 'attr_enum'), 'colour', 'Colour', 'enum', array['red', 'blue', 'green'], true, true, '', null);
select is((select r #>> '{attribute,label_hi}' from res where tag = 'attr_clear'), null, 'an empty Hindi label clears it');
insert into res select 'attr_num', api.admin_attribute_save((select (r #>> '{category,id}')::uuid from res where tag = 'child'), null, 'length_cm', 'Length', 'number', array['ignored'], false, false);
select is((select r #>> '{attribute,enum_values}' from res where tag = 'attr_num'), null, 'options are dropped for a non-enum type');

-- a published product below the root holds a value
reset role;
update catalog.product set status = 'published', attributes = '{"colour":"red"}' where id = 'c0128000-0000-7000-8000-0000000000c1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
insert into res select 'attrs', api.admin_category_attributes((select (r #>> '{category,id}')::uuid from res where tag = 'root'));
select is((select (r #>> '{own,0,products_with_value}')::int from res where tag = 'attrs'), 1, 'the attribute list counts the products that hold a value');
insert into res select 'attrs_child', api.admin_category_attributes((select (r #>> '{category,id}')::uuid from res where tag = 'child'));
select is((select r #>> '{inherited,0,code}' from res where tag = 'attrs_child'), 'colour', 'a child lists the attributes it inherits');
select is((select r #>> '{inherited,0,from_category}' from res where tag = 'attrs_child'), 'Zz0128 Root', 'and where they come from');
select throws_ok(format($$select api.admin_attribute_save(%L, %L, 'colour', 'Colour', 'text', null, true, true)$$, (select r #>> '{category,id}' from res where tag = 'root'), (select r #>> '{attribute,id}' from res where tag = 'attr_enum')),
                 'P0001', 'attribute_in_use', 'a type change is refused while products hold a value');
select throws_ok(format($$select api.admin_attribute_save(%L, %L, 'colour', 'Colour', 'enum', array['blue', 'green'], true, true)$$, (select r #>> '{category,id}' from res where tag = 'root'), (select r #>> '{attribute,id}' from res where tag = 'attr_enum')),
                 'P0001', 'attribute_in_use', 'removing an option that products hold is refused');
select throws_ok(format($$select api.admin_attribute_save(%L, %L, 'hue', 'Colour', 'enum', array['red', 'blue'], true, true)$$, (select r #>> '{category,id}' from res where tag = 'root'), (select r #>> '{attribute,id}' from res where tag = 'attr_enum')),
                 'P0001', 'invalid_input', 'the code is fixed after creation');
select lives_ok(format($$select api.admin_attribute_save(%L, %L, 'colour', 'Colour (main)', 'enum', array['red', 'blue', 'green'], false, false)$$, (select r #>> '{category,id}' from res where tag = 'root'), (select r #>> '{attribute,id}' from res where tag = 'attr_enum')),
                 'adding an option, renaming and changing required and filterable are allowed');
select is((select required from catalog.attribute where code = 'colour' and category_id = (select (r #>> '{category,id}')::uuid from res where tag = 'root')), false, 'and applied');
select is((select attributes ->> 'colour' from catalog.product where id = 'c0128000-0000-7000-8000-0000000000c1'), 'red', 'the product keeps its value');
select throws_ok(format($$select api.admin_attribute_save(%L, %L, 'colour', 'Colour', 'enum', array['red'], true, true)$$, (select r #>> '{category,id}' from res where tag = 'child'), (select r #>> '{attribute,id}' from res where tag = 'attr_enum')),
                 'P0001', 'not_found', 'an attribute is edited only through its own category');
select throws_ok(format($$select api.admin_attribute_delete(%L, null)$$, (select r #>> '{attribute,id}' from res where tag = 'attr_enum')), 'P0001', 'reason_required', 'removing an attribute needs a reason');
insert into res select 'attr_del', api.admin_attribute_delete((select (r #>> '{attribute,id}')::uuid from res where tag = 'attr_enum'), 'not needed');
select is((select r ->> 'products_with_value' from res where tag = 'attr_del'), '1', 'removal reports how many products held a value');
select is((select count(*)::int from catalog.attribute where code = 'colour' and category_id = (select (r #>> '{category,id}')::uuid from res where tag = 'root')), 0, 'the attribute is gone');
select is((select attributes ->> 'colour' from catalog.product where id = 'c0128000-0000-7000-8000-0000000000c1'), 'red', 'and the stored value stays on the product');
select is((select count(*)::int from audit.audit_log where action in ('catalog.attribute.save', 'catalog.attribute.delete') and coalesce(after, before) ->> 'category_id' = (select r #>> '{category,id}' from res where tag = 'root')), 7, 'every attribute write has an audit row (3 earlier writes and the 4 Hindi saves of 0282)');

-- ============================================================================
-- F. HSN rates: propose, decide, maker-checker
-- ============================================================================
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_hsn_propose('99970001', 500, 0, now() - interval '1 day', 'GST notification 1')$$, 'P0001', 'valid_from_passed', 'a past start is refused');
select throws_ok($$select api.admin_hsn_propose('99', 500, 0, now() + interval '30 days', 'GST notification 1')$$, 'P0001', 'invalid_input', 'a short code is refused');
select throws_ok($$select api.admin_hsn_propose('99970001', 2900, 0, now() + interval '30 days', 'GST notification 1')$$, 'P0001', 'invalid_input', 'a rate above 2800 bps is refused');
select throws_ok($$select api.admin_hsn_propose('99970001', 500, 0, now() + interval '30 days', ' ')$$, 'P0001', 'invalid_input', 'a missing source is refused');
insert into res select 'p1', api.admin_hsn_propose('99970001', 500, 0, now() + interval '30 days', 'GST notification 1');
select is((select r ->> 'status' from res where tag = 'p1'), 'pending', 'a proposal is pending');
select throws_ok($$select api.admin_hsn_propose('99970001', 1200, 0, now() + interval '40 days', 'GST notification 2')$$, 'P0001', 'proposal_pending', 'one pending proposal per code');
select throws_ok(format($$select api.admin_hsn_decide(%s, 'approve', null)$$, (select r ->> 'id' from res where tag = 'p1')), 'P0001', 'forbidden', 'the maker role cannot decide');
select is((select (x ->> 'mine')::boolean from jsonb_array_elements(api.admin_hsn_proposals(null) -> 'items') x where (x ->> 'id') = (select r ->> 'id' from res where tag = 'p1')), true, 'the proposer sees mine = true');
select is((select array(select jsonb_object_keys(x) order by 1) from jsonb_array_elements(api.admin_hsn_proposals(null) -> 'items') x limit 1),
          array['cess_bps', 'created_at', 'decided_at', 'decision_reason', 'hsn_code', 'id', 'mine', 'rate_bps', 'source_ref', 'status', 'valid_from'], 'a proposal row names no staff member');
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a4","role":"authenticated","aal":"aal2"}', true);
select is((select (x ->> 'mine')::boolean from jsonb_array_elements(api.admin_hsn_proposals(null) -> 'items') x where (x ->> 'id') = (select r ->> 'id' from res where tag = 'p1')), false, 'the checker sees mine = false');
select throws_ok(format($$select api.admin_hsn_propose('99970003', 100, 0, now() + interval '30 days', 'x ref')$$), 'P0001', 'forbidden', 'the checker role cannot propose');
select throws_ok(format($$select api.admin_hsn_withdraw(%s)$$, (select r ->> 'id' from res where tag = 'p1')), 'P0001', 'forbidden', 'the checker role cannot withdraw');
select throws_ok(format($$select api.admin_hsn_decide(%s, 'reject', null)$$, (select r ->> 'id' from res where tag = 'p1')), 'P0001', 'reason_required', 'a rejection needs a reason');
select throws_ok(format($$select api.admin_hsn_decide(%s, 'maybe', null)$$, (select r ->> 'id' from res where tag = 'p1')), 'P0001', 'invalid_input', 'an unknown decision is refused');
insert into res select 'd1', api.admin_hsn_decide((select (r ->> 'id')::bigint from res where tag = 'p1'), 'approve', null);
select is((select r ->> 'status' from res where tag = 'd1'), 'approved', 'a different person approves');
select is((select (created_by <> approved_by)::text from catalog.hsn_rate where id = (select (r ->> 'hsn_rate_id')::bigint from res where tag = 'd1')), 'true', 'the rate row has maker != checker');
select is((select upper_inf(valid)::text from catalog.hsn_rate where id = (select (r ->> 'hsn_rate_id')::bigint from res where tag = 'd1')), 'true', 'and is open-ended');
select throws_ok(format($$select api.admin_hsn_decide(%s, 'approve', null)$$, (select r ->> 'id' from res where tag = 'p1')), 'P0001', 'invalid_state', 'a decided proposal cannot be decided again');

-- the same person cannot approve their own proposal, even a super_admin who holds both keys
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
insert into res select 'p2', api.admin_hsn_propose('99970002', 300, 0, now() + interval '30 days', 'GST notification 3');
select throws_ok(format($$select api.admin_hsn_decide(%s, 'approve', null)$$, (select r ->> 'id' from res where tag = 'p2')), 'P0001', 'maker_checker', 'a super_admin cannot approve their own proposal');
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a6","role":"authenticated","aal":"aal2"}', true);
insert into res select 'd2', api.admin_hsn_decide((select (r ->> 'id')::bigint from res where tag = 'p2'), 'reject', 'wrong rate');
select is((select r ->> 'status' from res where tag = 'd2'), 'rejected', 'another super_admin can reject it');
select is((select decision_reason from catalog.hsn_rate_change where id = (select (r ->> 'id')::bigint from res where tag = 'p2')), 'wrong rate', 'with the reason');
select is((select count(*)::int from catalog.hsn_rate where hsn_code = '99970002'), 0, 'a rejected proposal creates no rate');
select is((select (x ->> 'valid_to') is null from jsonb_array_elements(api.admin_hsn_rates('99970001', null, 10, null) -> 'items') x limit 1), true, 'the rate list shows the open row');
select is((select x ->> 'status' from jsonb_array_elements(api.admin_hsn_rates('99970001', null, 10, null) -> 'items') x limit 1), 'scheduled', 'a future row is scheduled');

-- a second rate for the same code closes the first at its start
reset role;
update catalog.hsn_rate set valid = tstzrange(now() - interval '10 days', null, '[)') where hsn_code = '99970001';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select is((select x ->> 'status' from jsonb_array_elements(api.admin_hsn_rates('99970001', null, 10, null) -> 'items') x limit 1), 'active', 'a row that has started is active');
select throws_ok($$select api.admin_hsn_propose('99970001', 500, 0, now() + interval '30 days', 'GST notification 4')$$, 'P0001', 'no_change', 'the same rate as the open row is refused');
select throws_ok($$select api.admin_hsn_propose('99970001', 1200, 0, now() - interval '30 days', 'GST notification 4')$$, 'P0001', 'valid_from_passed', 'a past start is refused for a change too');
insert into res select 'p3', api.admin_hsn_propose('99970001', 1200, 100, now() + interval '20 days', 'GST notification 4');
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a4","role":"authenticated","aal":"aal2"}', true);
insert into res select 'd3', api.admin_hsn_decide((select (r ->> 'id')::bigint from res where tag = 'p3'), 'approve', null);
select is((select count(*)::int from catalog.hsn_rate where hsn_code = '99970001'), 2, 'the code now has two rows');
select ok((select not upper_inf(valid) and upper(valid) = (select valid_from from catalog.hsn_rate_change where id = (select (r ->> 'id')::bigint from res where tag = 'p3'))
             from catalog.hsn_rate where hsn_code = '99970001' and rate_bps = 500), 'the old row was closed at the new start (never edited otherwise)');
select is((select rate_bps from catalog.hsn_rate where hsn_code = '99970001' and upper_inf(valid)), 1200, 'and the new row is the open one');
select is((select count(*)::int from jsonb_array_elements(api.admin_hsn_rates('99970001', null, 10, null) -> 'items')), 2, 'both rows are listed');
select is((select api.admin_hsn_rates('99970001', null, 1, null) #>> '{next,code}'), '99970001', 'a page of one has a next cursor');
select is((select jsonb_array_length(api.admin_hsn_rates('99970001', null, 1, api.admin_hsn_rates('99970001', null, 1, null) -> 'next') -> 'items')), 1, 'and the next page has the other row');
select is((select count(*)::int from jsonb_array_elements(api.admin_hsn_rates('99970001', 'expired', 10, null) -> 'items')), 0, 'the status filter works');

-- an overlap with the latest row, a withdrawal, and an approval that comes too late
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_hsn_propose('99970001', 900, 0, now() + interval '5 days', 'GST notification 5')$$, 'P0001', 'overlaps_existing', 'a start before the latest row begins is refused');
insert into res select 'p4', api.admin_hsn_propose('99970003', 900, 0, now() + interval '5 days', 'GST notification 6');
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_hsn_withdraw(%s)$$, (select r ->> 'id' from res where tag = 'p4')), 'P0001', 'not_found', 'only the proposer can withdraw');
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select is((select api.admin_hsn_withdraw((select (r ->> 'id')::bigint from res where tag = 'p4')) ->> 'status'), 'withdrawn', 'the proposer withdraws');
insert into res select 'p5', api.admin_hsn_propose('99970003', 900, 0, now() + interval '5 days', 'GST notification 6');
reset role;
update catalog.hsn_rate_change set valid_from = now() - interval '1 hour' where id = (select (r ->> 'id')::bigint from res where tag = 'p5');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0128000-0000-7000-8000-0000000000a4","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_hsn_decide(%s, 'approve', null)$$, (select r ->> 'id' from res where tag = 'p5')), 'P0001', 'valid_from_passed', 'an approval after the start date is refused (no retroactive rate)');
select throws_ok(format($$select api.admin_hsn_decide(%s, 'approve', null)$$, (select r ->> 'id' from res where tag = 'p4')), 'P0001', 'invalid_state', 'a withdrawn proposal cannot be decided');

-- audit rows, no personal value
reset role;
select is((select array_agg(distinct action order by action) from audit.audit_log where action like 'catalog.hsn.%' and target_type = 'catalog.hsn_rate_change'
            and at >= now()),
          array['catalog.hsn.approve', 'catalog.hsn.propose', 'catalog.hsn.reject', 'catalog.hsn.withdraw'], 'every HSN write has an audit row');
select is((select count(*)::int from audit.audit_log where action = 'catalog.hsn.approve' and target_id in (select (r ->> 'id') from res where tag in ('p1', 'p3'))), 2, 'two approvals were audited');
select ok(not exists (select 1 from audit.audit_log a where a.action like 'catalog.%' and a.at >= now()
                        and (coalesce(a.after, '{}'::jsonb) || coalesce(a.before, '{}'::jsonb)) ?| array['phone', 'email', 'name_of_staff', 'user_id']), 'no audit row holds a personal key');

select * from finish();
rollback;
