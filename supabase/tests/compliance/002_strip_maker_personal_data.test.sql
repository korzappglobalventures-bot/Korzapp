-- pgTAP: compliance.strip_maker_personal_data (migration 0108, DBSCHEMA C-111), called directly, plus the erase_user wiring. All rolled back.
-- Ids: b5400000-0000-7000-8000-0000000000XX. Owner O1 owns S1, owner O2 owns S2.
begin;
set local search_path to extensions, public;
select no_plan();

insert into auth.users (id, email) values
  ('b5400000-0000-7000-8000-000000000001', 'pgt-strip-01@korza.internal'), ('b5400000-0000-7000-8000-000000000002', 'pgt-strip-02@korza.internal');
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by) values
  ('b5400000-0000-7000-8000-0000000000a1', 'b5400000-0000-7000-8000-000000000001', 'Strip Shop One', 'strip-one', 'B', '08', 'approved', now(), 'b5400000-0000-7000-8000-0000000000ff'),
  ('b5400000-0000-7000-8000-0000000000a2', 'b5400000-0000-7000-8000-000000000002', 'Strip Shop Two', 'strip-two', 'B', '08', 'approved', now(), 'b5400000-0000-7000-8000-0000000000ff');
-- S1: a passed request (note, reason, geo, video, a file) and a pending one with only a note; S2: one request with geo, video and a note
insert into parties.seller_maker_verification (id, seller_id, method, status, evidence, requested_by, requested_at, note, reason, verified_at, badge_valid_to) values
  ('b5400000-0000-7000-8000-0000000000e1', 'b5400000-0000-7000-8000-0000000000a1', 'field_visit', 'passed',
   '{"geo":{"lat":19.0,"lng":72.8,"accuracy_m":20},"video_url":"https://example.invalid/v","files":["sellers/x/maker/a.webp"]}', 'b5400000-0000-7000-8000-000000000001', now(), 'my note', 'seen the workshop', now(), current_date + 100),
  ('b5400000-0000-7000-8000-0000000000e2', 'b5400000-0000-7000-8000-0000000000a1', 'video_call', 'revoked', '{}', 'b5400000-0000-7000-8000-000000000001', now() - interval '1 day', 'only a note', null, null, null),
  ('b5400000-0000-7000-8000-0000000000e3', 'b5400000-0000-7000-8000-0000000000a2', 'sample_review', 'failed',
   '{"geo":{"lat":26.9,"lng":75.8,"accuracy_m":30},"video_url":"https://example.invalid/w","files":[]}', 'b5400000-0000-7000-8000-000000000002', now(), 'other note', 'not enough photos', null, null);

-- A. structure and privileges
select has_function('compliance', 'strip_maker_personal_data', array['uuid'], 'compliance.strip_maker_personal_data(uuid) exists');
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'strip_maker_personal_data is SECURITY DEFINER, empty search_path')
  from pg_proc p where p.oid = 'compliance.strip_maker_personal_data(uuid)'::regprocedure;
select ok(not has_function_privilege('authenticated', 'compliance.strip_maker_personal_data(uuid)', 'execute')
      and not has_function_privilege('anon', 'compliance.strip_maker_personal_data(uuid)', 'execute'), 'a client cannot call it');

-- B. behaviour, called directly
select is(compliance.strip_maker_personal_data('b5400000-0000-7000-8000-000000000001'), 2, 'it changed the two requests of the owner that held something to strip');
select ok(not (evidence ? 'geo') and not (evidence ? 'video_url') and note is null, 'passed request: location, link and note are gone')
  from parties.seller_maker_verification where id = 'b5400000-0000-7000-8000-0000000000e1';
select ok(note is null, 'request with only a note: note is gone') from parties.seller_maker_verification where id = 'b5400000-0000-7000-8000-0000000000e2';
select is((select evidence -> 'files' from parties.seller_maker_verification where id = 'b5400000-0000-7000-8000-0000000000e1'), '["sellers/x/maker/a.webp"]'::jsonb, 'the photo list stays');
select ok(method = 'field_visit' and status = 'passed' and reason = 'seen the workshop' and verified_at is not null and badge_valid_to is not null and requested_by is not null,
          'method, status, reason and dates stay as the record')
  from parties.seller_maker_verification where id = 'b5400000-0000-7000-8000-0000000000e1';
select ok(evidence ? 'geo' and evidence ? 'video_url' and note = 'other note', 'another owner''s request is untouched')
  from parties.seller_maker_verification where id = 'b5400000-0000-7000-8000-0000000000e3';
select is(compliance.strip_maker_personal_data('b5400000-0000-7000-8000-000000000001'), 0, 'a second call changes nothing');
select is(compliance.strip_maker_personal_data('b5400000-0000-7000-8000-0000000000ee'), 0, 'a user with no seller changes nothing');

-- C. erase_user calls it and keeps every other step
select ok(pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) ~ 'strip_maker_personal_data'
      and pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) ~ 'review_report'
      and pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) ~ 'order_dropoff_point'
      and pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) ~ 'recently_viewed_item', 'erase_user calls the strip function and keeps the earlier steps');
select ok(pg_get_functiondef('compliance.build_export(uuid)'::regprocedure) ~ 'maker_verifications'
      and pg_get_functiondef('compliance.build_export(uuid)'::regprocedure) ~ 'review_reports', 'build_export still has the maker and review report sections');

select * from finish();
rollback;
