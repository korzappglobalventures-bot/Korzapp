# supabase/seed

`dev_demo.sql` is DEV-ONLY demo data (not a migration, never run it in production): 2 approved sellers
(seller 1 COD enabled, seller 2 COD disabled, both SELF delivery), 3 categories, 8 published products, 13 SKUs,
live listings, listing cards, placeholder media paths (`/demo/<slug>.jpg`), current prices and stock
(including low-stock SKUs and one out-of-stock SKU). It leaves the platform 1% commission and all tax data alone.
Run: `cd apps/worker && node _run-seed.mjs` (same connection helper as `_run-migrations.mjs`; one transaction,
prints row counts). Idempotent: fixed UUIDs plus `on conflict do nothing`, so re-running is safe.
Demo ids follow `dede<kind>-0000-7000-8000-<12 digit n>`: kind 0001 seller, 0002 owner user, 0003 approver user,
0004 warehouse, 0005 category, 0006 product, 0007 sku, 0008 listing, 0009 media. Sellers: `dede0001-0000-7000-8000-000000000001`
(Rangoli Home Studio, COD on) and `...0002` (Annapurna Pantry, COD off). SKU with plenty of stock (120 Brass Diya set):
`dede0007-0000-7000-8000-000000000003`; out-of-stock SKU (Besan Ladoo): `dede0007-0000-7000-8000-000000000009`.
Owner user ids have no auth user behind them. Test customers sign in with the test phone numbers.

## Admin test login (DEV ONLY)

`dev_admin.sql` links the sandbox test phone **9999900001** (E.164 `919999900001`; the hosted test-number list only
accepts ...0001 and ...0002, OTP `123456`) to a **platform** membership with role `ops_admin` (holds `orders.view`,
the permission the admin role gate checks), status `active`, `mfa_enrolled = false`. The same number is also the demo
seller 1 owner, so one login works in both the seller and admin apps. Idempotent; the number is linked only if its auth
user already exists. It also gives that auth user a placeholder email (`dev-admin@korza.invalid`): TOTP enrolment fails
for phone-only users (see DBSCHEMA C-32). Never run it in production; real admins must use a real authenticator app.

1. Open the admin app (http://localhost:5175) and sign in with 9999900001 and OTP `123456`. This creates the auth user
   if it is new. You will be refused by the role gate; that is expected.
2. Run the admin seed: `cd apps/worker && node _run-seed-admin.mjs` (gitignored scratch runner, a copy of
   `_run-seed.mjs` pointing at `dev_admin.sql`; it prints how many active `ops_admin` memberships exist, 0 means step 1
   was skipped). To recreate it: copy `_run-seed.mjs` and change `SEED_FILE` to `.../supabase/seed/dev_admin.sql`.
3. Sign in again (sign out first if needed). You land on the 2FA enrol screen, which shows a QR code and, under it,
   the secret as text in groups of four letters (select-all, copy it).
4. Compute the code: `node scripts/totp.mjs <secret>` (spaces are fine if you quote it, or paste it without spaces).
   Codes are 6 digits, 30 s period; `--watch` reprints each period. If few seconds remain, wait for the next code.
5. Enter the code to enrol. Later sign-ins use the verify screen: same command with the same secret (keep the secret
   in a scratch note; it is not shown again).
