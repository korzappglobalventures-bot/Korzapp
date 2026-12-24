-- pgTAP: ticket attachments (migration 0226, DBSCHEMA C-229): private bucket, storage policies, api.post_ticket_message with pictures,
-- api.ticket_attachments, api.ticket_attachment_readable, the orphan-sweep rule, export and erasure hooks. Ids use the '5a2290' hex prefix.
-- Callers are real roles. Everything is rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures: 01 customer A, 02 customer B, 03 seller owner of S1, 04 support agent (aal2), 05 plain user ----------
insert into auth.users (id, email)
select ('5a229000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-ta-' || n || '@korza.internal' from generate_series(1, 5) n;
insert into identity.user_profile (user_id, display_name)
select ('5a229000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'Ta User ' || n from generate_series(1, 5) n;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('5a229000-0000-7000-8000-000000000011', '00000000-0000-7000-8000-000000000001', 'Ta Seller', 'pgt-ta-s1', 'B', '29', 'approved', now(), '00000000-0000-7000-8000-0000000000ff');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select '5a229000-0000-7000-8000-000000000003'::uuid, r.id, '5a229000-0000-7000-8000-000000000011'::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role r where r.code = 'seller_owner';
insert into identity.user_role (user_id, role_id, granted_by)
select '5a229000-0000-7000-8000-000000000004'::uuid, r.id, '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'support_agent';

create function pg_temp.as_user(p_n int, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '5a229000-0000-7000-8000-0000000000' || lpad(p_n::text, 2, '0'),
                     'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.as_user(int, text) to public;
create temp table res (tag text, r jsonb);
grant all on res to public;

-- ---------- A. structure ----------
select is((select public from storage.buckets where id = 'ticket-attachments'), false, 'A. the bucket is private');
select is((select file_size_limit from storage.buckets where id = 'ticket-attachments'), 1048576::bigint, 'A. one picture is at most 1 MiB');
select is((select allowed_mime_types from storage.buckets where id = 'ticket-attachments'), array['image/webp'], 'A. only webp');
select is((select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname in ('ticket_attachments_insert', 'ticket_attachments_select')), 2, 'A. one insert and one select policy');
select ok('ticket-attachments' = any (platform.storage_sweep_buckets()), 'A. the sweep allowlist has the bucket');
select is(array_length(platform.storage_sweep_buckets(), 1), 7, 'A. seven buckets');
select lives_ok($$select count(*) from platform.storage_sweep_objects('ticket-attachments', 7)$$, 'A. the bucket has a sweep rule');
select is(support.attachment_max(), 3, 'A. up to three pictures (technical default)');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(rname, expected)
 cross join (values ('api.ticket_attachments(uuid)'), ('api.ticket_attachment_readable(text)')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where a.grantee = 0
            and ((p.pronamespace = 'api'::regnamespace and p.proname in ('ticket_attachments', 'ticket_attachment_readable', 'post_ticket_message'))
              or (p.pronamespace = 'support'::regnamespace and p.proname in ('attachment_max', 'attachment_name', 'attachment_uuid', 'ticket_attachments_export_json', 'strip_ticket_attachments')))),
          0, 'A. none is executable by PUBLIC');

-- ---------- B. a ticket by customer A (seller S1 attached by the fixture), files uploaded by A and B ----------
select pg_temp.as_user(1);
insert into res select 't1', api.submit_ticket('other', 'Photo help', 'I will send photos');
reset role;
update support.ticket set seller_id = '5a229000-0000-7000-8000-000000000011' where id = (select (r ->> 'id')::uuid from res where tag = 't1');
insert into storage.objects (bucket_id, name, created_at, updated_at)
select 'ticket-attachments', v, now() - interval '10 days', now() - interval '10 days' from unnest(array[
  'customers/5a229000-0000-7000-8000-000000000001/tickets/5a229000-0000-7000-8000-0000000000a1.webp',
  'customers/5a229000-0000-7000-8000-000000000001/tickets/5a229000-0000-7000-8000-0000000000a2.webp',
  'customers/5a229000-0000-7000-8000-000000000001/tickets/5a229000-0000-7000-8000-0000000000a3.webp',
  'customers/5a229000-0000-7000-8000-000000000001/tickets/5a229000-0000-7000-8000-0000000000a4.webp',
  'customers/5a229000-0000-7000-8000-000000000002/tickets/5a229000-0000-7000-8000-0000000000b1.webp']) v;

select pg_temp.as_user(1);
create function pg_temp.tid() returns text language sql as $$ select r ->> 'id' from res where tag = 't1' $$;
grant execute on function pg_temp.tid() to public;
select throws_ok(format('select api.post_ticket_message(%L, %L, %L)', pg_temp.tid(), 'x', '{5a229000-0000-7000-8000-0000000000a1,5a229000-0000-7000-8000-0000000000a2,5a229000-0000-7000-8000-0000000000a3,5a229000-0000-7000-8000-0000000000a4}'),
  'P0001', 'invalid_input', 'B. four pictures are refused');
select throws_ok(format('select api.post_ticket_message(%L, %L, %L)', pg_temp.tid(), 'x', '{5a229000-0000-7000-8000-0000000000a1,5a229000-0000-7000-8000-0000000000a1}'),
  'P0001', 'invalid_input', 'B. the same picture twice is refused');
select throws_ok(format('select api.post_ticket_message(%L, %L, %L)', pg_temp.tid(), 'x', '{5a229000-0000-7000-8000-0000000000ee}'),
  'P0001', 'invalid_input', 'B. a file that was never uploaded is refused');
select throws_ok(format('select api.post_ticket_message(%L, %L, %L)', pg_temp.tid(), 'x', '{5a229000-0000-7000-8000-0000000000b1}'),
  'P0001', 'invalid_input', 'B. someone else''s uploaded file is refused');
select throws_ok(format('select api.post_ticket_message(%L, %L, ARRAY[NULL]::uuid[])', pg_temp.tid(), 'x'), 'P0001', 'invalid_input', 'B. a null id is refused');
select throws_ok(format('select api.post_ticket_message(%L, %L, %L, true)', pg_temp.tid(), 'x', '{5a229000-0000-7000-8000-0000000000a1}'), 'P0001', null, 'B. an internal note with a picture is refused');

-- ---------- C. the happy path ----------
insert into res select 'm1', api.post_ticket_message(pg_temp.tid()::uuid, 'Here are two photos', array['5a229000-0000-7000-8000-0000000000a1', '5a229000-0000-7000-8000-0000000000a2']::uuid[]);
select ok((select r ? 'id' from res where tag = 'm1'), 'C. the reply with two pictures is accepted');
reset role;
select is((select attachment_media_ids from support.message where id = (select (r ->> 'id')::bigint from res where tag = 'm1')),
          array['5a229000-0000-7000-8000-0000000000a1', '5a229000-0000-7000-8000-0000000000a2']::uuid[], 'C. the message keeps the file ids in order');
select pg_temp.as_user(1);
select throws_ok(format('select api.post_ticket_message(%L, %L, %L)', pg_temp.tid(), 'again', '{5a229000-0000-7000-8000-0000000000a1}'),
  'P0001', 'invalid_input', 'C. a picture already used by a message cannot be used again');
create temp table list1 as select api.ticket_attachments(pg_temp.tid()::uuid) j;
grant select on list1 to public;
select is((select jsonb_array_length(j) from list1), 2, 'C. the requester sees both pictures');
select is((select array_agg(k order by k) from jsonb_object_keys((select j -> 0 from list1)) k), array['media_id', 'message_id', 'path'], 'C. each entry has exactly message_id, media_id and path');
select is((select j -> 0 ->> 'path' from list1), 'customers/5a229000-0000-7000-8000-000000000001/tickets/5a229000-0000-7000-8000-0000000000a1.webp', 'C. the path is the object name in the bucket');
reset role;

-- ---------- D. who may read ----------
select pg_temp.as_user(3);
select is(jsonb_array_length(api.ticket_attachments(pg_temp.tid()::uuid)), 2, 'D. the shop teammate in scope sees the pictures');
select is(api.ticket_attachment_readable('customers/5a229000-0000-7000-8000-000000000001/tickets/5a229000-0000-7000-8000-0000000000a1.webp'), true, 'D. and may read the file');
select throws_ok(format('select api.post_ticket_message(%L, %L, %L)', pg_temp.tid(), 'seller reply', '{5a229000-0000-7000-8000-0000000000a3}'), 'P0001', 'invalid_input', 'D. a seller cannot attach pictures');
reset role;
select pg_temp.as_user(4, 'aal2');
select is(jsonb_array_length(api.ticket_attachments(pg_temp.tid()::uuid)), 2, 'D. staff with tickets.manage see the pictures');
select is(api.ticket_attachment_readable('customers/5a229000-0000-7000-8000-000000000001/tickets/5a229000-0000-7000-8000-0000000000a2.webp'), true, 'D. and may read the file');
select throws_ok(format('select api.post_ticket_message(%L, %L, %L)', pg_temp.tid(), 'staff reply', '{5a229000-0000-7000-8000-0000000000a3}'), 'P0001', 'invalid_input', 'D. staff cannot attach pictures');
reset role;
select pg_temp.as_user(2);
select throws_ok(format('select api.ticket_attachments(%L)', pg_temp.tid()), 'P0001', 'not_found', 'D. another customer: not_found');
select is(api.ticket_attachment_readable('customers/5a229000-0000-7000-8000-000000000001/tickets/5a229000-0000-7000-8000-0000000000a1.webp'), false, 'D. another customer may not read the file');
select is((select count(*)::int from storage.objects where bucket_id = 'ticket-attachments' and name like 'customers/5a229000-0000-7000-8000-000000000001/%'), 0, 'D. storage shows another customer none of those files');
select is((select count(*)::int from storage.objects where bucket_id = 'ticket-attachments' and name like 'customers/5a229000-0000-7000-8000-000000000002/%'), 1, 'D. but shows them their own');
reset role;
select pg_temp.as_user(5);
select is(api.ticket_attachment_readable('customers/5a229000-0000-7000-8000-000000000001/tickets/5a229000-0000-7000-8000-0000000000a1.webp'), false, 'D. a plain user may not read the file');
select throws_ok(format('select api.ticket_attachments(%L)', pg_temp.tid()), 'P0001', 'not_found', 'D. a plain user: not_found');
reset role;
select pg_temp.as_user(3);
select is(api.ticket_attachment_readable('customers/5a229000-0000-7000-8000-000000000001/tickets/5a229000-0000-7000-8000-0000000000a3.webp'), false, 'D. an uploaded but unused file is readable by nobody else');
select is(api.ticket_attachment_readable('not a path'), false, 'D. a malformed name is not readable');
reset role;
select pg_temp.as_user(1);
select is(api.ticket_attachment_readable('customers/5a229000-0000-7000-8000-000000000001/tickets/5a229000-0000-7000-8000-0000000000a3.webp'), false, 'D. the helper does not widen the owner rule (the policy handles the owner)');
select is((select count(*)::int from storage.objects where bucket_id = 'ticket-attachments' and name like 'customers/5a229000-0000-7000-8000-000000000001/%'), 4, 'D. the owner sees all four of their own files in storage');
select lives_ok($$insert into storage.objects (bucket_id, name, owner) values ('ticket-attachments', 'customers/5a229000-0000-7000-8000-000000000001/tickets/5a229000-0000-7000-8000-0000000000c1.webp', '5a229000-0000-7000-8000-000000000001')$$, 'D. the owner may upload to their own folder');
select throws_ok($$insert into storage.objects (bucket_id, name, owner) values ('ticket-attachments', 'customers/5a229000-0000-7000-8000-000000000002/tickets/5a229000-0000-7000-8000-0000000000c2.webp', '5a229000-0000-7000-8000-000000000001')$$, '42501', null, 'D. but not to someone else''s folder');
select throws_ok($$insert into storage.objects (bucket_id, name, owner) values ('ticket-attachments', 'elsewhere/x.webp', '5a229000-0000-7000-8000-000000000001')$$, '42501', null, 'D. nor to a name of another shape');
reset role;

-- ---------- E. the orphan sweep rule ----------
create function pg_temp.st(p_suffix text) returns text language sql as $$
  select case when not o.referenced then 'orphan' else 'ref' end || '/' || case when o.old_enough then 'old' else 'young' end
    from platform.storage_sweep_objects('ticket-attachments', 7) o where o.name like '%' || p_suffix $$;
select is(pg_temp.st('0000000000a1.webp'), 'ref/old', 'E. a file listed on a message is referenced');
select is(pg_temp.st('0000000000a3.webp'), 'orphan/old', 'E. an old unlisted file is a candidate');
select is(pg_temp.st('0000000000c1.webp'), 'orphan/young', 'E. a young unlisted file is not old enough');

-- ---------- F. export and erasure ----------
select is((select array_agg(k order by k) from jsonb_object_keys(support.ticket_attachments_export_json('5a229000-0000-7000-8000-000000000001') -> 0) k), array['file_id', 'message_id', 'sent_at'], 'F. the export row key set is pinned');
select is(jsonb_array_length(support.ticket_attachments_export_json('5a229000-0000-7000-8000-000000000001')), 2, 'F. the export lists both pictures');
select is(support.ticket_attachments_export_json('5a229000-0000-7000-8000-000000000002'), '[]'::jsonb, 'F. another person exports nothing');
select is(pg_get_functiondef('compliance.build_export(uuid)'::regprocedure) like '%ticket_attachments%', true, 'F. build_export has the new key');
select is(pg_get_functiondef('compliance.build_export(uuid)'::regprocedure) like '%review_helpful_votes%', true, 'F. build_export still has the 0225 key');
select is(pg_get_functiondef('compliance.build_export(uuid)'::regprocedure) like '%customer_inbox%', true, 'F. build_export still has the 0220 key');
select is(pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) like '%strip_ticket_attachments%', true, 'F. erase_user calls the strip');
select is(pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) like '%strip_helpful_votes%', true, 'F. erase_user still calls the 0225 strip');
select support.strip_ticket_attachments('5a229000-0000-7000-8000-000000000001');
select is((select count(*)::int from support.message where attachment_media_ids <> '{}'), 0, 'F. the strip empties the lists');
select is((select count(*)::int from support.message where ticket_id = (select (r ->> 'id')::uuid from res where tag = 't1')), 2, 'F. the messages and their words stay');
select is(pg_temp.st('0000000000a1.webp'), 'orphan/old', 'F. after erasure the file is an orphan for the sweep');

select * from finish();
rollback;
