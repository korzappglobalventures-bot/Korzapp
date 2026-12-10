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

## Dev guard and how to run the seed

`dev_demo.sql` starts with a guard: it raises (and the transaction aborts, so nothing is written) unless the database has the dev
marker, an inert `platform.config_value` row `env.name = "dev"` (unapproved, so no business code ever reads it). Insert it by hand,
once, on the hosted DEV project only. Never insert it on production or staging:

```sql
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange('2026-01-01+00', null),
        '00000000-0000-7000-8000-000000000001', 'DEV marker: allows supabase/seed/dev_demo.sql to run')
on conflict do nothing;
```

Run the seed without Docker: Supabase Dashboard of the dev project, SQL Editor, new query, paste the whole of `dev_demo.sql`, Run. The file is one `do $seed$ ... end $seed$;` block on purpose: the editor may split a script into separate statements, which would drop the temp tables the seed uses (42P01 `_demo_prod`). Do not add `begin`/`commit` or split it.

Test logins (sandbox OTP 123456, each added under Authentication > Providers > Phone > Test Phone Numbers on hosted):
`9999900001` seller owner (Rangoli), `9999900002` seller owner (Annapurna), `9999900003` admin, platform role `ops_admin`
(`orders.view`, `orders.override_status`, `sellers.kyc.review`, `sellers.suspend`, `delivery.exceptions`,
`delivery.mode_override`, `fraud.review`). A login is linked only if its auth user exists: sign in once, then re-run the seed.
The admin account enrols its own TOTP on first sign-in.

**Every admin account needs an email.** Supabase Auth uses the account email as the TOTP QR code label. A phone-only
account gets HTTP 500 `{"code":"unexpected_failure","message":"Error generating QR Code"}` on `POST /auth/v1/factors`, and
enrolment cannot start. The email is not used to sign in (admins sign in with phone OTP plus TOTP). The seed sets
`admin-test@korza.dev` on `9999900003` (only if the email is empty). The enrol screen now says "This admin account has no
email address..." for this case.
