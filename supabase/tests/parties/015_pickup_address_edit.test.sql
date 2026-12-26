-- pgTAP: pickup address add/edit after onboarding (migration 0110, DBSCHEMA C-113): read, write, validation, version, gates, audit.
-- Real callers: `authenticated` role plus request.jwt.claims. Ids are hex uuids prefixed b108 (b1080000-0000-7000-8000-0000000000XX). All rolled back.
--   Sellers: S1 a1 (approved, has a pickup address already), S2 a2 (approved, no pickup address yet), S3 a3 (kyc_pending, not editable),
--            S4 a4 (approved; owner 06 is also staff at S5, for seller_selection_required).
--   Users: 01 owner S1, 02 owner S2, 03 owner S3, 04 delivery agent at S1, 05 seller_staff at S1, 06 owner S4 and staff at S5, 07 a stranger.
begin;
set local search_path to extensions, public;
select no_plan();

insert into auth.users (id, email)
select u::uuid, 'pgt-pae-' || right(u, 2) || '@korza.internal'
  from unnest(array['b1080000-0000-7000-8000-000000000001', 'b1080000-0000-7000-8000-000000000002',
                     'b1080000-0000-7000-8000-000000000003', 'b1080000-0000-7000-8000-000000000004',
                     'b1080000-0000-7000-8000-000000000005', 'b1080000-0000-7000-8000-000000000006',
                     'b1080000-0000-7000-8000-000000000007']) u;
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, approved_at, approved_by) values
  ('b1080000-0000-7000-8000-0000000000a1', 'b1080000-0000-7000-8000-000000000001', 'Pae Shop One', null, 'pae-one', 'B', null, '08', 'approved', now(), 'b1080000-0000-7000-8000-0000000000ff'),
  ('b1080000-0000-7000-8000-0000000000a2', 'b1080000-0000-7000-8000-000000000002', 'Pae Shop Two', null, 'pae-two', 'B', null, '08', 'approved', now(), 'b1080000-0000-7000-8000-0000000000ff'),
  ('b1080000-0000-7000-8000-0000000000a3', 'b1080000-0000-7000-8000-000000000003', 'Pae Shop Three', null, 'pae-three', 'B', null, '08', 'kyc_pending', null, null),
  ('b1080000-0000-7000-8000-0000000000a4', 'b1080000-0000-7000-8000-000000000006', 'Pae Shop Four', null, 'pae-four', 'B', null, '08', 'approved', now(), 'b1080000-0000-7000-8000-0000000000ff'),
  ('b1080000-0000-7000-8000-0000000000a5', 'b1080000-0000-7000-8000-000000000001', 'Pae Shop Five', null, 'pae-five', 'B', null, '08', 'approved', now(), 'b1080000-0000-7000-8000-0000000000ff');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('b1080000-0000-7000-8000-000000000001', 'seller_owner', 'b1080000-0000-7000-8000-0000000000a1'),
               ('b1080000-0000-7000-8000-000000000002', 'seller_owner', 'b1080000-0000-7000-8000-0000000000a2'),
               ('b1080000-0000-7000-8000-000000000003', 'seller_owner', 'b1080000-0000-7000-8000-0000000000a3'),
               ('b1080000-0000-7000-8000-000000000004', 'seller_delivery_agent', 'b1080000-0000-7000-8000-0000000000a1'),
               ('b1080000-0000-7000-8000-000000000005', 'seller_staff', 'b1080000-0000-7000-8000-0000000000a1'),
               ('b1080000-0000-7000-8000-000000000006', 'seller_owner', 'b1080000-0000-7000-8000-0000000000a4'),
               ('b1080000-0000-7000-8000-000000000006', 'seller_staff', 'b1080000-0000-7000-8000-0000000000a5')) as u(uid, code, sid)
  join identity.role r on r.code = u.code;
-- S1 already has a pickup address (onboarding-era row, no updated_at/updated_by yet)
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('b1080000-0000-7000-8000-0000000000b1', 'b1080000-0000-7000-8000-0000000000a1', 'Main pickup',
   jsonb_build_object('line1', 'Old Line 1', 'city', 'Bengaluru', 'state_code', '29', 'state', 'Karnataka'), '560001');

create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_function('api', 'get_pickup_address', array['uuid']::name[], 'api.get_pickup_address exists');
select has_function('api', 'set_pickup_address', array['uuid', 'int4', 'text', 'jsonb', 'text', 'text']::name[], 'api.set_pickup_address exists');
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), p.oid::regprocedure::text || ' is SECURITY DEFINER, empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('get_pickup_address', 'set_pickup_address');
select throws_ok($$ select api.get_pickup_address('b1080000-0000-7000-8000-0000000000a1'::uuid) $$, 'P0001',
  'not_authenticated', 'get_pickup_address refuses an unauthenticated caller');
select throws_ok($$ select api.set_pickup_address('b1080000-0000-7000-8000-0000000000a1'::uuid, 1, 'x', '{}'::jsonb, '560001', 'k1') $$, 'P0001',
  'not_authenticated', 'set_pickup_address refuses an unauthenticated caller');

-- ============================================================================
-- B. Reads
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b1080000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.get_pickup_address('b1080000-0000-7000-8000-0000000000a1'::uuid) ->> 'has_address', 'true', 'S1 owner: has_address true');
select is(api.get_pickup_address('b1080000-0000-7000-8000-0000000000a1'::uuid) -> 'address' ->> 'line1', 'Old Line 1', 'S1 owner: sees the existing line1');
select is(api.get_pickup_address('b1080000-0000-7000-8000-0000000000a1'::uuid) ->> 'can_edit', 'true', 'S1 (approved) owner: can_edit true');
select is((api.get_pickup_address('b1080000-0000-7000-8000-0000000000a1'::uuid) ->> 'version')::int, 1, 'S1: version starts at 1');
select is(api.get_pickup_address(null) ->> 'seller_id', 'b1080000-0000-7000-8000-0000000000a1', 'S1 owner: default resolution (one seller) picks S1');

select set_config('request.jwt.claims', '{"sub":"b1080000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is(api.get_pickup_address('b1080000-0000-7000-8000-0000000000a2'::uuid) ->> 'has_address', 'false', 'S2 owner: has_address false, no row yet');
select is(api.get_pickup_address('b1080000-0000-7000-8000-0000000000a2'::uuid) -> 'address', 'null'::jsonb, 'S2: address is null');
select is((api.get_pickup_address('b1080000-0000-7000-8000-0000000000a2'::uuid) ->> 'version')::int, 0, 'S2: version is 0, never saved');

select set_config('request.jwt.claims', '{"sub":"b1080000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is(api.get_pickup_address('b1080000-0000-7000-8000-0000000000a3'::uuid) ->> 'can_edit', 'false', 'S3 (kyc_pending) owner: can_edit false');

select set_config('request.jwt.claims', '{"sub":"b1080000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select throws_ok($$ select api.get_pickup_address('b1080000-0000-7000-8000-0000000000a1'::uuid) $$, 'P0001',
  'not_found', 'the delivery agent at S1 cannot read S1''s pickup address (parties.seller_ids_full excludes agents)');

select set_config('request.jwt.claims', '{"sub":"b1080000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select is(api.get_pickup_address('b1080000-0000-7000-8000-0000000000a1'::uuid) ->> 'has_address', 'true', 'seller_staff at S1 (not an agent) can read it');

select set_config('request.jwt.claims', '{"sub":"b1080000-0000-7000-8000-000000000007","role":"authenticated"}', true);
select throws_ok($$ select api.get_pickup_address('b1080000-0000-7000-8000-0000000000a1'::uuid) $$, 'P0001',
  'not_found', 'a stranger gets not_found, not forbidden (existence is not revealed)');

select set_config('request.jwt.claims', '{"sub":"b1080000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select throws_ok($$ select api.get_pickup_address(null) $$, 'P0001',
  'seller_selection_required', 'a user who is owner at S4 and staff at S5 must name a seller (0067''s convention)');
select is(api.get_pickup_address('b1080000-0000-7000-8000-0000000000a4'::uuid) ->> 'seller_id', 'b1080000-0000-7000-8000-0000000000a4',
  'naming S4 explicitly resolves fine');

-- ============================================================================
-- C. Writes: validation
-- ============================================================================
select set_config('request.jwt.claims', '{"sub":"b1080000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$ select api.set_pickup_address('b1080000-0000-7000-8000-0000000000a2'::uuid, 0, '', '{}'::jsonb, '560001', 'k-bad-label') $$,
  'P0001', 'invalid_input', 'blank label is refused');
select throws_ok(
  $$ select api.set_pickup_address('b1080000-0000-7000-8000-0000000000a2'::uuid, 0, 'Main',
       jsonb_build_object('line1', 'ab', 'city', 'Pune', 'state_code', '27', 'state', 'Maharashtra'), '411001', 'k-bad-line1') $$,
  'P0001', 'invalid_input', 'line1 under 3 characters is refused');
select throws_ok(
  $$ select api.set_pickup_address('b1080000-0000-7000-8000-0000000000a2'::uuid, 0, 'Main',
       jsonb_build_object('line1', 'New Lane 9', 'city', 'P', 'state_code', '27', 'state', 'Maharashtra'), '411001', 'k-bad-city') $$,
  'P0001', 'invalid_input', 'a one-character city is refused');
select throws_ok(
  $$ select api.set_pickup_address('b1080000-0000-7000-8000-0000000000a2'::uuid, 0, 'Main',
       jsonb_build_object('line1', 'New Lane 9', 'city', 'Pune', 'state_code', '99', 'state', 'Maharashtra'), '411001', 'k-bad-state') $$,
  'P0001', 'invalid_input', 'an unknown GST state code is refused');
select throws_ok(
  $$ select api.set_pickup_address('b1080000-0000-7000-8000-0000000000a2'::uuid, 0, 'Main',
       jsonb_build_object('line1', 'New Lane 9', 'city', 'Pune', 'state_code', '27', 'state', 'Maharashtra'), '12345', 'k-bad-pin') $$,
  'P0001', 'invalid_input', 'a 5-digit pincode is refused');

-- ============================================================================
-- D. Writes: first save (no row yet) and version
-- ============================================================================
select throws_ok(
  $$ select api.set_pickup_address('b1080000-0000-7000-8000-0000000000a2'::uuid, 1, 'Main',
       jsonb_build_object('line1', 'New Lane 9', 'city', 'Kota', 'state_code', '08', 'state', 'Rajasthan'), '411001', 'k-stale0') $$,
  'P0001', 'stale_version', 'a never-saved address expects version 0, not 1');
select throws_ok(
  $$ select api.set_pickup_address('b1080000-0000-7000-8000-0000000000a2'::uuid, 0, 'Main',
       jsonb_build_object('line1', 'New Lane 9', 'city', 'Pune', 'state_code', '27', 'state', 'Maharashtra'), '411001', 'k-bad-location') $$,
  'P0001', 'location_not_served', 'a city other than Kota is rejected even when every field is otherwise well-formed');
select throws_ok(
  $$ select api.set_pickup_address('b1080000-0000-7000-8000-0000000000a2'::uuid, 5, 'Main',
       jsonb_build_object('line1', 'New Lane 9', 'city', '  KOTA  ', 'state_code', '08', 'state', 'Rajasthan'), '411001', 'k-case-ok') $$,
  'P0001', 'stale_version', 'the city match ignores case and surrounding space ("  KOTA  " reaches the version check, not location_not_served)');

insert into res select 'w1', api.set_pickup_address('b1080000-0000-7000-8000-0000000000a2'::uuid, 0, 'Main warehouse',
  jsonb_build_object('line1', 'New Lane 9', 'line2', 'Near the market', 'city', 'Kota', 'state_code', '08', 'state', 'Rajasthan'),
  '411001', 'k-s2-first');
select is((select r ->> 'has_address' from res where tag = 'w1'), 'true', 'S2: now has an address');
select is((select r -> 'address' ->> 'line2' from res where tag = 'w1'), 'Near the market', 'S2: optional line2 saved');
select is((select (r ->> 'version')::int from res where tag = 'w1'), 1, 'S2: version is now 1');

-- replay: same idempotency key, same input -> the stored response, not a second insert
insert into res select 'w2', api.set_pickup_address('b1080000-0000-7000-8000-0000000000a2'::uuid, 0, 'Main warehouse',
  jsonb_build_object('line1', 'New Lane 9', 'line2', 'Near the market', 'city', 'Kota', 'state_code', '08', 'state', 'Rajasthan'),
  '411001', 'k-s2-first');
select is((select (r ->> 'version')::int from res where tag = 'w2'), 1, 'replay returns the same version, not a second save');

-- ============================================================================
-- E. Writes: edit an existing address (S1)
-- ============================================================================
select set_config('request.jwt.claims', '{"sub":"b1080000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(
  $$ select api.set_pickup_address('b1080000-0000-7000-8000-0000000000a1'::uuid, 9,
       'Main pickup', jsonb_build_object('line1', 'New Line 1', 'city', 'Kota', 'state_code', '08', 'state', 'Rajasthan'), '560001', 'k-s1-stale') $$,
  'P0001', 'stale_version', 'editing S1 with the wrong version is refused');

insert into res select 'w3', api.set_pickup_address('b1080000-0000-7000-8000-0000000000a1'::uuid, 1, 'Main pickup',
  jsonb_build_object('line1', 'New Line 1', 'city', 'Kota', 'state_code', '08', 'state', 'Rajasthan'), '560001', 'k-s1-edit');
select is((select r -> 'address' ->> 'line1' from res where tag = 'w3'), 'New Line 1', 'S1: line1 replaced');
select is((select (r ->> 'version')::int from res where tag = 'w3'), 2, 'S1: version incremented, not reset');

-- ============================================================================
-- F. Gates: not editable / not this caller's seller
-- ============================================================================
select set_config('request.jwt.claims', '{"sub":"b1080000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok(
  $$ select api.set_pickup_address('b1080000-0000-7000-8000-0000000000a3'::uuid, 0, 'Main',
       jsonb_build_object('line1', 'Some Lane', 'city', 'Delhi', 'state_code', '07', 'state', 'Delhi'), '110001', 'k-s3') $$,
  'P0001', 'seller_not_active', 'a kyc_pending seller cannot set a pickup address here (still onboarding''s own door)');

select set_config('request.jwt.claims', '{"sub":"b1080000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select throws_ok(
  $$ select api.set_pickup_address('b1080000-0000-7000-8000-0000000000a1'::uuid, 2, 'Main',
       jsonb_build_object('line1', 'Agent Lane', 'city', 'Bengaluru', 'state_code', '29', 'state', 'Karnataka'), '560001', 'k-agent') $$,
  'P0001', 'not_found', 'the delivery agent at S1 cannot write S1''s pickup address');

select set_config('request.jwt.claims', '{"sub":"b1080000-0000-7000-8000-000000000007","role":"authenticated"}', true);
select throws_ok(
  $$ select api.set_pickup_address('b1080000-0000-7000-8000-0000000000a1'::uuid, 2, 'Main',
       jsonb_build_object('line1', 'Stranger Lane', 'city', 'Bengaluru', 'state_code', '29', 'state', 'Karnataka'), '560001', 'k-stranger') $$,
  'P0001', 'not_found', 'a stranger cannot write S1''s pickup address either');

-- ============================================================================
-- G. Direct verification (table owner): rows written, no duplicate inserts, audit never carries the street address
-- ============================================================================
reset role;
select is((select pincode from parties.seller_warehouse where seller_id = 'b1080000-0000-7000-8000-0000000000a2'), '411001', 'S2: row exists with the right pincode');
select is((select updated_by from parties.seller_warehouse where seller_id = 'b1080000-0000-7000-8000-0000000000a2'),
  'b1080000-0000-7000-8000-000000000002'::uuid, 'S2: updated_by recorded');
select is((select count(*) from parties.seller_warehouse where seller_id = 'b1080000-0000-7000-8000-0000000000a2'), 1::bigint,
  'S2: replay left exactly one row');
select is((select count(*) from parties.seller_warehouse where seller_id = 'b1080000-0000-7000-8000-0000000000a1'), 1::bigint,
  'S1: still exactly one row (updated, not a second insert)');
select is((select count(*) from audit.audit_log where action = 'parties.pickup_address.update' and target_id = 'b1080000-0000-7000-8000-0000000000a1'),
  1::bigint, 'one audit row for S1''s edit');
select is((select count(*) from audit.audit_log
            where action = 'parties.pickup_address.update' and target_id = 'b1080000-0000-7000-8000-0000000000a1'
              and (before::text like '%New Line 1%' or after::text like '%New Line 1%')),
  0::bigint, 'the street address itself never appears in the audit row');

select * from finish();
rollback;
