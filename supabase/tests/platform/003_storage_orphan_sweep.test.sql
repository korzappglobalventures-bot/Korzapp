-- pgTAP: storage orphan sweep (migration 0097, C-100): allowlist, per-bucket reference rules, grace period, mode gate, run record, privileges.
-- Fixture names all contain the hex tag 5a920000 so the checks ignore whatever else the bucket holds (the dev database has demo files).
-- Fake low-entropy values only. Everything is rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- Real runs on a long-lived database (the hosted dev one) leave rows here that would open the mode gate or postpone 'due'. This transaction is rolled back.
delete from platform.storage_sweep_run;

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_table('platform', 'storage_sweep_run', 'A. the run table exists');
select ok(c.relrowsecurity and not has_table_privilege('authenticated', c.oid, 'SELECT') and not has_table_privilege('anon', c.oid, 'SELECT')
          and not has_table_privilege('service_role', c.oid, 'SELECT'), 'A. run table: RLS on, no client grant')
  from pg_class c where c.oid = 'platform.storage_sweep_run'::regclass;
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), false, 'A. ' || r.rname || ' cannot execute ' || f.fn)
  from (values ('anon'), ('authenticated'), ('service_role')) r(rname)
 cross join (values ('platform.storage_sweep_buckets()'), ('platform.storage_sweep_objects(text,int,text[])'), ('platform.storage_sweep_stats(text,int)'),
                    ('platform.storage_sweep_candidates(text,int,int,text)'), ('platform.storage_sweep_recheck(text,int,text[])'),
                    ('platform.storage_sweep_lock()'), ('platform.storage_sweep_unlock()'), ('platform.storage_sweep_due(text)'),
                    ('platform.storage_sweep_begin(text,boolean)'), ('platform.storage_sweep_finish(bigint,text,text,int,int,int,int,int,jsonb)'),
                    ('platform.sweep_cfg_int(text,int,int,int)'), ('platform.sweep_cfg_text(text,text,text[])')) f(fn);
select is(has_function_privilege('r_worker', f.fn, 'EXECUTE'), true, 'A. r_worker can execute ' || f.fn)
  from (values ('platform.storage_sweep_stats(text,int)'), ('platform.storage_sweep_candidates(text,int,int,text)'), ('platform.storage_sweep_recheck(text,int,text[])'),
               ('platform.storage_sweep_lock()'), ('platform.storage_sweep_unlock()'), ('platform.storage_sweep_due(text)'),
               ('platform.storage_sweep_begin(text,boolean)'), ('platform.storage_sweep_finish(bigint,text,text,int,int,int,int,int,jsonb)')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'platform'::regnamespace and a.grantee = 0 and (p.proname like 'storage_sweep%' or p.proname like 'sweep_cfg%')), 0,
          'A. none of the sweep functions is executable by PUBLIC');
select is(count(*)::int, 11, 'A. all eleven are SECURITY DEFINER with an empty search_path (the allowlist helper is invoker: it only returns an array)')
  from pg_proc p where p.pronamespace = 'platform'::regnamespace and p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)
   and (p.proname like 'storage_sweep%' or p.proname like 'sweep_cfg%') and p.proname <> 'storage_sweep_buckets';

-- ============================================================================
-- B. The allowlist
-- ============================================================================
select is(platform.storage_sweep_buckets(), array['product-media', 'store-logos', 'pack-proof', 'delivery-proof', 'data-exports', 'return-evidence', 'ticket-attachments']::text[],
          'B. exactly the seven approved buckets');
select lives_ok(format($$select count(*) from platform.storage_sweep_objects(%L, 7)$$, b), 'B. ' || b || ' has a rule')
  from unnest(platform.storage_sweep_buckets()) b;
select throws_ok(format($$select count(*) from platform.storage_sweep_objects(%L, 7)$$, b), 'P0001', 'bucket_not_allowed', 'B. objects refuses ' || coalesce(b, 'null'))
  from (values ('kyc-documents'), ('payout-proof'), ('cms-banners'), ('nope'), (null)) v(b);
select throws_ok(format($$select platform.storage_sweep_stats(%L, 7)$$, b), 'P0001', 'bucket_not_allowed', 'B. stats refuses ' || b)
  from (values ('kyc-documents'), ('payout-proof'), ('cms-banners')) v(b);
select throws_ok(format($$select * from platform.storage_sweep_candidates(%L, 7, 10)$$, b), 'P0001', 'bucket_not_allowed', 'B. candidates refuses ' || b)
  from (values ('kyc-documents'), ('payout-proof'), ('cms-banners')) v(b);
select throws_ok(format($$select platform.storage_sweep_recheck(%L, 7, array['x'])$$, b), 'P0001', 'bucket_not_allowed', 'B. recheck refuses ' || b)
  from (values ('kyc-documents'), ('payout-proof'), ('cms-banners')) v(b);
select throws_ok(format($$select platform.storage_sweep_begin(%L, true)$$, b), 'P0001', 'bucket_not_allowed', 'B. begin refuses ' || b)
  from (values ('kyc-documents'), ('payout-proof'), ('cms-banners'), ('nope')) v(b);
select is(platform.storage_sweep_due('kyc-documents'), false, 'B. a bucket off the list is never due');
select throws_ok($$select count(*) from platform.storage_sweep_objects('product-media', 0)$$, 'P0001', 'invalid_input', 'B. a grace period of 0 days is refused');
select throws_ok($$select count(*) from platform.storage_sweep_objects('product-media', null)$$, 'P0001', 'invalid_input', 'B. a null grace period is refused');
select throws_ok($$select * from platform.storage_sweep_candidates('product-media', 7, 5001)$$, 'P0001', 'invalid_input', 'B. a page over 5000 is refused');

-- ============================================================================
-- C. Fixtures: for every bucket one referenced file, one unreferenced old file, one unreferenced young file
-- ============================================================================
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, pan_enc, pan_last4, home_state_code, status, approved_at, approved_by) values
  ('5a920000-0000-7000-8000-000000000001', '0a920000-0000-7000-8000-000000000001', 'Sweep Shop', 'Sweep Pvt Ltd', 'swp-shop', 'A', '29PGTKY9201F1Z5',
   convert_to('PGTKY9201F', 'UTF8'), '201F', '29', 'approved', now(), '0a920000-0000-7000-8000-0000000000ff');
insert into parties.seller_profile (seller_id, logo_path) values
  ('5a920000-0000-7000-8000-000000000001', 'sellers/5a920000-0000-7000-8000-000000000001/logo/5a920000-0000-7000-8000-0000000000a1.webp');

insert into storage.objects (bucket_id, name, created_at, updated_at)
select v.b, v.n, now() - a.c, now() - a.u from (values
  -- product-media: a1 recorded on a product, a2 old and alone, a3 young and alone, a4 only in the listing card read model
  ('product-media', 'sellers/5a920000-0000-7000-8000-000000000001/products/5a920000-0000-7000-8000-0000000000a1.webp'),
  ('product-media', 'sellers/5a920000-0000-7000-8000-000000000001/products/5a920000-0000-7000-8000-0000000000a2.webp'),
  ('product-media', 'sellers/5a920000-0000-7000-8000-000000000001/products/5a920000-0000-7000-8000-0000000000a3.webp'),
  ('product-media', 'sellers/5a920000-0000-7000-8000-000000000001/products/5a920000-0000-7000-8000-0000000000a4.webp'),
  ('product-media', 'sellers/5a920000-0000-7000-8000-000000000001/products/.emptyFolderPlaceholder'),
  -- store-logos: a1 is the profile logo, a2 old alone, a3 young alone
  ('store-logos', 'sellers/5a920000-0000-7000-8000-000000000001/logo/5a920000-0000-7000-8000-0000000000a1.webp'),
  ('store-logos', 'sellers/5a920000-0000-7000-8000-000000000001/logo/5a920000-0000-7000-8000-0000000000a2.webp'),
  ('store-logos', 'sellers/5a920000-0000-7000-8000-000000000001/logo/5a920000-0000-7000-8000-0000000000a3.webp'),
  -- pack-proof: a1 recorded, a2 old alone, a3 young alone, a5 has the same name as a delivery-proof file (only the other bucket is recorded)
  ('pack-proof', 'sellers/5a920000-0000-7000-8000-000000000001/shipments/5a920000-0000-7000-8000-0000000000b1/5a920000-0000-7000-8000-0000000000a1.webp'),
  ('pack-proof', 'sellers/5a920000-0000-7000-8000-000000000001/shipments/5a920000-0000-7000-8000-0000000000b1/5a920000-0000-7000-8000-0000000000a2.webp'),
  ('pack-proof', 'sellers/5a920000-0000-7000-8000-000000000001/shipments/5a920000-0000-7000-8000-0000000000b1/5a920000-0000-7000-8000-0000000000a3.webp'),
  ('pack-proof', 'sellers/5a920000-0000-7000-8000-000000000001/shipments/5a920000-0000-7000-8000-0000000000b1/5a920000-0000-7000-8000-0000000000a5.webp'),
  -- delivery-proof
  ('delivery-proof', 'sellers/5a920000-0000-7000-8000-000000000001/shipments/5a920000-0000-7000-8000-0000000000b1/5a920000-0000-7000-8000-0000000000a1.webp'),
  ('delivery-proof', 'sellers/5a920000-0000-7000-8000-000000000001/shipments/5a920000-0000-7000-8000-0000000000b1/5a920000-0000-7000-8000-0000000000a2.webp'),
  ('delivery-proof', 'sellers/5a920000-0000-7000-8000-000000000001/shipments/5a920000-0000-7000-8000-0000000000b1/5a920000-0000-7000-8000-0000000000a3.webp'),
  ('delivery-proof', 'sellers/5a920000-0000-7000-8000-000000000001/shipments/5a920000-0000-7000-8000-0000000000b1/5a920000-0000-7000-8000-0000000000a5.webp'),
  -- data-exports: c1 ready, c2 building, c3 failed (leftover), c4 expired (leftover), c5 no request at all, c6 request of ANOTHER user with the same id
  ('data-exports', 'users/5a920000-0000-7000-8000-0000000000d1/exports/5a920000-0000-7000-8000-0000000000c1.json'),
  ('data-exports', 'users/5a920000-0000-7000-8000-0000000000d2/exports/5a920000-0000-7000-8000-0000000000c2.json'),
  ('data-exports', 'users/5a920000-0000-7000-8000-0000000000d3/exports/5a920000-0000-7000-8000-0000000000c3.json'),
  ('data-exports', 'users/5a920000-0000-7000-8000-0000000000d4/exports/5a920000-0000-7000-8000-0000000000c4.json'),
  ('data-exports', 'users/5a920000-0000-7000-8000-0000000000d5/exports/5a920000-0000-7000-8000-0000000000c5.json'),
  ('data-exports', 'users/5a920000-0000-7000-8000-0000000000d9/exports/5a920000-0000-7000-8000-0000000000c6.json')) v(b, n)
  -- every file is 10 days old, except: the "young" a3 files (1 day) and the recently rewritten a5 files (created 10 days ago, rewritten 2 hours ago)
  cross join lateral (select case when v.n like '%0000000000a3.webp' then interval '1 day' else interval '10 days' end as c,
                             case when v.n like '%0000000000a3.webp' then interval '1 day' when v.n like '%0000000000a5.webp' then interval '2 hours' else interval '10 days' end as u) a;

insert into catalog.media (id, owner_type, owner_id, kind, storage_path, status) values
  ('5a920000-0000-7000-8000-0000000000e1', 'product', '5a920000-0000-7000-8000-0000000000f1', 'image',
   'product-media/sellers/5a920000-0000-7000-8000-000000000001/products/5a920000-0000-7000-8000-0000000000a1.webp', 'ready'),
  ('5a920000-0000-7000-8000-0000000000e2', 'shipment', '5a920000-0000-7000-8000-0000000000b1', 'image',
   'pack-proof/sellers/5a920000-0000-7000-8000-000000000001/shipments/5a920000-0000-7000-8000-0000000000b1/5a920000-0000-7000-8000-0000000000a1.webp', 'ready'),
  ('5a920000-0000-7000-8000-0000000000e3', 'shipment', '5a920000-0000-7000-8000-0000000000b1', 'image',
   'delivery-proof/sellers/5a920000-0000-7000-8000-000000000001/shipments/5a920000-0000-7000-8000-0000000000b1/5a920000-0000-7000-8000-0000000000a1.webp', 'ready'),
  -- only the delivery-proof copy of a5 is recorded
  ('5a920000-0000-7000-8000-0000000000e4', 'shipment', '5a920000-0000-7000-8000-0000000000b1', 'image',
   'delivery-proof/sellers/5a920000-0000-7000-8000-000000000001/shipments/5a920000-0000-7000-8000-0000000000b1/5a920000-0000-7000-8000-0000000000a5.webp', 'ready');
insert into catalog.category (id, parent_id, slug, name, sort_order, active) values ('ca5a9200-0000-7000-8000-000000000001', null, 'swp-cat', 'Swp Cat', 1, true);
insert into catalog.listing_card (listing_id, seller_id, slug, title, category_id, price_paise, mrp_paise, stock_type, in_stock, delivery_modes, updated_at, image_path)
  values ('5a920000-0000-7000-8000-0000000000f2', '5a920000-0000-7000-8000-000000000001', 'swp-card', 'Sweep card', 'ca5a9200-0000-7000-8000-000000000001',
          39900, 49900, 'ready', true, array['platform'], now(),
          'product-media/sellers/5a920000-0000-7000-8000-000000000001/products/5a920000-0000-7000-8000-0000000000a4.webp');
insert into compliance.data_export_request (id, user_id, status, file_path) values
  ('5a920000-0000-7000-8000-0000000000c1', '5a920000-0000-7000-8000-0000000000d1', 'ready',
   'users/5a920000-0000-7000-8000-0000000000d1/exports/5a920000-0000-7000-8000-0000000000c1.json'),
  ('5a920000-0000-7000-8000-0000000000c2', '5a920000-0000-7000-8000-0000000000d2', 'building', null),
  ('5a920000-0000-7000-8000-0000000000c3', '5a920000-0000-7000-8000-0000000000d3', 'failed', null),
  ('5a920000-0000-7000-8000-0000000000c4', '5a920000-0000-7000-8000-0000000000d4', 'expired', null),
  ('5a920000-0000-7000-8000-0000000000c6', '5a920000-0000-7000-8000-0000000000d6', 'ready',
   'users/5a920000-0000-7000-8000-0000000000d6/exports/5a920000-0000-7000-8000-0000000000c6.json');

create function pg_temp.cand(p_bucket text) returns text[] language sql as $$
  select coalesce(array_agg(right(name, 41) order by name), '{}') from platform.storage_sweep_candidates(p_bucket, 7, 5000) where name like '%5a920000%'
$$;
create function pg_temp.refd(p_bucket text) returns text[] language sql as $$
  select coalesce(array_agg(right(name, 41) order by name), '{}') from platform.storage_sweep_objects(p_bucket, 7) where referenced and name like '%5a920000%'
$$;

-- ============================================================================
-- D. Reference rules and the grace period, bucket by bucket
-- ============================================================================
select is(pg_temp.cand('product-media'), array['5a920000-0000-7000-8000-0000000000a2.webp']::text[],
          'D. product-media: only the old unreferenced file is a candidate (recorded, young, card-only and the folder placeholder are not)');
select is(pg_temp.refd('product-media'), array['5a920000-0000-7000-8000-0000000000a1.webp', '5a920000-0000-7000-8000-0000000000a4.webp']::text[],
          'D. product-media: a media row and a listing card both count as references');
select is(pg_temp.cand('store-logos'), array['5a920000-0000-7000-8000-0000000000a2.webp']::text[], 'D. store-logos: the old unreferenced logo is the only candidate');
select is(pg_temp.refd('store-logos'), array['5a920000-0000-7000-8000-0000000000a1.webp']::text[], 'D. store-logos: the profile logo is referenced');
select is(pg_temp.cand('pack-proof'), array['5a920000-0000-7000-8000-0000000000a2.webp']::text[],
          'D. pack-proof: only a2 (a3 young, a5 recently rewritten, a1 recorded)');
select is(pg_temp.cand('delivery-proof'), array['5a920000-0000-7000-8000-0000000000a2.webp']::text[],
          'D. delivery-proof: only a2 (a5 is recorded here and young anyway)');
select is((select referenced from platform.storage_sweep_objects('pack-proof', 7) where name like '%0000000000a5.webp'), false,
          'D. a record under delivery-proof/ does not protect the same name in pack-proof');
select is((select referenced from platform.storage_sweep_objects('delivery-proof', 7) where name like '%0000000000a5.webp'), true,
          'D. ... but protects it in delivery-proof');
select is(pg_temp.cand('data-exports'),
          array['5a920000-0000-7000-8000-0000000000c3.json', '5a920000-0000-7000-8000-0000000000c4.json', '5a920000-0000-7000-8000-0000000000c5.json',
                '5a920000-0000-7000-8000-0000000000c6.json']::text[],
          'D. data-exports: failed, expired, no request, and a request of another user are candidates');
select is(pg_temp.refd('data-exports'), array['5a920000-0000-7000-8000-0000000000c1.json', '5a920000-0000-7000-8000-0000000000c2.json']::text[],
          'D. data-exports: ready and building requests protect their file');
select is((select count(*)::int from platform.storage_sweep_objects('product-media', 7) where name like '%emptyFolderPlaceholder'), 0, 'D. folder placeholders are not listed');

-- a longer grace period turns old files into non-candidates; the stats add up
select is((select array_length(array(select name from platform.storage_sweep_candidates('store-logos', 30, 100) where name like '%5a920000%'), 1)), null,
          'D. with a 30-day grace the 10-day-old logo is no candidate');
select is((platform.storage_sweep_stats('store-logos', 7) ->> 'candidates')::int >= 1, true, 'D. stats count the candidate');
select is(((platform.storage_sweep_stats('store-logos', 7) ->> 'listed')::int - (platform.storage_sweep_stats('store-logos', 7) ->> 'referenced')::int) >=
          (platform.storage_sweep_stats('store-logos', 7) ->> 'candidates')::int, true, 'D. listed - referenced >= candidates');

-- paging: keyset after the first name gives the rest
select is((select count(*)::int from platform.storage_sweep_candidates('data-exports', 7, 1000,
            (select min(name) from platform.storage_sweep_candidates('data-exports', 7, 1000) where name like '%5a920000%')) where name like '%5a920000%'), 3,
          'D. p_after skips the first candidate');

-- recheck: a file recorded after it was listed drops out
select is(platform.storage_sweep_recheck('product-media', 7, array[(select name from storage.objects where name like '%0000000000a2.webp' and bucket_id = 'product-media')]),
          array[(select name from storage.objects where name like '%0000000000a2.webp' and bucket_id = 'product-media')], 'D. recheck keeps a still-unreferenced file');
insert into catalog.media (id, owner_type, owner_id, kind, storage_path, status) values
  ('5a920000-0000-7000-8000-0000000000e9', 'product', '5a920000-0000-7000-8000-0000000000f1', 'image',
   'product-media/sellers/5a920000-0000-7000-8000-000000000001/products/5a920000-0000-7000-8000-0000000000a2.webp', 'ready');
select is(platform.storage_sweep_recheck('product-media', 7, array[(select name from storage.objects where name like '%0000000000a2.webp' and bucket_id = 'product-media')]),
          '{}'::text[], 'D. recheck drops a file that was recorded in the meantime');
select is(platform.storage_sweep_recheck('product-media', 7, array[(select name from storage.objects where name like '%0000000000a3.webp' and bucket_id = 'product-media')]),
          '{}'::text[], 'D. recheck drops a young file');

-- ============================================================================
-- E. Mode gate and config
-- ============================================================================
select is((platform.storage_sweep_begin('store-logos', true) ->> 'mode'), 'dry_run', 'E. default mode is dry_run even with the env switch on');
select is((select requested_mode from platform.storage_sweep_run order by id desc limit 1), 'dry_run', 'E. the run record shows the requested mode');
select is((select (platform.storage_sweep_begin('store-logos', false)) ->> 'grace_days'), '7', 'E. default grace is 7 days');
select is((select (platform.storage_sweep_begin('store-logos', false)) ->> 'max_delete_per_run'), '500', 'E. default cap is 500');
select is((select (platform.storage_sweep_begin('store-logos', false)) ->> 'max_orphan_pct'), '20', 'E. default share is 20 percent');
select is((select (platform.storage_sweep_begin('store-logos', false)) ->> 'min_files_floor'), '20', 'E. default floor is 20 files');

-- an UNAPPROVED delete row does nothing
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('storage.orphan_sweep.mode', 'global', '"delete"', 'text', tstzrange(now() - interval '1 minute', null, '[)'), '0a920000-0000-7000-8000-0000000000f1', 'pgTAP');
select is((platform.storage_sweep_begin('store-logos', true) ->> 'mode'), 'dry_run', 'E. an unapproved delete row is ignored');
update platform.config_value set approved_by = '0a920000-0000-7000-8000-0000000000f2' where key = 'storage.orphan_sweep.mode';
select is((platform.storage_sweep_begin('store-logos', false) ->> 'mode'), 'dry_run', 'E. approved row but env switch off: dry run');
select is((platform.storage_sweep_begin('store-logos', false) ->> 'downgrade_reason'), 'env_switch_off', 'E. ... and the reason is recorded');
select is((platform.storage_sweep_begin('store-logos', true) ->> 'downgrade_reason'), 'no_prior_dry_run', 'E. approved row and env switch but no completed dry run: dry run');
select is((platform.storage_sweep_begin('store-logos', true) ->> 'requested_mode'), 'delete', 'E. the request for delete is still visible');

-- complete a dry run of store-logos, then delete mode opens for that bucket only
select platform.storage_sweep_finish((platform.storage_sweep_begin('store-logos', true) ->> 'run_id')::bigint, 'completed', null, 3, 1, 1, 0, 0, '["x"]'::jsonb);
select is((platform.storage_sweep_begin('store-logos', true) ->> 'mode'), 'delete', 'E. after a completed dry run, delete mode is allowed');
select is((platform.storage_sweep_begin('pack-proof', true) ->> 'mode'), 'dry_run', 'E. ... but not for a bucket that never had a dry run');
select is((platform.storage_sweep_begin('store-logos', false) ->> 'mode'), 'dry_run', 'E. ... and never without the env switch');
-- an aborted or failed dry run does not open the gate
select platform.storage_sweep_finish((platform.storage_sweep_begin('data-exports', true) ->> 'run_id')::bigint, 'aborted', 'too_many_orphans', 3, 0, 3, 0, 0, '[]'::jsonb);
select is((platform.storage_sweep_begin('data-exports', true) ->> 'mode'), 'dry_run', 'E. an aborted dry run does not open delete mode');

-- the dry run must have listed at least one file and be recent (0101, C-104)
select platform.storage_sweep_finish((platform.storage_sweep_begin('data-exports', true) ->> 'run_id')::bigint, 'completed', null, 0, 0, 0, 0, 0, '[]'::jsonb);
select is((platform.storage_sweep_begin('data-exports', true) ->> 'mode'), 'dry_run', 'E. a completed but EMPTY dry run does not open delete mode');
select is((platform.storage_sweep_begin('data-exports', true) ->> 'downgrade_reason'), 'dry_run_empty', 'E. ... and the record says the dry run was empty');
insert into platform.storage_sweep_run (bucket, mode, requested_mode, status, grace_days, started_at, finished_at, listed, candidates)
values ('product-media', 'dry_run', 'dry_run', 'completed', 7, now() - interval '9 days', now() - interval '9 days', 5, 2);
select is((platform.storage_sweep_begin('product-media', true) ->> 'mode'), 'dry_run', 'E. a 9-day-old dry run does not open delete mode');
select is((platform.storage_sweep_begin('product-media', true) ->> 'downgrade_reason'), 'dry_run_stale', 'E. ... and the record says it is stale');
insert into platform.storage_sweep_run (bucket, mode, requested_mode, status, grace_days, started_at, finished_at, listed, candidates)
values ('product-media', 'dry_run', 'dry_run', 'completed', 7, now() - interval '6 days', now() - interval '6 days', 5, 2);
select is((platform.storage_sweep_begin('product-media', true) ->> 'mode'), 'delete', 'E. a 6-day-old completed dry run that listed files opens delete mode');
select is((platform.storage_sweep_begin('product-media', false) ->> 'mode'), 'dry_run', 'E. ... never without the env switch');
-- the age limit is a config key: 10 days makes a 9-day-old dry run usable; a value out of range (0) falls back to 7
delete from platform.storage_sweep_run where bucket = 'pack-proof';
insert into platform.storage_sweep_run (bucket, mode, requested_mode, status, grace_days, started_at, finished_at, listed, candidates)
values ('pack-proof', 'dry_run', 'dry_run', 'completed', 7, now() - interval '9 days', now() - interval '9 days', 5, 2);
select is((platform.storage_sweep_begin('pack-proof', true) ->> 'mode'), 'dry_run', 'E. before the config row: a 9-day-old dry run is too old');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('storage.orphan_sweep.dry_run_max_age_days', 'global', '10', 'int', tstzrange(now() - interval '1 minute', null, '[)'), '0a920000-0000-7000-8000-0000000000f1', '0a920000-0000-7000-8000-0000000000f2', 'pgTAP');
select is((platform.storage_sweep_begin('pack-proof', true) ->> 'mode'), 'delete', 'E. an approved 10-day limit makes the 9-day-old dry run usable');
update platform.config_value set value = '0' where key = 'storage.orphan_sweep.dry_run_max_age_days';
select is((platform.storage_sweep_begin('pack-proof', true) ->> 'mode'), 'dry_run', 'E. a limit of 0 days falls back to 7');

-- a text value outside the two words is ignored
update platform.config_value set value = '"yes please"' where key = 'storage.orphan_sweep.mode';
select is((platform.storage_sweep_begin('store-logos', true) ->> 'mode'), 'dry_run', 'E. a mode value that is not dry_run or delete falls back to dry_run');

-- numeric config: valid values are used, out-of-range falls back to the safe default
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('storage.orphan_grace_days', 'global', '3', 'int', tstzrange(now() - interval '1 minute', null, '[)'), '0a920000-0000-7000-8000-0000000000f1', '0a920000-0000-7000-8000-0000000000f2', 'pgTAP'),
  ('storage.orphan_sweep.max_delete_per_run', 'global', '9000', 'int', tstzrange(now() - interval '1 minute', null, '[)'), '0a920000-0000-7000-8000-0000000000f1', '0a920000-0000-7000-8000-0000000000f2', 'pgTAP');
select is((platform.storage_sweep_begin('store-logos', false) ->> 'grace_days'), '3', 'E. an approved grace row is used');
select is((platform.storage_sweep_begin('store-logos', false) ->> 'max_delete_per_run'), '500', 'E. a cap above 5000 is ignored');
update platform.config_value set value = '0' where key = 'storage.orphan_grace_days';
select is((platform.storage_sweep_begin('store-logos', false) ->> 'grace_days'), '7', 'E. a grace of 0 days falls back to 7 (the floor is 1)');

-- ============================================================================
-- F. Run record, audit, cadence
-- ============================================================================
create temp table runs (tag text primary key, id bigint);
insert into runs select 'dry', (platform.storage_sweep_begin('delivery-proof', false) ->> 'run_id')::bigint;
select lives_ok(format($$select platform.storage_sweep_finish(%s, 'completed', null, 10, 8, 2, 0, 0, %L::jsonb)$$, (select id from runs where tag = 'dry'),
                       '["p/one.webp","p/two.webp"]'), 'F. a dry run is closed with its full list');
select is((select paths from platform.storage_sweep_run where id = (select id from runs where tag = 'dry')), '["p/one.webp","p/two.webp"]'::jsonb, 'F. every candidate path is kept');
select is((select status || '/' || mode || '/' || candidates from platform.storage_sweep_run where id = (select id from runs where tag = 'dry')), 'completed/dry_run/2', 'F. counts and status are stored');
select throws_ok(format($$select platform.storage_sweep_finish(%s, 'completed', null, 1, 1, 0, 0, 0, '[]')$$, (select id from runs where tag = 'dry')), 'P0001', 'not_found',
                 'F. a closed run cannot be closed again');
select throws_ok(format($$select platform.storage_sweep_finish(%s, 'done', null, 1, 1, 0, 0, 0, '[]')$$, (select id from runs where tag = 'dry')), 'P0001', 'invalid_input',
                 'F. an unknown status is refused');
select is((select count(*)::int from audit.audit_log where action = 'storage.orphan_sweep.delete'), 0, 'F. a dry run writes no audit row');

-- a delete run writes one audit row
update platform.config_value set value = '"delete"' where key = 'storage.orphan_sweep.mode';
update platform.config_value set value = '7' where key = 'storage.orphan_grace_days';
insert into runs select 'del', (platform.storage_sweep_begin('store-logos', true) ->> 'run_id')::bigint;
select is((select mode from platform.storage_sweep_run where id = (select id from runs where tag = 'del')), 'delete', 'F. this run is a real delete run');
select platform.storage_sweep_finish((select id from runs where tag = 'del'), 'completed', null, 3, 1, 1, 1, 0, '["a"]'::jsonb);
select is((select count(*)::int from audit.audit_log where action = 'storage.orphan_sweep.delete' and target_id = 'store-logos'), 1, 'F. one audit row for a run that deleted files');

-- cadence: a completed run today means not due; a failed run does not block
select is(platform.storage_sweep_due('delivery-proof'), false, 'F. not due right after a completed run');
select is(platform.storage_sweep_due('pack-proof'), true, 'F. due when the bucket has no finished run');
select platform.storage_sweep_finish((platform.storage_sweep_begin('pack-proof', false) ->> 'run_id')::bigint, 'failed', 'reference_query_failed', 0, 0, 0, 0, 0, '[]'::jsonb);
select is(platform.storage_sweep_due('pack-proof'), true, 'F. a failed run does not postpone the next try');
update platform.storage_sweep_run set finished_at = now() - interval '25 hours' where id = (select id from runs where tag = 'dry');
select is(platform.storage_sweep_due('delivery-proof'), true, 'F. due again after the interval');

-- a worker that died leaves a running row; the next begin closes it as abandoned
insert into platform.storage_sweep_run (bucket, mode, requested_mode, grace_days, started_at) values ('product-media', 'dry_run', 'dry_run', 7, now() - interval '3 hours');
select platform.storage_sweep_begin('product-media', false);
select is((select count(*)::int from platform.storage_sweep_run where status = 'failed' and abort_reason = 'abandoned'), 1, 'F. a stale running row is closed as abandoned');

-- the advisory lock works in one session (the contention case is covered by the worker test)
select is(platform.storage_sweep_lock(), true, 'F. lock taken');
select is(platform.storage_sweep_unlock(), true, 'F. lock released');

select * from finish();
rollback;
