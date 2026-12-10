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
