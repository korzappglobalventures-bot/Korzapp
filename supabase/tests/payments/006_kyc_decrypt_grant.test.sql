-- pgTAP: api.kyc_decrypt_grant (migration 0180, DBSCHEMA C-180, docs/RAZORPAY-PLAN.md slice S4a).
-- No AWS or Razorpay call exists here. The "ciphertext" in the fixtures is arbitrary bytes: the database never decrypts anything.
-- Ids use the 'f1800000' prefix. Sellers: 11 approved (pan + verified primary bank + a pending bank), 12 live (pan), 13 kyc_pending, 14 suspended,
-- 15 approved with nothing stored, 16 approved (another seller's bank, for the cross-seller refusal). Everything rolls back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by, pan_enc, pan_last4, pan_key_id)
values ('f1800000-0000-7000-8000-000000000011', 'f1800000-0000-7000-8000-000000000001', 'S4a Seller 11', 'pgt-s4a-s11', 'B', '08', 'approved', now(), '00000000-0000-7000-8000-0000000000ff', '\x0102030405'::bytea, '234F', 'kms-test-1'),
       ('f1800000-0000-7000-8000-000000000012', 'f1800000-0000-7000-8000-000000000001', 'S4a Seller 12', 'pgt-s4a-s12', 'B', '08', 'live', null, null, '\x0102030405'::bytea, '234F', 'kms-test-1'),
       ('f1800000-0000-7000-8000-000000000013', 'f1800000-0000-7000-8000-000000000001', 'S4a Seller 13', 'pgt-s4a-s13', 'B', '08', 'kyc_pending', null, null, '\x0102030405'::bytea, '234F', 'kms-test-1'),
       ('f1800000-0000-7000-8000-000000000014', 'f1800000-0000-7000-8000-000000000001', 'S4a Seller 14', 'pgt-s4a-s14', 'B', '08', 'suspended', null, null, '\x0102030405'::bytea, '234F', 'kms-test-1'),
       ('f1800000-0000-7000-8000-000000000015', 'f1800000-0000-7000-8000-000000000001', 'S4a Seller 15', 'pgt-s4a-s15', 'B', '08', 'approved', now(), '00000000-0000-7000-8000-0000000000ff', null, null, null),
       ('f1800000-0000-7000-8000-000000000016', 'f1800000-0000-7000-8000-000000000001', 'S4a Seller 16', 'pgt-s4a-s16', 'B', '08', 'approved', now(), '00000000-0000-7000-8000-0000000000ff', null, null, null);
insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, account_key_id, status, is_primary, verified_at)
values ('f1800000-0000-7000-8000-000000000021', 'f1800000-0000-7000-8000-000000000011', 'S4a Seller 11', 'HDFC0001234', '\xaabbcc'::bytea, '9012', 'kms-test-1', 'verified', true, now()),
       ('f1800000-0000-7000-8000-000000000022', 'f1800000-0000-7000-8000-000000000011', 'S4a Seller 11', 'HDFC0001234', '\xddeeff'::bytea, '5555', 'kms-test-1', 'pending', false, null),
       ('f1800000-0000-7000-8000-000000000023', 'f1800000-0000-7000-8000-000000000016', 'S4a Seller 16', 'HDFC0001234', '\x112233'::bytea, '7777', 'kms-test-1', 'verified', true, now());

-- ---------- privileges: service role and postgres only ----------
select ok(not has_function_privilege('anon', 'api.kyc_decrypt_grant(uuid,text,text,text,text,uuid,uuid)', 'execute')
      and not has_function_privilege('authenticated', 'api.kyc_decrypt_grant(uuid,text,text,text,text,uuid,uuid)', 'execute')
      and not has_function_privilege('r_worker', 'api.kyc_decrypt_grant(uuid,text,text,text,text,uuid,uuid)', 'execute')
      and not has_function_privilege('r_payments', 'api.kyc_decrypt_grant(uuid,text,text,text,text,uuid,uuid)', 'execute')
      and not has_function_privilege('r_audit', 'api.kyc_decrypt_grant(uuid,text,text,text,text,uuid,uuid)', 'execute'),
      'no browser role and no module role may run the grant');
select ok(has_function_privilege('service_role', 'api.kyc_decrypt_grant(uuid,text,text,text,text,uuid,uuid)', 'execute')
      and has_function_privilege('postgres', 'api.kyc_decrypt_grant(uuid,text,text,text,text,uuid,uuid)', 'execute'), 'service role and postgres may');
select ok((select prosecdef from pg_proc where oid = 'api.kyc_decrypt_grant(uuid,text,text,text,text,uuid,uuid)'::regprocedure), 'security definer');
select ok((select coalesce(proconfig @> array['search_path=""'], false) from pg_proc where oid = 'api.kyc_decrypt_grant(uuid,text,text,text,text,uuid,uuid)'::regprocedure), 'search_path is empty');
set local role authenticated;
select throws_ok($$select api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000011', 'pan', 'linked_account_create', 'worker:link', 'req-00000001')$$,
                 '42501', null, 'a signed-in browser user is refused');
reset role;
set local role anon;
select throws_ok($$select api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000011', 'pan', 'linked_account_create', 'worker:link', 'req-00000001')$$,
                 '42501', null, 'anon is refused');
reset role;

-- ---------- the audit mask list ----------
select is(audit.mask_pii('{"pan_enc":"a","account_no_enc":"b","account_enc":"c","enc":"d","ciphertext":"e","plaintext":"f","dek":"g","wrapped_dek":"h","field":"pan"}'::jsonb),
          '{"pan_enc":"***","account_no_enc":"***","account_enc":"***","enc":"***","ciphertext":"***","plaintext":"***","dek":"***","wrapped_dek":"***","field":"pan"}'::jsonb,
          'ciphertext and key names are masked in every audit diff');

-- ---------- a PAN grant ----------
create temp table res (tag text primary key, r jsonb);
insert into res select 'pan11', api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000011', 'pan', 'linked_account_create', 'worker:link-approved-sellers', 'req-aaaaaaaa-01');
select is((select r->>'granted' from res where tag = 'pan11'), 'true', 'pan: granted');
select is((select decode(r->>'enc', 'base64') from res where tag = 'pan11'), '\x0102030405'::bytea, 'pan: the stored ciphertext, one unwrapped base64 string');
select ok((select r->>'enc' !~ E'\\s' from res where tag = 'pan11'), 'pan: no line breaks in the base64');
select is((select r->>'key_id' from res where tag = 'pan11'), 'kms-test-1', 'pan: key label');
select is((select r->>'last4' from res where tag = 'pan11'), '234F', 'pan: last four');
select is((select r->>'field' from res where tag = 'pan11'), 'pan', 'pan: field echoed');
select ok((select r->'bank_account_id' = 'null'::jsonb from res where tag = 'pan11'), 'pan: no bank account id');
select is((select count(*)::int from audit.audit_log where action = 'payments.kyc_decrypt' and target_id = 'f1800000-0000-7000-8000-000000000011'), 1,
          'pan: exactly one audit row');
select is((select actor_role from audit.audit_log where action = 'payments.kyc_decrypt' and request_id = 'req-aaaaaaaa-01'), 'system', 'audit: system actor');
select is((select reason from audit.audit_log where action = 'payments.kyc_decrypt' and request_id = 'req-aaaaaaaa-01'), 'linked_account_create', 'audit: reason code');
select is((select after->>'actor_ref' from audit.audit_log where action = 'payments.kyc_decrypt' and request_id = 'req-aaaaaaaa-01'), 'worker:link-approved-sellers', 'audit: caller identity');
select is((select after->>'field' from audit.audit_log where action = 'payments.kyc_decrypt' and request_id = 'req-aaaaaaaa-01'), 'pan', 'audit: field name');
select is((select target_type from audit.audit_log where action = 'payments.kyc_decrypt' and request_id = 'req-aaaaaaaa-01'), 'parties.seller', 'audit: target');
select ok((select position('AQIDBAU' in to_jsonb(a)::text) = 0 and position('0102030405' in to_jsonb(a)::text) = 0 and position('\x0102' in to_jsonb(a)::text) = 0
             and position('ABCDE' in to_jsonb(a)::text) = 0
             from audit.audit_log a where a.action = 'payments.kyc_decrypt' and a.request_id = 'req-aaaaaaaa-01'),
          'audit: no ciphertext, no value anywhere in the row');

-- ---------- the staff user behind a manual trigger is recorded ----------
select lives_ok($$select api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000012', 'pan', 'linked_account_patch', 'edge:razorpay-link-seller', 'req-bbbbbbbb-02', 'f1800000-0000-7000-8000-000000000001')$$,
                'a live seller may be granted');
select is((select actor_id from audit.audit_log where request_id = 'req-bbbbbbbb-02'), 'f1800000-0000-7000-8000-000000000001'::uuid, 'audit: staff actor id recorded');

-- ---------- bank account: default is the verified primary; an explicit pending one works; another seller's is refused ----------
insert into res select 'bank11', api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000011', 'bank_account', 'linked_account_create', 'worker:link-approved-sellers', 'req-cccccccc-03');
select is((select r->>'bank_account_id' from res where tag = 'bank11'), 'f1800000-0000-7000-8000-000000000021', 'bank: default is the verified primary');
select is((select decode(r->>'enc', 'base64') from res where tag = 'bank11'), '\xaabbcc'::bytea, 'bank: its ciphertext');
select is((select r->>'last4' from res where tag = 'bank11'), '9012', 'bank: last four');
select is((api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000011', 'bank_account', 'linked_account_patch', 'worker:link-approved-sellers', 'req-dddddddd-04',
                                 null, 'f1800000-0000-7000-8000-000000000022'))->>'last4', '5555', 'bank: an explicit pending account of the seller');
select throws_ok($$select api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000011', 'bank_account', 'linked_account_patch', 'worker:link', 'req-eeeeeeee-05', null, 'f1800000-0000-7000-8000-000000000023')$$,
                 'P0001', 'not_found', 'bank: another seller''s account id is refused');
select is((select after->>'bank_account_id' from audit.audit_log where request_id = 'req-cccccccc-03'), 'f1800000-0000-7000-8000-000000000021', 'audit: bank account id recorded');
select ok((select position('qrvM' in to_jsonb(a)::text) = 0 and position('aabbcc' in lower(to_jsonb(a)::text)) = 0 from audit.audit_log a where a.request_id = 'req-cccccccc-03'),
          'audit: no bank ciphertext in the row');

-- ---------- refusals ----------
select throws_ok($$select api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000011', 'aadhaar', 'linked_account_create', 'worker:link', 'req-ffffffff-06')$$, 'P0001', 'invalid_input', 'a field other than pan and bank_account');
select throws_ok($$select api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000011', 'pan', 'Free text reason', 'worker:link', 'req-ffffffff-06')$$, 'P0001', 'invalid_input', 'a free-text reason');
select throws_ok($$select api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000011', 'pan', 'linked_account_create', 'X', 'req-ffffffff-06')$$, 'P0001', 'invalid_input', 'a bad actor reference');
select throws_ok($$select api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000011', 'pan', 'linked_account_create', 'worker:link', 'short')$$, 'P0001', 'invalid_input', 'a short request id');
select throws_ok($$select api.kyc_decrypt_grant(null, 'pan', 'linked_account_create', 'worker:link', 'req-ffffffff-06')$$, 'P0001', 'invalid_input', 'a null seller');
select throws_ok($$select api.kyc_decrypt_grant('f1800000-0000-7000-8000-0000000000ee', 'pan', 'linked_account_create', 'worker:link', 'req-ffffffff-06')$$, 'P0001', 'not_found', 'an absent seller');
select throws_ok($$select api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000013', 'pan', 'linked_account_create', 'worker:link', 'req-ffffffff-06')$$, 'P0001', 'invalid_state', 'a seller still in KYC');
select throws_ok($$select api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000014', 'pan', 'linked_account_create', 'worker:link', 'req-ffffffff-06')$$, 'P0001', 'invalid_state', 'a suspended seller');
select throws_ok($$select api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000015', 'pan', 'linked_account_create', 'worker:link', 'req-ffffffff-06')$$, 'P0001', 'field_missing', 'approved but no PAN stored');
select throws_ok($$select api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000015', 'bank_account', 'linked_account_create', 'worker:link', 'req-ffffffff-06')$$, 'P0001', 'not_found', 'approved but no bank account');
select is((select count(*)::int from audit.audit_log where request_id = 'req-ffffffff-06'), 0, 'a refusal for state or input writes no grant row');

-- ---------- the service role can run it ----------
set local role service_role;
select lives_ok($$select api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000011', 'pan', 'linked_account_create', 'edge:razorpay-link-seller', 'req-gggggggg-07')$$, 'service role: granted');
reset role;

-- ---------- the cap: an unapproved row is ignored, an approved row applies, a burst refuses and alerts once ----------
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('kyc.decrypt_max_per_minute', 'global', '1'::jsonb, 'int', tstzrange(now() - interval '1 day', now() + interval '1 day'), 'f1800000-0000-7000-8000-000000000001', 'pgTAP unapproved');
select is((api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000011', 'pan', 'linked_account_create', 'worker:link', 'req-hhhhhhhh-08'))->>'granted', 'true',
          'cap: an unapproved config row is ignored (the default applies)');
delete from platform.config_value where key = 'kyc.decrypt_max_per_minute';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
select 'kyc.decrypt_max_per_minute', 'global', to_jsonb(count(*)::int + 2), 'int', tstzrange(now() - interval '1 day', now() + interval '1 day'),
       'f1800000-0000-7000-8000-000000000001', 'f1800000-0000-7000-8000-000000000002', 'pgTAP approved cap'
  from audit.audit_log where action = 'payments.kyc_decrypt';
select is((api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000011', 'pan', 'linked_account_create', 'worker:link', 'req-iiiiiiii-09'))->>'granted', 'true', 'cap: call n+1 granted');
select is((api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000011', 'pan', 'linked_account_create', 'worker:link', 'req-iiiiiiii-10'))->>'granted', 'true', 'cap: call n+2 granted');
select is((api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000011', 'pan', 'linked_account_create', 'worker:link', 'req-iiiiiiii-11')), '{"granted": false, "reason": "rate_limited"}'::jsonb,
          'cap: the next call is refused, as an answer and not an error');
select is((select count(*)::int from audit.audit_log where action = 'payments.kyc_decrypt' and request_id = 'req-iiiiiiii-11'), 0, 'cap: the refused call is not recorded as a grant');
select is((select count(*)::int from audit.audit_log where action = 'payments.kyc_decrypt_refused' and request_id = 'req-iiiiiiii-11'), 1, 'cap: the refusal is audited');
select is((select count(*)::int from platform.outbox_event where event_type = 'payments.kyc_decrypt_burst'), 1, 'cap: one alert event');
select is((select payload->>'severity' from platform.outbox_event where event_type = 'payments.kyc_decrypt_burst'), 'critical', 'cap: the alert is critical');
select is((api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000012', 'pan', 'linked_account_create', 'worker:link', 'req-iiiiiiii-12'))->>'granted', 'false', 'cap: still refused for another seller');
select is((select count(*)::int from platform.outbox_event where event_type = 'payments.kyc_decrypt_burst'), 1, 'cap: a second refusal in the same minute does not flood the outbox');
select is((select count(*)::int from audit.audit_log where action = 'payments.kyc_decrypt_refused'), 2, 'cap: every refusal is audited');

-- ---------- the developer default (20) applies when no approved row exists ----------
delete from platform.config_value where key = 'kyc.decrypt_max_per_minute';
do $$
declare i int := 0; v jsonb;
begin
  loop
    v := api.kyc_decrypt_grant('f1800000-0000-7000-8000-000000000011', 'pan', 'linked_account_create', 'worker:link', 'req-jjjjjjjj-' || lpad(i::text, 2, '0'));
    exit when (v ->> 'granted') = 'false' or i > 60;
    i := i + 1;
  end loop;
end $$;
select is((select count(*)::int from audit.audit_log where action = 'payments.kyc_decrypt'), 20, 'default cap: exactly 20 grants a minute');
select is((select count(*)::int from platform.outbox_event where event_type = 'payments.kyc_decrypt_burst'), 1,
          'default cap: no new alert while a refusal of the same minute already exists');

select * from finish();
rollback;
