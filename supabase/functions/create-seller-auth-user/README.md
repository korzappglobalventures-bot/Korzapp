# create-seller-auth-user

Field-agent-assisted onboarding, step 1: creates the seller's own phone-login account (GoTrue admin API, `phone_confirm: true`) and returns `{"user_id": "<uuid>"}`.
The agent then calls `api.create_seller_application(..., p_owner_user_id => user_id)`; the seller becomes the owner, `created_by` is the agent (DBSCHEMA C-53).

`POST /functions/v1/create-seller-auth-user` with `Authorization: Bearer <agent JWT>` and body `{"phone": "9876543210"}` (10 digits, or with 0 / 91 / +91).
Errors: `401 not_authenticated`, `403 forbidden`, `400 invalid_phone|invalid_input`, `409 phone_already_registered`, `502 upstream_error`, `500 server_misconfigured`.

Authorisation: the function asks `api.has_permission('sellers.onboard_assisted')` with the caller's own token (needs AAL2 for platform roles). Only then does it use the service role key.
The phone number is never logged. Settings: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (runtime), `ALLOWED_ORIGINS`.

Deploy (needs approval): `supabase functions deploy create-seller-auth-user` (keeps `verify_jwt` on), then set `ALLOWED_ORIGINS`.
Tests: `pnpm exec vitest run supabase/functions/create-seller-auth-user`. Typecheck: `pnpm exec tsc -p supabase/functions`.
