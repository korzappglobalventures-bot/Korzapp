# Korza — instructions for every task

Korza is a local multi-vendor marketplace for India. All planning documents live in [docs/](docs/). Start with [docs/README.md](docs/README.md) for the index and reading order. The repo follows [docs/STRUCTURE.md](docs/STRUCTURE.md). Dependencies are installed and pinned ([docs/DEPENDENCIES.md](docs/DEPENDENCIES.md)); do not add or bump packages unless asked. Current state: phase M1 (walking skeleton, `docs/PHASES.md` §5.3), nearly complete. Built: migrations `supabase/migrations/0001`–`0014` and `0030`–`0037` applied to the hosted dev database; `0038`–`0039` (seller accept/reject, mock payments) `0043` (seller store profile: table, RPCs, `store-logos` bucket; applied to hosted dev; DBSCHEMA C-36), and `0040` (platform permissions need an AAL2 token; admin 2FA is enforced server-side, `staff_membership.mfa_enrolled` dropped; DBSCHEMA C-33) are in the repo and applied to hosted dev, as are 0041 and 0042; `0046` (seller onboarding schema: PRD seller states, `kyc_info_needed`, PAN as ciphertext, `created_by`, application events, private `kyc-documents` bucket; DBSCHEMA C-40..C-42; plan in `docs/SELLER-ONBOARDING.md`) is in the repo and applied to hosted dev; `0047` (KYC read RPCs `get_my_application`, `kyc_queue`, `access_kyc_document`, DBSCHEMA C-43, plus the Edge Function `kyc-document-url`) is in the repo and applied to hosted dev (the Edge Function `kyc-document-url` is deployed to hosted dev, `ALLOWED_ORIGINS` = the two Vercel apps plus localhost 5174 and 5175); `0053` (onboarding write and review RPCs, DBSCHEMA C-53) is applied to hosted dev, and the Edge Functions `create-seller-auth-user` and `encrypt-kyc-field` are deployed to hosted dev (secrets `APP_ENV=dev`, `KYC_KEK_BASE64` dev key, `KYC_KEK_ID=dev-1`; dev key only, no real PAN or bank numbers until KMS and the vault exist); seller `/onboarding`, `/onboarding/status` (details, upload, consent, submit) and admin `/kyc`, `/kyc/$sellerId` (review) screens are built and work against hosted dev; `0056` (seller product list, C-57) and `0057` (seller listing tools and moderator review, C-58) are applied to hosted dev, with seller `/products` screens (list, create, edit, variants, price, stock, send for review, pause, archive); `0060` (product photos, photo required to submit, moderation queue; C-59) is applied to hosted dev, with admin `/moderation` screens and seller photo upload; bulk upload, photo quality checks and orphan cleanup are not built. `0061` (seller delivery settings, C-60; fee cap read from config `delivery.self_fee_cap_paise`, no row = no cap) is applied to hosted dev with seller `/settings/delivery`; zones on a map, bands, cut-off and slots are not built. `0062` (seller fulfilment: production, pack proof in the private `pack-proof` bucket, packed, dispatch for SELF and PICKUP, invoice view; C-61) is applied to hosted dev with the seller order-detail "Pack and send" panel and `/invoices/$shipmentId`; HYPERLOCAL and COURIER dispatch, delivery proof (OTP, GPS) and labels are not built. `0059_order_tracking` is now in the repo; 0060, 0061 and 0062 were applied to hosted dev with `db query -f` and recorded by hand, so `supabase migration list --linked` should show everything in sync ( about 2500 pgTAP tests in `supabase/tests/`, all passing): platform, identity/RBAC, parties, catalog, pricing (1% default commission), inventory, ledger, oms, cart and payments, tax, seeds, and the `api` RPCs (cart, `place_order` COD, COD confirmation with pending ledger entry and gapless zero-GST invoice, catalog browse, order reads for customer/seller/admin, addresses; GST is a placeholder, DBSCHEMA C-25/C-27); **search (phase 1 done):** `0048`–`0052` and `0055` (the batched nightly rebuild) (phonetic Latin/Hinglish/Devanagari normaliser, `search.product_doc` read model with live price and stock join, hybrid full-text + trigram retrieval fused by RRF, `api.search_products` and `api.search_suggest`, query log with a config-driven rate limit; DBSCHEMA C-44..C-52 and C-56, all applied to hosted dev), the storefront header box with autocomplete, `/search` with filters, sort and keyset paging, and the golden query set `tests/search/` (score with `node tests/search/score.mjs`); the dev demo seed `supabase/seed/dev_demo.sql` (2 sellers, 8 products; links test numbers 9999900001/2 to the demo sellers and 9999900003 to the platform role ops_admin; refuses to run unless the dev marker row platform.config_value env.name="dev" exists); the worker (health endpoint, outbox relay); the `auth-send-sms` Edge Function (sandbox provider; real SMS waits on DLT P0-5 and MSG91 keys); phone-OTP login and role gate in the storefront (Next.js, dev port 3100 because Windows reserves 3000), seller (5174) and admin (5175); storefront catalog, cart, COD checkout with address, orders; seller and admin read-only order views; `packages/ui` product components, `packages/i18n` (en, hi). The hosted project's Exposed schemas must include `api` (set). **guest cart:** `0054` (guest cart RPCs `api.guest_*` and `api.merge_guest_cart`, purge job every 10 minutes in batches (`0058`), config-driven caps; DBSCHEMA C-54, C-55, C-59; Turnstile and per-IP limits deferred) **order tracking:** `0059` (order timeline, one address change before dispatch, invoice view; DBSCHEMA C-62) plus the storefront order timeline, change-address form and printable `/orders/{id}/invoice`; plus storefront add-to-cart and `/cart` signed out, "Sign in to checkout", merge notice after OTP; the limits `cart.guest_retention_days` 7, `cart.guest_create_per_minute` 120, `cart.guest_max_lines` 50 are `[TBD]` defaults with no approved config rows. Not built: search phase 2 (vectors, reranking, pincode serviceability, did-you-mean), prepaid payments, refunds, GST/fee engine and rounding `[VERIFY — CA]`, the `order` state machine rows `[TBD]`, seller onboarding, the compliance module, the observability collector. Run with `pnpm install` then `pnpm run dev` (pnpm only, never npm).

## Source of truth (highest wins)

1. `docs/03-PRD.md` — what to build (scope, business rules).
2. `docs/05-system-design.md` — how to build (binding HLD/LLD, Design Rules D1–D18, Definition of Done §35).
3. `docs/RULES.md` — checkable ALWAYS/NEVER rules and the "done?" checklist.
4. `docs/DBSCHEMA.md` — exact DDL, RLS, seeds, migration order.
5. `docs/STRUCTURE.md`, `docs/ARCHITECTURE.md`, `docs/DESIGN.md`, `docs/PHASES.md` — wiring, UI, delivery sequence.
6. `docs/01`, `02`, `04` — background and detail.

If two documents disagree, the higher one wins and the lower one is fixed in the same change.

## Read before you work

| Task | Read first |
|---|---|
| Any task | PRD section for the feature, `05` Part B for the module, `RULES.md` |
| Edge Functions, money, permissions, caching, personal data | `RULES.md` plus `05` §15–§24 |
| Tables, RPCs, RLS, migrations | `DBSCHEMA.md` (module section, §4 patterns, §24 checklist, §26 order) |
| UI | `DESIGN.md` |
| Where a file goes, folder rules | `docs/STRUCTURE.md` and the `README.md` inside the folder |
| Planning, scoping, "what next" | `PHASES.md` (entry/exit gates, decision log) |
| Infrastructure, hosting, vendors | `ARCHITECTURE.md` (gates G1–G5, risks) |

## For every task

1. Identify the module(s) touched (05 §3) and follow their rules in 05 Part B.
2. Follow Design Rules **D1–D18** (05 §0). Any exception must be written in the PR description.
3. Meet the Definition of Done (05 §35).
4. If a task changes a rule, flow, table or event, update `docs/05-system-design.md`, `docs/DBSCHEMA.md` (and the PRD if scope changes) in the same change.
5. Items marked `[TBD]` or `[VERIFY]` are not decided: ask instead of assuming. The decision log is `docs/PHASES.md` §15.
6. Never invent business values (commission %, deposits, COD limits, caps, notice periods). They are `config_value` rows, `[TBD]` until the client confirms.

## The docs are living documents

The owner wrote `docs/` themself. They may contain mistakes, gaps or things that can be done better. When you find one (a wrong DDL detail, a rule that cannot work on the hosted database, a missing permission key, a simpler or faster design), **fix the doc in the same change** instead of working around it silently:

1. Fix the highest-ranked document that is wrong; fix lower ones to match (see "Source of truth").
2. Log every deviation from the spec in `docs/DBSCHEMA.md` §29.1 as the next `C-n` row (what the spec said, why it fails or is worse, what was decided), and tell the owner in your summary.
3. Do not change a business rule, scope item or `[TBD]`/`[VERIFY]` value on your own: those are the client's decisions, so ask. Technical corrections and optimisations need no permission; business changes do.

## Review policy

Do not run a database-reviewer agent on every migration. Write the migration and its pgTAP tests, give the owner the apply/test commands, and fix failures from the real output. Spawn a reviewer only when a migration or test fails and the cause is not obvious after reading the error, or for a security-sensitive change the owner asks to have reviewed.
