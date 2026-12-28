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

> **Two admin test logins exist, on purpose.** `9999900003` is seeded by `dev_demo.sql` (below). `9999900001` is also a
> platform `ops_admin` through `dev_admin.sql` (above), on top of being the Rangoli seller owner. Either works; both need
> an email on the auth user and enrol their own TOTP.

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

## Verified Maker config (DEV ONLY)

`dev_maker_config.sql` inserts the two approved config rows the Verified Maker review needs on a dev database:
`maker.badge_validity_months` = 12 and `maker.renewal_window_days` = 30 (dev value; optional in production). It refuses to
run unless the dev marker row `env.name = "dev"` exists. **In production** approving a request fails with
`config_missing` until two different real staff members create and approve `maker.badge_validity_months` (12 is the
client's decision of 2026-12-14); a migration cannot create an approved row. Run it with a one-file scratch runner
like `_run-seed.mjs`.

## Checkout zones seed (DEV ONLY)

`dev_demo_zones.sql` (needs `dev_demo.sql` first) adds one separate shop, **Zone Test Studio** (`dede0001-0000-7000-8000-000000000021`): SELF with one active zone [302001], PICKUP, cut-off 17:00, two slots, and the product `demo-zone-test-lamp`. It exists for `tests/e2e/checkout-zones.spec.ts` (migration 0109) and leaves demo sellers 1 and 2 untouched. Run it like the others (a copy of `_run-seed.mjs` pointing at the file). Idempotent; refuses to run without the dev marker row.

`dev_demo_zones_cleanup.sql` undoes the e2e run: it archives the Zone Test Studio product and soft-deletes the two addresses the spec adds to the demo customer. The shop, its zone and the COD order the spec placed stay (orders are never deleted). Same dev guard.

## Category tree and attributes (DEV ONLY draft)

`dev_catalog_categories.sql` adds 40 categories (18 top-level groups in all, Artificial jewellery (only artificial, no real gold or silver) has 8 sub-categories such as Rings and Earrings: Food and snacks, Fashion, Home decor, Kitchen and dining, Furniture, Bedding and home furnishing, Cleaning and household, Puja and festival, Handicrafts, Beauty and personal care, Health and wellness, Stationery and books, Toys and games, Gifts and hampers, Electronics and accessories, Pet supplies, Plants and gardening, and the old Rider walk test last), a Hindi name for each (draft, `docs/hindi-review/hindi-strings-categories.csv`) and about 190 attribute rows (for example FSSAI number, veg or non-veg, net quantity and shelf life on food; fabric and fit on clothes; warranty and box contents on electronics). Same dev guard as `dev_demo.sql`. Idempotent (`on conflict do nothing`), so a re-run never overwrites a change made in admin Catalog governance. It does not deactivate or move any existing category and leaves `restricted` false and sets `required_licences` to `{fssai}` on the 8 packaged food categories only (see the file header). Run: `supabase db query --linked -f supabase/seed/dev_catalog_categories.sql`. The list is a draft until the client approves it (PHASES section 15 #60); then it becomes a migration.

## Demo diet and material (DEV ONLY)

`dev_demo_attributes.sql` fills `diet` (the three food products of Annapurna Pantry, all Vegetarian) and `material` (six handicraft and home-decor products of the two demo shops: Jute, Cotton, Brass, Wood, Ceramic, Wood) on the demo products, so the filters on category, shop and search pages (0283, 0285) show choices on the development database. It changes only those attributes (merged into the existing ones), creates nothing and refuses to run without the dev marker. No demo category defines `gender`, so no demo product has one. Run: `supabase db query --linked -f supabase/seed/dev_demo_attributes.sql` (applied to hosted dev 2026-12-28).

## Demo egg cake and clothing (DEV ONLY)

`dev_demo_bake_wear.sql` adds a third demo shop, "Bake and Wear Demo" (slug `demo-bake-and-wear`, SELF and PICKUP, no zone, Kota pickup point), with three published products: Egg Sponge Cake 500 g (category `bakery-cakes`, diet "Contains egg"), Cotton Kurti, Women's (`womens-clothing`, gender Women, material Cotton) and Cotton Shirt, Men's (`mens-clothing`, gender Men, material Cotton). They give the diet and gender filters (0283, 0285) a second choice. A separate shop so the other e2e specs' counts for demo shops 1 and 2 do not change. The products have NO photo (the card shows its plain placeholder). Needs `dev_demo.sql` and `dev_catalog_categories.sql` first; refuses without the dev marker; idempotent. Run: `supabase db query --linked -f supabase/seed/dev_demo_bake_wear.sql` (applied to hosted dev 2026-12-28).
