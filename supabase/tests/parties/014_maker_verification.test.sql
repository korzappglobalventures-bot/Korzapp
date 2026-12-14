-- pgTAP: Verified Maker workflow (migration 0105, DBSCHEMA C-109): request, queue, detail, evidence access, review, revoke, expiry, privacy, hooks.
-- Real callers: `authenticated` role plus request.jwt.claims (aal2 for platform staff). Ids are hex uuids prefixed b53 (b5300000-...-0000000000XX). All rolled back.
--   Users: 01 owner S1 (created by agent 03), 02 owner S2, 03 field agent (verify_maker), 05 super_admin R1, 09 super_admin R2 (only super_admin and field_agent hold sellers.verify_maker, 0005), 06 customer,
--          07 owner S3 (kyc_pending), 08 delivery agent at S1, 0b seller_staff at S1, 0a owner S4 (created by R1), 0c owner S5.
--   Sellers: S1 a1 (approved), S2 a2 (approved), S3 a3 (kyc_pending), S4 a4 (approved, created_by R1), S5 a5 (approved; its pending request was made by R2).
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures (as the migrating role) ----------
-- a dev database may hold the seeded maker.* config rows (supabase/seed/dev_maker_config.sql); this test controls them itself (all rolled back)
delete from platform.config_value where key like 'maker.%';
insert into auth.users (id, email)
select u::uuid, 'pgt-maker-' || right(u, 2) || '@korza.internal'
  from unnest(array['b5300000-0000-7000-8000-000000000003', 'b5300000-0000-7000-8000-000000000005', 'b5300000-0000-7000-8000-000000000009']) u;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('b5300000-0000-7000-8000-000000000003', 'field_agent'), ('b5300000-0000-7000-8000-000000000005', 'super_admin'),
               ('b5300000-0000-7000-8000-000000000009', 'super_admin')) as u(uid, code)
  join identity.role r on r.code = u.code;
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, approved_at, approved_by, created_by) values
  ('b5300000-0000-7000-8000-0000000000a1', 'b5300000-0000-7000-8000-000000000001', 'Mkr Shop One', 'Mkr One Pvt Ltd', 'mkr-one', 'A', '08AAAAA5301A1Z5', '08', 'approved', now(), 'b5300000-0000-7000-8000-0000000000ff', 'b5300000-0000-7000-8000-000000000003'),
  ('b5300000-0000-7000-8000-0000000000a2', 'b5300000-0000-7000-8000-000000000002', 'Mkr Shop Two', null, 'mkr-two', 'B', null, '08', 'approved', now(), 'b5300000-0000-7000-8000-0000000000ff', null),
  ('b5300000-0000-7000-8000-0000000000a3', 'b5300000-0000-7000-8000-000000000007', 'Mkr Shop Three', null, 'mkr-three', 'B', null, '08', 'kyc_pending', null, null, null),
  ('b5300000-0000-7000-8000-0000000000a4', 'b5300000-0000-7000-8000-00000000000a', 'Mkr Shop Four', null, 'mkr-four', 'B', null, '08', 'approved', now(), 'b5300000-0000-7000-8000-0000000000ff', 'b5300000-0000-7000-8000-000000000005'),
  ('b5300000-0000-7000-8000-0000000000a5', 'b5300000-0000-7000-8000-00000000000c', 'Mkr Shop Five', null, 'mkr-five', 'B', null, '08', 'approved', now(), 'b5300000-0000-7000-8000-0000000000ff', null);
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('b5300000-0000-7000-8000-000000000001', 'seller_owner', 'b5300000-0000-7000-8000-0000000000a1'),
               ('b5300000-0000-7000-8000-000000000002', 'seller_owner', 'b5300000-0000-7000-8000-0000000000a2'),
               ('b5300000-0000-7000-8000-000000000007', 'seller_owner', 'b5300000-0000-7000-8000-0000000000a3'),
               ('b5300000-0000-7000-8000-00000000000a', 'seller_owner', 'b5300000-0000-7000-8000-0000000000a4'),
               ('b5300000-0000-7000-8000-00000000000c', 'seller_owner', 'b5300000-0000-7000-8000-0000000000a5'),
               ('b5300000-0000-7000-8000-000000000008', 'seller_delivery_agent', 'b5300000-0000-7000-8000-0000000000a1'),
               ('b5300000-0000-7000-8000-00000000000b', 'seller_staff', 'b5300000-0000-7000-8000-0000000000a1')) as u(uid, code, sid)
  join identity.role r on r.code = u.code;
-- S5 has a pending request made by R2 (a staff member), to test the "requester cannot decide" rule
insert into parties.seller_maker_verification (id, seller_id, method, status, requested_by, requested_at)
values ('b5300000-0000-7000-8000-0000000000e5', 'b5300000-0000-7000-8000-0000000000a5', 'field_visit', 'pending', 'b5300000-0000-7000-8000-000000000009', now() + interval '1 minute');
-- evidence files that exist in the private bucket
insert into storage.objects (bucket_id, name) values
  ('maker-evidence', 'sellers/b5300000-0000-7000-8000-0000000000a1/maker/b5300000-0000-7000-8000-0000000000f1.webp'),
  ('maker-evidence', 'sellers/b5300000-0000-7000-8000-0000000000a1/maker/b5300000-0000-7000-8000-0000000000f2.webp'),
  ('maker-evidence', 'sellers/b5300000-0000-7000-8000-0000000000a4/maker/b5300000-0000-7000-8000-0000000000f4.webp');

create temp table res (tag text primary key, r jsonb);
create temp table ids (tag text primary key, id uuid);
grant all on res, ids to anon, authenticated;

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_function('api', f, a, 'api.' || f || ' exists')
  from (values ('request_maker_verification', array['uuid','text','text','text[]','jsonb','text','text']::name[]),
               ('my_maker_verification', array['uuid']::name[]), ('maker_verification_queue', array['text','integer','jsonb']::name[]),
               ('maker_verification_detail', array['uuid']::name[]), ('access_maker_evidence', array['uuid','integer']::name[]),
               ('review_maker_verification', array['uuid','text','text','integer','text']::name[]),
               ('revoke_maker_badge', array['uuid','text','integer','text']::name[]), ('seller_maker_status', array['uuid']::name[])) t(f, a);
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), p.oid::regprocedure::text || ' is SECURITY DEFINER, empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace
   and p.proname in ('request_maker_verification', 'my_maker_verification', 'maker_verification_queue', 'maker_verification_detail', 'access_maker_evidence',
                     'review_maker_verification', 'revoke_maker_badge', 'seller_maker_status');
select is(has_function_privilege(r.rname, p.oid, 'EXECUTE'), r.expected, r.rname || ' EXECUTE ' || p.oid::regprocedure::text || ' = ' || r.expected)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('request_maker_verification', 'review_maker_verification', 'revoke_maker_badge');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where a.grantee = 0 and p.pronamespace = 'api'::regnamespace
              and p.proname in ('request_maker_verification', 'my_maker_verification', 'maker_verification_queue', 'maker_verification_detail',
                                'access_maker_evidence', 'review_maker_verification', 'revoke_maker_badge', 'seller_maker_status')), 0, 'none is executable by PUBLIC');
select is(has_function_privilege('authenticated', f, 'EXECUTE'), false, f || ' is not callable by clients')
  from unnest(array['parties.maker_config_int(text,int,int)', 'parties.maker_pick_seller(uuid)', 'parties.maker_is_conflicted(uuid,uuid)',
                    'parties.maker_status_json(uuid)']) f;
select is((select public from storage.buckets where id = 'maker-evidence'), false, 'bucket maker-evidence is private');
select is((select file_size_limit from storage.buckets where id = 'maker-evidence'), 1048576::bigint, 'bucket limit is 1 MiB');
select is((select allowed_mime_types from storage.buckets where id = 'maker-evidence'), array['image/webp'], 'bucket takes WebP only');
select is((select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'maker_evidence_insert'), 1, 'one insert policy');
select is((select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and qual like '%maker-evidence%'), 0, 'no read policy on the bucket');
select ok(pg_get_constraintdef(c.oid) ~ 'order_new' and pg_get_constraintdef(c.oid) ~ 'account_alert' and pg_get_constraintdef(c.oid) ~ 'maker_verified'
          and pg_get_constraintdef(c.oid) ~ 'maker_rejected' and pg_get_constraintdef(c.oid) ~ 'maker_revoked',
          'the notification kind check keeps the old kinds and adds the maker kinds')
  from pg_constraint c where c.conrelid = 'notify.seller_notification'::regclass and c.conname = 'seller_notification_kind_check';
select has_index('parties', 'seller_maker_verification', 'seller_maker_verification_one_open', 'one open request per seller is an index');
select throws_ok($$insert into parties.seller_maker_verification (id, seller_id, method) values (gen_random_uuid(), 'b5300000-0000-7000-8000-0000000000a5', 'field_visit')$$,
                 '23505', null, 'a second pending row for a seller is refused by the table');
select lives_ok($$insert into parties.seller_maker_verification (id, seller_id, method, status) values (gen_random_uuid(), 'b5300000-0000-7000-8000-0000000000a5', 'field_visit', 'revoked')$$,
                'the table accepts the revoked status');

-- ============================================================================
-- B. Requesting
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.my_maker_verification() ->> 'state', 'not_requested', 'O1: nothing requested yet');
select is((api.my_maker_verification() ->> 'can_request')::boolean, true, 'O1: can request');
select throws_ok($$select api.request_maker_verification(null, 'sample_review', 'x', null, null, null, 'k-1')$$, 'P0001', 'evidence_missing', 'sample_review needs a photo');
select throws_ok($$select api.request_maker_verification(null, 'sample_review', 'x', array['sellers/b5300000-0000-7000-8000-0000000000a1/maker/b5300000-0000-7000-8000-0000000000f9.webp'], null, null, 'k-2')$$,
                 'P0001', 'evidence_missing', 'a photo that is not in the bucket is refused');
select throws_ok($$select api.request_maker_verification(null, 'sample_review', 'x', array['sellers/b5300000-0000-7000-8000-0000000000a4/maker/b5300000-0000-7000-8000-0000000000f4.webp'], null, null, 'k-3')$$,
                 'P0001', 'invalid_input', 'another seller''s photo path is refused');
select throws_ok($$select api.request_maker_verification(null, 'field_visit', null, array['a','b','c','d','e','f','g'], null, null, 'k-4')$$, 'P0001', 'invalid_input', 'more than six photos');
select throws_ok($$select api.request_maker_verification(null, 'field_visit', null, null, null, 'http://example.test/v', 'k-5')$$, 'P0001', 'invalid_input', 'a video link must be https');
select throws_ok($$select api.request_maker_verification(null, 'field_visit', null, null, null, 'javascript:alert(1)', 'k-6')$$, 'P0001', 'invalid_input', 'a javascript link is refused');
select throws_ok($$select api.request_maker_verification(null, 'field_visit', null, null, '{"lat": 91, "lng": 10}'::jsonb, null, 'k-7')$$, 'P0001', 'invalid_input', 'latitude out of range');
select throws_ok($$select api.request_maker_verification(null, 'field_visit', null, null, '{"lat": 10}'::jsonb, null, 'k-8')$$, 'P0001', 'invalid_input', 'longitude missing');
select throws_ok($$select api.request_maker_verification(null, 'field_visit', repeat('x', 501), null, null, null, 'k-9')$$, 'P0001', 'invalid_input', 'note too long');
select throws_ok($$select api.request_maker_verification(null, 'magic', null, null, null, null, 'k-10')$$, 'P0001', 'invalid_input', 'unknown method');
select throws_ok($$select api.request_maker_verification(null, 'field_visit', null, null, null, null, '')$$, 'P0001', 'invalid_input', 'empty idempotency key');

insert into res select 'r1', api.request_maker_verification(null, 'sample_review', 'Hand block print studio',
  array['sellers/b5300000-0000-7000-8000-0000000000a1/maker/b5300000-0000-7000-8000-0000000000f1.webp'],
  '{"lat": 26.9124, "lng": 75.7873, "accuracy_m": 12.5}'::jsonb, 'https://videos.example.test/making?id=1', 'k-req-1');
select is((select r ->> 'state' from res where tag = 'r1'), 'pending', 'request made: state pending');
select is((select r -> 'open_request' ->> 'method' from res where tag = 'r1'), 'sample_review', 'the open request carries the method');
select is((select (r ->> 'can_request')::boolean from res where tag = 'r1'), false, 'cannot request again while one is open');
select is(api.request_maker_verification(null, 'sample_review', 'Hand block print studio',
  array['sellers/b5300000-0000-7000-8000-0000000000a1/maker/b5300000-0000-7000-8000-0000000000f1.webp'],
  '{"lat": 26.9124, "lng": 75.7873, "accuracy_m": 12.5}'::jsonb, 'https://videos.example.test/making?id=1', 'k-req-1') ->> 'replayed', 'true', 'the same key and body replays the stored answer');
select throws_ok($$select api.request_maker_verification(null, 'field_visit', null, null, null, null, 'k-req-1')$$, 'P0001', 'idempotency_conflict', 'same key, different body');
select throws_ok($$select api.request_maker_verification(null, 'field_visit', null, null, null, null, 'k-req-2')$$, 'P0001', 'request_open', 'one open request at a time');
select throws_ok($$select api.request_maker_verification('b5300000-0000-7000-8000-0000000000a2', 'field_visit', null, null, null, null, 'k-req-3')$$, 'P0001', 'not_found', 'owner of S1 cannot request for S2');

select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.request_maker_verification('b5300000-0000-7000-8000-0000000000a1', 'field_visit', null, null, null, null, 'k-req-4')$$, 'P0001', 'not_found', 'owner of S2 cannot request for S1');
select throws_ok($$select api.request_maker_verification(null, 'sample_review', null,
  array['sellers/b5300000-0000-7000-8000-0000000000a1/maker/b5300000-0000-7000-8000-0000000000f1.webp'], null, null, 'k-req-5')$$, 'P0001', 'invalid_input', 'a photo path of another seller is refused');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-00000000000b","role":"authenticated"}', true);
select throws_ok($$select api.request_maker_verification(null, 'field_visit', null, null, null, null, 'k-req-6')$$, 'P0001', 'forbidden', 'seller staff who is not the owner cannot request');
select is(api.my_maker_verification() ->> 'state', 'pending', 'seller staff can read the status');
select is((api.my_maker_verification() ->> 'can_request')::boolean, false, 'seller staff cannot request');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000008","role":"authenticated"}', true);
select throws_ok($$select api.my_maker_verification()$$, 'P0001', 'not_found', 'a delivery agent sees nothing');
select throws_ok($$select api.request_maker_verification(null, 'field_visit', null, null, null, null, 'k-req-7')$$, 'P0001', 'not_found', 'a delivery agent cannot request');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000007","role":"authenticated"}', true);
select throws_ok($$select api.request_maker_verification(null, 'field_visit', null, null, null, null, 'k-req-8')$$, 'P0001', 'not_approved', 'a seller that is not approved cannot request');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select throws_ok($$select api.my_maker_verification()$$, 'P0001', 'not_found', 'a customer has no seller');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select api.my_maker_verification()$$, 'P0001', 'not_authenticated', 'no user: not_authenticated');

-- storage insert policy
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select lives_ok($$insert into storage.objects (bucket_id, name) values ('maker-evidence', 'sellers/b5300000-0000-7000-8000-0000000000a1/maker/b5300000-0000-7000-8000-0000000000f3.webp')$$, 'the owner uploads into their own folder');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('maker-evidence', 'sellers/b5300000-0000-7000-8000-0000000000a2/maker/b5300000-0000-7000-8000-0000000000f5.webp')$$, '42501', null, 'the owner cannot upload into another seller''s folder');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('maker-evidence', 'sellers/b5300000-0000-7000-8000-0000000000a1/other/b5300000-0000-7000-8000-0000000000f6.webp')$$, '42501', null, 'a path outside the maker folder is refused');
select is((select count(*)::int from storage.objects where bucket_id = 'maker-evidence'), 0, 'the owner has no read access to the bucket through storage');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-00000000000b","role":"authenticated"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('maker-evidence', 'sellers/b5300000-0000-7000-8000-0000000000a1/maker/b5300000-0000-7000-8000-0000000000f7.webp')$$, '42501', null, 'seller staff cannot upload');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000008","role":"authenticated"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('maker-evidence', 'sellers/b5300000-0000-7000-8000-0000000000a1/maker/b5300000-0000-7000-8000-0000000000f8.webp')$$, '42501', null, 'a delivery agent cannot upload');

-- direct table access
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select * from parties.seller_maker_verification$$, '42501', null, 'seller B cannot read the table directly');
reset role;

select is((select evidence -> 'geo' ->> 'source' from parties.seller_maker_verification where seller_id = 'b5300000-0000-7000-8000-0000000000a1' and status = 'pending'), 'browser', 'the location is stored as reported by the browser');
select ok((select evidence -> 'geo' ->> 'captured_at' from parties.seller_maker_verification where seller_id = 'b5300000-0000-7000-8000-0000000000a1' and status = 'pending') is not null, 'the server stamps the capture time');
select is((select audit_row from (select count(*)::int audit_row from audit.audit_log where action = 'parties.maker_verification.request' and after ->> 'seller_id' = 'b5300000-0000-7000-8000-0000000000a1') a), 1, 'one audit row for the request');
select is((select count(*)::int from audit.audit_log where action = 'parties.maker_verification.request' and after::text like '%26.9124%'), 0, 'the audit row carries no coordinates');
select is((select count(*)::int from platform.outbox_event where event_type = 'maker.verification_requested' and aggregate_id = 'b5300000-0000-7000-8000-0000000000a1'), 1, 'one outbox event for the request');

insert into ids select 'p1', id from parties.seller_maker_verification where seller_id = 'b5300000-0000-7000-8000-0000000000a1' and status = 'pending';

-- ============================================================================
-- C. Staff: permission, queue, detail, evidence
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.maker_verification_queue()$$, 'P0001', 'forbidden', 'a reviewer at aal1 is refused');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.maker_verification_queue()$$, 'P0001', 'forbidden', 'a seller owner is not staff');
select throws_ok($$select api.seller_maker_status('b5300000-0000-7000-8000-0000000000a1')$$, 'P0001', 'forbidden', 'a seller owner cannot read the staff status');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.maker_verification_queue('weird')$$, 'P0001', 'invalid_input', 'bad status');
select throws_ok($$select api.maker_verification_queue('pending', 99)$$, 'P0001', 'invalid_input', 'bad limit');
select is(jsonb_array_length(api.maker_verification_queue('pending', 25) -> 'items'), 2, 'the queue holds the two pending requests (S1 and S5)');
select is((api.maker_verification_queue('pending', 25) -> 'items' -> 0 ->> 'shop'), 'Mkr Shop One', 'oldest first');
select is(jsonb_array_length(api.maker_verification_queue('pending', 1) -> 'items'), 1, 'limit 1 returns one item');
select is((api.maker_verification_queue('pending', 1) -> 'next' ->> 'id') is not null, true, 'and a next cursor');
select is((api.maker_verification_queue('pending', 1, api.maker_verification_queue('pending', 1) -> 'next') -> 'items' -> 0 ->> 'shop'), 'Mkr Shop Five', 'the cursor continues with the next request');
select is((select (i ->> 'can_decide')::boolean from jsonb_array_elements(api.maker_verification_queue('pending', 25) -> 'items') i where i ->> 'shop' = 'Mkr Shop One'), true, 'R1 may decide on S1');
select ok(api.maker_verification_detail((select id from ids where tag = 'p1')) is not null, 'detail opens');
select is(api.maker_verification_detail((select id from ids where tag = 'p1')) -> 'video_link' ->> 'host',
          'videos.example.test', 'the video link comes with its domain');
select is((api.maker_verification_detail((select id from ids where tag = 'p1')) -> 'location' ->> 'lat')::numeric,
          26.9124, 'staff see the workshop location');
select is(api.maker_verification_detail((select id from ids where tag = 'p1')) ->> 'photos', '1', 'photo count');
select throws_ok($$select api.maker_verification_detail('b5300000-0000-7000-8000-0000000000ee')$$, 'P0001', 'not_found', 'unknown request');
select is(api.access_maker_evidence((select id from ids where tag = 'p1'), 0) ->> 'bucket', 'maker-evidence', 'staff get the path of photo 0');
select throws_ok($$select api.access_maker_evidence((select id from ids where tag = 'p1'), 5)$$, 'P0001', 'not_found', 'photo index out of range');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.access_maker_evidence((select id from ids where tag = 'p1'), 0) ->> 'bucket', 'maker-evidence', 'the owner can open their own photo');
select throws_ok($$select api.maker_verification_detail((select id from ids where tag = 'p1'))$$, 'P0001', 'forbidden', 'the owner cannot open the staff detail');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.access_maker_evidence((select id from ids where tag = 'p1'), 0)$$, 'P0001', 'not_found', 'seller B cannot open seller A''s photo');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.access_maker_evidence((select id from ids where tag = 'p1'), 0)$$, 'P0001', 'not_found', 'a customer cannot open it either');
reset role;
select ok((select count(*) from audit.audit_log where action = 'parties.maker_verification.view') >= 1, 'opening the detail writes an audit row');
select is((select count(*)::int from audit.audit_log where action = 'parties.maker_evidence.view'), 2, 'each photo access writes an audit row (staff and owner)');

-- ============================================================================
-- D. Review: maker-checker, config, stale version, idempotency, notification
-- ============================================================================
select set_config('t.v1', (select id::text from parties.seller_maker_verification where seller_id = 'b5300000-0000-7000-8000-0000000000a1' and status = 'pending'), true);
set local role authenticated;
-- the field agent who created S1 holds the permission but cannot approve it
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.review_maker_verification(current_setting('t.v1')::uuid, 'approve', null, 1, 'k-rv-0')$$, 'P0001', 'maker_checker', 'the agent who onboarded the seller cannot approve');
select is((select (i ->> 'can_decide')::boolean from jsonb_array_elements(api.maker_verification_queue('pending', 25) -> 'items') i where i ->> 'shop' = 'Mkr Shop One'), false, 'the queue says so (can_decide false)');
-- R2 made the request for S5, so R2 cannot decide it
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000009","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.review_maker_verification('b5300000-0000-7000-8000-0000000000e5', 'approve', null, 1, 'k-rv-1')$$, 'P0001', 'maker_checker', 'the person who made the request cannot decide it');
-- R1
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.review_maker_verification(current_setting('t.v1')::uuid, 'reject', null, 1, 'k-rv-2')$$, 'P0001', 'reason_required', 'a rejection needs a reason');
select throws_ok($$select api.review_maker_verification(current_setting('t.v1')::uuid, 'maybe', null, 1, 'k-rv-3')$$, 'P0001', 'invalid_input', 'bad decision');
select throws_ok($$select api.review_maker_verification(current_setting('t.v1')::uuid, 'approve', null, 1, 'k-rv-4')$$, 'P0001', 'config_missing', 'no approved validity row: approving is refused');
reset role;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('maker.badge_validity_months', 'global', '12'::jsonb, 'int', tstzrange(now() - interval '1 day', null, '[)'), 'b5300000-0000-7000-8000-0000000000d1', 'b5300000-0000-7000-8000-0000000000d2', 'pgTAP fixture'),
  ('maker.renewal_window_days', 'global', '30'::jsonb, 'int', tstzrange(now() - interval '1 day', null, '[)'), 'b5300000-0000-7000-8000-0000000000d1', 'b5300000-0000-7000-8000-0000000000d2', 'pgTAP fixture');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.review_maker_verification(current_setting('t.v1')::uuid, 'approve', null, 7, 'k-rv-5')$$, 'P0001', 'stale_version', 'a wrong version is refused');
insert into res select 'ap1', api.review_maker_verification(current_setting('t.v1')::uuid, 'approve', 'Looks good', 1, 'k-rv-6');
select is((select r ->> 'status' from res where tag = 'ap1'), 'passed', 'approved');
select is((select (r ->> 'badge_valid_to')::date from res where tag = 'ap1'), ((now() at time zone 'Asia/Kolkata')::date + interval '12 months')::date, 'the badge runs 12 months from today (India date)');
select is(api.review_maker_verification(current_setting('t.v1')::uuid, 'approve', 'Looks good', 1, 'k-rv-6') ->> 'replayed', 'true', 'the same key replays the answer');
select throws_ok($$select api.review_maker_verification(current_setting('t.v1')::uuid, 'approve', null, 2, 'k-rv-7')$$, 'P0001', 'not_reviewable', 'an approved request cannot be decided again');
reset role;
select is((select status from parties.seller_maker_verification where id = current_setting('t.v1')::uuid), 'passed', 'row is passed');
select is((select verified_by from parties.seller_maker_verification where id = current_setting('t.v1')::uuid), 'b5300000-0000-7000-8000-000000000005'::uuid, 'row records the reviewer');
select is((select count(*)::int from audit.audit_log where action = 'parties.maker_verification.review' and target_id = current_setting('t.v1')), 1, 'one audit row for the decision');
select is((select count(*)::int from platform.outbox_event where event_type = 'maker.verification_approved' and aggregate_id = 'b5300000-0000-7000-8000-0000000000a1'), 1, 'one outbox event for the approval');
select is((select count(*)::int from notify.seller_notification where seller_id = 'b5300000-0000-7000-8000-0000000000a1' and kind = 'maker_verified'), 1, 'the seller got an in-app notification');
select is((select count(*)::int from platform.idempotency_key where scope like 'review_maker:%' and key = 'k-rv-6'), 1, 'one idempotency record');

-- the badge turns on: public shop read
set local role anon;
select is((api.get_shop('mkr-one') ->> 'verified_maker')::boolean, true, 'get_shop shows the badge for a passed, unexpired row');
select is((api.get_shop('mkr-two') ->> 'verified_maker')::boolean, false, 'a shop with no row has no badge');
reset role;

-- reject path (S4 was created by R1, so R2 reviews) and immediate re-request
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-00000000000a","role":"authenticated"}', true);
insert into res select 'r4', api.request_maker_verification(null, 'video_call', 'Call me', array['sellers/b5300000-0000-7000-8000-0000000000a4/maker/b5300000-0000-7000-8000-0000000000f4.webp'], null, null, 'k-s4-1');
reset role;
insert into ids select 'p4', id from parties.seller_maker_verification where seller_id = 'b5300000-0000-7000-8000-0000000000a4' and status = 'pending';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-00000000000a","role":"authenticated"}', true);
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.review_maker_verification((select id from ids where tag = 'p4'), 'approve', null, 1, 'k-rv-8')$$,
                 'P0001', 'maker_checker', 'R1 created S4, so R1 cannot approve it');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000009","role":"authenticated","aal":"aal2"}', true);
select is(api.review_maker_verification((select id from ids where tag = 'p4'), 'reject', 'Photos are too dark', 1, 'k-rv-9') ->> 'status', 'failed', 'R2 rejects with a reason');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-00000000000a","role":"authenticated"}', true);
select is(api.my_maker_verification() ->> 'state', 'rejected', 'the seller sees: rejected');
select is(api.my_maker_verification() -> 'last_decision' ->> 'reason', 'Photos are too dark', 'with the reason');
select is((api.my_maker_verification() ->> 'can_request')::boolean, true, 'no cooling-off: can request again at once');
select is(api.request_maker_verification(null, 'field_visit', null, null, null, null, 'k-s4-2') ->> 'state', 'pending', 'a new request is accepted straight after a rejection');
reset role;
select is((select count(*)::int from notify.seller_notification where seller_id = 'b5300000-0000-7000-8000-0000000000a4' and kind = 'maker_rejected' and params ->> 'reason' = 'Photos are too dark'), 1, 'rejection notification carries the reason');

-- ============================================================================
-- E. Renewal, expiring, expiry boundary
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.my_maker_verification() ->> 'state', 'verified', 'S1: verified');
select is((api.my_maker_verification() ->> 'expiring')::boolean, false, 'far from the end: not expiring');
select is((api.my_maker_verification() ->> 'can_request')::boolean, true, 'a valid badge can be renewed at any time');
select is(api.request_maker_verification(null, 'field_visit', 'renew', null, null, null, 'k-renew-1') ->> 'state', 'verified', 'a renewal request leaves the state at verified');
select is(api.my_maker_verification() -> 'open_request' ->> 'method', 'field_visit', 'and shows the open renewal');
reset role;
insert into ids select 'p1r', id from parties.seller_maker_verification where seller_id = 'b5300000-0000-7000-8000-0000000000a1' and status = 'pending';
-- move the end date around (as the migrating role)
update parties.seller_maker_verification set badge_valid_to = (now() at time zone 'Asia/Kolkata')::date + 10 where id = current_setting('t.v1')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.my_maker_verification() ->> 'expiring')::boolean, true, '10 days left with a 30 day window: expiring');
reset role;
update platform.config_value set valid = tstzrange(now() - interval '2 days', now() - interval '1 day', '[)') where key = 'maker.renewal_window_days';
set local role authenticated;
select is((api.my_maker_verification() ->> 'expiring')::boolean, false, 'no renewal window row in force: never expiring');
reset role;
update parties.seller_maker_verification set badge_valid_to = (now() at time zone 'Asia/Kolkata')::date where id = current_setting('t.v1')::uuid;
set local role anon;
select is((api.get_shop('mkr-one') ->> 'verified_maker')::boolean, true, 'the last day of the badge still counts');
reset role;
update parties.seller_maker_verification set badge_valid_to = (now() at time zone 'Asia/Kolkata')::date - 1 where id = current_setting('t.v1')::uuid;
set local role anon;
select is((api.get_shop('mkr-one') ->> 'verified_maker')::boolean, false, 'the day after: no badge');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.my_maker_verification() ->> 'state', 'pending', 'expired badge with an open request: pending');
reset role;
-- decide the renewal
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000009","role":"authenticated","aal":"aal2"}', true);
select is(api.review_maker_verification((select id from ids where tag = 'p1r'), 'approve', null, 1, 'k-rv-10') ->> 'status', 'passed', 'R2 approves the renewal');
reset role;
insert into ids select 'p1c', id from parties.seller_maker_verification where seller_id = 'b5300000-0000-7000-8000-0000000000a1' and status = 'passed' and badge_valid_to > (now() at time zone 'Asia/Kolkata')::date;
set local role anon;
select is((api.get_shop('mkr-one') ->> 'verified_maker')::boolean, true, 'the badge is back');
reset role;

-- ============================================================================
-- F. Revoke
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000009","role":"authenticated","aal":"aal2"}', true);
select is((api.maker_verification_detail((select id from ids where tag = 'p1c')) ->> 'can_revoke')::boolean,
          false, 'R2 approved the renewal, so R2 cannot revoke (can_revoke false)');
select throws_ok($$select api.revoke_maker_badge((select id from ids where tag = 'p1c'), 'Complaint', 2, 'k-rev-0')$$,
                 'P0001', 'maker_checker', 'a staff member cannot revoke their own approval');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.revoke_maker_badge((select id from ids where tag = 'p1c'), '  ', 2, 'k-rev-1')$$,
                 'P0001', 'invalid_input', 'a revocation needs a reason');
select throws_ok($$select api.revoke_maker_badge((select id from ids where tag = 'p1c'), 'Complaint', 9, 'k-rev-2')$$,
                 'P0001', 'stale_version', 'stale version');
select throws_ok($$select api.revoke_maker_badge(current_setting('t.v1')::uuid, 'Complaint', 2, 'k-rev-3')$$, 'P0001', 'not_revocable', 'an expired badge is not revocable');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.revoke_maker_badge((select id from ids where tag = 'p1c'), 'Complaint', 2, 'k-rev-4')$$,
                 'P0001', 'maker_checker', 'the agent who onboarded the seller cannot revoke');
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select is(api.seller_maker_status('b5300000-0000-7000-8000-0000000000a1') ->> 'verified', 'true', 'staff status: verified');
insert into res select 'rv', api.revoke_maker_badge((select id from ids where tag = 'p1c'), 'Complaint upheld', 2, 'k-rev-5');
select is((select r ->> 'status' from res where tag = 'rv'), 'revoked', 'R1 revokes the badge R2 approved');
select is(api.seller_maker_status('b5300000-0000-7000-8000-0000000000a1') ->> 'verified', 'false', 'staff status: no longer verified');
reset role;
set local role anon;
select is((api.get_shop('mkr-one') ->> 'verified_maker')::boolean, false, 'the shop badge is off after revocation');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b5300000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.my_maker_verification() ->> 'state', 'revoked', 'the seller sees: revoked');
select is(api.my_maker_verification() -> 'last_decision' ->> 'reason', 'Complaint upheld', 'with the reason');
select is(api.request_maker_verification(null, 'field_visit', null, null, null, null, 'k-rev-req')  ->> 'state', 'pending', 'immediate re-request after a revocation is allowed');
reset role;
select is((select count(*)::int from notify.seller_notification where seller_id = 'b5300000-0000-7000-8000-0000000000a1' and kind = 'maker_revoked'), 1, 'the seller was told');
select is((select count(*)::int from platform.outbox_event where event_type = 'maker.verification_revoked' and aggregate_id = 'b5300000-0000-7000-8000-0000000000a1'), 1, 'one outbox event for the revocation');
select is((select count(*)::int from audit.audit_log where action = 'parties.maker_verification.revoke'), 1, 'one audit row for the revocation');

-- ============================================================================
-- G. Privacy centre hooks keep every earlier section and add the maker one
-- ============================================================================
insert into compliance.data_export_request (id, user_id, status) values ('b5300000-0000-7000-8000-0000000000c1', 'b5300000-0000-7000-8000-000000000001', 'building');
select ok((select count(*) > 0 from jsonb_array_elements(compliance.build_export('b5300000-0000-7000-8000-0000000000c1') -> 'maker_verifications') e where e ->> 'method' = 'field_visit'), 'the owner''s export has the maker requests');
select ok((compliance.build_export('b5300000-0000-7000-8000-0000000000c1') -> 'maker_verifications') @> '[{"workshop_location": {"lat": 26.9124}}]'::jsonb, 'including the workshop location');
select ok(compliance.build_export('b5300000-0000-7000-8000-0000000000c1') ?& array['profile', 'addresses', 'orders', 'wishlist', 'recently_viewed', 'reviews', 'questions', 'answers', 'consents'], 'every earlier export section is still there');
select is(compliance.build_export('b5300000-0000-7000-8000-0000000000c1') -> 'addresses', '[]'::jsonb, 'sections are unchanged for a user with none');
select ok(pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) ~ 'strip_maker_personal_data' and pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) ~ 'order_dropoff_point'
          and pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) ~ 'recently_viewed_item', 'erase_user clears the maker location and keeps the earlier steps');

select * from finish();
rollback;
