# encrypt-refund-field

Turns a customer's UPI id or bank account number (for the refund of a cash-on-delivery return) into ciphertext so the plain value never reaches the database or a log (docs/RETURNS-COD-PLAN.md section 1, DBSCHEMA C-286).

`POST /functions/v1/encrypt-refund-field` with `Authorization: Bearer <user JWT>` and body `{"return_id": "<uuid>", "kind": "upi" | "bank", "value": "..."}`.
Response `200 {"enc": "<base64>", "last4": "hdfc", "key_id": "dev-1"}`; pass these to `api.set_return_refund_destination`.
Errors: `401 not_authenticated`, `404 not_found`, `409 not_editable`, `400 invalid_upi|invalid_account_number|invalid_input`, `502 upstream_error`, `500 server_misconfigured|encrypt_failed`.

Called by the storefront's Server Action (server to server), so there is no CORS and no `ALLOWED_ORIGINS`.
Envelope v2 (`../_shared/kyc-envelope.ts`), field `refund_upi` or `refund_bank`, the return id bound as context. There is no decrypt route; the finance reveal function is a later slice.
Authorisation: `api.get_return_refund_destination(return_id)` as the caller; `applies` and `can_set` must both be true. The value is never logged or echoed.

**`APP_ENV`** is `dev`, `test` or `prod`; `prod` requires AWS KMS and refuses a local key (same rules and settings as `encrypt-kyc-field`). **No real UPI id or bank number may be entered until KMS is set up** (`docs/runbooks/kms-setup.md`).

Deploy (needs the owner's approval): `supabase functions deploy encrypt-refund-field` (the secrets `APP_ENV`, `KYC_KEK_BASE64`, `KYC_KEK_ID` are shared with `encrypt-kyc-field`).
Tests: `pnpm exec vitest run supabase/functions/encrypt-refund-field`. Typecheck: `pnpm exec tsc -p supabase/functions`.
