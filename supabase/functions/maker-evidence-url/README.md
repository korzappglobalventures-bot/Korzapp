# maker-evidence-url

Mints a short-lived signed URL for one Verified Maker evidence photo (bucket `maker-evidence`, private, no client read policy).

`POST /functions/v1/maker-evidence-url` with `Authorization: Bearer <user JWT>` and body `{"verification_id": "<uuid>", "index": 0}`.
Response `200 {"url": "...", "expires_in": 60}`; errors `{"error": "not_authenticated|not_found|invalid_input|upstream_error|..."}`.

How it decides: it calls `api.access_maker_evidence(verification_id, index)` as the caller (their JWT). The database allows the seller's owner or staff with `sellers.verify_maker` (AAL2), and writes the audit row `parties.maker_evidence.view`. Only then does it
sign the exact path the database returned with the service role key. The path never comes from the request.

Settings (see `config.ts`): `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (all provided by the Edge runtime),
`ALLOWED_ORIGINS` (exact origins of the seller and admin apps), optional `MAKER_URL_TTL_SECONDS` (10 to 300, default 60).

Deploy (needs the owner's OK): `supabase functions deploy maker-evidence-url` (keeps `verify_jwt` on). It reuses the project secrets `ALLOWED_ORIGINS` already set for `kyc-document-url`; no secret changes.
Tests: `pnpm exec vitest run supabase/functions/maker-evidence-url`. Typecheck: `pnpm exec tsc -p supabase/functions`.
