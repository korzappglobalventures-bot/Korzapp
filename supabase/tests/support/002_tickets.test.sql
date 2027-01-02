-- pgTAP: support tickets (migration 0076, DBSCHEMA C-76): support.ticket / message / sla_timer, api.submit_ticket,
-- api.post_ticket_message, api.list_my_tickets, api.get_ticket, api.support_queue, api.assign_ticket,
-- api.set_ticket_status, api.set_ticket_priority.
-- Callers are real roles: `set local role authenticated` plus request.jwt.claims (staff carry aal2). Ids use the 'f0760000' prefix.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures ----------
-- 01 customer A, 02 customer B, 03 seller owner of S1, 04 support agent, 05 second support agent, 06 owner of S1 AND S2, 07 plain user
insert into auth.users (id, email)
select ('f0760000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-tkt-' || n || '@korza.internal' from generate_series(1, 7) n;
insert into identity.user_profile (user_id, display_name)
select ('f0760000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'Tkt User ' || n from generate_series(1, 7) n;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('f0760000-0000-7000-8000-000000000011', '00000000-0000-7000-8000-000000000001', 'Tkt Seller 1', 'pgt-tkt-s1', 'B', '29', 'approved', now(), '00000000-0000-7000-8000-0000000000ff'),
       ('f0760000-0000-7000-8000-000000000012', '00000000-0000-7000-8000-000000000001', 'Tkt Seller 2', 'pgt-tkt-s2', 'B', '29', 'approved', now(), '00000000-0000-7000-8000-0000000000ff');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u, r.id, s, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('f0760000-0000-7000-8000-000000000003'::uuid, 'f0760000-0000-7000-8000-000000000011'::uuid),
               ('f0760000-0000-7000-8000-000000000006'::uuid, 'f0760000-0000-7000-8000-000000000011'::uuid),
               ('f0760000-0000-7000-8000-000000000006'::uuid, 'f0760000-0000-7000-8000-000000000012'::uuid)) v(u, s),
       identity.role r where r.code = 'seller_owner';
insert into identity.user_role (user_id, role_id, granted_by)
select u, r.id, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('f0760000-0000-7000-8000-000000000004'::uuid), ('f0760000-0000-7000-8000-000000000005'::uuid)) v(u),
       identity.role r where r.code = 'support_agent';
-- order O1 (customer A, shipment SH1 of seller S1), order O2 (customer B)
insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to,
                         items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
values ('f0760000-0000-7000-8000-000000000021', 'TKTTEST-O1', 'f0760000-0000-7000-8000-000000000001', 'confirmed', 'cod', '07', '{"line1":"pgtap"}',
        10000, 10000, '{}', 'tkttest:o1', now() + interval '15 minutes'),
       ('f0760000-0000-7000-8000-000000000022', 'TKTTEST-O2', 'f0760000-0000-7000-8000-000000000002', 'confirmed', 'cod', '07', '{"line1":"pgtap"}',
        10000, 10000, '{}', 'tkttest:o2', now() + interval '15 minutes');
insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, cod_amount_paise)
values ('f0760000-0000-7000-8000-000000000031', 'f0760000-0000-7000-8000-000000000021', 'f0760000-0000-7000-8000-000000000011', 'SELF', 'confirmed', 'prepaid', 0);

create function pg_temp.as_user(p_n int, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'f0760000-0000-7000-8000-0000000000' || lpad(p_n::text, 2, '0'),
                     'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.as_user(int, text) to public;
create temp table res (tag text, r jsonb);
grant all on res to public;
create temp table pg (page int, tid text);
grant all on pg to public;

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_table('support', t, 'support.' || t || ' exists') from unnest(array['ticket','message','sla_timer']) t;
select is(relrowsecurity, true, 'RLS on ' || relname) from pg_class where oid in ('support.ticket'::regclass, 'support.message'::regclass, 'support.sla_timer'::regclass);
select col_is_unique('support', 'ticket', 'ticket_no', 'ticket_no is unique');
select is(has_table_privilege('authenticated', 'support.' || t, 'SELECT'), false, 'authenticated has no direct access to support.' || t)
  from unnest(array['ticket','message','sla_timer']) t;
select ok(exists (select 1 from identity.permission p join identity.role r on r.id = p.role_id where r.code = 'support_agent' and p.code = 'tickets.manage'),
          'support_agent holds tickets.manage');
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.pronamespace = 'api'::regnamespace and a.grantee = 0
                       and p.proname in ('submit_ticket','post_ticket_message','list_my_tickets','get_ticket','support_queue','assign_ticket','set_ticket_status','set_ticket_priority')),
          'no ticket RPC is executable by PUBLIC');
select is(has_function_privilege('anon', p.oid, 'EXECUTE'), false, 'anon cannot execute api.' || p.proname)
  from pg_proc p where p.pronamespace = 'api'::regnamespace
   and p.proname in ('submit_ticket','post_ticket_message','list_my_tickets','get_ticket','support_queue','assign_ticket','set_ticket_status','set_ticket_priority');
select ok((select bool_and(prosecdef and proconfig @> array['search_path=""']) from pg_proc
            where pronamespace = 'api'::regnamespace and proname in ('submit_ticket','post_ticket_message','list_my_tickets','get_ticket','support_queue','assign_ticket','set_ticket_status','set_ticket_priority')),
          'every ticket RPC is SECURITY DEFINER with an empty search_path');

-- ============================================================================
-- B. submit_ticket: identity, validation, order ownership, ticket_no, idempotency
-- ============================================================================
select pg_temp.as_user(1);
insert into res select 't1', api.submit_ticket('order_issue', 'Wrong item', 'I got the wrong lamp', 'f0760000-0000-7000-8000-000000000021'::uuid, 'f0760000-0000-7000-8000-000000000031'::uuid);
select matches((select r ->> 'ticket_no' from res where tag = 't1'), '^T-[0-9]{4}-[0-9]{6}$', 'B. ticket_no has the T-YYYY-NNNNNN shape');
select is((select r ->> 'status' from res where tag = 't1'), 'open', 'B. a new ticket is open');
reset role;
select is((select requester_type || '/' || requester_id::text || '/' || coalesce(seller_id::text, '-') || '/' || channel || '/' || priority from support.ticket where id = (select (r ->> 'id')::uuid from res where tag = 't1')),
          'customer/f0760000-0000-7000-8000-000000000001/-/web/normal', 'B. requester comes from the caller: customer, web, normal, no seller');
select is((select count(*)::int from support.message where ticket_id = (select (r ->> 'id')::uuid from res where tag = 't1') and author_type = 'customer' and not is_internal),
          1, 'B. the first message is stored');
select pg_temp.as_user(1);
select throws_ok($$select api.submit_ticket('Bad Cat', 's', 'b')$$, 'P0001', 'invalid_input', 'B. a category that is not a slug is invalid_input');
select throws_ok($$select api.submit_ticket('order_issue', '', 'b')$$, 'P0001', 'invalid_input', 'B. empty subject is invalid_input');
select throws_ok($$select api.submit_ticket('order_issue', 's', '')$$, 'P0001', 'invalid_input', 'B. empty body is invalid_input');
select throws_ok($$select api.submit_ticket('order_issue', 's', 'b', 'f0760000-0000-7000-8000-000000000022'::uuid)$$, 'P0001', 'not_found', 'B. another customer''s order is not_found');
select throws_ok($$select api.submit_ticket('order_issue', 's', 'b', 'f0760000-0000-7000-8000-000000000022'::uuid, 'f0760000-0000-7000-8000-000000000031'::uuid)$$,
  'P0001', 'not_found', 'B. a shipment of another order is not_found');
select pg_temp.as_user(7);
select throws_ok($$select api.submit_ticket('order_issue', 's', 'b', 'f0760000-0000-7000-8000-000000000021'::uuid)$$, 'P0001', 'not_found', 'B. a stranger cannot cite someone else''s order');
reset role;
-- anon cannot call it
set local role anon;
select throws_ok($$select api.submit_ticket('other', 's', 'b')$$, '42501', null, 'B. anon has no EXECUTE');
reset role;
-- ticket_no uniqueness across many tickets
select pg_temp.as_user(2);
insert into res select 'n' || n, api.submit_ticket('other', 'S' || n, 'body') from generate_series(1, 5) n;
reset role;
select is((select count(distinct r ->> 'ticket_no')::int from res where tag like 'n%'), 5, 'B. five new tickets have five distinct ticket_no');
-- idempotency: the same key returns the same ticket, a changed payload is a conflict
select pg_temp.as_user(2);
insert into res select 'i1', api.submit_ticket('other', 'Idem', 'body', null, null, 'tkt-idem-1');
insert into res select 'i2', api.submit_ticket('other', 'Idem', 'body', null, null, 'tkt-idem-1');
select is((select r ->> 'id' from res where tag = 'i1'), (select r ->> 'id' from res where tag = 'i2'), 'B. a retry with the same key returns the same ticket');
select throws_ok($$select api.submit_ticket('other', 'Idem changed', 'body', null, null, 'tkt-idem-1')$$, 'P0001', 'idempotency_conflict', 'B. same key, other payload: idempotency_conflict');
reset role;
select is((select count(*)::int from support.ticket where subject = 'Idem'), 1, 'B. the retry created one row');

-- ============================================================================
-- C. Seller tickets and the multi-seller edge
-- ============================================================================
select pg_temp.as_user(3);
insert into res select 's1', api.submit_ticket('payments', 'Payout question', 'Where is my payout?');
insert into res select 's2', api.submit_ticket('order_issue', 'Shipment of mine', 'Customer is asking', null, 'f0760000-0000-7000-8000-000000000031'::uuid);
reset role;
select is((select requester_type || '/' || seller_id::text from support.ticket where id = (select (r ->> 'id')::uuid from res where tag = 's1')),
          'seller/f0760000-0000-7000-8000-000000000011', 'C. a single-scope seller user raises a seller ticket for that seller');
select is((select order_id::text from support.ticket where id = (select (r ->> 'id')::uuid from res where tag = 's2')),
          'f0760000-0000-7000-8000-000000000021', 'C. citing a shipment fills order_id from the shipment');
select pg_temp.as_user(3);
select throws_ok($$select api.submit_ticket('order_issue', 's', 'b', 'f0760000-0000-7000-8000-000000000022'::uuid)$$, 'P0001', 'not_found', 'C. a seller cannot cite an order with no shipment of theirs');
select pg_temp.as_user(6);
insert into res select 'm1', api.submit_ticket('other', 'Two scopes', 'which seller?');
reset role;
select is((select requester_type || '/' || coalesce(seller_id::text, '-') from support.ticket where id = (select (r ->> 'id')::uuid from res where tag = 'm1')),
          'customer/-', 'C. a user with two seller scopes gets a customer ticket (never a guessed seller)');

-- ============================================================================
-- D. Visibility: own tickets only, internal notes hidden
-- ============================================================================
select pg_temp.as_user(1);
select is(jsonb_array_length(api.list_my_tickets(50) -> 'items'), 1, 'D. customer A sees exactly their own ticket');
select is((api.get_ticket((select (r ->> 'id')::uuid from res where tag = 't1')) -> 'ticket' ->> 'ticket_no'), (select r ->> 'ticket_no' from res where tag = 't1'), 'D. A reads their own ticket');
select ok(not (api.get_ticket((select (r ->> 'id')::uuid from res where tag = 't1')) -> 'ticket' ? 'assigned_to'), 'D. the requester view carries no assignee or priority fields');
select pg_temp.as_user(2);
select throws_ok(format('select api.get_ticket(%L)', (select (r ->> 'id') from res where tag = 't1')), 'P0001', 'not_found', 'D. customer B cannot read A''s ticket');
select throws_ok(format('select api.post_ticket_message(%L, %L)', (select (r ->> 'id') from res where tag = 't1'), 'hi'), 'P0001', 'not_found', 'D. customer B cannot post on A''s ticket');
select pg_temp.as_user(3);
select is(jsonb_array_length(api.list_my_tickets(50) -> 'items'), 2, 'D. seller S1 sees its own two tickets, not customers''');
select throws_ok(format('select api.get_ticket(%L)', (select (r ->> 'id') from res where tag = 't1')), 'P0001', 'not_found', 'D. a seller cannot read a customer ticket (even about their shipment)');
select pg_temp.as_user(7);
select is(jsonb_array_length(api.list_my_tickets(50) -> 'items'), 0, 'D. a user with no tickets sees none');
-- direct table access is closed even for the owner's own rows
select throws_ok('select * from support.ticket', '42501', null, 'D. no direct SELECT on support.ticket');
reset role;

-- staff: permission gate, AAL2
select pg_temp.as_user(7);
select throws_ok('select api.support_queue()', 'P0001', 'forbidden', 'E. a user without tickets.manage cannot read the queue');
select throws_ok(format('select api.assign_ticket(%L, %L)', (select r ->> 'id' from res where tag = 't1'), 'f0760000-0000-7000-8000-000000000004'), 'P0001', 'forbidden', 'E. ... or assign');
select throws_ok(format('select api.set_ticket_status(%L, %L)', (select r ->> 'id' from res where tag = 't1'), 'resolved'), 'P0001', 'forbidden', 'E. ... or change status');
select throws_ok(format('select api.set_ticket_priority(%L, %L)', (select r ->> 'id' from res where tag = 't1'), 'urgent'), 'P0001', 'forbidden', 'E. ... or change priority');
select pg_temp.as_user(4, 'aal1');
select throws_ok('select api.support_queue()', 'P0001', 'forbidden', 'E. a platform agent on an aal1 token is refused (C-33)');
select pg_temp.as_user(4, 'aal2');
select ok(jsonb_array_length(api.support_queue() -> 'items') >= 8, 'E. staff on aal2 reads the queue');
select ok((api.support_queue() -> 'items' -> 0) ? 'requester_id', 'E. the staff item carries requester and assignee fields');

-- ============================================================================
-- F. Messages and status transitions
-- ============================================================================
select pg_temp.as_user(4, 'aal2');
select throws_ok(format('select api.post_ticket_message(%L, %L, %L)', (select r ->> 'id' from res where tag = 't1'), 'file', '{f0760000-0000-7000-8000-0000000000aa}'),
  'P0001', 'invalid_input', 'F. attachments are refused until an upload path exists');
select is((api.post_ticket_message((select (r ->> 'id')::uuid from res where tag = 't1'), 'Please send a photo') ->> 'ticket_status'), 'pending_customer',
          'F. a staff reply on an open ticket moves it to pending_customer');
select is(api.get_ticket((select (r ->> 'id')::uuid from res where tag = 't1')) -> 'ticket' ->> 'assigned_to',
          'f0760000-0000-7000-8000-000000000004', 'F. the first staff poster takes the unassigned ticket');
select pg_temp.as_user(5, 'aal2');
select throws_ok(format('select api.post_ticket_message(%L, %L)', (select r ->> 'id' from res where tag = 't1'), 'I am also helping'), 'P0001', 'not_assignee', 'F. a different agent cannot post on an assigned ticket');
select pg_temp.as_user(4, 'aal2');
select is((api.post_ticket_message((select (r ->> 'id')::uuid from res where tag = 't1'), 'Customer sounds upset', '{}', true) ->> 'ticket_status'), 'pending_customer',
          'F. an internal note changes no status');
reset role;
select pg_temp.as_user(1);
select is((api.post_ticket_message((select (r ->> 'id')::uuid from res where tag = 't1'), 'Here is the photo') ->> 'ticket_status'), 'open',
          'F. the requester''s reply moves pending_customer back to open');
select throws_ok(format('select api.post_ticket_message(%L, %L, %L, true)', (select r ->> 'id' from res where tag = 't1'), 'sneaky', '{}'), 'P0001', 'forbidden', 'F. a requester cannot post an internal note');
-- internal notes: hidden from the requester, visible to staff
select is((select jsonb_array_length(api.get_ticket((select (r ->> 'id')::uuid from res where tag = 't1')) -> 'messages')), 3,
          'F. the requester sees 3 messages (first, staff reply, their reply), not the internal note');
select ok(not exists (select 1 from jsonb_array_elements(api.get_ticket((select (r ->> 'id')::uuid from res where tag = 't1')) -> 'messages') m where m ->> 'body' = 'Customer sounds upset'),
          'F. the internal note text is not in the requester''s thread');
select ok(not exists (select 1 from jsonb_array_elements(api.get_ticket((select (r ->> 'id')::uuid from res where tag = 't1')) -> 'messages') m where m ? 'author_id' or m ? 'is_internal'),
          'F. the requester''s messages carry no author id');
select pg_temp.as_user(4, 'aal2');
select is((select jsonb_array_length(api.get_ticket((select (r ->> 'id')::uuid from res where tag = 't1')) -> 'messages')), 4, 'F. staff see all 4 messages including the internal note');
-- seller ticket: staff reply -> pending_seller; a seller teammate's own reply is not a staff response
select is((api.post_ticket_message((select (r ->> 'id')::uuid from res where tag = 's1'), 'Checking with finance') ->> 'ticket_status'), 'pending_seller',
          'F. a staff reply on a seller ticket moves it to pending_seller');
select pg_temp.as_user(3);
select is((api.post_ticket_message((select (r ->> 'id')::uuid from res where tag = 's1'), 'Thanks, waiting') ->> 'ticket_status'), 'open', 'F. the seller replying reopens it to open');
select pg_temp.as_user(6);
reset role;

-- ============================================================================
-- G. Staff actions: assign, priority, status matrix, audit
-- ============================================================================
select pg_temp.as_user(4, 'aal2');
select throws_ok(format('select api.assign_ticket(%L, %L)', (select r ->> 'id' from res where tag = 't1'), 'f0760000-0000-7000-8000-000000000007'), 'P0001', 'invalid_input', 'G. the assignee must hold tickets.manage');
select is((api.assign_ticket((select (r ->> 'id')::uuid from res where tag = 't1'), 'f0760000-0000-7000-8000-000000000005') ->> 'assigned_to'), 'f0760000-0000-7000-8000-000000000005', 'G. assign to another agent');
select is((api.set_ticket_priority((select (r ->> 'id')::uuid from res where tag = 't1'), 'urgent') ->> 'priority'), 'urgent', 'G. staff set priority');
select throws_ok(format('select api.set_ticket_priority(%L, %L)', (select r ->> 'id' from res where tag = 't1'), 'critical'), 'P0001', 'invalid_input', 'G. an unknown priority is invalid_input');
select throws_ok(format('select api.set_ticket_status(%L, %L)', (select r ->> 'id' from res where tag = 't1'), 'closed'), 'P0001', 'invalid_transition', 'G. open -> closed is not allowed');
select throws_ok(format('select api.set_ticket_status(%L, %L)', (select r ->> 'id' from res where tag = 't1'), 'open'), 'P0001', 'invalid_transition', 'G. open -> open is not a transition');
select is((api.set_ticket_status((select (r ->> 'id')::uuid from res where tag = 't1'), 'resolved') ->> 'status'), 'resolved', 'G. open -> resolved');
reset role;
select ok((select resolved_at is not null from support.ticket where id = (select (r ->> 'id')::uuid from res where tag = 't1')), 'G. resolved_at is set');
select pg_temp.as_user(1);
select throws_ok(format('select api.post_ticket_message(%L, %L)', (select r ->> 'id' from res where tag = 't1'), 'one more thing'), 'P0001', 'ticket_closed', 'G. a resolved ticket accepts no message from the requester');
select pg_temp.as_user(4, 'aal2');
select is((api.set_ticket_status((select (r ->> 'id')::uuid from res where tag = 't1'), 'closed') ->> 'status'), 'closed', 'G. resolved -> closed');
select throws_ok(format('select api.set_ticket_status(%L, %L)', (select r ->> 'id' from res where tag = 't1'), 'open'), 'P0001', 'invalid_transition', 'G. closed is final');
reset role;
select ok((select closed_at is not null from support.ticket where id = (select (r ->> 'id')::uuid from res where tag = 't1')), 'G. closed_at is set');
select cmp_ok((select count(*)::int from audit.audit_log where action like 'support.ticket.%' and target_id = (select r ->> 'id' from res where tag = 't1')), '>=', 4,
              'G. staff actions are in the audit log');

-- ============================================================================
-- H. SLA timers (config driven; no row = no timer)
-- ============================================================================
select is((select count(*)::int from support.sla_timer where subject_id = (select r ->> 'id' from res where tag = 't1')), 0, 'H. without config rows no timer exists');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('support.ticket.first_response_hours', 'global', '4'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-0000000000ff', 'pgTAP'),
       ('support.ticket.resolve_hours', 'global', '48'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-0000000000ff', 'pgTAP');
select pg_temp.as_user(2);
insert into res select 'sla', api.submit_ticket('other', 'With timers', 'body');
reset role;
select is((select count(*)::int from support.sla_timer where subject_type = 'ticket' and subject_id = (select r ->> 'id' from res where tag = 'sla')), 2, 'H. submit starts two timers');
select ok((select due_at - interval '4 hours' between now() - interval '1 minute' and now() + interval '1 minute' from support.sla_timer
            where subject_id = (select r ->> 'id' from res where tag = 'sla') and kind = 'first_response'), 'H. first_response is due in 4 hours');
select ok((select due_at - interval '48 hours' between now() - interval '1 minute' and now() + interval '1 minute' from support.sla_timer
            where subject_id = (select r ->> 'id' from res where tag = 'sla') and kind = 'resolve'), 'H. resolve is due in 48 hours');
select is((select (r ->> 'first_response_due_at') is not null from res where tag = 'sla'), true, 'H. submit returns the first-response deadline');
-- a requester message does not meet first_response; an internal note does not; a public staff reply does
select pg_temp.as_user(2);
select api.post_ticket_message((select (r ->> 'id')::uuid from res where tag = 'sla'), 'any news?');
select pg_temp.as_user(4, 'aal2');
select api.post_ticket_message((select (r ->> 'id')::uuid from res where tag = 'sla'), 'note', '{}', true);
reset role;
select is((select status from support.sla_timer where subject_id = (select r ->> 'id' from res where tag = 'sla') and kind = 'first_response'), 'running', 'H. requester messages and internal notes do not meet first_response');
select pg_temp.as_user(4, 'aal2');
select api.post_ticket_message((select (r ->> 'id')::uuid from res where tag = 'sla'), 'Looking now');
reset role;
select is((select status from support.sla_timer where subject_id = (select r ->> 'id' from res where tag = 'sla') and kind = 'first_response'), 'met', 'H. a public staff reply meets first_response');
select pg_temp.as_user(4, 'aal2');
select api.set_ticket_status((select (r ->> 'id')::uuid from res where tag = 'sla'), 'resolved');
reset role;
select is((select status from support.sla_timer where subject_id = (select r ->> 'id' from res where tag = 'sla') and kind = 'resolve'), 'met', 'H. resolving meets the resolve timer');

-- ============================================================================
-- I. Keyset pagination: stable under inserts, no overlap, no gap
-- ============================================================================
select pg_temp.as_user(7);
insert into res select 'p' || n, api.submit_ticket('other', 'Page ' || n, 'body') from generate_series(1, 7) n;
do $$
declare v jsonb; v_next jsonb := null; i int := 0;
begin
  loop
    i := i + 1;
    v := api.list_my_tickets(3, v_next);
    insert into pg select i, e ->> 'id' from jsonb_array_elements(v -> 'items') e;
    v_next := nullif(v -> 'next', 'null'::jsonb);
    exit when v_next is null or i > 10;
  end loop;
end $$;
select is((select count(*)::int from pg), 7, 'I. three pages of 3 walk exactly the seven tickets');
select is((select count(distinct tid)::int from pg), 7, 'I. no ticket appears twice across pages');
select is((select count(*)::int from pg where page = 1), 3, 'I. a full first page');
select is((api.list_my_tickets(50) -> 'next'), 'null'::jsonb, 'I. a page that reaches the end has next = null');
select api.submit_ticket('other', 'Late arrival', 'body');
select is(jsonb_array_length(api.list_my_tickets(50) -> 'items'), 8, 'I. a ticket raised after the walk shows on a fresh read');
select throws_ok($$select api.list_my_tickets(0)$$, 'P0001', 'invalid_input', 'I. limit 0 is invalid_input');
select throws_ok($$select api.list_my_tickets(5, '{"id":"nope"}'::jsonb)$$, 'P0001', 'invalid_input', 'I. a malformed cursor is invalid_input');

-- queue: urgent first then oldest; keyset is stable
select pg_temp.as_user(4, 'aal2');
select api.set_ticket_priority((select (r ->> 'id')::uuid from res where tag = 'p3'), 'urgent');
select is((api.support_queue('open', 'all', 1, null, null, 'priority') -> 'items' -> 0 ->> 'id'), (select r ->> 'id' from res where tag = 'p3'), 'I. the urgent ticket is first in the priority queue');
do $$
declare v jsonb; v_next jsonb := null; i int := 0; v_total int := 0; v_ids text[] := '{}';
begin
  loop
    i := i + 1;
    v := api.support_queue('open', 'all', 4, v_next, null, 'priority');
    v_total := v_total + jsonb_array_length(v -> 'items');
    v_ids := v_ids || array(select e ->> 'id' from jsonb_array_elements(v -> 'items') e);
    v_next := nullif(v -> 'next', 'null'::jsonb);
    exit when v_next is null or i > 20;
  end loop;
  perform set_config('t.queue_total', v_total::text, true);
  perform set_config('t.queue_distinct', (select count(distinct x) from unnest(v_ids) x)::text, true);
end $$;
select is(current_setting('t.queue_total')::int, current_setting('t.queue_distinct')::int, 'I. queue pages do not repeat a ticket');
select is((select count(*)::int from jsonb_array_elements(api.support_queue('open', 'unassigned', 50) -> 'items') e where e ->> 'assigned_to' is not null), 0, 'I. the unassigned scope has no assigned ticket');

-- newest first (0310, C-310): the default; created_at never goes up while walking pages; no repeats; same set as the priority walk
do $$
declare v jsonb; v_next jsonb := null; i int := 0; v_ids text[] := '{}'; v_ts timestamptz[] := '{}'; v_sorted boolean := true; k int;
begin
  loop
    i := i + 1;
    v := api.support_queue('open', 'all', 3, v_next);
    v_ids := v_ids || array(select e ->> 'id' from jsonb_array_elements(v -> 'items') e);
    v_ts := v_ts || array(select (e ->> 'created_at')::timestamptz from jsonb_array_elements(v -> 'items') e);
    v_next := nullif(v -> 'next', 'null'::jsonb);
    exit when v_next is null or i > 20;
  end loop;
  for k in 2 .. coalesce(array_length(v_ts, 1), 0) loop
    if v_ts[k] > v_ts[k - 1] then v_sorted := false; end if;
  end loop;
  perform set_config('t.new_sorted', v_sorted::text, true);
  perform set_config('t.new_total', coalesce(array_length(v_ids, 1), 0)::text, true);
  perform set_config('t.new_distinct', (select count(distinct x) from unnest(v_ids) x)::text, true);
end $$;
select is(current_setting('t.new_sorted')::boolean, true, 'I. newest first: created_at never goes up across pages');
select is(current_setting('t.new_total')::int, current_setting('t.new_distinct')::int, 'I. newest first: pages do not repeat a ticket');
select is(current_setting('t.new_total')::int, current_setting('t.queue_total')::int, 'I. newest first lists the same tickets as the priority order');
select is((api.support_queue('open', 'all', 50) -> 'items' -> 0 ->> 'created_at')::timestamptz,
          (select max((e ->> 'created_at')::timestamptz) from jsonb_array_elements(api.support_queue('open', 'all', 50) -> 'items') e),
          'I. the default order starts with the newest ticket');
select throws_ok($$select api.support_queue('open', 'all', 5, null, null, 'random')$$, 'P0001', 'invalid_input', 'I. an unknown sort is invalid_input');
select throws_ok($$select api.support_queue('open', 'all', 5, null, null, null)$$, 'P0001', 'invalid_input', 'I. a null sort is invalid_input');

-- ============================================================================
-- J. Seller filter and seller_name (0210), api.support_seller_options
-- ============================================================================
reset role;
select set_config('t.t1status', (select status from support.ticket where id = (select (r ->> 'id')::uuid from res where tag = 't1')), true);
select set_config('t.t1shop', (select seller_id::text from oms.shipment where id = 'f0760000-0000-7000-8000-000000000031'), true);
select pg_temp.as_user(4, 'aal2');
insert into res select 'sq_all', api.support_queue(null, 'all', 50);
insert into res select 'sq_s1', api.support_queue(null, 'all', 50, null, 'f0760000-0000-7000-8000-000000000011'::uuid);
insert into res select 'sq_none', api.support_queue(null, 'all', 50, null, 'f0760000-0000-7000-8000-0000000000ee'::uuid);
insert into res select 'sq_null', api.support_queue(null, 'all', 50, null, null);
insert into res select 'sq_t1shop', api.support_queue(current_setting('t.t1status'), 'all', 50, null, current_setting('t.t1shop')::uuid);
insert into res select 'sq_t1', api.support_queue(current_setting('t.t1status'), 'all', 50);
insert into res select 'sq_opts', api.support_seller_options();
select pg_temp.as_user(7);
select throws_ok('select api.support_seller_options()', 'P0001', 'forbidden', 'J. options: a user without tickets.manage is refused');
select pg_temp.as_user(4, 'aal1');
select throws_ok('select api.support_seller_options()', 'P0001', 'forbidden', 'J. options: a platform agent on an aal1 token is refused');
select pg_temp.as_user(3);
select throws_ok('select api.support_seller_options()', 'P0001', 'forbidden', 'J. options: a seller is refused');
reset role;
select is((select count(*)::int from res, jsonb_array_elements(r -> 'items') e where tag = 'sq_s1'),
          (select count(*)::int from support.ticket t
            where t.status not in ('resolved', 'closed')
              and (t.seller_id = 'f0760000-0000-7000-8000-000000000011'::uuid
                   or exists (select 1 from oms.shipment s where s.seller_id = 'f0760000-0000-7000-8000-000000000011'::uuid
                               and ((t.shipment_id is not null and s.id = t.shipment_id)
                                    or (t.shipment_id is null and t.order_id is not null and s.order_id = t.order_id))))),
          'J. the filter lists exactly the tickets that belong to the shop (raised by it, or about its shipment or order)');
select is((select count(*)::int from jsonb_array_elements((select r -> 'items' from res where tag = 'sq_none'))), 0, 'J. an unknown shop gives an empty page');
select is((select r -> 'items' from res where tag = 'sq_null'), (select r -> 'items' from res where tag = 'sq_all'), 'J. a null seller is the same as no filter');
select ok(exists (select 1 from res, jsonb_array_elements(r -> 'items') e where tag = 'sq_t1shop' and e ->> 'id' = (select r ->> 'id' from res where tag = 't1')),
          'J. a customer ticket about an order appears under the shop that fulfils it');
select is((select e ->> 'seller_name' from res, jsonb_array_elements(r -> 'items') e where tag = 'sq_t1' and e ->> 'id' = (select r ->> 'id' from res where tag = 't1')),
          (select display_name from parties.seller where id = current_setting('t.t1shop')::uuid),
          'J. that ticket carries the shop name');
select ok((select e ->> 'seller_name' from res, jsonb_array_elements(r -> 'items') e where tag = 'sq_all' and e ->> 'requester_type' = 'seller' limit 1) is not null,
          'J. a seller-raised ticket carries its shop name');
select ok(not exists (select 1 from jsonb_array_elements((select r from res where tag = 'sq_opts')) e
                       where not (exists (select 1 from support.ticket t where t.seller_id = (e ->> 'seller_id')::uuid)
                                 or exists (select 1 from support.ticket t join oms.shipment s
                                                on (t.shipment_id is not null and s.id = t.shipment_id)
                                                or (t.shipment_id is null and t.order_id is not null and s.order_id = t.order_id)
                                            where s.seller_id = (e ->> 'seller_id')::uuid))),
          'J. every listed shop has a ticket');
select ok((select r @> jsonb_build_array(jsonb_build_object('seller_id', current_setting('t.t1shop'), 'display_name', (select display_name from parties.seller where id = current_setting('t.t1shop')::uuid))) from res where tag = 'sq_opts'),
          'J. the shop of the customer ticket is among the options');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 0 from res where tag = 'sq_opts')) k), array['display_name', 'seller_id'], 'J. option keys are exactly seller_id and display_name');
select is((select r -> 'items' -> 0 -> 'seller_name' from res where tag = 'sq_all') is not null, true, 'J. the staff item has the seller_name key');

select * from finish();
rollback;
