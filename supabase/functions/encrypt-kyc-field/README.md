# encrypt-kyc-field

Turns a PAN or a bank account number into ciphertext so the plain value never reaches the database (DBSCHEMA C-41, C-53).

`POST /functions/v1/encrypt-kyc-field` with `Authorization: Bearer <user JWT>` and body `{"seller_id": "<uuid>", "field": "pan" | "bank_account", "value": "..."}`.
Response `200 {"enc": "<base64>", "last4": "234F", "key_id": "dev-1"}`; pass these to `api.update_seller_application` (`pan: {enc, last4, key_id}` or `bank: {..., account_enc: enc, account_last4: last4, key_id}`).
Errors: `401 not_authenticated`, `404 not_found`, `409 not_editable`, `400 invalid_pan|invalid_account_number|invalid_input`, `502 upstream_error`, `500 server_misconfigured`.

Envelope v2 (`../_shared/kyc-envelope.ts`): AES-256-GCM, a fresh data key per value wrapped by a `KeyWrapper` (`../_shared/kms.ts`: AWS KMS in production, a local key in dev and test); the field and the seller are bound as context. There is no decrypt route; the library `decryptKycField` (`../_shared/kyc-decrypt.ts`) is for the S4 function only. DBSCHEMA C-180.
Authorisation: `api.get_my_application(seller_id)` as the caller, and `can_edit` must be true. The value is never logged or echoed.

**`APP_ENV`** is `dev`, `test` or `prod`; anything else refuses (500). `prod` requires AWS KMS (`KYC_KMS_KEY_ID`, `KYC_KMS_KEY_LABEL`, `KYC_KMS_REGION`, `KYC_KMS_ENCRYPT_ACCESS_KEY_ID`, `KYC_KMS_ENCRYPT_SECRET_ACCESS_KEY`) and refuses to start if `KYC_KEK_BASE64` exists. Dev and test may use the local key (`KYC_KEK_BASE64`, optional `KYC_KEK_ID`, default `dev-1`). No real PAN or bank numbers may be entered until the owner has done `docs/runbooks/kms-setup.md` and approved the threat note.
Settings: `SUPABASE_URL`, `SUPABASE_ANON_KEY` (runtime), `ALLOWED_ORIGINS`, `APP_ENV`, and the key settings above.

Deploy (needs approval): `supabase secrets set APP_ENV=dev KYC_KEK_BASE64=<openssl rand -base64 32> ALLOWED_ORIGINS=...` then `supabase functions deploy encrypt-kyc-field`.
Tests: `pnpm exec vitest run supabase/functions/encrypt-kyc-field`. Typecheck: `pnpm exec tsc -p supabase/functions`.
