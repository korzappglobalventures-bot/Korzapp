# Dev-only things: what must be off or gone before production

Written 2026-12-28 from the code and migrations in the repo (not from a look at any production system: none exists yet). Every line says where the thing lives, how to turn it off or remove it, and how to check. Tick each box and keep the evidence (a screenshot of the listing by NAME, never a secret value).

Two rules do most of the work, so check them first:

1. **The dev marker.** Every `dev_*` database function refuses with `dev_only` unless the row `platform.config_value` key `env.name`, scope `global`, value `"dev"` exists. **The production database must never hold that row.** Check A1.
2. **A fresh production project.** If production is a NEW Supabase project built from `supabase/migrations/` and no file in `supabase/seed/` is ever run, then most items below are only "inert code", not live data. If instead the hosted dev project is promoted to production, every item must be cleaned for real, and the list in section D applies in full. **This choice is open (CLAUDE.md, ARCHITECTURE); decide it before you start.**

## A. Database (run read-only checks in the SQL editor of the production project)

| # | Check | Expected | If not |
|---|---|---|---|
| A1 | `select count(*) from platform.config_value where key = 'env.name';` | 0 rows (or no row with value `"dev"`) | delete the row through the config desk or a reviewed migration; then A2 to A4 are inert |
| A2 | `select jobname from cron.job where jobname like 'dev-%' or jobname like 'courier-mock-%';` | none | `select cron.unschedule('dev-process-mock-refunds');` and `select cron.unschedule('courier-mock-tick');` (0044, 0212) |
| A3 | `select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('api','parties') and p.proname like 'dev\_%';` | none, or only functions you have decided to keep because the marker is absent | drop them in a reviewed migration (see list below) |
| A4 | `select value from platform.config_value where key = 'payments.pa_provider';` | an approved `razorpay` row, never `mock` | migration 0203 already refuses a mock payment intent in production once a `payments.model` row exists; see `docs/runbooks/razorpay-cutover.md` C04 and C07 |
| A5 | Users and roles made for testing: `select phone from auth.users where phone like '9199999000%';` and `select * from identity.staff_membership` for those users | none | delete or suspend them; they are fixed test numbers with the known OTP `123456` (0001 to 0004) |
| A6 | Demo data: `select id from parties.seller where id::text like 'dede0001-%';` | none | never run `supabase/seed/dev_demo*.sql`; remove if it was |
| A7 | Seed config rows: keys `maker.badge_validity_months`, `maker.renewal_window_days` (dev_maker_config), `returns.*` (dev_returns_config), `courier.enabled`, `courier.weight_bands` (dev_courier, labelled TEST) | only values the client approved | every config row in production needs two different real people (CLAUDE.md "business values") |
| A8 | Catalogue seed: 32 categories, 193 attribute rows from `dev_catalog_categories.sql` | only if the client approved the list | until approved it is a dev seed, not a migration; convert it to a migration after approval |

The dev-only database functions found in the migrations (drop in a reviewed migration if production is built from the same files):
`api.dev_simulate_payment` (0041), `api.dev_process_mock_refunds` (0044), `api.dev_courier_advance` (0212), `api.dev_flash_enabled`, `api.dev_flash_payout`, `api.dev_flash_settle_request`, `parties.dev_flash_settle`, `parties.dev_marker_present` (0214), `api.dev_otp_marker`, `api.dev_otp_user` (0216, 0219).

## B. Edge Functions and their secrets (Supabase project, list by NAME only)

| # | Item | Do |
|---|---|---|
| B1 | Edge Function `dev-otp-signin` | do not deploy to production; if it exists, `supabase functions delete dev-otp-signin`; remove secrets `DEV_OTP_ENABLED`, `DEV_OTP_CODE`, and set `APP_ENV` to the production value on the other functions |
| B2 | `APP_ENV` | must be `prod` on `encrypt-kyc-field` and the other functions that read it; in `prod` the KYC function requires KMS and refuses a key from the environment (`docs/runbooks/kms-setup.md`) |
| B3 | `KYC_KEK_BASE64`, `KYC_KEK_ID=dev-1` | must be ABSENT in production (a dev key). Real PAN and bank numbers stay forbidden until KMS and the threat note are approved |
| B4 | `HYPERLOCAL_MOCK_WEBHOOK_SECRETS`, `MOCK_PA_WEBHOOK_SECRET` | absent in production (the worker registers the mock payment provider only if the second is set) |
| B5 | `ALLOWED_ORIGINS` | production origins only; remove the two Vercel dev URLs and `http://localhost:5174` / `5175` |
| B6 | Edge Function `hyperlocal-webhook` | deployed to dev; in production it answers 500 for `?provider=mock` until the secret exists (fails closed); deploy only when a real partner contract exists |
| B7 | `delivery-proof-url` | written, never deployed; deploy only when the delivery-proof viewer is wanted |

## C. Apps (Vercel project variables, list by NAME only)

| # | Variable | App | Do |
|---|---|---|---|
| C1 | `PAYMENTS_MOCK_ENABLED` | storefront | must be unset. It turns on the mock pay page (set on the hosted dev storefront on 2026-12-19) |
| C2 | `VITE_DEV_OTP` | seller | must be unset or not `1` in the production build; it shows the any-number sign-in |
| C3 | `SITE_URL` | storefront | the real domain (default `http://localhost:3100`; wrong value breaks sitemap, canonical and hreflang) |
| C4 | `VITE_STOREFRONT_URL`, `HOME_REVALIDATE_ORIGINS` | admin, storefront | production origins only (default allows `http://localhost:5175`) |
| C5 | `STORAGE_SWEEP_ALLOW_DELETE`, `NOTIFY_*`, `SUPABASE_SERVICE_ROLE_KEY` | worker | leave `STORAGE_SWEEP_ALLOW_DELETE` unset until the owner has read a dry-run list; send messages only after DLT ids and a real provider (the sandbox provider sends nothing) |
| C6 | The test buttons "Pay me now (test)" and "Pay now (test)" | seller, admin | appear only while `api.dev_flash_enabled()` is true, so they vanish when A1 holds; confirm in the browser |
| C7 | Courier "Advance now" and test buttons | seller | same: they need the dev marker AND a mock courier account |

## D. If the hosted dev project becomes production (not recommended)

Everything in A to C, plus: delete all rows made by the seeds and by testing (sellers, products, orders, payments, ledger entries with mock references such as `mock_` and `FLASH...`, audit rows of role `dev_flash`); rotate every secret that was ever used in dev (service role key, `ALLOWED_ORIGINS`, KEK); remove the fixed test numbers in the Supabase Auth test-number list; re-check the Exposed schemas setting (`api`). A clean production project is simpler and safer.

## E. Also written elsewhere, kept in step

- `docs/runbooks/razorpay-cutover.md` (C04 mock flag and KMS, C07 payment model row, the go-live checks in admin Finance > Go-live).
- `docs/runbooks/kms-setup.md` and `docs/runbooks/kyc-decrypt-threat-note.md`.
- `docs/runbooks/hyperlocal-switch-on.md` (rider delivery) and `docs/runbooks/delivery-test-journey.md` (courier test guide).
- `supabase/functions/dev-otp-signin/README.md` ("Before launch": delete the function, its secrets, `VITE_DEV_OTP`, and drop `api.dev_otp_marker` / `api.dev_otp_user`).
- `docs/LAUNCH-READINESS.md` for the business gates (legal text, DLT, CA, counsel); this file covers only what the developers left switched on for testing.

## Sign-off

| Section | Checked by | Date | Evidence |
|---|---|---|---|
| A Database | | | |
| B Edge Functions | | | |
| C Apps | | | |
