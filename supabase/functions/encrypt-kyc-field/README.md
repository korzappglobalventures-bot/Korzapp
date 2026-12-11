# encrypt-kyc-field

Turns a PAN or a bank account number into ciphertext so the plain value never reaches the database (DBSCHEMA C-41, C-53).

`POST /functions/v1/encrypt-kyc-field` with `Authorization: Bearer <user JWT>` and body `{"seller_id": "<uuid>", "field": "pan" | "bank_account", "value": "..."}`.
Response `200 {"enc": "<base64>", "last4": "234F", "key_id": "dev-1"}`; pass these to `api.update_seller_application` (`pan: {enc, last4, key_id}` or `bank: {..., account_enc: enc, account_last4: last4, key_id}`).
Errors: `401 not_authenticated`, `404 not_found`, `409 not_editable`, `400 invalid_pan|invalid_account_number|invalid_input`, `502 upstream_error`, `500 server_misconfigured`.

Envelope: AES-256-GCM, a fresh data key per value wrapped with the key-encryption key (`crypto.ts`); the field name is bound as associated data. There is no decrypt route.
Authorisation: `api.get_my_application(seller_id)` as the caller, and `can_edit` must be true. The value is never logged or echoed.

**Dev key only.** `APP_ENV` must be `dev` or `test`; otherwise the function refuses (500). No real PAN or bank numbers may be entered until AWS KMS and the secrets vault exist.
Settings: `SUPABASE_URL`, `SUPABASE_ANON_KEY` (runtime), `ALLOWED_ORIGINS`, `KYC_KEK_BASE64` (32 random bytes, base64), optional `KYC_KEK_ID` (default `dev-1`), `APP_ENV`.

Deploy (needs approval): `supabase secrets set APP_ENV=dev KYC_KEK_BASE64=<openssl rand -base64 32> ALLOWED_ORIGINS=...` then `supabase functions deploy encrypt-kyc-field`.
Tests: `pnpm exec vitest run supabase/functions/encrypt-kyc-field`. Typecheck: `pnpm exec tsc -p supabase/functions`.
