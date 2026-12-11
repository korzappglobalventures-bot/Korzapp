# kyc-document-url

Mints a short-lived signed URL for one KYC document (bucket `kyc-documents`, private, no client read policy).

`POST /functions/v1/kyc-document-url` with `Authorization: Bearer <user JWT>` and body `{"document_id": "<uuid>"}`.
Response `200 {"url": "...", "expires_in": 60}`; errors `{"error": "not_authenticated|not_found|invalid_input|upstream_error|..."}`.

How it decides: it calls `api.access_kyc_document(document_id)` as the caller (their JWT). The database allows the seller's owner, the field agent
who created the seller (AAL2) or a reviewer with `sellers.kyc.review` (AAL2), and writes the audit row `parties.kyc_document.view`. Only then does it
sign the exact path the database returned with the service role key. The path never comes from the request.

Settings (see `config.ts`): `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (all provided by the Edge runtime),
`ALLOWED_ORIGINS` (exact origins of the seller and admin apps), optional `KYC_URL_TTL_SECONDS` (10 to 300, default 60).

Deploy (not done yet, needs approval): `supabase functions deploy kyc-document-url` (keeps `verify_jwt` on), then set `ALLOWED_ORIGINS`.
Tests: `pnpm exec vitest run supabase/functions/kyc-document-url`. Typecheck: `pnpm exec tsc -p supabase/functions`.
