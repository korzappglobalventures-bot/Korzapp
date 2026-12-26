# Wave 3 brief: class B (each item = a small backend piece + its screen)

Read this whole page, then `CLAUDE.md`, `docs/RULES.md`, `docs/DBSCHEMA.md` §4 / §24, `docs/runbooks/parallel-lanes.md`,
`tools/ui-audit/MISSING.md` (section B) and `tools/ui-audit/WAVE2-BRIEF.md` (UI rules, i18n, tests: all still apply).
The owner approved class B and said: **take the recommended best decision**. Where a choice is technical, decide and log it.
Where it needs a business value or a legal text, build the mechanism with NO value seeded and say so (CLAUDE.md rule 6).

## Setup
- You are in your own git worktree. Create the branch `ui/wave3-<area>` from `main` (it already holds wave 2).
  `pnpm install --frozen-lockfile`. Small commits, each ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Do NOT push, do NOT touch `main`, do NOT deploy Edge Functions.
- **Hosted dev database (project `jdcnfxvvqmokionjwcxn`) is allowed for exactly this:** apply YOUR OWN migration files, and run
  pgTAP in rolled-back transactions. Tools live in the main checkout (they read its gitignored `.env`; never print or copy
  credentials):
  - run a SQL file, rolled back: `node C:/Users/user/Desktop/Korzapp/apps/worker/_q.mjs <abs path to .sql>`
  - apply and record one migration: `node C:/Users/user/Desktop/Korzapp/apps/worker/_q.mjs <abs path> --commit`, then record
    the version AND name by hand in `supabase_migrations.schema_migrations` (read how `0185` / `0203` were recorded in
    CLAUDE.md and `docs/runbooks/parallel-lanes.md` rule 4; your number is below the highest applied, so it is out of order
    on purpose; first check the effects are really missing)
  - pgTAP: `TESTS_DIR=<your worktree>/supabase/tests node C:/Users/user/Desktop/Korzapp/apps/worker/_run-tests.mjs <filter>`
  - read-only status: `node scripts/db/migration-status.mjs`
  - Before applying, run the migration once ROLLED BACK. Apply only after your pgTAP file passes in a rolled-back run.
  - Hosted dev already holds approved `returns.*` config rows etc.; fixtures that collide are known (CLAUDE.md). Never delete
    or edit existing rows. Create test rows only inside rolled-back transactions.
  - Never seed a business value (a limit, a rate, a day count, a threshold). Config keys you read get NO row; the code
    must behave safely with no row, and the screen must say it is not set.
- Number your migrations and `C-n` rows ONLY from your reserved range (below). A replaced function starts from its LATEST
  text on `main` (grep `supabase/migrations` for the newest file that defines it), never the file that created it.
  Each migration: header comment (what, why, C-n), RLS and grants like the neighbouring ones, `api.*` RPCs gated on a
  permission key that already exists or a new one added like `0112` / `0127` did (identity/001 counts keys: update it).
  Each gets a pgTAP file under `supabase/tests/<module>/` that pins the key set of every returned object, the refusals
  (anon, wrong role, wrong seller, no permission, no AAL2 where staff) and one happy path.
- Add each deviation or new table as a `| C-n |` row at the END of the table in `docs/DBSCHEMA.md` §29.1 (it is tracked:
  `git add -u docs/DBSCHEMA.md`). Update `docs/PHASES.md` §15 only for a new open decision (next free number after the
  highest). New docs files need `git add -f`.
- Money, tax, GST on anything new: stay at the existing placeholder (0) and mark `[VERIFY - CA]`. No real provider calls.
- Privacy: any new personal data goes into the privacy export (`compliance.build_export`) and the erasure step, replaced from
  the LATEST text; add their tests. Anything user text shown to others is plain text, length-capped, rate-limited.
- Ports for dev servers and E2E (never use 3100, 3600, 3610, 3710-3712, 5174, 5175, 5374, 5375, 5474, 5475, 5574, 5575,
  5674, 5675, 5774, 5775, 5874, 5875): see your lane below.
- The seller dashboard (`apps/seller/src/features/dashboard/**`, route `/`) is OFF LIMITS (a teammate owns it).
- Stop only processes you started.

## Verification (every worker)
1. `pnpm exec tsc --noEmit` for every app you touched and for `packages/ui`; vitest for touched apps and
   `@korza/i18n` (the Hindi glossary rules apply); eslint and prettier on changed files.
2. pgTAP for each new file, rolled back, all passing; also re-run the pgTAP of the modules whose functions you replaced.
3. New and changed screens get cases in the matching `tests/e2e/a11y-*` spec on the mock backend (axe, en and hi where the
   app has Hindi, phone and wide, loading / error / empty / forbidden). Then the whole project for your app once at the end
   (`E2E_SIGNED_IN_FULL=1 E2E_ONLY=<app> ... playwright test -c playwright.signed-in.config.ts`, see WAVE2-BRIEF) or, for
   the storefront, build + capture + `scripts/checks/first-load-js.mjs` (budget 170 KB; the product page has 0.1 KB left:
   new product-page UI must be server-rendered or lazy, check the number).
4. Hindi drafts for new strings in `docs/hindi-review/hindi-strings-wave3-<area>.csv`
   (`key,en,hi_draft,note`; `git add -f`). Glossary: `docs/HINDI-GLOSSARY.md`.
5. Update the `CLAUDE.md`-style facts in your final report (what is built, applied to hosted dev or not, what is NOT built).
   Do not edit `CLAUDE.md` yourself (the integrator does).

## Report back (final message)
Commits; per item: done / partly / skipped with the reason; each migration with its number, C-n, whether it is applied to
hosted dev and the pgTAP result; strings and the Hindi CSV; test results; items that need an owner decision or a business
value; anything you replaced that another lane might also replace.

## Lanes

### 3A storefront (`ui/wave3-storefront`; migrations 0220 to 0229; C-223 to C-232; dev port 3620; E2E not needed)
You own: `apps/storefront/**`, `packages/ui` product components, and the functions `api.get_cart`, `api.checkout_preview`,
`api.get_product`, `api.list_product_reviews`. You must NOT replace `api.get_shop`, `parties.delivery_offer`,
`api.place_order` (another lane owns delivery_offer; place_order stays untouched).
1. **Customer in-app notification inbox** (bell in the header Account menu, `/account/inbox`, unread count, mark read, mark
   all read, en and hi). Source: order and return and ticket events the customer already gets by outbox. Plain
   one-line messages built from event data, no new business text beyond neutral status sentences. Capped list, keyset
   paging, retention config key with no row (no row = keep 90 days as a technical default, say so).
2. **Credit note view** for a customer's return (read RPC over the existing zero-tax credit notes; page and print style like
   the invoice; GST stays `[VERIFY - CA]`).
3. **Rider and courier modes and the fee on the product page delivery card**: show, for the visitor's pincode, each mode the
   shop offers now and its fee through the existing `parties.delivery_offer` / `parties.delivery_fee` (read only; no promise
   date). Must not break the product-page JS budget.
4. **Seller rating on the shop page**: a read RPC `api.get_shop_rating(slug)` (average and count of PUBLISHED product
   reviews of that shop, same rounding as cards; none = no block). Do not edit `get_shop`.
5. **Cart and checkout warnings**: a line whose category is switched off (`catalog.category.active`), and a shop whose home
   delivery is paused (the existing blocked-shop output of the checkout preview), shown in the cart before checkout in
   plain words, with the line still removable.
6. **Helpful votes on reviews** ("Helpful" button, one vote per signed-in person per review, not on your own review, count
   shown, rate limited, privacy export and erasure; never changes a rating).
7. **Ticket attachments** (customer, up to 3 images, size cap as a technical default, private bucket + the orphan-sweep rule
   + test, signed read only for the ticket parties and staff through the existing storage-policy style). Skip and report if
   it needs an Edge Function.
Skipped on purpose (decision or vendor): size and colour filters (no attribute rows, client decision), return pickup slot,
devices list, email verification, review photos.

### 3B seller (`ui/wave3-seller`; migrations 0230 to 0239; C-233 to C-242; E2E ports 5974/5975)
You own: `apps/seller/**` (not the dashboard), seller RPCs, `parties.delivery_offer` (only you replace it this wave),
`api.get_shop` (only you replace it; add keys, keep the existing key set, update its pgTAP pin), and you may make small edits to
`apps/storefront/src/features/shop/**` (shop page) and the storefront seller card ONLY for the new shop fields; another worker
also edits the shop page for a rating block: keep your hunk separate.
1. **Made-to-order lead time and daily capacity**: per product, the seller sets lead days and an optional daily order
   capacity (seller-chosen values, nothing seeded); the product page shows a "ready by" date computed from the lead time
   (server-side, IST helpers `parties.ist_*`); checkout refuses over-capacity with a plain error. Storefront display is a
   small server-rendered line.
2. **Low-stock alerts and auto-pause at zero**: per-product threshold set by the seller (no default), in-app seller
   notification (existing `notify.seller_notification` kinds, add one) once per crossing; optional "pause at zero" switch per
   product (off by default). No SMS/WhatsApp.
3. **Performance page** (`/performance`, linked from More): read RPC over the seller's own orders: orders, cancellation
   and return counts, on-time share only where a source exists (otherwise "not available"), review average. Windows 7/30/90
   days, IST. No invented targets or grades.
4. **Store holiday mode**: seller sets from-date and to-date and a short message; shop page and product pages show a plain
   notice; during it `parties.delivery_offer` offers no delivery for that shop (so checkout shows the existing blocked
   state); the seller can end it early. A switch you add must not hide the shop's listings. Return policy text is NOT part of
   this (legal; skip).
5. **Pickup hours** (text per weekday, seller-set) on the store profile and the shop page and the pickup option.
6. **Brand rename and delete** for the seller's own unverified, unused brands (a delete of a brand in use is refused; rename
   resets nothing else); admin brand desk is another lane.
7. **Out for delivery with an ETA**: when dispatching a SELF drop the seller may enter an expected time window; the customer
   order page shows it as "Expected between...". Seller-entered, never a promise, cleared when delivered.
8. **Pricing helper and estimated profit** in the product price form: show the commission for the chosen price through the
   existing `pricing.commission_rate_for` read, delivery fee is not included, GST "not included" (placeholder), and an
   OPTIONAL seller-entered cost price (private to the seller, stored, erased with the account) to show an estimate. Label
   it an estimate.
Skipped on purpose: customisation image/date fields (storage and moderation decision), return pickup by a delivery agent
(decision), return policy text.

### 3C admin operations (`ui/wave3-admin-ops`; migrations 0240 to 0249; C-243 to C-252; E2E ports 6074/6075)
You own: `apps/admin/src/features/{orders,fulfilment,returns,support,finance,settings,config}/**` (create `config` for the new
desk), their routes, the order RPCs listed here. Shell and nav edits: only add your nav entries, nothing else.
1. **Real order overrides** (decision D9, replace the hidden panel): `api.admin_order_force_cancel`, `admin_order_fix_address`,
   `admin_order_change_delivery_mode`. A new key `orders.override` (draft: `ops_admin`, `super_admin`, AAL2). Reason required
   (min length as a technical default), audit row with before and after, only through existing `oms.transition` edges (no
   free status writes; a status picker is NOT built), refused when a shipment is delivered or when money would need a
   refund that the existing refund path cannot do (answer `manual_required` like COD returns), stock and coupon release go
   through the same code path a normal cancel uses. Customer is notified through the existing outbox event of a cancel.
   One person plus reason (like Flags); a second approver only if an existing rule demands it.
2. **Platform config desk** (`/config`): list the `platform.config_value` rows (key, value, status, who, when), propose a new
   value or change (maker), approve or reject (a DIFFERENT person, checker), history; `api.admin_config_*` RPCs gated on a new
   key `config.manage` (draft: `super_admin` only, AAL2). Show, per known key, a plain description from a static map in the
   app; unknown keys show raw. A value is validated against a per-key type map in SQL (number, boolean, text, list); keys
   not in the map are refused. NEVER seed a row; never auto-approve; prod needs two real people (existing rule).
   Reuse existing helpers (`platform.set_config` or similar) if present: read the latest migration that defines them.
3. **Delivery-proof photo viewer**: staff view of the proof photo on the delivery-exceptions detail. If a signed URL needs
   an Edge Function that does not exist, use the pattern of `maker-evidence-url` in code only (do not deploy), and report
   it as "written, not deployed". Otherwise skip and report.
4. **KYC pre-check ticks**: staff tick list per application (a fixed checklist stored per application, who ticked, when),
   shown on `/kyc/$sellerId`; approving is NOT blocked by it (advisory), audit row per change.
5. **Field-visit log**: a staff member with `sellers.verify_maker` or the new key `sellers.field_visit` logs a visit to a
   seller (date, note, outcome from a small list) on `/sellers/$sellerId`; read-only history; the note is personal data
   about a business: export and erasure rules like maker evidence (note CLAUDE.md: workshop point retention `[TBD]`).
   Cohorts: skip (no definition).
6. **Synonym restore**: from the history on `/search-synonyms`, restore a previous version of a synonym row (one person,
   reason, version check, audit row).
Skipped on purpose: wallet adjust and COD limit desks (they would need business values and a wallet that does not exist),
refund L1/L2 approval screens (thresholds `[TBD]`), incident and status page (infrastructure), compliance PDF read-back
(retention `[VERIFY, counsel]`).

### 3D admin catalog and platform (`ui/wave3-admin-catalog`; migrations 0250 to 0259; C-253 to C-262; E2E ports 6174/6175)
You own: `apps/admin/src/features/{catalog,catalog-governance,brands,moderation,platform}/**` and routes `catalog-*`, `brands`,
`moderation`, plus catalog RPCs. Shell and nav edits: only your own entries.
1. **Hindi category names**: add `name_hi` to categories (admin edits it in catalog governance; storefront shows it in Hindi
   where set, else English; touch `apps/storefront` only in the category-name display helper and keep the JS budget).
2. **Brand rename, merge and delete** in admin `/brands`: rename (reason), merge brand A into B (moves products, reason,
   audit, one person), delete only an unused brand. Notify nobody. A different-person step only if a rule exists today.
3. **Banned keywords and takedown**: staff keeps a list of banned words; a product whose title or description contains one is
   flagged to the moderation queue on submit (flag only, never auto-reject, never blocks the seller from saving); staff
   takedown of a published product with a reason (moves it out of public view through the existing status machine, seller
   notified in-app, the seller can appeal by ticket). Keys: reuse `catalog.govern` and the moderation key; add none unless needed.
   **No words are seeded.**
4. **Duplicate merge**: staff finds products with the same normalised title in the same shop and can mark one as a duplicate
   (archive it with a reason and link); no data is merged across shops, no order history is touched.
5. **Licence checklist per seller** (per category licence kinds defined by staff, a seller's licence rows with number text,
   expiry, verified by whom and when; read-only for the seller on their store page; no licence kinds seeded).
6. **Holiday calendar** (staff-entered dates with a name, shown to staff and used by nothing yet: say so) and **fee bands**
   (staff-entered delivery fee bands table for the self-delivery cap UI to read later: say so): data and desk only, no
   behaviour change, no values seeded.
7. **Served and COD pincodes**: staff-entered lists (data and desk, nothing reads them yet unless an existing function
   already has a documented hook: check `parties.delivery_offer` is owned by lane 3B, do NOT replace it). No values seeded.
Skipped on purpose: reading back a compliance audit PDF (retention `[VERIFY]`).

## Collisions to avoid (known)
- `parties.delivery_offer`, `api.get_shop`: lane 3B only. `api.get_cart`, `api.checkout_preview`, `api.get_product`: lane 3A
  only. `compliance.build_export` and `compliance.erase_user` are replaced by several lanes: each lane that must change them
  replaces the LATEST text on `main` with only its own step added AND says so in the report; the integrator merges them.
  To make that merge safe, put your export key and erase step in a NEW function (`compliance.export_<thing>` /
  `compliance.strip_<thing>_personal_data`) and add a single call line to the shared function.
- `packages/i18n/locales/*`: each lane adds its keys in NEW namespace files named for the lane
  (`wave3Storefront.json`, ...) where the app loads namespaces from a list; register them like existing namespaces.
- `docs/DBSCHEMA.md`: append only at the end of the §29.1 table.
