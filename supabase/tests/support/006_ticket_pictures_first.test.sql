-- pgTAP: ticket pictures on the FIRST message (migration 0270, DBSCHEMA C-270). Ids use the '5a2700' hex prefix. Everything is rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- fixtures: 01 customer A, 02 customer B, 03 owner of seller S1, 04 support agent (aal2), 05 owner of seller S2
insert into auth.users (id, email)
select ('5a270000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-tp-' || n || '@korza.internal' from generate_series(1, 5) n;
insert into identity.user_profile (user_id, display_name)
select ('5a270000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'Tp User ' || n from generate_series(1, 5) n;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('5a270000-0000-7000-8000-000000000011', '00000000-0000-7000-8000-000000000001', 'Tp Seller 1', 'pgt-tp-s1', 'B', '29', 'approved', now(), '00000000-0000-7000-8000-0000000000ff'),
       ('5a270000-0000-7000-8000-000000000012', '00000000-0000-7000-8000-000000000001', 'Tp Seller 2', 'pgt-tp-s2', 'B', '29', 'approved', now(), '00000000-0000-7000-8000-0000000000ff');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select v.u::uuid, r.id, v.s::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role r, (values ('5a270000-0000-7000-8000-000000000003', '5a270000-0000-7000-8000-000000000011'),
                                ('5a270000-0000-7000-8000-000000000005', '5a270000-0000-7000-8000-000000000012')) v(u, s)
 where r.code = 'seller_owner';
insert into identity.user_role (user_id, role_id, granted_by)
select '5a270000-0000-7000-8000-000000000004'::uuid, r.id, '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'support_agent';

create function pg_temp.as_user(p_n int, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '5a270000-0000-7000-8000-0000000000' || lpad(p_n::text, 2, '0'),
                     'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.as_user(int, text) to public;
create temp table res (tag text, r jsonb);
grant all on res to public;

-- files: A uploaded a1..a4, B uploaded b1, A also a5 (used later by the seller-ticket test)
insert into storage.objects (bucket_id, name)
select 'ticket-attachments', v from unnest(array[
  'customers/5a270000-0000-7000-8000-000000000001/tickets/5a270000-0000-7000-8000-0000000000a1.webp',
  'customers/5a270000-0000-7000-8000-000000000001/tickets/5a270000-0000-7000-8000-0000000000a2.webp',
  'customers/5a270000-0000-7000-8000-000000000001/tickets/5a270000-0000-7000-8000-0000000000a3.webp',
  'customers/5a270000-0000-7000-8000-000000000001/tickets/5a270000-0000-7000-8000-0000000000a4.webp',
  'customers/5a270000-0000-7000-8000-000000000001/tickets/5a270000-0000-7000-8000-0000000000a5.webp',
  'customers/5a270000-0000-7000-8000-000000000002/tickets/5a270000-0000-7000-8000-0000000000b1.webp']) v;

-- A. structure
select is((select count(*)::int from pg_proc where pronamespace = 'api'::regnamespace and proname = 'submit_ticket'), 1, 'A. one submit_ticket (the old signature is gone)');
select is(has_function_privilege('anon', 'api.submit_ticket(text,text,text,uuid,uuid,text,uuid[])', 'EXECUTE'), false, 'A. anon cannot execute');
select is(has_function_privilege('authenticated', 'api.submit_ticket(text,text,text,uuid,uuid,text,uuid[])', 'EXECUTE'), true, 'A. authenticated can');

-- B. refusals
select pg_temp.as_user(1);
select throws_ok($$select api.submit_ticket('other', 's', 'b', null, null, null, '{5a270000-0000-7000-8000-0000000000a1,5a270000-0000-7000-8000-0000000000a2,5a270000-0000-7000-8000-0000000000a3,5a270000-0000-7000-8000-0000000000a4}')$$,
  'P0001', 'invalid_input', 'B. four pictures are refused (the cap is 3)');
select throws_ok($$select api.submit_ticket('other', 's', 'b', null, null, null, '{5a270000-0000-7000-8000-0000000000a1,5a270000-0000-7000-8000-0000000000a1}')$$,
  'P0001', 'invalid_input', 'B. the same picture twice is refused');
select throws_ok($$select api.submit_ticket('other', 's', 'b', null, null, null, '{5a270000-0000-7000-8000-0000000000ee}')$$,
  'P0001', 'invalid_input', 'B. a file never uploaded is refused');
select throws_ok($$select api.submit_ticket('other', 's', 'b', null, null, null, '{5a270000-0000-7000-8000-0000000000b1}')$$,
  'P0001', 'invalid_input', 'B. someone else''s file is refused');
select throws_ok($$select api.submit_ticket('other', 's', 'b', null, null, null, array[null]::uuid[])$$, 'P0001', 'invalid_input', 'B. a null id is refused');
reset role;
select is((select count(*)::int from support.ticket where requester_id = '5a270000-0000-7000-8000-000000000001'), 0, 'B. a refused call left no ticket behind');

-- C. the happy path, with an idempotency key
select pg_temp.as_user(1);
insert into res select 't1', api.submit_ticket('other', 'With photos', 'See the attached', null, null, 'tp-key-1',
  array['5a270000-0000-7000-8000-0000000000a1', '5a270000-0000-7000-8000-0000000000a2']::uuid[]);
select ok((select r ? 'id' from res where tag = 't1'), 'C. a ticket with two pictures on the first message is accepted');
reset role;
select is((select attachment_media_ids from support.message where ticket_id = (select (r ->> 'id')::uuid from res where tag = 't1') order by id limit 1),
  array['5a270000-0000-7000-8000-0000000000a1', '5a270000-0000-7000-8000-0000000000a2']::uuid[], 'C. the first message keeps both file ids in order');
select pg_temp.as_user(1);
insert into res select 't1b', api.submit_ticket('other', 'With photos', 'See the attached', null, null, 'tp-key-1',
  array['5a270000-0000-7000-8000-0000000000a1', '5a270000-0000-7000-8000-0000000000a2']::uuid[]);
select is((select r ->> 'id' from res where tag = 't1b'), (select r ->> 'id' from res where tag = 't1'), 'C. the same call again returns the same ticket');
select throws_ok($$select api.submit_ticket('other', 'With photos', 'See the attached', null, null, 'tp-key-1')$$, 'P0001', 'idempotency_conflict', 'C. the same key without the pictures is a conflict');
select throws_ok($$select api.submit_ticket('other', 'Again', 'x', null, null, null, '{5a270000-0000-7000-8000-0000000000a1}')$$, 'P0001', 'invalid_input', 'C. a picture already used by a message cannot be used again');
insert into res select 't0', api.submit_ticket('other', 'No photos', 'Six-argument call', null, null, null);
select ok((select r ? 'id' from res where tag = 't0'), 'C. the call without pictures still works');
reset role;

-- D. who sees them (the ticket is attached to seller S1 by the fixture)
update support.ticket set seller_id = '5a270000-0000-7000-8000-000000000011' where id = (select (r ->> 'id')::uuid from res where tag = 't1');
create function pg_temp.tid() returns text language sql as $$ select r ->> 'id' from res where tag = 't1' $$;
grant execute on function pg_temp.tid() to public;
select pg_temp.as_user(1);
select is(jsonb_array_length(api.ticket_attachments(pg_temp.tid()::uuid)), 2, 'D. the customer sees both pictures');
reset role;
select pg_temp.as_user(3);
select is(jsonb_array_length(api.ticket_attachments(pg_temp.tid()::uuid)), 2, 'D. the seller of the ticket sees both pictures');
select is(api.ticket_attachment_readable('customers/5a270000-0000-7000-8000-000000000001/tickets/5a270000-0000-7000-8000-0000000000a1.webp'), true, 'D. and may read the file');
reset role;
select pg_temp.as_user(4, 'aal2');
select is(jsonb_array_length(api.ticket_attachments(pg_temp.tid()::uuid)), 2, 'D. staff with tickets.manage see both pictures');
reset role;
select pg_temp.as_user(5);
select throws_ok(format('select api.ticket_attachments(%L)', pg_temp.tid()), 'P0001', 'not_found', 'D. another seller gets nothing');
select is(api.ticket_attachment_readable('customers/5a270000-0000-7000-8000-000000000001/tickets/5a270000-0000-7000-8000-0000000000a1.webp'), false, 'D. and may not read the file');
reset role;
select pg_temp.as_user(2);
select throws_ok(format('select api.ticket_attachments(%L)', pg_temp.tid()), 'P0001', 'not_found', 'D. another customer gets nothing');
reset role;

-- E. a seller raising a ticket cannot attach pictures
select pg_temp.as_user(3);
select throws_ok($$select api.submit_ticket('other', 'Seller help', 'b', null, null, null, '{5a270000-0000-7000-8000-0000000000a5}')$$, 'P0001', 'invalid_input', 'E. a seller ticket with pictures is refused');
reset role;

-- F. erasure: the existing strip empties the first message too, so the files become orphans for the sweep
select support.strip_ticket_attachments('5a270000-0000-7000-8000-000000000001');
select is((select count(*)::int from support.message where author_id = '5a270000-0000-7000-8000-000000000001' and attachment_media_ids <> '{}'), 0, 'F. erasure empties the picture lists of the first message');
select is(pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) like '%strip_ticket_attachments%', true, 'F. erase_user still calls the strip');

select * from finish();
rollback;
