-- pgTAP: banned words, flag on review entry, staff takedown and lift (migration 0252, DBSCHEMA C-255). Rolled back.
--   Staff (c0252000-...-00a?): a1 catalog_moderator, a2 ops_admin (no keys), a3 super_admin. Seller owners b1 (shop e1), b2 (shop e2).
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api'::name, f, 'api.' || f || ' exists')
  from unnest(array['admin_banned_keywords_list', 'admin_banned_keyword_add', 'admin_banned_keyword_remove', 'moderation_flags', 'moderation_find_products',
                    'moderation_takedown_state', 'admin_product_takedown', 'admin_product_lift_takedown']) f;
select is(has_function_privilege(r.rname, f.sig, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.sig)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected),
       (values ('api.admin_banned_keywords_list()'), ('api.admin_banned_keyword_add(text, text)'), ('api.admin_banned_keyword_remove(uuid, text)'),
               ('api.moderation_flags(uuid[])'), ('api.moderation_find_products(text, text)'), ('api.moderation_takedown_state(uuid)'),
               ('api.admin_product_takedown(uuid, text, int)'), ('api.admin_product_lift_takedown(uuid, text, int)')) f(sig);
select is(has_table_privilege('authenticated', 'catalog.banned_keyword', 'SELECT'), false, 'the keyword table has no client grant');
select is(has_table_privilege('authenticated', 'catalog.product_flag', 'SELECT'), false, 'the flag table has no client grant');
select ok((select pg_get_constraintdef(oid) like '%product_taken_down%' and pg_get_constraintdef(oid) like '%order_new%' from pg_constraint
            where conrelid = 'notify.seller_notification'::regclass and conname = 'seller_notification_kind_check'), 'the new kind joined the existing ones');

insert into auth.users (id, email)
select u.id::uuid, 'pgt-0252-' || right(u.id, 2) || '@korza.internal'
  from (values ('c0252000-0000-7000-8000-0000000000a1'), ('c0252000-0000-7000-8000-0000000000a2'), ('c0252000-0000-7000-8000-0000000000a3'),
               ('c0252000-0000-7000-8000-0000000000b1'), ('c0252000-0000-7000-8000-0000000000b2')) u(id);
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('c0252000-0000-7000-8000-0000000000a1', 'catalog_moderator'), ('c0252000-0000-7000-8000-0000000000a2', 'ops_admin'),
               ('c0252000-0000-7000-8000-0000000000a3', 'super_admin')) as u(uid, code)
  join identity.role r on r.code = u.code;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by, created_by) values
  ('c0252000-0000-7000-8000-0000000000e1', 'c0252000-0000-7000-8000-0000000000b1', 'Zz0252 One', 'zz0252-one', 'B', '08', 'approved', now(), 'c0252000-0000-7000-8000-0000000000a1', 'c0252000-0000-7000-8000-0000000000b1'),
  ('c0252000-0000-7000-8000-0000000000e2', 'c0252000-0000-7000-8000-0000000000a1', 'Zz0252 Two', 'zz0252-two', 'B', '08', 'approved', now(), 'c0252000-0000-7000-8000-0000000000a3', 'c0252000-0000-7000-8000-0000000000a1');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'c0252000-0000-7000-8000-0000000000b1'::uuid, r.id, 'c0252000-0000-7000-8000-0000000000e1'::uuid, '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'seller_owner';
insert into catalog.category (id, slug, name) values ('c0252000-0000-7000-8000-0000000000c1', 'zz0252-cat', 'Zz0252 Cat');
insert into catalog.product (id, seller_id, category_id, title, description, hsn_code, status, version) values
  ('c0252000-0000-7000-8000-0000000000f1', 'c0252000-0000-7000-8000-0000000000e1', 'c0252000-0000-7000-8000-0000000000c1', 'Zz0252 Clean mug', 'A plain clay mug', '6912', 'draft', 1),
  ('c0252000-0000-7000-8000-0000000000f2', 'c0252000-0000-7000-8000-0000000000e1', 'c0252000-0000-7000-8000-0000000000c1', 'Zz0252 Fake Gucci bag', 'looks real', '6912', 'draft', 1),
  ('c0252000-0000-7000-8000-0000000000f3', 'c0252000-0000-7000-8000-0000000000e1', 'c0252000-0000-7000-8000-0000000000c1', 'Zz0252 Published pot', 'Pot with a MIRACLE cure', '6912', 'published', 3),
  ('c0252000-0000-7000-8000-0000000000f4', 'c0252000-0000-7000-8000-0000000000e2', 'c0252000-0000-7000-8000-0000000000c1', 'Zz0252 Own shop pot', 'x', '6912', 'published', 2);
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at) values
  ('c0252000-0000-7000-8000-0000000000d3', 'c0252000-0000-7000-8000-0000000000f3', 'c0252000-0000-7000-8000-0000000000e1', 'zz0252-pot', 'live', now()),
  ('c0252000-0000-7000-8000-0000000000d4', 'c0252000-0000-7000-8000-0000000000f4', 'c0252000-0000-7000-8000-0000000000e2', 'zz0252-own', 'live', now());
grant usage on schema catalog, audit, notify to authenticated;
grant select on audit.audit_log to authenticated;
create policy t0252_read on audit.audit_log for select to authenticated using (true);

set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_banned_keywords_list()$$, 'P0001', 'not_authenticated', 'list: no token');
select set_config('request.jwt.claims', '{"sub":"c0252000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_banned_keywords_list()$$, 'P0001', 'forbidden', 'list: ops_admin');
select throws_ok($$select api.admin_banned_keyword_add('gucci', null)$$, 'P0001', 'forbidden', 'add: ops_admin');
select throws_ok($$select api.moderation_flags(array[]::uuid[])$$, 'P0001', 'forbidden', 'flags: ops_admin');
select throws_ok($$select api.admin_product_takedown('c0252000-0000-7000-8000-0000000000f3', 'Counterfeit claim', 3)$$, 'P0001', 'forbidden', 'takedown: ops_admin');
select set_config('request.jwt.claims', '{"sub":"c0252000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_banned_keywords_list()$$, 'P0001', 'forbidden', 'list: aal1');
select throws_ok($$select api.admin_product_takedown('c0252000-0000-7000-8000-0000000000f3', 'Counterfeit claim', 3)$$, 'P0001', 'forbidden', 'takedown: aal1');
select set_config('request.jwt.claims', '{"sub":"c0252000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);

-- no word is seeded
select is(jsonb_array_length(api.admin_banned_keywords_list() -> 'items'), 0, 'nothing is seeded');
select throws_ok($$select api.admin_banned_keyword_add('x', null)$$, 'P0001', 'invalid_input', 'add: one character');
select is(api.admin_banned_keyword_add('  GUCCI ', 'brand we cannot sell') ->> 'word', 'gucci', 'add: lower-cased and trimmed');
select throws_ok($$select api.admin_banned_keyword_add('gucci', null)$$, 'P0001', 'keyword_exists', 'add: a duplicate');
select is((select array(select jsonb_object_keys(api.admin_banned_keyword_add('miracle cure', null)) order by 1)), array['by_you', 'created_at', 'id', 'note', 'word'], 'add: key set');
select is((select array(select jsonb_object_keys(api.admin_banned_keywords_list()) order by 1)), array['items', 'limit'], 'list: key set');
select is((select array(select jsonb_object_keys(api.admin_banned_keywords_list() -> 'items' -> 0) order by 1)), array['by_you', 'created_at', 'id', 'note', 'word'], 'list: item key set');
select is((select count(*)::int from audit.audit_log where action = 'catalog.banned_keyword.add' and after ->> 'word' = 'gucci'), 1, 'add: audit row');

-- flagging on entry to review (no word blocks a status change)
reset role;
update catalog.product set status = 'in_review' where id in ('c0252000-0000-7000-8000-0000000000f1', 'c0252000-0000-7000-8000-0000000000f2');
select is((select status from catalog.product where id = 'c0252000-0000-7000-8000-0000000000f2'), 'in_review', 'a flagged product still enters review');
select is((select count(*)::int from catalog.product_flag where product_id = 'c0252000-0000-7000-8000-0000000000f1'), 0, 'a clean product has no flag');
select is((select words from catalog.product_flag where product_id = 'c0252000-0000-7000-8000-0000000000f2'), array['gucci'], 'the title match is case-insensitive');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0252000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select is((select array(select jsonb_object_keys(api.moderation_flags(array['c0252000-0000-7000-8000-0000000000f2']::uuid[]) -> 'flags' -> 0) order by 1)), array['product_id', 'words'], 'flags: key set');
select is(jsonb_array_length(api.moderation_flags(array['c0252000-0000-7000-8000-0000000000f1', 'c0252000-0000-7000-8000-0000000000f2']::uuid[]) -> 'flags'), 1, 'flags: only the flagged one');
select throws_ok($$select api.moderation_flags(array(select gen_random_uuid() from generate_series(1, 51)))$$, 'P0001', 'invalid_input', 'flags: more than 50 ids');
-- a description match, then a resubmission with the word removed clears the flag
reset role;
update catalog.product set status = 'draft' where id = 'c0252000-0000-7000-8000-0000000000f2';
update catalog.product set title = 'Zz0252 Clay bag', description = 'a miracle cure for all' where id = 'c0252000-0000-7000-8000-0000000000f2';
update catalog.product set status = 'in_review' where id = 'c0252000-0000-7000-8000-0000000000f2';
select is((select words from catalog.product_flag where product_id = 'c0252000-0000-7000-8000-0000000000f2'), array['miracle cure'], 'the description is scanned too');
update catalog.product set status = 'rejected' where id = 'c0252000-0000-7000-8000-0000000000f2';
update catalog.product set description = 'a bag' where id = 'c0252000-0000-7000-8000-0000000000f2';
update catalog.product set status = 'in_review' where id = 'c0252000-0000-7000-8000-0000000000f2';
select is((select count(*)::int from catalog.product_flag where product_id = 'c0252000-0000-7000-8000-0000000000f2'), 0, 'a clean resubmission clears the flag');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0252000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);

-- remove
select throws_ok($$select api.admin_banned_keyword_remove((select (api.admin_banned_keywords_list() -> 'items' -> 0 ->> 'id')::uuid), 'x')$$, 'P0001', 'invalid_input', 'remove: short reason');
select throws_ok($$select api.admin_banned_keyword_remove(gen_random_uuid(), 'Not needed any more')$$, 'P0001', 'not_found', 'remove: unknown');
select is(api.admin_banned_keyword_remove((select (x ->> 'id')::uuid from jsonb_array_elements(api.admin_banned_keywords_list() -> 'items') x where x ->> 'word' = 'miracle cure'), 'Not needed any more') ->> 'removed', 'true', 'remove');
select is((select count(*)::int from audit.audit_log where action = 'catalog.banned_keyword.remove' and reason = 'Not needed any more'), 1, 'remove: audit row with reason');

-- find
select throws_ok($$select api.moderation_find_products('a', null)$$, 'P0001', 'invalid_input', 'find: one character');
select throws_ok($$select api.moderation_find_products('pot', 'draft')$$, 'P0001', 'invalid_input', 'find: a draft cannot be searched');
select is(jsonb_array_length(api.moderation_find_products('published pot', null) -> 'items'), 1, 'find: by title');
select is((select array(select jsonb_object_keys(api.moderation_find_products('published pot', null) -> 'items' -> 0) order by 1)), array['product_id', 'seller', 'status', 'title', 'version'], 'find: key set');
select is(jsonb_array_length(api.moderation_find_products('zz0252 _lay', null) -> 'items'), 0, 'find: an underscore is literal');

-- takedown
select throws_ok($$select api.admin_product_takedown('c0252000-0000-7000-8000-0000000000f3', 'no', 3)$$, 'P0001', 'invalid_input', 'takedown: short reason');
select throws_ok($$select api.admin_product_takedown('c0252000-0000-7000-8000-0000000000ff', 'Counterfeit claim', 3)$$, 'P0001', 'not_found', 'takedown: unknown');
select throws_ok($$select api.admin_product_takedown('c0252000-0000-7000-8000-0000000000f4', 'Counterfeit claim', 2)$$, 'P0001', 'maker_checker', 'takedown: not on a shop you own');
select throws_ok($$select api.admin_product_takedown('c0252000-0000-7000-8000-0000000000f1', 'Counterfeit claim', 2)$$, 'P0001', 'invalid_state', 'takedown: only a published product');
select throws_ok($$select api.admin_product_takedown('c0252000-0000-7000-8000-0000000000f3', 'Counterfeit claim', 2)$$, 'P0001', 'stale_version', 'takedown: stale version');
select is(api.moderation_takedown_state('c0252000-0000-7000-8000-0000000000f3') ->> 'taken_down', 'false', 'state: not taken down');
select is((select array(select jsonb_object_keys(api.admin_product_takedown('c0252000-0000-7000-8000-0000000000f3', 'Counterfeit claim, see ticket 12', 3)) order by 1)), array['product_id', 'status', 'version'], 'takedown: key set');
reset role;
select is((select status from catalog.product where id = 'c0252000-0000-7000-8000-0000000000f3'), 'paused', 'takedown: the product is paused');
select is((select paused_reason from catalog.listing where product_id = 'c0252000-0000-7000-8000-0000000000f3'), 'compliance', 'takedown: the listing is paused for compliance');
select is((select review_reason from catalog.product where id = 'c0252000-0000-7000-8000-0000000000f3'), 'Counterfeit claim, see ticket 12', 'takedown: the reason is kept');
select is((select count(*)::int from notify.seller_notification where seller_id = 'c0252000-0000-7000-8000-0000000000e1' and kind = 'product_taken_down' and params ->> 'reason' = 'Counterfeit claim, see ticket 12'), 1, 'takedown: the shop is told in-app');
select is((select count(*)::int from audit.audit_log where action = 'catalog.product.takedown' and target_id = 'c0252000-0000-7000-8000-0000000000f3' and reason = 'Counterfeit claim, see ticket 12'), 1, 'takedown: audit row');
select is((select count(*)::int from jsonb_array_elements(api.list_products() -> 'items') x where x ->> 'title' = 'Zz0252 Published pot'), 0, 'takedown: out of public view');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0252000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select is(api.moderation_takedown_state('c0252000-0000-7000-8000-0000000000f3') ->> 'taken_down', 'true', 'state: taken down');
select is((select array(select jsonb_object_keys(api.moderation_takedown_state('c0252000-0000-7000-8000-0000000000f3')) order by 1)), array['at', 'by_you', 'reason', 'status', 'taken_down', 'version'], 'state: key set');
select is(api.moderation_takedown_state('c0252000-0000-7000-8000-0000000000f3') ->> 'by_you', 'true', 'state: by you');
-- the shop cannot resume it
select set_config('request.jwt.claims', '{"sub":"c0252000-0000-7000-8000-0000000000b1","role":"authenticated"}', true);
select throws_ok($$select api.seller_change_product_status('c0252000-0000-7000-8000-0000000000f3', 'resume', 4, 'z0252-r1')$$, 'P0001', 'invalid_state', 'the shop cannot resume a taken-down product');
select set_config('request.jwt.claims', '{"sub":"c0252000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
-- lift
select throws_ok($$select api.admin_product_lift_takedown('c0252000-0000-7000-8000-0000000000f1', 'Appeal accepted', 2)$$, 'P0001', 'invalid_state', 'lift: only a taken-down product');
select throws_ok($$select api.admin_product_lift_takedown('c0252000-0000-7000-8000-0000000000f3', 'Appeal accepted', 3)$$, 'P0001', 'stale_version', 'lift: stale version');
select is(api.admin_product_lift_takedown('c0252000-0000-7000-8000-0000000000f3', 'Appeal accepted', 4) ->> 'status', 'in_review', 'lift: back to the queue');
select is(api.moderation_takedown_state('c0252000-0000-7000-8000-0000000000f3') ->> 'taken_down', 'false', 'state: no longer taken down');
select is((select count(*)::int from audit.audit_log where action = 'catalog.product.takedown_lift' and reason = 'Appeal accepted'), 1, 'lift: audit row');

select * from finish();
rollback;
