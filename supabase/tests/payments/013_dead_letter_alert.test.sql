-- pgTAP: the unreadable-webhook count on the finance Alerts tab (migration 0205, DBSCHEMA C-205). Ids use 'f2050000'.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into auth.users (id, email, phone)
select ('f2050000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-d5-' || n || '@korza.internal', '+9199205000' || lpad(n::text, 2, '0') from generate_series(1, 4) n;
insert into identity.user_profile (user_id, display_name)
select ('f2050000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'D5 User ' || n from generate_series(1, 4) n;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), 'f2050000-0000-7000-8000-000000000004'::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role r where r.code = 'finance_maker';

select is(has_function_privilege('anon', 'api.admin_payments_dead_letters()', 'EXECUTE'), false, 'A. anon cannot call it');
select is(has_function_privilege('authenticated', 'api.admin_payments_dead_letters()', 'EXECUTE'), true, 'A. a signed-in caller can (the function checks the key)');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f2050000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_payments_dead_letters()$$, 'P0001', 'forbidden', 'B. a customer is refused');
select set_config('request.jwt.claims', '{"sub":"f2050000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select throws_ok($$select api.admin_payments_dead_letters()$$, 'P0001', 'forbidden', 'B. finance without the second factor is refused');
select set_config('request.jwt.claims', '{"sub":"f2050000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
insert into res select 'before', api.admin_payments_dead_letters();
reset role;

select pgmq.send('payments_dlq', '{"kind":"webhook","provider":"razorpay","raw_body":"SECRET-BODY"}'::jsonb);
select pgmq.send('payments_dlq', '{"kind":"webhook","provider":"razorpay","raw_body":"SECRET-BODY-2"}'::jsonb);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f2050000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
insert into res select 'after', api.admin_payments_dead_letters();
reset role;

select is((select (r ->> 'count')::int + 2 from res where tag = 'before'), (select (r ->> 'count')::int from res where tag = 'after'), 'C. two sent-aside messages raise the count by two');
select ok((select r ->> 'oldest_at' from res where tag = 'after') is not null, 'C. and give the age of the oldest');
select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'after')) k), array['count', 'oldest_at']::text[], 'C. the exact key set');
select ok(not ((select r::text from res where tag = 'after') like '%SECRET%'), 'C. no message text is ever returned');

select * from finish();
rollback;
