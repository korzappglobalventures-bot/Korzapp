-- pgTAP: undo of a pause or an archive (0284, C-284). Rolled back.
-- Users: 01 owner of S1 (approved), 02 owner of S2 (approved). Products (S1): 1 published and live, 2 draft, 3 paused by a moderator (listing reason compliance),
-- 4 published and live (for the time and edit checks), 5 published and live (for the second-undo check).
-- Inside one transaction now() never moves, so the 120-second window and "edited since" are tested by changing the stored audit time or the product's updated_at.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures (as the migrating role) ----------
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by) values
  ('5e840000-0000-7000-8000-000000000001', '0a840000-0000-7000-8000-000000000001', 'Undo One', 'pgt-undo-one', 'B', '08', 'approved', now(), '0a840000-0000-7000-8000-0000000000a2'),
  ('5e840000-0000-7000-8000-000000000002', '0a840000-0000-7000-8000-000000000002', 'Undo Two', 'pgt-undo-two', 'B', '08', 'approved', now(), '0a840000-0000-7000-8000-0000000000a2');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a840000-0000-7000-8000-000000000001', '5e840000-0000-7000-8000-000000000001'),
               ('0a840000-0000-7000-8000-000000000002', '5e840000-0000-7000-8000-000000000002')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into catalog.category (id, slug, name) values ('ca840000-0000-7000-8000-000000000001', 'pgt-undo-cat', 'Undo Cat');
insert into catalog.product (id, seller_id, category_id, title, attributes, hsn_code, origin_country, status)
select ('de840000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, '5e840000-0000-7000-8000-000000000001', 'ca840000-0000-7000-8000-000000000001',
       'Undo item ' || n, '{}', '6109', 'IN', case n when 2 then 'draft' when 3 then 'paused' else 'published' end
  from generate_series(1, 5) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, paused_reason, published_at)
select ('ee840000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('de840000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
       '5e840000-0000-7000-8000-000000000001', 'undo-' || n, case n when 2 then 'draft' when 3 then 'paused' else 'live' end,
       case n when 3 then 'compliance' end, now()
  from generate_series(1, 5) n;
create function pg_temp.pid(n int) returns uuid language sql as $$ select ('de840000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.pstatus(n int) returns text language sql security definer as $$ select status from catalog.product where id = pg_temp.pid(n) $$;
create function pg_temp.pver(n int) returns int language sql security definer as $$ select version from catalog.product where id = pg_temp.pid(n) $$;
create function pg_temp.lstatus(n int) returns text language sql security definer as $$
  select l.status || coalesce('/' || l.paused_reason, '') from catalog.listing l where l.product_id = pg_temp.pid(n) order by l.created_at desc, l.id desc limit 1 $$;
create function pg_temp.audit_n(n int, a text) returns int language sql security definer as $$
  select count(*)::int from audit.audit_log where target_type = 'catalog.product' and target_id = pg_temp.pid(n)::text and action = a $$;

-- ---------- structure and privileges ----------
select has_function('api'::name, 'seller_undo_product_status'::name, array['uuid', 'int', 'text'], 'api.seller_undo_product_status exists');
select is(has_function_privilege('authenticated', 'api.seller_undo_product_status(uuid,int,text)', 'EXECUTE'), true, 'authenticated may call it');
select is(has_function_privilege('anon', 'api.seller_undo_product_status(uuid,int,text)', 'EXECUTE'), false, 'anon may not');
select is(has_function_privilege('service_role', 'api.seller_undo_product_status(uuid,int,text)', 'EXECUTE'), false, 'service_role may not');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where a.grantee = 0 and p.proname = 'seller_undo_product_status'), 0, 'not executable by PUBLIC');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a840000-0000-7000-8000-000000000001","role":"authenticated"}', true);

-- ============================================================================
-- A. pause, then undo
-- ============================================================================
select is(api.seller_change_product_status(pg_temp.pid(1), 'pause', 1, 'u-p-1') ->> 'status', 'paused', 'paused');
select is(pg_temp.lstatus(1), 'paused/seller', 'its listing is paused by the seller');
select is(api.seller_undo_product_status(pg_temp.pid(1), 2, 'u-u-1') ->> 'status', 'published', 'undo: back to published, with no review');
select is(pg_temp.lstatus(1), 'live', 'and the listing is live again');
select is(pg_temp.pver(1), 3, 'the version went up once more');
select is(pg_temp.audit_n(1, 'catalog.product.undo_pause'), 1, 'one audit row for the undo');
select throws_ok($$select api.seller_undo_product_status(pg_temp.pid(1), 3, 'u-u-2')$$, 'P0001', 'nothing_to_undo', 'a second undo finds the undo as the newest thing: refused');
select is(api.seller_undo_product_status(pg_temp.pid(1), 2, 'u-u-1') ->> 'status', 'published', 'the same key and the same call replay the same answer');
select throws_ok($$select api.seller_undo_product_status(pg_temp.pid(1), 3, 'u-u-1')$$, 'P0001', 'idempotency_conflict', 'the same key with another call is refused');
select is(pg_temp.pver(1), 3, 'and does not undo again');

-- ============================================================================
-- B. archive, then undo (draft; a paused product keeps the moderator's reason)
-- ============================================================================
select is(api.seller_change_product_status(pg_temp.pid(2), 'archive', 1, 'u-a-1') ->> 'status', 'archived', 'a draft is archived');
select is(pg_temp.lstatus(2), 'delisted', 'its listing is delisted');
select is(api.seller_undo_product_status(pg_temp.pid(2), 2, 'u-u-3') ->> 'status', 'draft', 'undo: back to a draft');
select is(pg_temp.lstatus(2), 'draft', 'with its draft listing');
select is(pg_temp.audit_n(2, 'catalog.product.undo_archive'), 1, 'one audit row for the undo');
select is(api.seller_change_product_status(pg_temp.pid(3), 'archive', 1, 'u-a-2') ->> 'status', 'archived', 'a product paused by a moderator is archived');
select is(api.seller_undo_product_status(pg_temp.pid(3), 2, 'u-u-4') ->> 'status', 'paused', 'undo: back to paused');
select is(pg_temp.lstatus(3), 'paused/compliance', 'and the moderator''s reason is back exactly (the seller can not resume it)');

-- ============================================================================
-- C. when an undo is refused
-- ============================================================================
select is(api.seller_change_product_status(pg_temp.pid(4), 'pause', 1, 'u-p-4') ->> 'status', 'paused', 'product 4 paused');
select throws_ok($$select api.seller_undo_product_status(pg_temp.pid(4), 1, 'u-u-5')$$, 'P0001', 'stale_version', 'a wrong version is stale');
reset role;
update audit.audit_log set at = at - interval '3 minutes' where target_type = 'catalog.product' and target_id = pg_temp.pid(4)::text and action = 'catalog.product.pause';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a840000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.seller_undo_product_status(pg_temp.pid(4), 2, 'u-u-6')$$, 'P0001', 'undo_expired', 'after 120 seconds it is too late');
reset role;
update audit.audit_log set at = now() where target_type = 'catalog.product' and target_id = pg_temp.pid(4)::text and action = 'catalog.product.pause';
update catalog.product set updated_at = now() + interval '1 second' where id = pg_temp.pid(4);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a840000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.seller_undo_product_status(pg_temp.pid(4), 2, 'u-u-7')$$, 'P0001', 'changed_since', 'an edit after the pause (the row was touched) refuses the undo: no edited product goes live without review');
select is(pg_temp.pstatus(4), 'paused', 'and it stays paused');

-- an archive recorded before 0284 has no listing in its audit row: it can not be undone exactly
select is(api.seller_change_product_status(pg_temp.pid(5), 'pause', 1, 'u-p-5') ->> 'status', 'paused', 'product 5 paused');
select is(api.seller_change_product_status(pg_temp.pid(5), 'archive', 2, 'u-a-5') ->> 'status', 'archived', 'then archived');
reset role;
update audit.audit_log set before = before - 'listing' where target_type = 'catalog.product' and target_id = pg_temp.pid(5)::text and action = 'catalog.product.archive';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a840000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.seller_undo_product_status(pg_temp.pid(5), 3, 'u-u-8')$$, 'P0001', 'nothing_to_undo', 'an old-style archive row: nothing to undo');

-- an undo of a status that was never changed, and other people
select throws_ok($$select api.seller_undo_product_status(pg_temp.pid(3), 3, 'u-u-9')$$, 'P0001', 'nothing_to_undo', 'after an undo there is nothing newer to undo');
select throws_ok($$select api.seller_undo_product_status(null, 1, 'u-u-10')$$, 'P0001', 'invalid_input', 'null product: invalid_input');
select set_config('request.jwt.claims', '{"sub":"0a840000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.seller_undo_product_status(pg_temp.pid(4), 2, 'u-u-11')$$, 'P0001', null, 'another shop can not touch it');
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.seller_undo_product_status(pg_temp.pid(4), 2, 'u-u-12')$$, 'P0001', 'not_authenticated', 'no token: not_authenticated');

select * from finish();
rollback;
