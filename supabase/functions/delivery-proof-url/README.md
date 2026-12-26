# delivery-proof-url

Mints a short-lived signed URL for one delivery proof photo (bucket `delivery-proof`, private; staff have no storage read policy).

`POST /functions/v1/delivery-proof-url` with `Authorization: Bearer <user JWT>` and body `{"shipment_id": "<uuid>"}`.
Response `200 {"url": "...", "expires_in": 60}`; errors `{"error": "not_authenticated|not_found|invalid_input|upstream_error|..."}`.

How it decides: it calls `api.access_delivery_proof(shipment_id)` as the caller (their JWT). The database allows staff with `delivery.exceptions` (AAL2) and writes the audit row `logistics.delivery_proof.view`. Only then does it
sign the exact path the database returned with the service role key. The path never comes from the request.

Settings (see `config.ts`): `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (all provided by the Edge runtime),
`ALLOWED_ORIGINS` (exact origins of the admin app), optional `PROOF_URL_TTL_SECONDS` (10 to 300, default 60).

**Written, NOT deployed** (wave 3, lane 3C item 3). Deploy needs the owner's OK: `supabase functions deploy delivery-proof-url` (keeps `verify_jwt` on). It reuses the project secret `ALLOWED_ORIGINS` already set for `kyc-document-url`; no secret changes.
Tests: `pnpm exec vitest run supabase/functions/delivery-proof-url`. Typecheck: `pnpm exec tsc -p supabase/functions`.
