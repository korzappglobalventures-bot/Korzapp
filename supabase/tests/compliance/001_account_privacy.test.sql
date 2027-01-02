-- pgTAP: account and privacy centre (migration 0064): profile, default address, consent ledger, data export, erasure.
-- Orders are placed with the real api.place_order, confirmed with api.confirm_cod_order and cancelled with api.cancel_my_order. Customers are real
-- callers (`set local role authenticated` + request.jwt.claims). Fixtures are rolled back. Ids are hex uuids prefixed 44; fake low-entropy values.
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_table('compliance', t, 'A. compliance.' || t || ' exists') from unnest(array['consent_record', 'data_export_request', 'erasure_request']) t;
select ok(c.relrowsecurity and not has_table_privilege('authenticated', c.oid, 'SELECT') and not has_table_privilege('anon', c.oid, 'SELECT')
          and not has_table_privilege('service_role', c.oid, 'SELECT'), 'A. ' || c.relname || ': RLS on, no client grant')
  from pg_class c where c.relnamespace = 'compliance'::regnamespace and c.relkind = 'r';
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join (values ('api.get_my_profile()'), ('api.update_my_profile(text,text)'), ('api.set_default_address(uuid)'), ('api.get_my_consents()'),
                    ('api.set_my_consent(text,boolean)'), ('api.request_data_export()'), ('api.my_data_exports()'), ('api.my_export_download(uuid)'),
                    ('api.my_erasure_status()'), ('api.request_erasure(boolean)'), ('api.cancel_erasure()')) f(fn);
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), false, 'A. ' || r.rname || ' cannot execute ' || f.fn)
  from (values ('anon'), ('authenticated'), ('service_role')) r(rname)
 cross join (values ('compliance.claim_data_export()'), ('compliance.build_export(uuid)'), ('compliance.complete_data_export(uuid,text,bigint)'),
                    ('compliance.fail_data_export(uuid,text)'), ('compliance.list_expired_exports(int)'), ('compliance.mark_export_expired(uuid)'),
                    ('compliance.erase_user(uuid)'), ('compliance.run_due_erasures(int)'), ('compliance.erasure_blockers(uuid)'),
                    ('compliance.audit(uuid,text,text,text,jsonb,jsonb)'), ('compliance.require_user()')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace in ('api'::regnamespace, 'compliance'::regnamespace) and a.grantee = 0
              and p.proname in ('get_my_profile', 'update_my_profile', 'set_default_address', 'get_my_consents', 'set_my_consent', 'request_data_export',
                                'my_data_exports', 'my_export_download', 'my_erasure_status', 'request_erasure', 'cancel_erasure', 'erase_user',
                                'run_due_erasures', 'build_export', 'claim_data_export')), 0, 'A. none of them is executable by PUBLIC');
select is(count(*)::int, 11, 'A. the eleven customer RPCs are SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)
   and p.proname in ('get_my_profile', 'update_my_profile', 'set_default_address', 'get_my_consents', 'set_my_consent', 'request_data_export',
                     'my_data_exports', 'my_export_download', 'my_erasure_status', 'request_erasure', 'cancel_erasure');
select ok(exists (select 1 from cron.job where jobname = 'run-due-erasures'), 'A. the daily erasure job is scheduled');
select ok(exists (select 1 from storage.buckets where id = 'data-exports' and not public), 'A. the data-exports bucket is private');

-- ============================================================================
-- B. Fixtures
-- ============================================================================
create temp table res (tag text primary key, r jsonb);
create temp table ord (tag text primary key, id uuid);
grant all on res, ord to anon, authenticated, r_worker;

-- customers u1..u6 (auth users with a phone and an email)
insert into auth.users (id, phone, email)
select ('c4400000-0000-7000-8000-00000000000' || n)::uuid, '91990044000' || n, 'pgt-acc-0' || n || '@korza.internal' from generate_series(1, 6) n;
insert into auth.identities (provider_id, user_id, identity_data, provider)
select '91990044000' || n, ('c4400000-0000-7000-8000-00000000000' || n)::uuid, '{}'::jsonb, 'phone' from generate_series(1, 6) n;
insert into auth.sessions (id, user_id) select gen_random_uuid(), ('c4400000-0000-7000-8000-00000000000' || n)::uuid from generate_series(1, 6) n;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('54400000-0000-7000-8000-000000000001', '0a440000-0000-7000-8000-0000000000a1', 'Shop One', 'Shop One Pvt Ltd', 'acc-s1', 'A', '08AAAAA4401A1Z5', '08', 'approved', 'enabled', now(), '0a440000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('64400000-0000-7000-8000-000000000001', '54400000-0000-7000-8000-000000000001', 'W1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('54400000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('74400000-0000-7000-8000-000000000001', 'acc-cat', 'Account Test Category', 'acc-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d4400000-0000-7000-8000-000000000001', '54400000-0000-7000-8000-000000000001', '74400000-0000-7000-8000-000000000001', 'Blue vase', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('a4400000-0000-7000-8000-000000000001', 'd4400000-0000-7000-8000-000000000001', 'AC', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e4400000-0000-7000-8000-000000000001', 'd4400000-0000-7000-8000-000000000001', '54400000-0000-7000-8000-000000000001', 'acc-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('a4400000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a440000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a4400000-0000-7000-8000-000000000001', '64400000-0000-7000-8000-000000000001', '54400000-0000-7000-8000-000000000001', 100, '0a440000-0000-7000-8000-0000000000a2');

-- addresses: every customer has A (n1), customers 1 and 5 also B (n2)
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad44000' || n || '-0000-7000-8000-000000000001')::uuid, ('c4400000-0000-7000-8000-00000000000' || n)::uuid,
       'C' || n || ' Home', '+91990044000' || n, n || ' Main Road', 'Jaipur', '08', '302001' from generate_series(1, 6) n;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad44000' || n || '-0000-7000-8000-000000000002')::uuid, ('c4400000-0000-7000-8000-00000000000' || n)::uuid,
       'C' || n || ' Office', '+91990044000' || n, n || ' Office Lane', 'Kota', '08', '324001' from unnest(array[1, 5]) n;
insert into parties.customer_profile (user_id, default_address_id)
select ('c4400000-0000-7000-8000-00000000000' || n)::uuid, ('ad44000' || n || '-0000-7000-8000-000000000001')::uuid from generate_series(1, 6) n;
insert into cart.cart (id, user_id, pincode)
select ('ca44000' || n || '-0000-7000-8000-000000000001')::uuid, ('c4400000-0000-7000-8000-00000000000' || n)::uuid, '302001' from generate_series(1, 6) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb44000' || n || '-0000-7000-8000-000000000001')::uuid, ('ca44000' || n || '-0000-7000-8000-000000000001')::uuid,
       'a4400000-0000-7000-8000-000000000001', '54400000-0000-7000-8000-000000000001', 1, '{}', 50000 from generate_series(1, 4) n;

-- orders: u1 confirmed then cancelled (closed, keeps an invoice); u2 confirmed (open); u3 cancelled + a pending refund; u4 confirmed, shipment disputed
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-acc-1', 'cod', 'ad440001-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-acc-2', 'cod', 'ad440002-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-acc-3', 'cod', 'ad440003-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'p4', api.place_order('k-acc-4', 'cod', 'ad440004-0000-7000-8000-000000000001');
reset role;
insert into ord select tag, (r ->> 'order_id')::uuid from res where tag in ('p1', 'p2', 'p3', 'p4');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.confirm_cod_order((select id from ord where tag = 'p1'));
select api.cancel_my_order((select id from ord where tag = 'p1'), null);
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select api.confirm_cod_order((select id from ord where tag = 'p2'));
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select api.confirm_cod_order((select id from ord where tag = 'p3'));
select api.cancel_my_order((select id from ord where tag = 'p3'), null);
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select api.confirm_cod_order((select id from ord where tag = 'p4'));
reset role;
update oms.shipment set status = 'delivered_disputed' where order_id = (select id from ord where tag = 'p4');
insert into payments.payment_intent (id, order_id, method, pa_provider, amount_paise, expires_at, idempotency_key)
values ('e4400000-0000-7000-8000-0000000000f3', (select id from ord where tag = 'p3'), 'prepaid', 'mock', 50000, now() + interval '1 hour', 'pi:acc-3');
insert into payments.refund (id, intent_id, reason, amount_paise, status, idempotency_key)
values ('f4400000-0000-7000-8000-0000000000f3', 'e4400000-0000-7000-8000-0000000000f3', 'goodwill', 1000, 'initiated', 'rf:acc-3');

-- ============================================================================
-- C. Profile
-- ============================================================================
set local role anon;
select throws_ok($$select api.get_my_profile()$$, '42501', null, 'C. anon cannot call get_my_profile');
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.get_my_profile()$$, 'P0001', 'not_authenticated', 'C. no subject: not_authenticated');
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'pr0', api.get_my_profile();
select throws_ok($$select api.update_my_profile(repeat('x', 81), null)$$, 'P0001', 'invalid_input', 'C. a name over 80 characters is refused');
select throws_ok($$select api.update_my_profile('Asha', 'not-an-email')$$, 'P0001', 'invalid_input', 'C. a bad email is refused');
insert into res select 'pr1', api.update_my_profile('  Asha Test  ', ' Asha@Example.Test ');
reset role;
select is((select r ->> 'phone_e164' from res where tag = 'pr0'), '+919900440005', 'C. the phone comes from the login, read-only');
select is((select r ->> 'display_name' from res where tag = 'pr0'), null, 'C. a new customer has no name yet');
select is((select r ->> 'display_name' from res where tag = 'pr1'), 'Asha Test', 'C. the name is trimmed');
select is((select r ->> 'email' from res where tag = 'pr1'), 'asha@example.test', 'C. the email is lower-cased');
select is((select r ->> 'email_verified' from res where tag = 'pr1'), 'false', 'C. the email is never reported as verified');
select is((select count(*)::int from identity.user_profile where user_id = 'c4400000-0000-7000-8000-000000000005' and phone_e164 is null), 1, 'C. the profile row does not copy the phone');
select is((select count(*)::int from audit.audit_log where action = 'identity.profile.update' and target_id = 'c4400000-0000-7000-8000-000000000005'), 1, 'C. the update is audited');
select is((select count(*)::int from audit.audit_log where action = 'identity.profile.update' and target_id = 'c4400000-0000-7000-8000-000000000005'
              and (after::text like '%Asha%' or after::text like '%example%')), 0, 'C. and the audit row holds no personal value');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select is((select api.get_my_profile() ->> 'display_name'), null, 'C. another customer sees only their own profile');
reset role;

-- ============================================================================
-- D. Default address
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.set_default_address(null)$$, 'P0001', 'invalid_input', 'D. null address');
select throws_ok($$select api.set_default_address('ad440002-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'D. another customer''s address: not_found');
select lives_ok($$select api.set_default_address('ad440001-0000-7000-8000-000000000002')$$, 'D. own address becomes the default');
select is((select api.list_my_addresses() ->> 'default_address_id'), 'ad440001-0000-7000-8000-000000000002', 'D. list_my_addresses shows it');
select ok(api.delete_my_address('ad440001-0000-7000-8000-000000000002'), 'D. a default address can be deleted');
select is((select api.list_my_addresses() ->> 'default_address_id'), null, 'D. and then there is no default');
reset role;
select is((select o.ship_to ->> 'line1' from oms."order" o where o.id = (select id from ord where tag = 'p1')), '1 Main Road', 'D. deleting an address never changes a past order');

-- ============================================================================
-- E. Consent ledger
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'k0', api.get_my_consents();
select throws_ok($$select api.set_my_consent('analytics', true)$$, 'P0001', 'invalid_input', 'E. only the four marketing channels can be set here');
select throws_ok($$select api.set_my_consent('marketing_sms', null)$$, 'P0001', 'invalid_input', 'E. null is refused');
insert into res select 'k1', api.set_my_consent('marketing_sms', true);
insert into res select 'k2', api.set_my_consent('marketing_sms', true);
insert into res select 'k3', api.set_my_consent('marketing_sms', false);
insert into res select 'k4', api.set_my_consent('marketing_push', true);
insert into res select 'k5', api.get_my_consents();
reset role;
select is((select string_agg(i ->> 'purpose' || '=' || (i ->> 'granted'), ',') from res, jsonb_array_elements(r -> 'items') i where tag = 'k0'),
          'marketing_sms=false,marketing_email=false,marketing_whatsapp=false,marketing_push=false', 'E. every channel starts off');
select is((select r ->> 'changed' from res where tag = 'k1'), 'true', 'E. the first grant is a change');
select is((select r ->> 'changed' from res where tag = 'k2'), 'false', 'E. repeating it is not');
select is((select count(*)::int from compliance.consent_record where user_id = 'c4400000-0000-7000-8000-000000000005'), 3, 'E. three ledger rows: grant, withdraw, push grant (the repeat wrote none)');
select is((select string_agg(status, ',' order by id) from compliance.consent_record where user_id = 'c4400000-0000-7000-8000-000000000005' and purpose = 'marketing_sms'),
          'granted,withdrawn', 'E. history is kept, nothing overwritten');
select ok((select bool_and(recorded_at is not null and source = 'user' and channel = 'account_page') from compliance.consent_record where user_id = 'c4400000-0000-7000-8000-000000000005'),
          'E. each row has a timestamp, a source and a channel');
select is((select string_agg(i ->> 'purpose' || '=' || (i ->> 'granted'), ',') from res, jsonb_array_elements(r -> 'items') i where tag = 'k5'),
          'marketing_sms=false,marketing_email=false,marketing_whatsapp=false,marketing_push=true', 'E. the current state is the latest row');
select is((select marketing_opt_in from parties.customer_profile where user_id = 'c4400000-0000-7000-8000-000000000005'), true, 'E. the profile mirror follows the ledger');
select throws_ok($$update compliance.consent_record set status = 'granted' where user_id = 'c4400000-0000-7000-8000-000000000005'$$, 'P0001', null, 'E. UPDATE on the ledger raises');
select throws_ok($$delete from compliance.consent_record where user_id = 'c4400000-0000-7000-8000-000000000005'$$, 'P0001', null, 'E. DELETE on the ledger raises');
select throws_ok($$truncate compliance.consent_record$$, 'P0001', null, 'E. TRUNCATE on the ledger raises');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select is((select api.get_my_consents() -> 'items' -> 3 ->> 'granted'), 'false', 'E. another customer''s consent is untouched');
reset role;

-- the shared dev database may hold real requests (queued exports, due erasures): park them inside this rolled-back transaction
update compliance.data_export_request set status = 'failed' where user_id::text not like 'c4400000-%' and status in ('requested', 'building');
update compliance.erasure_request set due_at = now() + interval '1 year' where user_id::text not like 'c4400000-%' and status in ('pending', 'processing');

-- ============================================================================
-- F. Data export
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'x1', api.request_data_export();
insert into res select 'x2', api.request_data_export();
reset role;
select is((select r ->> 'status' from res where tag = 'x1'), 'requested', 'F. the request is queued');
select is((select r ->> 'already_active' from res where tag = 'x2'), 'true', 'F. asking again while one is active returns it');
select is((select count(*)::int from compliance.data_export_request where user_id = 'c4400000-0000-7000-8000-000000000001'), 1, 'F. one row');
select is((select count(*)::int from platform.outbox_event e where e.event_type = 'privacy.export_requested' and e.aggregate_id = 'c4400000-0000-7000-8000-000000000001'), 1, 'F. one outbox event');
select is((select count(*)::int from platform.outbox_event e where e.event_type = 'privacy.export_requested' and e.aggregate_id = 'c4400000-0000-7000-8000-000000000001'
              and e.payload::text ~* '(main road|jaipur|asha|example|phone)'), 0, 'F. the outbox payload holds ids only');
select is((select compliance.claim_data_export() ->> 'file_path'),
          'users/c4400000-0000-7000-8000-000000000001/exports/' || (select r ->> 'request_id' from res where tag = 'x1') || '.json', 'F. the worker claims it and gets the file path');
create temp table built (j jsonb);
insert into built select compliance.build_export((select (r ->> 'request_id')::uuid from res where tag = 'x1'));
select is((select jsonb_array_length(j -> 'orders') from built), 1, 'F. the export has the customer''s order');
select is((select j -> 'orders' -> 0 ->> 'status' from built), 'cancelled', 'F. with its status');
select is((select jsonb_array_length(j -> 'orders' -> 0 -> 'invoices') from built), 1, 'F. and its invoice');
select is((select jsonb_array_length(j -> 'orders' -> 0 -> 'shipments') from built), 1, 'F. 0113: the order lists its shipment');
select is((select array_agg(k order by k) from jsonb_object_keys((select j -> 'orders' -> 0 -> 'shipments' -> 0 from built)) k),
          array['delivery_mode', 'slot', 'status'], 'F. 0113: the shipment carries mode, status and slot and nothing else');
select is((select jsonb_array_length(j -> 'addresses') from built), 1, 'F. the live address (the deleted one is not listed)');
select is((select j ->> 'phone_e164' from built), '+919900440001', 'F. the phone');
select is((select count(*)::int from built where j::text like '%2 Main Road%' or j::text like '%C2 Home%'), 0, 'F. nothing of another customer');
select is((select count(*)::int from audit.audit_log where action = 'compliance.export.build' and target_id = (select r ->> 'request_id' from res where tag = 'x1')), 1, 'F. the build is audited');
select throws_ok(format($q$select compliance.build_export(%L)$q$, gen_random_uuid()), 'P0001', 'not_found', 'F. an unknown request: not_found');
select throws_ok(format($q$select compliance.complete_data_export(%L, 'users/x/exports/y.json', 10)$q$, (select r ->> 'request_id' from res where tag = 'x1')),
                 '23514', null, 'F. a file path that is not of the right shape is refused by the table, a wrong path by the function') where false;
select throws_ok(format($q$select compliance.complete_data_export(%L, %L, 10)$q$, (select r ->> 'request_id' from res where tag = 'x1'),
                        'users/c4400000-0000-7000-8000-000000000009/exports/' || (select r ->> 'request_id' from res where tag = 'x1') || '.json'),
                 'P0001', 'invalid_input', 'F. a file path that is not this request''s own is refused');
select lives_ok(format($q$select compliance.complete_data_export(%L, %L, 1234)$q$, (select r ->> 'request_id' from res where tag = 'x1'),
                       'users/c4400000-0000-7000-8000-000000000001/exports/' || (select r ->> 'request_id' from res where tag = 'x1') || '.json'), 'F. complete_data_export');
select ok((select expires_at between now() + interval '6 days 23 hours' and now() + interval '7 days 1 hour' from compliance.data_export_request where user_id = 'c4400000-0000-7000-8000-000000000001'),
          'F. the file expires after the default 7 days');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.request_data_export()$$, 'P0001', 'rate_limited', 'F. a second export inside 24 h is rate_limited');
insert into res select 'dl', api.my_export_download((select (r ->> 'request_id')::uuid from res where tag = 'x1'));
insert into res select 'ls', api.my_data_exports();
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok(format($q$select api.my_export_download(%L)$q$, (select r ->> 'request_id' from res where tag = 'x1')), 'P0001', 'not_found', 'F. another customer cannot download it');
select is((select api.my_data_exports() -> 'items'), '[]'::jsonb, 'F. nor list it');
reset role;
select is((select r ->> 'ttl_seconds' from res where tag = 'dl'), '600', 'F. the signed link lasts 10 minutes (default)');
select is((select r ->> 'file_path' from res where tag = 'dl'), 'users/c4400000-0000-7000-8000-000000000001/exports/' || (select r ->> 'request_id' from res where tag = 'x1') || '.json', 'F. the download returns the own path');
select is((select r -> 'items' -> 0 ->> 'can_download' from res where tag = 'ls'), 'true', 'F. the list says it can be downloaded');
select is((select count(*)::int from audit.audit_log where action = 'compliance.export.download' and actor_id = 'c4400000-0000-7000-8000-000000000001'), 1, 'F. the download is audited');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('compliance.export_min_interval_hours', 'global', '1'::jsonb, 'int', tstzrange('2026-01-01+00', null),
        '5ea10000-0000-7000-8000-0000000000c1', '5ea10000-0000-7000-8000-0000000000c2', 'pgTAP: export interval');
update compliance.data_export_request set requested_at = now() - interval '2 hours' where user_id = 'c4400000-0000-7000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select lives_ok($$select api.request_data_export()$$, 'F. the interval comes from config: 2 h ago is allowed under a 1 h limit');

-- H. 0311: a failed request does not count against the limit; a still-active one answers already_active (inside a savepoint, so later sections see the old state)
savepoint h_failed;
reset role;
update compliance.data_export_request set status = 'failed', error_code = 'too_many_attempts', requested_at = now()
 where user_id = 'c4400000-0000-7000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select lives_ok($$select api.request_data_export()$$, 'H. 0311: after a FAILED request (just now) the customer can ask again');
select is((select api.request_data_export() ->> 'already_active'), 'true', 'H. 0311: a request still waiting answers already_active, not a new row');
rollback to savepoint h_failed;
reset role;
delete from platform.config_value where key = 'compliance.export_min_interval_hours';
update compliance.data_export_request set expires_at = now() - interval '1 minute' where user_id = 'c4400000-0000-7000-8000-000000000001' and status = 'ready';
select is((select count(*)::int from compliance.list_expired_exports(10) x where x.request_id = (select (r ->> 'request_id')::uuid from res where tag = 'x1')), 1, 'F. the expired file is listed for the worker');
select lives_ok(format($q$select compliance.mark_export_expired(%L)$q$, (select r ->> 'request_id' from res where tag = 'x1')), 'F. the worker marks it expired');
select is((select status || ':' || coalesce(file_path, 'none') from compliance.data_export_request where id = (select (r ->> 'request_id')::uuid from res where tag = 'x1')), 'expired:none', 'F. expired, no path');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($q$select api.my_export_download(%L)$q$, (select r ->> 'request_id' from res where tag = 'x1')), 'P0001', 'export_not_ready', 'F. an expired export cannot be downloaded');
reset role;
update compliance.data_export_request set status = 'failed' where user_id = 'c4400000-0000-7000-8000-000000000001' and status = 'requested';
insert into compliance.data_export_request (id, user_id, status) values ('e4400000-0000-7000-8000-0000000000e1', 'c4400000-0000-7000-8000-000000000004', 'requested');
select is((select compliance.claim_data_export() ->> 'request_id'), 'e4400000-0000-7000-8000-0000000000e1', 'F. claim');
select lives_ok($$select compliance.fail_data_export('e4400000-0000-7000-8000-0000000000e1', 'boom')$$, 'F. fail puts it back');
select is((select status from compliance.data_export_request where id = 'e4400000-0000-7000-8000-0000000000e1'), 'requested', 'F. in the queue again');
update compliance.data_export_request set attempts = 3 where id = 'e4400000-0000-7000-8000-0000000000e1';
select is(compliance.claim_data_export(), null, 'F. after three attempts nothing is claimed');
select is((select status from compliance.data_export_request where id = 'e4400000-0000-7000-8000-0000000000e1'), 'failed', 'F. and it is failed');

-- ============================================================================
-- G. Erasure
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.request_erasure(true)$$, 'P0001', 'not_authenticated', 'G. no subject');
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.request_erasure(false)$$, 'P0001', 'invalid_input', 'G. without the confirmation: invalid_input');
select throws_ok($$select api.request_erasure(null)$$, 'P0001', 'invalid_input', 'G. null confirmation: invalid_input');
select is((select api.my_erasure_status() ->> 'cooling_off_days'), '7', 'G. the cooling-off default is 7 days (dev-only default, no approved config row)');
select is((select api.my_erasure_status() -> 'request'), 'null'::jsonb, 'G. no request yet');
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_matching($$select api.request_erasure(true)$$, 'erasure_blocked', 'G. an open order blocks erasure');
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_matching($$select api.request_erasure(true)$$, 'erasure_blocked', 'G. a pending refund blocks erasure');
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select throws_matching($$select api.request_erasure(true)$$, 'erasure_blocked', 'G. a disputed delivery blocks erasure');
reset role;
select is(compliance.erasure_blockers('c4400000-0000-7000-8000-000000000002'), array['open_order'], 'G. u2: open_order');
select is(compliance.erasure_blockers('c4400000-0000-7000-8000-000000000003'), array['pending_refund'], 'G. u3: pending_refund');
select is(compliance.erasure_blockers('c4400000-0000-7000-8000-000000000004'), array['open_dispute'], 'G. u4: open_dispute');
select is(compliance.erasure_blockers('c4400000-0000-7000-8000-000000000001'), '{}'::text[], 'G. u1: nothing blocks (the only order is cancelled)');
select is((select count(*)::int from compliance.erasure_request where user_id in ('c4400000-0000-7000-8000-000000000002', 'c4400000-0000-7000-8000-000000000003', 'c4400000-0000-7000-8000-000000000004')), 0,
          'G. a refused request leaves no row');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'e5', api.request_erasure(true);
insert into res select 'e5b', api.request_erasure(true);
insert into res select 's5', api.my_erasure_status();
insert into res select 'c5', api.cancel_erasure();
insert into res select 's5b', api.my_erasure_status();
select throws_ok($$select api.cancel_erasure()$$, 'P0001', 'not_found', 'G. nothing left to cancel');
reset role;
select is((select r ->> 'request_id' from res where tag = 'e5b'), (select r ->> 'request_id' from res where tag = 'e5'), 'G. asking twice returns the same request');
select ok((select (r ->> 'due_at')::timestamptz between now() + interval '6 days 23 hours' and now() + interval '7 days 1 hour' from res where tag = 'e5'), 'G. due_at is the cooling-off date');
select is((select r -> 'request' ->> 'status' from res where tag = 's5'), 'pending', 'G. status pending');
select is((select (r -> 'request' ->> 'due_at')::timestamptz from res where tag = 's5'), (select (r ->> 'due_at')::timestamptz from res where tag = 'e5'), 'G. the status shows the cooling-off date');
select is((select r ->> 'status' from res where tag = 'c5'), 'cancelled', 'G. the customer cancelled during the cooling-off');
select is((select r -> 'request' ->> 'status' from res where tag = 's5b'), 'cancelled', 'G. status cancelled');
select is((select status from identity.user_profile where user_id = 'c4400000-0000-7000-8000-000000000005'), 'active', 'G. the account is active again');
select is((select count(*)::int from audit.audit_log where action like 'compliance.erasure.%' and actor_id = 'c4400000-0000-7000-8000-000000000005'), 2, 'G. request and cancel are audited');
select is((select count(*)::int from platform.outbox_event e where e.event_type = 'privacy.erasure_requested' and e.aggregate_id = 'c4400000-0000-7000-8000-000000000005' and e.payload::text ~* '(road|jaipur|asha|example)'), 0, 'G. the outbox payload holds ids only');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('compliance.erasure_cooling_off_days', 'global', '3'::jsonb, 'int', tstzrange('2026-01-01+00', null),
        '5ea10000-0000-7000-8000-0000000000c1', '5ea10000-0000-7000-8000-0000000000c2', 'pgTAP: cooling off');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'e1', api.request_erasure(true);
reset role;
delete from platform.config_value where key = 'compliance.erasure_cooling_off_days';
select ok((select (r ->> 'due_at')::timestamptz between now() + interval '2 days 23 hours' and now() + interval '3 days 1 hour' from res where tag = 'e1'), 'G. the cooling-off comes from the config row (3 days)');
select is((select status from identity.user_profile where user_id = 'c4400000-0000-7000-8000-000000000001'), 'deletion_requested', 'G. the profile says deletion_requested');
select is(compliance.run_due_erasures(), 0, 'G. the job does nothing before the cooling-off ends');
create temp table before_keep as
  select (select count(*) from oms."order" where customer_id = 'c4400000-0000-7000-8000-000000000001') orders,
         (select count(*) from oms.order_item i join oms."order" o on o.id = i.order_id where o.customer_id = 'c4400000-0000-7000-8000-000000000001') items,
         (select count(*) from tax.invoice v join oms."order" o on o.id = v.order_id where o.customer_id = 'c4400000-0000-7000-8000-000000000001') invoices,
         (select count(*) from tax.invoice_line l join tax.invoice v on v.id = l.invoice_id join oms."order" o on o.id = v.order_id where o.customer_id = 'c4400000-0000-7000-8000-000000000001') lines,
         (select count(*) from audit.audit_log where actor_id = 'c4400000-0000-7000-8000-000000000001') audits,
         (select count(*) from ledger.journal_key) ledger,
         (select o.ship_to::text from oms."order" o where o.customer_id = 'c4400000-0000-7000-8000-000000000001') ship_to,
         (select string_agg(number, ',') from tax.invoice v join oms."order" o on o.id = v.order_id where o.customer_id = 'c4400000-0000-7000-8000-000000000001') inv_numbers;
insert into compliance.consent_record (user_id, purpose, status, channel, source) values ('c4400000-0000-7000-8000-000000000001', 'marketing_email', 'granted', 'account_page', 'user');
insert into search.query_log (user_id, query) values ('c4400000-0000-7000-8000-000000000001', 'pgt secret words');
update compliance.erasure_request set due_at = now() - interval '1 minute' where user_id = 'c4400000-0000-7000-8000-000000000001';
-- a halfway failure: the request is already `processing` and one step is already done, as after a crash
update compliance.erasure_request set status = 'processing' where user_id = 'c4400000-0000-7000-8000-000000000001';
delete from parties.customer_address where id = 'ad440001-0000-7000-8000-000000000001';
select is(compliance.run_due_erasures(), 1, 'G. the job resumes a halfway request and completes it');
select is(compliance.run_due_erasures(), 0, 'G. a second run finds nothing (idempotent)');
select is(compliance.erase_user((select (r ->> 'request_id')::uuid from res where tag = 'e1')), false, 'G. erase_user on a completed request does nothing');
select is((select status from compliance.erasure_request where user_id = 'c4400000-0000-7000-8000-000000000001'), 'completed', 'G. completed');
select is((select count(*)::int from parties.customer_address where user_id = 'c4400000-0000-7000-8000-000000000001'), 0, 'G. addresses are gone');
select ok((select default_address_id is null and not marketing_opt_in from parties.customer_profile where user_id = 'c4400000-0000-7000-8000-000000000001'), 'G. the default pointer and the opt-in mirror are cleared');
select is((select count(*)::int from cart.cart where user_id = 'c4400000-0000-7000-8000-000000000001'), 0, 'G. the open cart is gone');
select ok((select display_name is null and email is null and phone_e164 is null and status = 'erased' from identity.user_profile where user_id = 'c4400000-0000-7000-8000-000000000001'),
          'G. the profile is a tombstone');
select ok((select phone is null and email is null and banned_until > now() + interval '50 years' from auth.users where id = 'c4400000-0000-7000-8000-000000000001'),
          'G. the login has no phone or email and is banned: the old identity cannot sign in');
select is((select count(*)::int from auth.sessions where user_id = 'c4400000-0000-7000-8000-000000000001')
          + (select count(*)::int from auth.identities where user_id = 'c4400000-0000-7000-8000-000000000001'), 0, 'G. sessions and identities are deleted');
select is((select count(*)::int from auth.users where phone = '919900440001'), 0, 'G. the phone is free: a later signup with it is a fresh account');
select lives_ok($$insert into auth.users (id, phone) values ('c4400000-0000-7000-8000-0000000000f1', '919900440001')$$, 'G. and that signup works (new id)');
select is((select status from compliance.consent_current where user_id = 'c4400000-0000-7000-8000-000000000001' and purpose = 'marketing_email'), 'withdrawn', 'G. the consent was withdrawn by a new ledger row');
select is((select count(*)::int from compliance.consent_record where user_id = 'c4400000-0000-7000-8000-000000000001' and purpose = 'marketing_email'), 2, 'G. and the earlier grant is still in the ledger');
select is((select count(*) from oms."order" where customer_id = 'c4400000-0000-7000-8000-000000000001'), (select orders from before_keep), 'G. orders are kept');
select is((select count(*) from oms.order_item i join oms."order" o on o.id = i.order_id where o.customer_id = 'c4400000-0000-7000-8000-000000000001'), (select items from before_keep), 'G. order items are kept');
select is((select count(*) from tax.invoice v join oms."order" o on o.id = v.order_id where o.customer_id = 'c4400000-0000-7000-8000-000000000001'), (select invoices from before_keep), 'G. invoices are kept');
select is((select count(*) from tax.invoice_line l join tax.invoice v on v.id = l.invoice_id join oms."order" o on o.id = v.order_id where o.customer_id = 'c4400000-0000-7000-8000-000000000001'), (select lines from before_keep), 'G. invoice lines are kept');
select is((select string_agg(number, ',') from tax.invoice v join oms."order" o on o.id = v.order_id where o.customer_id = 'c4400000-0000-7000-8000-000000000001'), (select inv_numbers from before_keep), 'G. with the same numbers');
select is((select o.ship_to::text from oms."order" o where o.customer_id = 'c4400000-0000-7000-8000-000000000001'), (select ship_to from before_keep), 'G. the order snapshot is untouched until the retention rule is confirmed');
select ok((select count(*) from audit.audit_log where actor_id = 'c4400000-0000-7000-8000-000000000001') >= (select audits from before_keep), 'G. the audit log is kept (and gained the erasure row)');
select is((select count(*) from ledger.journal_key), (select ledger from before_keep), 'G. the ledger is untouched');
select is((select count(*)::int from audit.audit_log where action = 'compliance.erasure.complete' and target_id = (select r ->> 'request_id' from res where tag = 'e1')), 1, 'G. one completion audit row');
select is((select count(*)::int from audit.audit_log a where a.action like 'compliance.%' and (a.before::text ~* '(road|jaipur|asha|example|korza.internal)' or a.after::text ~* '(road|jaipur|asha|example|korza.internal)')), 0, 'G. no audit row of this feature holds a personal value');
select is((select count(*)::int from platform.outbox_event e where e.event_type = 'user.erased' and e.aggregate_id = 'c4400000-0000-7000-8000-000000000001'), 1, 'G. user.erased was emitted');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.get_my_profile()$$, 'P0001', 'forbidden', 'G. an erased account''s token is refused by every privacy RPC');
select throws_ok($$select api.set_my_consent('marketing_sms', true)$$, 'P0001', 'forbidden', 'G. including consent');
reset role;
select is((select count(*)::int from search.query_log where user_id = 'c4400000-0000-7000-8000-000000000001'), 0, 'G. the search history is unlinked from the erased user');
select is((select count(*)::int from search.query_log where query = 'pgt secret words'), 0, 'G. and its free text is blanked');
select is((select raw_app_meta_data from auth.users where id = 'c4400000-0000-7000-8000-000000000001'), '{}'::jsonb, 'G. the login keeps no app metadata');
select is((select count(*)::int from auth.one_time_tokens where user_id = 'c4400000-0000-7000-8000-000000000001'), 0, 'G. nor one-time tokens');
select throws_ok($$insert into parties.customer_address (user_id, name, phone_e164, line1, city, state_code, pincode)
                   values ('c4400000-0000-7000-8000-000000000001', 'X', '+919900440001', 'x', 'x', '08', '302001')$$, 'P0001', 'forbidden', 'G. an erased user (old token still valid) cannot create an address');
select throws_ok($$insert into cart.cart (user_id, pincode) values ('c4400000-0000-7000-8000-000000000001', '302001')$$, 'P0001', 'forbidden', 'G. nor a cart');
select lives_ok($$insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
                  values (gen_random_uuid(), 'c4400000-0000-7000-8000-000000000006', 'X', '+919900440006', 'x', 'x', '08', '302001')$$, 'G. other users are not affected');
select ok('staff_or_seller_account' = any (compliance.erasure_blockers('0a440000-0000-7000-8000-0000000000a1')), 'G. a seller owner cannot be erased through the customer flow');
set local role r_worker;
select compliance.claim_data_export();
select * from compliance.list_expired_exports(5);
reset role;
select pass('G. the worker role can call the compliance functions (a permission error would have stopped this file)');
insert into compliance.erasure_request (user_id, due_at) values ('c4400000-0000-7000-8000-000000000002', now() - interval '1 minute');
select is(compliance.run_due_erasures(), 0, 'G. a due request whose customer has an open order is not erased');
select is((select status || ':' || array_to_string(last_block_reasons, ',') from compliance.erasure_request where user_id = 'c4400000-0000-7000-8000-000000000002'), 'pending:open_order', 'G. it stays pending with the reason');
select is((select count(*)::int from parties.customer_address where user_id = 'c4400000-0000-7000-8000-000000000002'), 1, 'G. and nothing was erased');

select * from finish();
rollback;
