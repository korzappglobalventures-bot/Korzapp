-- pgTAP: parties schema, constraints, ownership and row level security (migration 0006).
-- docs/DBSCHEMA.md section 6 and section 27. Users are simulated the way PostgREST does it:
-- switch to the `authenticated` role and set JWT claims.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure ----------
select has_schema('parties', 'schema parties exists');
select has_table('parties', t, 'parties.' || t || ' exists')
  from unnest(array['seller','seller_warehouse','seller_document','seller_bank_account','seller_maker_verification',
                    'seller_delivery_settings','self_delivery_zone','customer_profile','customer_address']) as t;

select ok(c.relrowsecurity, c.oid::regclass::text || ' has row level security enabled')
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'parties' and c.relkind = 'r';
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'parties' and c.relkind = 'r'), 13, 'parties holds exactly 13 tables (9 from 0006, seller_profile from 0043, seller_application_event from 0046, trust_case and trust_case_event from 0206)');

-- ---------- ownership ----------
select is((select nspowner::regrole::text from pg_namespace where nspname = 'parties'), 'r_parties', 'schema parties is owned by r_parties');
select is((select array_agg(distinct tableowner::text) from pg_tables where schemaname = 'parties'),
          array['r_parties']::text[], 'every parties table is owned by r_parties');

-- ---------- clients hold no baseline privileges (checked before this test grants anything) ----------
select is(has_column_privilege('authenticated', 'parties.seller_bank_account', 'account_no_enc', 'SELECT'), false,
          'authenticated cannot select account_no_enc');
select is(has_table_privilege('authenticated', 'parties.seller', 'SELECT'), false, 'authenticated holds no baseline table grant');
select is(has_table_privilege('anon', 'parties.seller', 'SELECT'), false, 'anon holds no table grant');

-- ---------- fixtures (as the migrating role) ----------
-- Seller A owned by user UA, seller B owned by user UB. Customers CA and CB.
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'aaaaaaaa-0000-7000-8000-0000000000a1'::uuid, id, 'a0000000-0000-7000-8000-00000000000a'::uuid,
       '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'seller_owner';
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'bbbbbbbb-0000-7000-8000-0000000000b1'::uuid, id, 'b0000000-0000-7000-8000-00000000000b'::uuid,
       '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'seller_owner';

insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, enrolment_number, home_state_code) values
  ('a0000000-0000-7000-8000-00000000000a', 'aaaaaaaa-0000-7000-8000-0000000000a1', 'Seller A', 'seller-a', 'C', 'ENR-A', '07'),
  ('b0000000-0000-7000-8000-00000000000b', 'bbbbbbbb-0000-7000-8000-0000000000b1', 'Seller B', 'seller-b', 'C', 'ENR-B', '07');

insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  (gen_random_uuid(), 'a0000000-0000-7000-8000-00000000000a', 'A hub', '{}', '110001'),
  (gen_random_uuid(), 'b0000000-0000-7000-8000-00000000000b', 'B hub', '{}', '110002');
insert into parties.seller_document (id, seller_id, doc_type, storage_path) values
  (gen_random_uuid(), 'a0000000-0000-7000-8000-00000000000a', 'pan', 'kyc/a/pan.pdf'),
  (gen_random_uuid(), 'b0000000-0000-7000-8000-00000000000b', 'pan', 'kyc/b/pan.pdf');
insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, status, is_primary) values
  (gen_random_uuid(), 'a0000000-0000-7000-8000-00000000000a', 'A Holder', 'HDFC0001234', '\x0102'::bytea, '1111', 'verified', true),
  (gen_random_uuid(), 'b0000000-0000-7000-8000-00000000000b', 'B Holder', 'HDFC0005678', '\x0304'::bytea, '2222', 'verified', true);
insert into parties.seller_maker_verification (id, seller_id, method) values
  (gen_random_uuid(), 'a0000000-0000-7000-8000-00000000000a', 'video_call'),
  (gen_random_uuid(), 'b0000000-0000-7000-8000-00000000000b', 'field_visit');
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('a0000000-0000-7000-8000-00000000000a', array['SELF','PICKUP']),
  ('b0000000-0000-7000-8000-00000000000b', array['COURIER']);
insert into parties.self_delivery_zone (id, seller_id, name, polygon) values
  (gen_random_uuid(), 'a0000000-0000-7000-8000-00000000000a', 'A zone',
   'SRID=4326;POLYGON((77.0 28.0,77.1 28.0,77.1 28.1,77.0 28.1,77.0 28.0))'::geography),
  (gen_random_uuid(), 'b0000000-0000-7000-8000-00000000000b', 'B zone',
   'SRID=4326;POLYGON((72.0 19.0,72.1 19.0,72.1 19.1,72.0 19.1,72.0 19.0))'::geography);

insert into parties.customer_profile (user_id) values
  ('cccccccc-0000-7000-8000-0000000000c1'), ('dddddddd-0000-7000-8000-0000000000d1');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode, deleted_at) values
  (gen_random_uuid(), 'cccccccc-0000-7000-8000-0000000000c1', 'C home', '+919800000001', '1 Main St', 'Delhi', '07', '110001', null),
  (gen_random_uuid(), 'cccccccc-0000-7000-8000-0000000000c1', 'C old', '+919800000001', '2 Old St', 'Delhi', '07', '110001', now()),
  (gen_random_uuid(), 'dddddddd-0000-7000-8000-0000000000d1', 'D home', '+919800000002', '3 Side St', 'Mumbai', '27', '400001', null);

-- ---------- constraints (as the migrating role) ----------
select throws_ok(
  $$insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, enrolment_number, home_state_code)
    values (gen_random_uuid(), gen_random_uuid(), 'x', 'Bad Slug', 'C', 'E', '07')$$,
  '23514', null, 'slug must be lowercase letters, digits and dashes');
select throws_ok(
  $$insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status)
    values (gen_random_uuid(), gen_random_uuid(), 'x', 'seg-a-nogstin', 'A', '07', 'kyc_pending')$$,
  '23514', null, 'tax segment A requires a GSTIN once the application is submitted (drafts are exempt, C-53)');
select throws_ok(
  $$insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, gstin, home_state_code)
    values (gen_random_uuid(), gen_random_uuid(), 'x', 'bad-gstin', 'A', '27aapfu0939f1zv', '27')$$,
  '23514', null, 'GSTIN format is enforced');
select lives_ok(
  $$insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, gstin, home_state_code)
    values (gen_random_uuid(), gen_random_uuid(), 'x', 'good-gstin', 'A', '27PGTKY0101F1ZV', '27')$$,
  'a well-formed GSTIN is accepted for segment A');
select throws_ok(
  $$insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, gstin, home_state_code)
    values (gen_random_uuid(), gen_random_uuid(), 'x', 'dup-gstin', 'A', '27PGTKY0101F1ZV', '27')$$,
  '23505', null, 'a GSTIN can belong to only one seller');
select throws_ok(
  $$insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, enrolment_number, home_state_code)
    values (gen_random_uuid(), gen_random_uuid(), 'x', 'seller-a', 'C', 'E', '07')$$,
  '23505', null, 'slug is unique');
select throws_ok(
  $$insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
    values (gen_random_uuid(), gen_random_uuid(), 'x', 'seg-c-approved', 'C', '07', 'approved', now(), gen_random_uuid())$$,
  '23514', null, 'an approved segment C seller needs an enrolment number');
select throws_ok(
  $$insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, enrolment_number, home_state_code, status)
    values (gen_random_uuid(), gen_random_uuid(), 'x', 'approved-nobody', 'C', 'E', '07', 'approved')$$,
  '23514', null, 'approved status needs approved_at and approved_by');
select throws_ok(
  $$insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, enrolment_number, home_state_code, status, approved_at, approved_by)
    values (gen_random_uuid(), '99999999-0000-7000-8000-000000000009', 'x', 'self-approved', 'C', 'E', '07', 'approved', now(),
            '99999999-0000-7000-8000-000000000009')$$,
  '23514', null, 'a seller owner cannot approve their own seller (maker/checker)');
select lives_ok(
  $$insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, enrolment_number, home_state_code, status, approved_at, approved_by)
    values (gen_random_uuid(), gen_random_uuid(), 'x', 'properly-approved', 'C', 'E', '07', 'approved', now(), gen_random_uuid())$$,
  'a different approver may approve a seller');
select throws_ok(
  $$insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, enrolment_number, home_state_code, status)
    values (gen_random_uuid(), gen_random_uuid(), 'x', 'bad-status', 'C', 'E', '07', 'bogus')$$,
  '23514', null, 'seller status is restricted to the state-machine states');
select throws_ok(
  $$insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, enrolment_number, home_state_code, cod_status)
    values (gen_random_uuid(), gen_random_uuid(), 'x', 'bad-cod', 'C', 'E', '07', 'maybe')$$,
  '23514', null, 'cod_status is restricted');

select throws_ok(
  $$insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
    values (gen_random_uuid(), 'a0000000-0000-7000-8000-00000000000a', 'w', '{}', '012345')$$,
  '23514', null, 'a pincode cannot start with 0');
select throws_ok(
  $$insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
    values (gen_random_uuid(), gen_random_uuid(), 'w', '{}', '110001')$$,
  '23503', null, 'a warehouse needs an existing seller');
select throws_ok(
  $$insert into parties.seller_document (id, seller_id, doc_type, storage_path)
    values (gen_random_uuid(), 'a0000000-0000-7000-8000-00000000000a', 'passport', 'p')$$,
  '23514', null, 'document type is restricted');
select throws_ok(
  $$insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4)
    values (gen_random_uuid(), 'a0000000-0000-7000-8000-00000000000a', 'h', 'hdfc0001234', '\x01'::bytea, '1234')$$,
  '23514', null, 'IFSC must be 4 uppercase letters, a zero and 6 alphanumerics');
select throws_ok(
  $$insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, status, is_primary)
    values (gen_random_uuid(), 'a0000000-0000-7000-8000-00000000000a', 'h', 'HDFC0001234', '\x01'::bytea, '1234', 'verified', true)$$,
  '23505', null, 'at most one verified primary bank account per seller');
select lives_ok(
  $$insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, status, is_primary)
    values (gen_random_uuid(), 'a0000000-0000-7000-8000-00000000000a', 'h', 'HDFC0001234', '\x01'::bytea, '1234', 'pending', true)$$,
  'a pending account may be flagged primary while another is the verified primary');
select throws_ok(
  $$insert into parties.seller_maker_verification (id, seller_id, method)
    values (gen_random_uuid(), 'a0000000-0000-7000-8000-00000000000a', 'telepathy')$$,
  '23514', null, 'maker verification method is restricted');
select throws_ok(
  $$update parties.seller_delivery_settings set modes = array['DRONE'] where seller_id = 'a0000000-0000-7000-8000-00000000000a'$$,
  '23514', null, 'delivery modes are restricted to the known set');
select throws_ok(
  $$update parties.seller_delivery_settings set self_fee_paise = -1 where seller_id = 'a0000000-0000-7000-8000-00000000000a'$$,
  '23514', null, 'money columns cannot be negative');
select throws_ok(
  $$insert into parties.seller_delivery_settings (seller_id) values ('a0000000-0000-7000-8000-00000000000a')$$,
  '23505', null, 'one delivery-settings row per seller');
select throws_ok(
  $$insert into parties.self_delivery_zone (id, seller_id, name, polygon, fee_paise)
    values (gen_random_uuid(), 'a0000000-0000-7000-8000-00000000000a', 'z',
            'SRID=4326;POLYGON((77.0 28.0,77.1 28.0,77.1 28.1,77.0 28.0))'::geography, -5)$$,
  '23514', null, 'a zone fee cannot be negative');
select throws_ok(
  $$insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
    values (gen_random_uuid(), gen_random_uuid(), 'n', '+919800000009', 'l', 'c', '07', '1234567')$$,
  '22001', null, 'a pincode longer than 6 characters is rejected (char(6) overflow)');
select throws_ok(
  $$insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
    values (gen_random_uuid(), gen_random_uuid(), 'n', '+919800000009', 'l', 'c', '07', '1234')$$,
  '23514', null, 'a pincode shorter than 6 digits fails the format check');
select throws_ok(
  $$insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
    values (gen_random_uuid(), gen_random_uuid(), 'n', '+919800000009', 'l', 'c', '07', '000000')$$,
  '23514', null, 'a customer pincode cannot start with 0');

-- point-in-polygon lookup works on the delivery zone geography
select ok(st_covers((select polygon from parties.self_delivery_zone where name = 'A zone'),
                    'SRID=4326;POINT(77.05 28.05)'::geography), 'a point inside the zone is covered');
select ok(not st_covers((select polygon from parties.self_delivery_zone where name = 'A zone'),
                        'SRID=4326;POINT(80.0 20.0)'::geography), 'a point outside the zone is not covered');

-- ---------- grants for the RLS checks (rolled back with the test; r_parties owns the objects) ----------
set local role r_parties;
grant usage on schema parties to authenticated;
grant select on parties.seller, parties.seller_warehouse, parties.seller_document, parties.seller_maker_verification,
                parties.seller_delivery_settings, parties.self_delivery_zone, parties.customer_profile,
                parties.customer_address to authenticated;
grant select (id, seller_id, account_holder, ifsc, account_last4, status, verified_at, is_primary, created_at)
  on parties.seller_bank_account to authenticated;
reset role;

-- ---------- as seller A's owner ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-7000-8000-0000000000a1","role":"authenticated"}', true);

select is((select array_agg(id) from parties.seller), array['a0000000-0000-7000-8000-00000000000a']::uuid[],
          'seller A sees only their own seller row');
select is((select count(*)::int from parties.seller_warehouse), 1, 'seller A sees only their own warehouse');
select is((select count(*)::int from parties.seller_document), 1, 'seller A sees only their own documents');
select is((select count(*)::int from parties.seller_maker_verification), 1, 'seller A sees only their own maker verification');
select is((select count(*)::int from parties.seller_delivery_settings), 1, 'seller A sees only their own delivery settings');
select is((select count(*)::int from parties.self_delivery_zone), 1, 'seller A sees only their own zones');
select is((select count(*)::int from parties.seller_bank_account), 2, 'seller A sees only their own bank accounts (verified + pending)');
select is((select count(*)::int from parties.seller_bank_account where seller_id = 'b0000000-0000-7000-8000-00000000000b'), 0,
          'seller A cannot read seller B bank rows even when asking for them');
select is((select count(*)::int from parties.seller_document where seller_id = 'b0000000-0000-7000-8000-00000000000b'), 0,
          'seller A cannot read seller B documents even when asking for them');
select is((select count(*)::int from parties.customer_profile), 0, 'a seller owner has no customer profile rows');
select throws_ok($$select account_no_enc from parties.seller_bank_account$$, '42501', null,
                 'the encrypted account number is never selectable by authenticated');
select throws_ok($$select * from parties.seller_bank_account$$, '42501', null,
                 'select * on the bank table is rejected because it includes account_no_enc');
select throws_ok($$update parties.seller set status = 'approved' where id = 'a0000000-0000-7000-8000-00000000000a'$$, '42501', null,
                 'authenticated cannot update seller status directly');
select throws_ok($$insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
                   values (gen_random_uuid(), 'a0000000-0000-7000-8000-00000000000a', 'w', '{}', '110001')$$, '42501', null,
                 'authenticated cannot insert warehouses directly');
select throws_ok($$delete from parties.seller where id = 'a0000000-0000-7000-8000-00000000000a'$$, '42501', null,
                 'authenticated cannot delete sellers');

-- ---------- as seller B's owner ----------
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-7000-8000-0000000000b1","role":"authenticated"}', true);
select is((select array_agg(id) from parties.seller), array['b0000000-0000-7000-8000-00000000000b']::uuid[],
          'seller B sees only their own seller row');
select is((select count(*)::int from parties.seller_bank_account), 1, 'seller B sees only their own bank account');
select is((select account_last4::text from parties.seller_bank_account), '2222', 'seller B can read account_last4');

-- ---------- as customer C ----------
select set_config('request.jwt.claims', '{"sub":"cccccccc-0000-7000-8000-0000000000c1","role":"authenticated"}', true);
select is((select count(*)::int from parties.customer_profile), 1, 'customer C sees only their own profile');
select is((select count(*)::int from parties.customer_address), 1, 'customer C sees their live address but not the soft-deleted one');
select is((select count(*)::int from parties.seller), 0, 'a customer sees no sellers');
select is((select count(*)::int from parties.seller_warehouse), 0, 'a customer sees no warehouses');

-- ---------- as customer D ----------
select set_config('request.jwt.claims', '{"sub":"dddddddd-0000-7000-8000-0000000000d1","role":"authenticated"}', true);
select is((select array_agg(name) from parties.customer_address), array['D home']::text[], 'customer D sees only their own address');

-- ---------- no signed-in user ----------
select set_config('request.jwt.claims', '{}', true);
select is((select count(*)::int from parties.seller), 0, 'no signed-in user sees any seller');
select is((select count(*)::int from parties.customer_address), 0, 'no signed-in user sees any address');
reset role;

-- ---------- anonymous visitors ----------
set local role anon;
select throws_ok($$select 1 from parties.seller$$, '42501', null, 'anon cannot read parties tables');
reset role;

-- r_parties needs USAGE on `extensions` for PostGIS types in its future RPCs (0006 line 17 may only warn).
select ok(has_schema_privilege('r_parties', 'extensions', 'USAGE'), 'r_parties has USAGE on schema extensions');
-- Only SELECT policies exist in parties: an extra permissive INSERT/UPDATE/DELETE policy must not slip in.
select is((select count(*)::int from pg_policies where schemaname = 'parties' and cmd <> 'SELECT'), 0,
          'parties has no write policies (writes go through RPCs)');

select * from finish();
rollback;
