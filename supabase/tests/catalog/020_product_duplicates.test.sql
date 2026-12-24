-- pgTAP: duplicate products in one shop (migration 0253, DBSCHEMA C-256). Rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api'::name, f, 'api.' || f || ' exists') from unnest(array['admin_duplicate_groups', 'admin_mark_duplicate']) f;
select is(has_function_privilege(r.rname, f.sig, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.sig)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected),
       (values ('api.admin_duplicate_groups(uuid)'), ('api.admin_mark_duplicate(uuid, uuid, text, int)')) f(sig);
select is(has_table_privilege('authenticated', 'catalog.product_duplicate', 'SELECT'), false, 'the mark table has no client grant');
select is(has_function_privilege('authenticated', 'catalog.norm_title(text)', 'EXECUTE'), false, 'norm_title is internal');
select is(catalog.norm_title('  Blue,  CLAY pot! '), 'blue clay pot', 'normaliser: case, punctuation, spaces');
select is(catalog.norm_title('नीला  मटका'), 'नीला मटका', 'normaliser keeps Devanagari');
select ok((select pg_get_constraintdef(oid) like '%product_marked_duplicate%' and pg_get_constraintdef(oid) like '%order_new%' from pg_constraint
            where conrelid = 'notify.seller_notification'::regclass and conname = 'seller_notification_kind_check'), 'the new kind joined the existing ones');

insert into auth.users (id, email)
select u.id::uuid, 'pgt-0253-' || right(u.id, 2) || '@korza.internal'
  from (values ('c0253000-0000-7000-8000-0000000000a1'), ('c0253000-0000-7000-8000-0000000000a2'), ('c0253000-0000-7000-8000-0000000000a3'),
               ('c0253000-0000-7000-8000-0000000000b1'), ('c0253000-0000-7000-8000-0000000000b2')) u(id);
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('c0253000-0000-7000-8000-0000000000a1', 'catalog_moderator'), ('c0253000-0000-7000-8000-0000000000a2', 'ops_admin'),
               ('c0253000-0000-7000-8000-0000000000a3', 'super_admin')) as u(uid, code)
  join identity.role r on r.code = u.code;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by, created_by) values
  ('c0253000-0000-7000-8000-0000000000e1', 'c0253000-0000-7000-8000-0000000000b1', 'Zz0253 One', 'zz0253-one', 'B', '08', 'approved', now(), 'c0253000-0000-7000-8000-0000000000a1', 'c0253000-0000-7000-8000-0000000000b1'),
  ('c0253000-0000-7000-8000-0000000000e2', 'c0253000-0000-7000-8000-0000000000b2', 'Zz0253 Two', 'zz0253-two', 'B', '08', 'approved', now(), 'c0253000-0000-7000-8000-0000000000a1', 'c0253000-0000-7000-8000-0000000000b2'),
  ('c0253000-0000-7000-8000-0000000000e3', 'c0253000-0000-7000-8000-0000000000a1', 'Zz0253 Own', 'zz0253-own', 'B', '08', 'approved', now(), 'c0253000-0000-7000-8000-0000000000a3', 'c0253000-0000-7000-8000-0000000000a1');
insert into catalog.category (id, slug, name) values ('c0253000-0000-7000-8000-0000000000c1', 'zz0253-cat', 'Zz0253 Cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status, version, created_at) values
  ('c0253000-0000-7000-8000-0000000000f1', 'c0253000-0000-7000-8000-0000000000e1', 'c0253000-0000-7000-8000-0000000000c1', 'Zz0253 Clay Pot', '6912', 'published', 3, now() - interval '3 days'),
  ('c0253000-0000-7000-8000-0000000000f2', 'c0253000-0000-7000-8000-0000000000e1', 'c0253000-0000-7000-8000-0000000000c1', 'zz0253  clay pot!', '6912', 'draft', 1, now() - interval '2 days'),
  ('c0253000-0000-7000-8000-0000000000f3', 'c0253000-0000-7000-8000-0000000000e1', 'c0253000-0000-7000-8000-0000000000c1', 'Zz0253 Other pot', '6912', 'draft', 1, now()),
  ('c0253000-0000-7000-8000-0000000000f4', 'c0253000-0000-7000-8000-0000000000e2', 'c0253000-0000-7000-8000-0000000000c1', 'Zz0253 Clay Pot', '6912', 'published', 1, now()),
  ('c0253000-0000-7000-8000-0000000000f5', 'c0253000-0000-7000-8000-0000000000e3', 'c0253000-0000-7000-8000-0000000000c1', 'Zz0253 Mine', '6912', 'draft', 1, now()),
  ('c0253000-0000-7000-8000-0000000000f6', 'c0253000-0000-7000-8000-0000000000e3', 'c0253000-0000-7000-8000-0000000000c1', 'Zz0253 Mine', '6912', 'draft', 1, now()),
  ('c0253000-0000-7000-8000-0000000000f7', 'c0253000-0000-7000-8000-0000000000e2', 'c0253000-0000-7000-8000-0000000000c1', 'Zz0253 Gone', '6912', 'archived', 2, now()),
  ('c0253000-0000-7000-8000-0000000000f8', 'c0253000-0000-7000-8000-0000000000e2', 'c0253000-0000-7000-8000-0000000000c1', 'Zz0253 Gone', '6912', 'draft', 1, now());
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at) values
  ('c0253000-0000-7000-8000-0000000000d1', 'c0253000-0000-7000-8000-0000000000f1', 'c0253000-0000-7000-8000-0000000000e1', 'zz0253-live', 'live', now());
grant usage on schema catalog, audit, notify to authenticated;
grant select on audit.audit_log to authenticated;
grant select on notify.seller_notification to authenticated;
create policy t0253_read on audit.audit_log for select to authenticated using (true);

set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_duplicate_groups()$$, 'P0001', 'not_authenticated', 'groups: no token');
select throws_ok($$select api.admin_mark_duplicate('c0253000-0000-7000-8000-0000000000f2', 'c0253000-0000-7000-8000-0000000000f1', 'same product twice', 1)$$, 'P0001', 'not_authenticated', 'mark: no token');
select set_config('request.jwt.claims', '{"sub":"c0253000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_duplicate_groups()$$, 'P0001', 'forbidden', 'groups: ops_admin');
select throws_ok($$select api.admin_mark_duplicate('c0253000-0000-7000-8000-0000000000f2', 'c0253000-0000-7000-8000-0000000000f1', 'same product twice', 1)$$, 'P0001', 'forbidden', 'mark: ops_admin');
select set_config('request.jwt.claims', '{"sub":"c0253000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_duplicate_groups()$$, 'P0001', 'forbidden', 'groups: aal1');
select throws_ok($$select api.admin_mark_duplicate('c0253000-0000-7000-8000-0000000000f2', 'c0253000-0000-7000-8000-0000000000f1', 'same product twice', 1)$$, 'P0001', 'forbidden', 'mark: aal1');
select set_config('request.jwt.claims', '{"sub":"c0253000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);

-- groups: only the same shop and same normalised title; archived products are left out
select is((select jsonb_array_length(g->'products') from jsonb_array_elements(api.admin_duplicate_groups('c0253000-0000-7000-8000-0000000000e1')->'groups') g), 2, 'one group of two in shop one');
select is(jsonb_array_length(api.admin_duplicate_groups('c0253000-0000-7000-8000-0000000000e1')->'groups'), 1, 'shop one has exactly one group');
select is(jsonb_array_length(api.admin_duplicate_groups('c0253000-0000-7000-8000-0000000000e2')->'groups'), 0, 'shop two: a same title in another shop and an archived twin are not duplicates');
select is((api.admin_duplicate_groups('c0253000-0000-7000-8000-0000000000e1')->'groups'->0->'products'->0->>'product_id'), 'c0253000-0000-7000-8000-0000000000f1', 'oldest first');
select is((select array_agg(k order by k) from jsonb_object_keys(api.admin_duplicate_groups('c0253000-0000-7000-8000-0000000000e1')) k), array['groups', 'recent', 'total_groups', 'truncated'], 'key set of the groups answer');
select is((select array_agg(k order by k) from jsonb_object_keys(api.admin_duplicate_groups('c0253000-0000-7000-8000-0000000000e1')->'groups'->0->'products'->0) k),
          array['created_at', 'product_id', 'status', 'title', 'version'], 'key set of a group product');

-- refusals
select throws_ok($$select api.admin_mark_duplicate('c0253000-0000-7000-8000-0000000000f2', 'c0253000-0000-7000-8000-0000000000f2', 'same product twice', 1)$$, 'P0001', 'invalid_input', 'same product');
select throws_ok($$select api.admin_mark_duplicate('c0253000-0000-7000-8000-0000000000f2', 'c0253000-0000-7000-8000-0000000000f1', 'no', 1)$$, 'P0001', 'invalid_input', 'short reason');
select throws_ok($$select api.admin_mark_duplicate('c0253000-0000-7000-8000-0000000000f2', '00000000-0000-7000-8000-00000000dead', 'same product twice', 1)$$, 'P0001', 'not_found', 'unknown kept product');
select throws_ok($$select api.admin_mark_duplicate('c0253000-0000-7000-8000-0000000000f4', 'c0253000-0000-7000-8000-0000000000f1', 'same product twice', 1)$$, 'P0001', 'different_shop', 'no cross-shop merge');
select throws_ok($$select api.admin_mark_duplicate('c0253000-0000-7000-8000-0000000000f3', 'c0253000-0000-7000-8000-0000000000f1', 'same product twice', 1)$$, 'P0001', 'titles_differ', 'titles differ');
select throws_ok($$select api.admin_mark_duplicate('c0253000-0000-7000-8000-0000000000f8', 'c0253000-0000-7000-8000-0000000000f7', 'same product twice', 1)$$, 'P0001', 'invalid_state', 'archived kept product');
select throws_ok($$select api.admin_mark_duplicate('c0253000-0000-7000-8000-0000000000f6', 'c0253000-0000-7000-8000-0000000000f5', 'same product twice', 1)$$, 'P0001', 'maker_checker', 'staff member who owns the shop');
select throws_ok($$select api.admin_mark_duplicate('c0253000-0000-7000-8000-0000000000f2', 'c0253000-0000-7000-8000-0000000000f1', 'same product twice', 9)$$, 'P0001', 'stale_version', 'stale version');
reset role;
select is((select count(*)::int from catalog.product_duplicate), 0, 'refusals wrote nothing');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0253000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);

-- happy path: the live product is archived, the other stays
select is(api.admin_mark_duplicate('c0253000-0000-7000-8000-0000000000f1', 'c0253000-0000-7000-8000-0000000000f2', 'same product listed twice', 3),
          jsonb_build_object('product_id', 'c0253000-0000-7000-8000-0000000000f1', 'status', 'archived', 'version', 4, 'kept_id', 'c0253000-0000-7000-8000-0000000000f2'), 'mark answer');
reset role;
select is((select status from catalog.product where id = 'c0253000-0000-7000-8000-0000000000f1'), 'archived', 'duplicate archived');
select is((select version from catalog.product where id = 'c0253000-0000-7000-8000-0000000000f1'), 4, 'version bumped');
select is((select status from catalog.listing where id = 'c0253000-0000-7000-8000-0000000000d1'), 'delisted', 'its live listing delisted');
select is((select status from catalog.product where id = 'c0253000-0000-7000-8000-0000000000f2'), 'draft', 'the kept product is untouched');
select is((select kept_id from catalog.product_duplicate where duplicate_id = 'c0253000-0000-7000-8000-0000000000f1'), 'c0253000-0000-7000-8000-0000000000f2'::uuid, 'link recorded');
select is((select count(*)::int from audit.audit_log where action = 'catalog.product.mark_duplicate' and target_id = 'c0253000-0000-7000-8000-0000000000f1'
             and reason = 'same product listed twice' and after->>'kept_product_id' = 'c0253000-0000-7000-8000-0000000000f2'), 1, 'one audit row with reason and link');
select is((select count(*)::int from notify.seller_notification where seller_id = 'c0253000-0000-7000-8000-0000000000e1' and kind = 'product_marked_duplicate'), 1, 'seller notified once');
select is((select count(*)::int from platform.outbox_event where event_type = 'product.marked_duplicate' and aggregate_id = 'c0253000-0000-7000-8000-0000000000f1'), 1, 'outbox event');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0253000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_mark_duplicate('c0253000-0000-7000-8000-0000000000f1', 'c0253000-0000-7000-8000-0000000000f2', 'same product listed twice', 4)$$, 'P0001', 'invalid_state', 'cannot mark twice');
select is(jsonb_array_length(api.admin_duplicate_groups('c0253000-0000-7000-8000-0000000000e1')->'groups'), 0, 'the group is gone once one is archived');
select is((api.admin_duplicate_groups()->'recent'->0->>'kept_id'), 'c0253000-0000-7000-8000-0000000000f2', 'recent marks list the link');
select is((api.admin_duplicate_groups()->'recent'->0->>'by_you')::boolean, true, 'by_you');

select * from finish();
rollback;
