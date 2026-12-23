# dev-otp-signin (DEV ONLY)

Lets **any Indian mobile number** sign in to the seller app on the dev project with the fixed test code `123456`. DBSCHEMA C-216, migration `0216`.

Supabase Auth cannot do this itself (a fixed code works only for a short list of test numbers, and the Send SMS hook cannot choose the code). So:

1. App calls `{action:"start", phone}`. Answer `{mode:"dev"}` or `{mode:"normal"}` (normal = use the SMS flow as before).
2. In dev mode the app asks for the code, then calls `{action:"verify", phone, code}`. If the code is right the function creates the user (or finds the one it made), sets a random password and returns `{password}` once. The app signs in with `signInWithPassword`.

Guards (every request, fail closed): `APP_ENV=dev`, `DEV_OTP_ENABLED=true`, the database dev marker (`api.dev_otp_marker`), and the account is new, carries `app_metadata.dev_otp`, or is an abandoned empty signup (never confirmed, never signed in, no role; `claimable`, migration `0219`). Any other account (real seller, staff, the fixed test numbers 9999900001 to 9999900004) always gets the normal SMS flow.

Settings: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (provided by the runtime), secrets `ALLOWED_ORIGINS` (exact seller origins, e.g. `http://localhost:5174` and the Vercel URL), `APP_ENV=dev`, `DEV_OTP_ENABLED=true`, optional `DEV_OTP_CODE`.
Seller app build flag: `VITE_DEV_OTP=1` (Vercel project variable for the seller app, and `.env.local` for localhost).

Deploy: `supabase functions deploy dev-otp-signin --no-verify-jwt --use-api`. Apply `0216` first.
**Before launch:** delete the function, its secrets, `VITE_DEV_OTP`, and drop `api.dev_otp_marker` / `api.dev_otp_user`.
Tests: `pnpm exec vitest run supabase/functions/dev-otp-signin`.
