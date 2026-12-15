-- pgTAP: staff access history in erasure and export (migration 0115, DBSCHEMA C-119).
--   * compliance.strip_staff_access_personal_data, called directly
--   * compliance.erase_user: refuses an invited, active or suspended membership (rule from 0064, pinned here), succeeds for removed or lapsed history,
--     and strips the free text of the staff access rows that name the person
--   * compliance.build_export: the new 'staff_access' key (no free text, no other person's id)
-- Ids: e1140000-0000-7000-8000-0000000000XX. Phones are fake. All rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- 01 T   removed membership, named in request Q1 as target (reason and decision both set)
-- 02 R   requester of request Q2 (no membership)      03 X  target of Q2 (plain user)     04 REQ  requester of Q1     05 DEC  decider of Q1 and Q2
-- 06 ACT active member   07 INV invited member   08 SUS suspended member   09 EXP  only a lapsed (removed) invited membership and an expired request
insert into auth.users (id, email)
select ('e1140000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-erase-' || n || '@korza.internal' from generate_series(1, 9) n;
insert into identity.user_profile (user_id, display_name, phone_e164, email, status)
select ('e1140000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'Erase Test ' || n, '+9199999666' || lpad(n::text, 2, '0'),
       'pgt-erase-' || n || '@korza.internal', 'active'
  from generate_series(1, 9) n;

insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by, status_reason, status_changed_by, status_changed_at, invite_expires_at)
select ('e1140000-0000-7000-8000-0000000000b' || x.k)::uuid, ('e1140000-0000-7000-8000-0000000000' || lpad(x.n::text, 2, '0'))::uuid, 'platform', r.id, x.st,
       'e1140000-0000-7000-8000-000000000004'::uuid, x.why, 'e1140000-0000-7000-8000-000000000004'::uuid, now(),
       case when x.st = 'invited' then now() + interval '2 days' end
  from (values (1, 1, 'removed', 'left the team, call back on 9999966601'), (6, 6, 'active', null::text), (7, 7, 'invited', null::text),
               (8, 8, 'suspended', 'on leave'), (9, 9, 'removed', 'invitation lapsed')) x(k, n, st, why)
  join identity.role r on r.code = 'ops_admin';

insert into identity.staff_access_request (id, kind, target_user_id, role_id, membership_id, status, reason, requested_by, requested_at, expires_at,
                                           decided_by, decided_at, decision_reason)
select 'e1140000-0000-7000-8000-0000000000c1', 'remove', 'e1140000-0000-7000-8000-000000000001', r.id, 'e1140000-0000-7000-8000-0000000000b1', 'approved',
       'T asked to leave, ring 9999966601', 'e1140000-0000-7000-8000-000000000004', now() - interval '2 days', now() + interval '5 days',
       'e1140000-0000-7000-8000-000000000005', now() - interval '1 day', 'agreed with T'
  from identity.role r where r.code = 'ops_admin';
insert into identity.staff_access_request (id, kind, target_user_id, role_id, status, reason, requested_by, requested_at, expires_at,
                                           decided_by, decided_at, decision_reason)
select 'e1140000-0000-7000-8000-0000000000c2', 'grant', 'e1140000-0000-7000-8000-000000000003', r.id, 'approved',
       'R vouches for X', 'e1140000-0000-7000-8000-000000000002', now() - interval '2 days', now() + interval '5 days',
       'e1140000-0000-7000-8000-000000000005', now() - interval '1 day', 'DEC saw X in person'
  from identity.role r where r.code = 'ops_admin';
insert into identity.staff_access_request (id, kind, target_user_id, role_id, status, reason, requested_by, requested_at, expires_at)
select 'e1140000-0000-7000-8000-0000000000c3', 'grant', 'e1140000-0000-7000-8000-000000000009', r.id, 'expired',
       'E was meant to start', 'e1140000-0000-7000-8000-000000000004', now() - interval '20 days', now() - interval '13 days'
  from identity.role r where r.code = 'ops_admin';
-- the active member also has a legacy platform grant, to see it in the export
insert into identity.user_role (user_id, role_id, granted_by)
select 'e1140000-0000-7000-8000-000000000006', r.id, 'e1140000-0000-7000-8000-000000000004' from identity.role r where r.code = 'catalog_moderator';

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_function('compliance', 'strip_staff_access_personal_data', array['uuid'], 'compliance.strip_staff_access_personal_data(uuid) exists');
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'it is SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.oid = 'compliance.strip_staff_access_personal_data(uuid)'::regprocedure;
select ok(not has_function_privilege('authenticated', 'compliance.strip_staff_access_personal_data(uuid)', 'execute')
      and not has_function_privilege('anon', 'compliance.strip_staff_access_personal_data(uuid)', 'execute'), 'a client cannot call it');
select ok(pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) ~ 'strip_staff_access_personal_data'
      and pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) ~ 'strip_maker_personal_data'
      and pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) ~ 'review_report'
      and pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) ~ 'order_dropoff_point', 'erase_user calls the new step and keeps the earlier ones');
select ok(pg_get_functiondef('compliance.build_export(uuid)'::regprocedure) ~ 'staff_access'
      and pg_get_functiondef('compliance.build_export(uuid)'::regprocedure) ~ 'shipments'
      and pg_get_functiondef('compliance.build_export(uuid)'::regprocedure) ~ 'review_reports'
      and pg_get_functiondef('compliance.build_export(uuid)'::regprocedure) ~ 'maker_verifications', 'build_export has the new key and keeps the 0113 and 0106 keys');
select ok(has_function_privilege('r_worker', 'compliance.build_export(uuid)', 'execute') and not has_function_privilege('authenticated', 'compliance.build_export(uuid)', 'execute')
      and not has_function_privilege('authenticated', 'compliance.erase_user(uuid)', 'execute'), 'grants of build_export and erase_user are unchanged');

-- ============================================================================
-- B. The strip function, called directly
-- ============================================================================
select is(compliance.strip_staff_access_personal_data('e1140000-0000-7000-8000-000000000001'), 3,
          'T: reason and decision_reason of the request about T, and the status_reason of T''s membership');
select ok(reason is null and decision_reason is null, 'the request about T has no free text left') from identity.staff_access_request where id = 'e1140000-0000-7000-8000-0000000000c1';
select ok(kind = 'remove' and status = 'approved' and version = 1 and requested_by = 'e1140000-0000-7000-8000-000000000004'
          and decided_by = 'e1140000-0000-7000-8000-000000000005' and requested_at is not null and decided_at is not null and expires_at is not null
          and membership_id = 'e1140000-0000-7000-8000-0000000000b1', 'its id, kind, status, people ids and times stay')
  from identity.staff_access_request where id = 'e1140000-0000-7000-8000-0000000000c1';
select ok(status_reason is null and status = 'removed' and status_changed_at is not null, 'T''s membership keeps status and time, loses the text')
  from identity.staff_membership where id = 'e1140000-0000-7000-8000-0000000000b1';
select is((select reason || '|' || decision_reason from identity.staff_access_request where id = 'e1140000-0000-7000-8000-0000000000c2'), 'R vouches for X|DEC saw X in person',
          'a request about somebody else is untouched');
select is(compliance.strip_staff_access_personal_data('e1140000-0000-7000-8000-000000000001'), 0, 'a second call changes nothing');
select is(compliance.strip_staff_access_personal_data('e1140000-0000-7000-8000-0000000000ee'), 0, 'a user with no staff history changes nothing');
-- as requester only the reason goes; as decider only the decision_reason goes
select is(compliance.strip_staff_access_personal_data('e1140000-0000-7000-8000-000000000002'), 1, 'R (requester): only the reason of Q2');
select is((select coalesce(reason, '(null)') || '|' || decision_reason from identity.staff_access_request where id = 'e1140000-0000-7000-8000-0000000000c2'), '(null)|DEC saw X in person',
          'the decision text written by DEC stays when R is erased');
select is(compliance.strip_staff_access_personal_data('e1140000-0000-7000-8000-000000000005'), 1, 'DEC (decider): only the decision_reason of Q2 (Q1 was already stripped)');
select ok(decision_reason is null, 'the decision text of Q2 is gone') from identity.staff_access_request where id = 'e1140000-0000-7000-8000-0000000000c2';
select is((select status_reason from identity.staff_membership where id = 'e1140000-0000-7000-8000-0000000000b8'), 'on leave', 'a membership of somebody else with its own reason is untouched');

-- ============================================================================
-- C. erase_user refuses invited, active and suspended members (the 0064 blocker, pinned)
-- ============================================================================
select ok('staff_or_seller_account' = any (compliance.erasure_blockers('e1140000-0000-7000-8000-000000000006')), 'an ACTIVE member is blocked');
select ok('staff_or_seller_account' = any (compliance.erasure_blockers('e1140000-0000-7000-8000-000000000007')), 'an INVITED member is blocked');
select ok('staff_or_seller_account' = any (compliance.erasure_blockers('e1140000-0000-7000-8000-000000000008')), 'a SUSPENDED member is blocked');
select is(cardinality(compliance.erasure_blockers('e1140000-0000-7000-8000-000000000001')), 0, 'a person with only a removed membership has no blocker');
select is(cardinality(compliance.erasure_blockers('e1140000-0000-7000-8000-000000000009')), 0, 'and neither has a person with only a lapsed invitation');
select is((select kind from identity.user_profile where user_id = 'e1140000-0000-7000-8000-000000000006'), 'customer',
          'the active member''s profile kind is still customer (activation does not set it): the membership alone is what blocks');
insert into compliance.erasure_request (id, user_id, due_at) values
  ('e1140000-0000-7000-8000-0000000000d6', 'e1140000-0000-7000-8000-000000000006', now() - interval '1 minute'),
  ('e1140000-0000-7000-8000-0000000000d7', 'e1140000-0000-7000-8000-000000000007', now() - interval '1 minute'),
  ('e1140000-0000-7000-8000-0000000000d8', 'e1140000-0000-7000-8000-000000000008', now() - interval '1 minute');
select is(compliance.erase_user('e1140000-0000-7000-8000-0000000000d6'), false, 'erase_user does nothing for the active member');
select is(compliance.erase_user('e1140000-0000-7000-8000-0000000000d7'), false, 'nor for the invited one');
select is(compliance.erase_user('e1140000-0000-7000-8000-0000000000d8'), false, 'nor for the suspended one');
select is((select count(*)::int from compliance.erasure_request where id in ('e1140000-0000-7000-8000-0000000000d6', 'e1140000-0000-7000-8000-0000000000d7',
          'e1140000-0000-7000-8000-0000000000d8') and status = 'pending' and last_block_reasons = array['staff_or_seller_account']), 3, 'all three stay pending with the reason');
select is((select count(*)::int from identity.user_profile where user_id in ('e1140000-0000-7000-8000-000000000006', 'e1140000-0000-7000-8000-000000000007',
          'e1140000-0000-7000-8000-000000000008') and status = 'active' and phone_e164 is not null), 3, 'their profiles are untouched');
select is((select count(*)::int from identity.staff_membership where id in ('e1140000-0000-7000-8000-0000000000b6', 'e1140000-0000-7000-8000-0000000000b7',
          'e1140000-0000-7000-8000-0000000000b8') and status in ('active', 'invited', 'suspended')), 3, 'and so are their memberships');

-- ============================================================================
-- D. erase_user succeeds for removed or lapsed history and strips the text
-- ============================================================================
-- put the free text back (section B stripped it) so the end-to-end run is what clears it
update identity.staff_access_request set reason = 'T asked to leave, ring 9999966601', decision_reason = 'agreed with T' where id = 'e1140000-0000-7000-8000-0000000000c1';
update identity.staff_access_request set reason = 'R vouches for X', decision_reason = 'DEC saw X in person' where id = 'e1140000-0000-7000-8000-0000000000c2';
update identity.staff_membership set status_reason = 'left the team, call back on 9999966601' where id = 'e1140000-0000-7000-8000-0000000000b1';
insert into compliance.erasure_request (id, user_id, due_at) values
  ('e1140000-0000-7000-8000-0000000000d1', 'e1140000-0000-7000-8000-000000000001', now() - interval '1 minute'),
  ('e1140000-0000-7000-8000-0000000000d9', 'e1140000-0000-7000-8000-000000000009', now() - interval '1 minute');
select is(compliance.erase_user('e1140000-0000-7000-8000-0000000000d1'), true, 'a person with only a removed membership IS erased');
select is(compliance.erase_user('e1140000-0000-7000-8000-0000000000d9'), true, 'a person with only a lapsed invitation and an expired request IS erased');
select is((select status from compliance.erasure_request where id = 'e1140000-0000-7000-8000-0000000000d1'), 'completed', 'the erasure is completed');
select ok(status = 'erased' and phone_e164 is null and display_name is null and email is null, 'T''s profile is the erased tombstone')
  from identity.user_profile where user_id = 'e1140000-0000-7000-8000-000000000001';
select ok(reason is null and decision_reason is null and status = 'approved' and kind = 'remove', 'the request about T lost its text and kept id, kind and status')
  from identity.staff_access_request where id = 'e1140000-0000-7000-8000-0000000000c1';
select ok(status_reason is null and status = 'removed', 'T''s membership lost its text and kept its status')
  from identity.staff_membership where id = 'e1140000-0000-7000-8000-0000000000b1';
select ok(reason is null and status = 'expired', 'the expired request about E lost its text and kept its status')
  from identity.staff_access_request where id = 'e1140000-0000-7000-8000-0000000000c3';
select is((select status_reason from identity.staff_membership where id = 'e1140000-0000-7000-8000-0000000000b9'), null, 'E''s lapsed membership lost its text');
select is((select reason from identity.staff_access_request where id = 'e1140000-0000-7000-8000-0000000000c2'), 'R vouches for X', 'a request about somebody else is untouched by T''s erasure');
select is((select count(*)::int from identity.staff_access_request where id in ('e1140000-0000-7000-8000-0000000000c1', 'e1140000-0000-7000-8000-0000000000c2',
          'e1140000-0000-7000-8000-0000000000c3')), 3, 'no staff access row was deleted');

-- ============================================================================
-- E. The export
-- ============================================================================
insert into compliance.data_export_request (id, user_id, status) values
  ('e1140000-0000-7000-8000-0000000000f6', 'e1140000-0000-7000-8000-000000000006', 'building'),
  ('e1140000-0000-7000-8000-0000000000f3', 'e1140000-0000-7000-8000-000000000003', 'building'),
  ('e1140000-0000-7000-8000-0000000000f5', 'e1140000-0000-7000-8000-000000000005', 'building');
create temp table built (tag text, j jsonb);
insert into built select 'act', compliance.build_export('e1140000-0000-7000-8000-0000000000f6');
insert into built select 'x',   compliance.build_export('e1140000-0000-7000-8000-0000000000f3');
insert into built select 'dec', compliance.build_export('e1140000-0000-7000-8000-0000000000f5');
select is((select array_agg(k order by k) from jsonb_object_keys((select j -> 'staff_access' from built where tag = 'act')) k), array['legacy_roles', 'memberships', 'requests'],
          'staff_access has exactly three lists');
select is((select j -> 'staff_access' -> 'memberships' -> 0 ->> 'role' from built where tag = 'act'), 'ops_admin', 'the active member sees their membership role');
select is((select j -> 'staff_access' -> 'memberships' -> 0 ->> 'status' from built where tag = 'act'), 'active', 'and its status');
select is((select array_agg(k order by k) from jsonb_object_keys((select j -> 'staff_access' -> 'memberships' -> 0 from built where tag = 'act')) k),
          array['granted_at', 'role', 'scope', 'status', 'status_changed_at'], 'a membership carries exactly these keys');
select is((select j -> 'staff_access' -> 'legacy_roles' -> 0 ->> 'role' from built where tag = 'act'), 'catalog_moderator', 'a legacy platform grant is listed');
select is((select jsonb_array_length(j -> 'staff_access' -> 'requests') from built where tag = 'x'), 1, 'the target of a request sees it');
select is((select j -> 'staff_access' -> 'requests' -> 0 ->> 'about_me' from built where tag = 'x'), 'true', 'flagged as about them');
select is((select array_agg(k order by k) from jsonb_object_keys((select j -> 'staff_access' -> 'requests' -> 0 from built where tag = 'x')) k),
          array['about_me', 'decided_at', 'kind', 'requested_at', 'role', 'status'], 'a request carries exactly these keys (no reason, no people)');
select is((select j -> 'staff_access' -> 'requests' -> 0 ->> 'kind' from built where tag = 'x'), 'grant', 'kind is the request kind');
select is((select jsonb_array_length(j -> 'staff_access' -> 'requests') from built where tag = 'dec'), 2, 'a decider sees the requests they decided');
select is((select j -> 'staff_access' -> 'requests' -> 0 ->> 'about_me' from built where tag = 'dec'), 'false', 'flagged as not about them');
select is((select count(*)::int from built where tag in ('act', 'x', 'dec') and j::text ~ '(R vouches|DEC saw|agreed with T|asked to leave|call back|e1140000-0000-7000-8000-00000000000[1-9])'), 0,
          'no free text and no other person''s id appears in any of the three exports');
select is((select j -> 'staff_access' from built where tag = 'x' limit 1) -> 'memberships', '[]'::jsonb, 'a person with no membership gets an empty list');
select ok((select j ? 'consents' and j ? 'orders' and j ? 'maker_verifications' and j ? 'review_reports' from built where tag = 'act'), 'the earlier keys are still there');

select * from finish();
rollback;
