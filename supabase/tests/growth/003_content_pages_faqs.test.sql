-- pgTAP: static and legal pages and FAQs (migration 0207, DBSCHEMA C-207). Ids are hex uuids prefixed b2070000. Staff: a1 super_admin and a2 catalog_moderator (both hold cms.edit),
-- a3 ops_admin (does not). All rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api', 'page_publish', array['text', 'text', 'integer'], 'page_publish exists');
select is(has_function_privilege(r.n, f.s, 'EXECUTE'), r.e, r.n || ' on ' || f.s)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(n, e),
       (values ('api.page_save_draft(text,text,text,text,integer)'), ('api.page_publish(text,text,integer)'), ('api.faq_save(uuid,integer,jsonb)'), ('api.page_list()')) f(s);
select is(has_function_privilege(r.n, 'api.get_static_page(text,text)', 'EXECUTE'), r.e, r.n || ' on the public page read') from (values ('anon', true), ('authenticated', true), ('service_role', false)) r(n, e);
select is(has_function_privilege('anon', 'api.list_faqs(text)', 'EXECUTE'), true, 'the public FAQ read is open');
select is(has_table_privilege('authenticated', 'growth.page_version', 'SELECT'), false, 'no client reads the page table');

insert into auth.users (id, email)
select ('b2070000-0000-7000-8000-0000000000' || u)::uuid, 'pgt-0207-' || u || '@korza.internal' from unnest(array['a1', 'a2', 'a3']) u;
insert into identity.user_profile (user_id, display_name) values ('b2070000-0000-7000-8000-0000000000a1', 'Zz Writer'), ('b2070000-0000-7000-8000-0000000000a2', 'Zz Checker')
on conflict (user_id) do update set display_name = excluded.display_name;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), ('b2070000-0000-7000-8000-0000000000' || u.k)::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('a1', 'super_admin'), ('a2', 'catalog_moderator'), ('a3', 'ops_admin')) u(k, code) join identity.role r on r.code = u.code;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b2070000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.page_list()$$, 'P0001', 'forbidden', 'ops_admin has no cms.edit');
select set_config('request.jwt.claims', '{"sub":"b2070000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.page_list()$$, 'P0001', 'forbidden', 'without 2FA refused');
select set_config('request.jwt.claims', '{"sub":"b2070000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);

-- pages
select is(jsonb_array_length(api.page_list()), 12, 'six pages in two languages');
select is(api.get_static_page('terms', 'en'), null, 'nothing is published yet: the storefront keeps its placeholder');
select throws_ok($$select api.page_save_draft('nope', 'en', 'T', 'B')$$, 'P0001', 'invalid_input', 'a known page');
select throws_ok($$select api.page_save_draft('terms', 'fr', 'T', 'B')$$, 'P0001', 'invalid_input', 'a known language');
select is(api.page_save_draft('terms', 'en', 'Terms of use', 'First draft text') ->> 'version', '1', 'a draft is created as version 1');
select throws_ok($$select api.page_save_draft('terms', 'en', 'Terms of use', 'Second text', null)$$, 'P0001', 'stale_version', 'saving over a draft needs its revision');
select is(api.page_save_draft('terms', 'en', 'Terms of use', 'Second text', 1) ->> 'rev', '2', 'saved again');
select throws_ok($$select api.page_publish('terms', 'en', 1)$$, 'P0001', 'maker_checker', 'the last editor cannot publish');
select set_config('request.jwt.claims', '{"sub":"b2070000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select is(api.page_list() -> 0 -> 'draft' ->> 'mine', 'false', 'the draft is not mine');
select throws_ok($$select api.page_publish('terms', 'en', 9)$$, 'P0001', 'stale_version', 'the version must match');
select is(api.page_publish('terms', 'en', 1) ->> 'status', 'published', 'a different person publishes');
select is(api.get_static_page('terms', 'en') ->> 'body', 'Second text', 'the public read shows the published text');
select is(api.get_static_page('terms', 'hi'), null, 'another language is separate');
select is(api.page_save_draft('terms', 'en', 'Terms of use', 'Third text') ->> 'version', '2', 'a new draft is version 2');
select is(api.get_static_page('terms', 'en') ->> 'body', 'Second text', 'and the published text is unchanged by it');
select set_config('request.jwt.claims', '{"sub":"b2070000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select is(api.page_publish('terms', 'en', 2) ->> 'version', '2', 'the first person now publishes the other person''s draft');
select is(api.get_static_page('terms', 'en') ->> 'body', 'Third text', 'version 2 is live');
select is(jsonb_array_length(api.page_get('terms', 'en') -> 'history'), 2, 'the history lists both');
select is(api.page_save_draft('privacy', 'hi', 'गोपनीयता', 'मसौदा') ->> 'version', '1', 'a Hindi draft');
select is(api.page_discard_draft('privacy', 'hi', 1) ->> 'discarded', 'true', 'a draft can be discarded');
select is(api.page_get('privacy', 'hi') -> 'draft', 'null'::jsonb, 'and it is gone');

-- FAQs
select throws_ok($$select api.faq_save(null, null, '{"question_en":"Q only"}')$$, 'P0001', 'faq_incomplete', 'a question and an answer in English');
select throws_ok($$select api.faq_save(null, null, '{"question_en":"Q","answer_en":"A","question_hi":"प्रश्न"}')$$, 'P0001', 'invalid_input', 'Hindi needs both or neither');
select throws_ok($$select api.faq_save(null, null, '{"question_en":"Q","answer_en":"A","bogus":1}')$$, 'P0001', 'invalid_input', 'unknown keys refused');
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
insert into res select 'f1', api.faq_save(null, null, '{"question_en":"How do I pay?","answer_en":"Cash on delivery.","question_hi":"भुगतान कैसे करें?","answer_hi":"डिलीवरी पर नकद।"}');
insert into res select 'f2', api.faq_save(null, null, '{"question_en":"Can I return?","answer_en":"See the returns page."}');
select is((select r ->> 'status' from res where tag = 'f1'), 'draft', 'a new FAQ is a draft');
select is(api.list_faqs('en'), '[]'::jsonb, 'a draft is not public');
select throws_ok(format($q$select api.faq_set_status(%L, 'published', 9)$q$, (select r ->> 'id' from res where tag = 'f1')), 'P0001', 'stale_version', 'a stale version');
select is(api.faq_set_status((select (r ->> 'id')::uuid from res where tag = 'f1'), 'published', 1) ->> 'status', 'published', 'published');
select is(api.faq_set_status((select (r ->> 'id')::uuid from res where tag = 'f2'), 'published', 1) ->> 'status', 'published', 'both published');
select is(api.list_faqs('hi') -> 0 ->> 'question', 'भुगतान कैसे करें?', 'Hindi is shown in Hindi');
select is(api.list_faqs('hi') -> 1 ->> 'question', 'Can I return?', 'and falls back to English where Hindi is empty');
select is(api.faq_reorder(array[(select (r ->> 'id')::uuid from res where tag = 'f2'), (select (r ->> 'id')::uuid from res where tag = 'f1')]) ->> 'reordered', '2', 'reordered');
select is(api.list_faqs('en') -> 0 ->> 'question', 'Can I return?', 'the new order is public');
select is(api.faq_save((select (r ->> 'id')::uuid from res where tag = 'f2'), (select (x ->> 'version')::int from jsonb_array_elements(api.faq_list()) x where (x ->> 'id')::uuid = (select (r ->> 'id')::uuid from res where tag = 'f2')), '{"answer_en":"See our returns page."}') ->> 'answer_en', 'See our returns page.', 'edited with the version');
select is(api.faq_set_status((select (r ->> 'id')::uuid from res where tag = 'f2'), 'draft', (select (x ->> 'version')::int from jsonb_array_elements(api.faq_list()) x where (x ->> 'id')::uuid = (select (r ->> 'id')::uuid from res where tag = 'f2'))) ->> 'status', 'draft', 'unpublished');
select is(jsonb_array_length(api.list_faqs('en')), 1, 'it left the public list');
select is(api.faq_delete((select (r ->> 'id')::uuid from res where tag = 'f2')) ->> 'deleted', 'true', 'deleted');
select throws_ok(format($q$select api.faq_delete(%L)$q$, (select r ->> 'id' from res where tag = 'f2')), 'P0001', 'not_found', 'only once');
reset role;
select ok((select count(*) from audit.audit_log where action like 'growth.page.%' or action like 'growth.faq.%') >= 12, 'changes are audited');

select * from finish();
rollback;
