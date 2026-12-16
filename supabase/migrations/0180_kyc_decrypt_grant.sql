-- 0180_kyc_decrypt_grant
-- Source: docs/RAZORPAY-PLAN.md F2 (items 2 to 4, 7) and J "S4a"; docs/runbooks/kyc-decrypt-threat-note.md; docs/DBSCHEMA.md 4, 21.4, 21.5, 24, C-180;
--         docs/05-system-design.md section 28 (PII), D7 (outbox).
-- Depends on 0002 (audit.audit_log, audit.masked_key, platform.config_value), 0010 (platform.emit_outbox_event), 0046 and 0053 (pan_enc, pan_key_id,
--         account_no_enc, account_key_id), 0080 (bank change), 0170 (the grant pattern of api.enqueue_payment_webhook).
-- NUMBERING NOTE: this lane was reserved 0172; hyperlocal H2 took 0172 and its plan names 0173 and 0174 for H3 and H4, so this slice uses 0180, inside the
-- Payments range (0170 to 0189), and C-180. See DBSCHEMA C-180.
--
-- WHAT THIS ADDS (slice S4a: the security build behind linked-account onboarding; nothing here calls a provider or AWS)
--   api.kyc_decrypt_grant(seller, field, reason, actor_ref, request_id, actor_user, bank_account_id)
--     The ONLY database path that hands out KYC ciphertext. SERVICE ROLE (and postgres) only: a leaked browser token cannot run it. It returns the
--     CIPHERTEXT and its key label, never a plain value (the database never has one); the Edge Function decrypts through KMS (supabase/functions/_shared).
--     In ONE transaction it
--       (a) checks the seller exists (not_found) and is in a state that may be linked (invalid_state): ASSUMPTION, the statuses 'approved' and 'live'
--           (0046): a seller in KYC, rejected, suspended, closed, warned or on hold gets nothing. 'warned' and 'on_hold' are excluded on purpose until the
--           owner decides whether those sellers may still be linked or have a bank PATCHed (PHASES 15 #40, #41 say those edges are not built);
--       (b) applies a decrypt-per-minute cap read from the config key kyc.decrypt_max_per_minute. DEVELOPER DEFAULT 20 PER MINUTE ACROSS ALL SELLERS (a
--           technical safety value, not a business rule; no config row is seeded; an approved global row with a whole number 1 to 1000 replaces it).
--           The window counts granted audit rows of the last 60 seconds. A burst is NOT an error (an error would roll back its own evidence): it writes a
--           'payments.kyc_decrypt_refused' audit row, emits ONE outbox event 'payments.kyc_decrypt_burst' (severity critical) per minute, and answers
--           {granted:false, reason:'rate_limited'};
--       (c) writes the audit row 'payments.kyc_decrypt' (actor = the system actor passed in plus the staff user behind it when there is one, seller, field
--           name, reason code, request id, key label, bank account id). NEVER a value, a ciphertext or a key. Concurrent calls take one advisory lock so
--           the cap cannot be beaten by parallel requests.
--   audit.masked_key gains the names of the ciphertext and key fields so that no audit diff can ever carry them (the safety-net trigger masks by KEY name;
--   0046 introduced pan_enc, which was not masked).
--
-- Error codes (P0001): invalid_input, not_found, invalid_state, field_missing.
set lock_timeout = '5s';

-- ===== 1. audit masking: the ciphertext fields can never appear in an audit diff =====
insert into audit.masked_key (key) values
  ('pan_enc'), ('account_no_enc'), ('account_enc'), ('enc'), ('ciphertext'), ('plaintext'), ('dek'), ('wrapped_dek')
on conflict do nothing;

-- ===== 2. the grant =====
create function api.kyc_decrypt_grant(
  p_seller_id uuid, p_field text, p_reason text, p_actor_ref text, p_request_id text,
  p_actor_user uuid default null, p_bank_account_id uuid default null
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  c_default_cap constant int := 20;           -- DEVELOPER DEFAULT (technical safety value, see header)
  v_cap     int := c_default_cap;
  v_cfg     int;
  v_used    int;
  v_status  text;
  v_enc     bytea;
  v_key_id  text;
  v_last4   text;
  v_bank_id uuid;
begin
  if p_seller_id is null or p_field is null or p_field not in ('pan', 'bank_account')
     or p_reason is null or p_reason !~ '^[a-z][a-z0-9_]{2,47}$'
     or p_actor_ref is null or p_actor_ref !~ '^[a-z0-9][a-z0-9_.:-]{2,63}$'
     or p_request_id is null or p_request_id !~ '^[A-Za-z0-9._:-]{8,64}$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('payments.kyc_decrypt', 0));

  select s.status into v_status from parties.seller s where s.id = p_seller_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_status not in ('approved', 'live') then raise exception 'invalid_state' using errcode = 'P0001'; end if;

  -- the field and its ciphertext (read before the cap so a missing field is a plain refusal)
  if p_field = 'pan' then
    select s.pan_enc, s.pan_key_id, s.pan_last4::text into v_enc, v_key_id, v_last4 from parties.seller s where s.id = p_seller_id;
  else
    if p_bank_account_id is not null then
      select b.id, b.account_no_enc, b.account_key_id, b.account_last4::text into v_bank_id, v_enc, v_key_id, v_last4
        from parties.seller_bank_account b
       where b.id = p_bank_account_id and b.seller_id = p_seller_id and b.status in ('pending', 'verified');
    else
      select b.id, b.account_no_enc, b.account_key_id, b.account_last4::text into v_bank_id, v_enc, v_key_id, v_last4
        from parties.seller_bank_account b
       where b.seller_id = p_seller_id and b.status in ('verified', 'pending')
       order by (b.status = 'verified' and b.is_primary) desc, (b.status = 'verified') desc, b.created_at desc limit 1;
    end if;
    if v_bank_id is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  end if;
  if v_enc is null or v_key_id is null or v_last4 is null then raise exception 'field_missing' using errcode = 'P0001'; end if;

  -- the cap (approved global row, else the developer default)
  select (c.value #>> '{}')::int into v_cfg
    from platform.config_value c
   where c.key = 'kyc.decrypt_max_per_minute' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,4}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_cfg is not null and v_cfg between 1 and 1000 then v_cap := v_cfg; end if;

  select count(*)::int into v_used from audit.audit_log a
   where a.action = 'payments.kyc_decrypt' and a.at > now() - interval '1 minute';
  if v_used >= v_cap then
    -- evidence of every refusal; ONE alert per minute so a loop cannot flood the outbox
    if not exists (select 1 from audit.audit_log a where a.action = 'payments.kyc_decrypt_refused' and a.at > now() - interval '1 minute') then
      perform platform.emit_outbox_event('payments', 'kyc_decrypt', 'payments.kyc_decrypt_burst',
        jsonb_build_object('severity', 'critical', 'cap_per_minute', v_cap, 'granted_last_minute', v_used, 'actor_ref', p_actor_ref), p_actor_user);
    end if;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, after)
    values (p_actor_user, 'system', 'payments.kyc_decrypt_refused', 'parties.seller', p_seller_id::text, p_reason, p_request_id,
            jsonb_build_object('field', p_field, 'actor_ref', p_actor_ref, 'cap_per_minute', v_cap, 'granted_last_minute', v_used));
    return jsonb_build_object('granted', false, 'reason', 'rate_limited');
  end if;

  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, after)
  values (p_actor_user, 'system', 'payments.kyc_decrypt', 'parties.seller', p_seller_id::text, p_reason, p_request_id,
          jsonb_build_object('field', p_field, 'actor_ref', p_actor_ref, 'key_id', v_key_id, 'bank_account_id', v_bank_id));

  return jsonb_build_object(
    'granted', true, 'field', p_field, 'seller_id', p_seller_id,
    'enc', replace(encode(v_enc, 'base64'), E'\n', ''),     -- encode() wraps lines at 76 characters; the Edge Function wants one string
    'key_id', v_key_id, 'last4', v_last4, 'bank_account_id', v_bank_id);
end $$;

-- Owned by the migrating role like api.enqueue_payment_webhook (0170) and api.access_kyc_document (0047): it inserts into audit.audit_log and calls
-- platform.emit_outbox_event. Only the Edge Function's service-role key (and postgres, for tests and the owner) may run it. No browser or module role.
revoke all on function api.kyc_decrypt_grant(uuid, text, text, text, text, uuid, uuid) from public, anon, authenticated;
grant usage on schema api to service_role;   -- 0001 granted api usage to anon/authenticated only; Edge Functions call this RPC as service_role over REST (idempotent; hosted projects already have it)
grant execute on function api.kyc_decrypt_grant(uuid, text, text, text, text, uuid, uuid) to service_role, postgres;

comment on function api.kyc_decrypt_grant(uuid, text, text, text, text, uuid, uuid) is
  'DBSCHEMA C-180: service-role only. Returns KYC ciphertext + key label for ONE field of ONE approved or live seller, after a per-minute cap, and writes the audit row in the same transaction. Never a plain value.';
