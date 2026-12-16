# Korza — Technical Architecture

Companion to `CLAUDE.md` (agent guidance), `03-PRD.md` (product) and `05-system-design.md` (binding design rules, schemas and flows). This document describes **how the system is built and wired together**: surfaces, components, data, integrations, deployment, and the sharp edges to expect.

**Status: planned design, nothing is built yet.** The Doctylia-style "verified against `src/`" claim cannot be made here: there is no code. Every statement is a design decision unless marked otherwise. Update this file as each part ships, and replace "Planned" with the verified file paths.

**Evidence tags:** **[V]** confirmed in an official source during research (links in `05-system-design.md` §40 and the Sources section below). **[U]** unconfirmed or standard practice. **[VERIFY]** must be checked before it is built. **[TBD]** a business decision the client has not made.

---

## 1. System Overview

Korza is a **modular monolith**: one Postgres database (Supabase, Mumbai) holding all business logic as per-module schemas and RPCs, a **Next.js storefront**, two **Vite SPAs** (seller, admin), and a **Node worker** for everything outbound or long-running. Webhooks land in Supabase Edge Functions.

| Surface | Typical URL | Planned code | Who | Phase |
|---|---|---|---|---|
| Customer storefront (SSR, installable PWA) | `korza.in/` `[TBD domain]` | `apps/storefront` (Next.js 16) | Customers and guests | Launch |
| Seller panel (PWA, includes **delivery mode**) | `seller.korza.in` | `apps/seller` (Vite + React) | Sellers, staff, seller delivery persons | Launch |
| Admin panel | `admin.korza.in` | `apps/admin` (Vite + React) | Korza ops team | Launch |
| Worker | internal (ECS Fargate) | `apps/worker` (Node + TS) | — | Launch |
| WhatsApp channel | Korza business number | Edge Function `whatsapp-webhook` + worker | Customers and sellers | Launch (alerts, accept/reject) |
| Customer native apps | App stores | `apps/customer-app` (Expo) | Customers | Wave 1 |

Customers browse without an account; buying needs a verified mobile number. Customers never get a staff or admin login. Platform operators are a separate identity class from customers and sellers.

```mermaid
flowchart LR
  subgraph EDGE["Cloudflare (WAF, bot, Turnstile, Waiting Room, CDN)"]
  end
  subgraph CLIENTS["Clients"]
    SF["Storefront (Next.js)"]
    SP["Seller PWA (Vite)"]
    AD["Admin (Vite)"]
  end
  subgraph SB["Supabase Postgres, ap-south-1 (Mumbai)"]
    API["api schema: views + RPCs (RLS)"]
    MOD["module schemas: identity parties catalog pricing inventory cart oms payments ledger tax logistics returns trust compliance notify search config audit"]
    OB["outbox_event + pgmq lanes + pg_cron"]
  end
  EF["Edge Functions: webhook intake, auth hooks"]
  W["Worker (ECS Fargate): relay, adapters, settlement, recon, AI"]
  V[("Valkey: rate limits, quotes, locks")]
  EXT["PA, Porter/Shadowfax, WhatsApp, MSG91, KYC, GSP, Maps, LLM"]
  EDGE --> CLIENTS
  SF --> API
  SP --> API
  AD --> API
  EXT -- webhooks --> EF --> OB
  API --> MOD --> OB
  OB --> W
  W --> API
  W --> EXT
  W --> V
  SF --> V
```

**Placement rule (where code runs)** — binding, from `05-system-design.md` §2:

| Work | Runs in |
|---|---|
| UI reads | `api` views/RPCs via PostgREST (RLS) |
| Any money, stock or status change | Postgres RPC (`security definer`) |
| Webhook intake, auth hooks, short provider calls on a user request | Edge Function (256 MB, 2 s CPU, 400 s wall [V]) |
| Outbound integrations, retries, settlement, reconciliation, AI, polling | Worker |
| Time triggers only (sweeper, partitions, enqueue) | pg_cron (≤ 8 concurrent jobs, each < 10 min [V]) |

---

## 2. Frontend Architecture

### 2.1 Routing (planned)

**Storefront (`apps/storefront`, Next.js 16 App Router, Cache Components)**

| Path | Rendering | Notes |
|---|---|---|
| `/`, `/hi/*` | static shell + streamed pincode strip | English default, `/hi/` Hindi, `hreflang` en-IN / hi-IN / x-default |
| `/c/[slug]` | static shell, cached facets/first page, streamed pincode badges | tags `category:*`, `listing:*` |
| `/s` | static frame, streamed results | search RPC |
| `/p/[slug]` | static shell, cached product/offers/prior price, streamed promise/COD/stock | tags `product:*`, `price:*`, `stock:*` |
| `/shop/[slug]` | static shell + streamed distance | tag `shop:*` |
| `/cart` | static frame, private streamed cart | revalidated on every open |
| `/checkout` | fully dynamic, `noindex` | never cached |
| `/account`, `/orders/*` | static frame, streamed user data | proxy-protected |
| legal / help | static, versioned CMS | tag `policy:*` |

Full per-route cache table: `05-system-design.md` §8.1.

**Seller panel (`apps/seller`, TanStack Router)** — paths follow PRD 4.2: `dashboard`, `orders`, `orders/:id`, `delivery` (delivery mode), `catalog`, `catalog/:id`, `listing-assistant`, `inventory`, `pricing` (with profit calculator), `returns`, `payments` (statements, COD account, deposit), `health`, `appeals`, `settings` (store, delivery, pickup, staff), `academy`, `support`. Delivery mode is its own route group with its own service-worker scope and offline outbox (§2.6).

**Admin panel (`apps/admin`, TanStack Router)** — follows PRD 4.3: `dashboard`, `customers`, `sellers` (KYC queue, Verified Maker, field visits), `catalog` (governance, HSN master, moderation), `orders`, `delivery-exceptions`, `returns-disputes`, `fees` (commission and delivery fee engine), `finance` (settlement runs, receivables, deposits, reconciliation), `promotions`, `logistics-config`, `category-waves`, `seller-success`, `cms`, `support-grievance`, `trust-safety`, `compliance`, `flags`, `incidents`, `reports`, `admins-roles`, `audit-log`.

### 2.2 Monorepo layout (Turborepo + pnpm)

The folders now exist; the full map, dependency rules and "where does it go" table are in `STRUCTURE.md`.

```
apps/        storefront · seller · admin · worker · customer-app (Wave 1)
packages/    ui · i18n · shared (types, permission map, zod, money/tax helpers, fee-engine, api wrappers)
             adapters (provider adapter library) · db-types (generated)
supabase/    migrations (schema truth) · functions (Edge) · tests (pgTAP)
```

| Directory | Convention |
|---|---|
| `packages/ui` | shadcn/ui + Tailwind v4 tokens (`@theme`), Storybook; each package owning components has its own `components.json`; Tailwind `@source` registers shared folders [V] |
| `packages/i18n` | ICU messages `en`, `hi`; CI lint for missing keys; never join fragments into sentences |
| `packages/shared` | single permission map generated into panels, RPC checks and Edge Functions (fixes the dual-file drift class of bug); fee-engine TS mirror; zod-validated RPC wrappers in `shared/api` |
| `packages/db-types` | `supabase gen types` in CI, **never hand-edited**; pin supabase-js (generated RPC types have known gaps [V]) |
| Turborepo | `build` `dependsOn ^build`; strict env mode; self-hosted S3-backed remote cache in India [V] |

### 2.3 State management (planned)

- **Storefront:** Server Components fetch via RPC/views; Server Actions for cart, wishlist, address mutations (they only call RPCs). Per-user bits use `'use cache: private'` [V].
- **Panels:** TanStack Query with `queryOptions` factories per module in `packages/shared`; TanStack Router `loader` + `ensureQueryData`; zod-validated search params.
- **Optimistic updates only for non-money, non-stock actions** (notes, tags, drafts). Accept, pack, price, stock, refund and payout actions wait for the RPC result and then invalidate.
- **Realtime:** not used on money paths (PRD A.2.6). Allowed for low-stakes UI (queue badges) with polling fallback.
- **Forms:** react-hook-form + zod schemas shared with the RPC layer; money inputs are paise integers.

### 2.4 Identity and permission systems (do not mix)

| System | Where | Purpose |
|---|---|---|
| **Customer** | `identity.user_profile`, mobile OTP | buying, orders, privacy centre |
| **Seller account and staff** | `parties.seller` (owner), `identity.staff_membership` (staff with module permissions, PRD 3.6) | seller panel and delivery mode |
| **Platform admin** | `identity.role` + `identity.permission` (keys such as `sellers.kyc.review`, `settlement.approve`; PRD 3.5), mobile OTP + mandatory TOTP 2FA (AAL2) | admin panel |

- A person may hold several (a customer who is also a seller). A seller **staff** member sees only the seller they belong to; a **delivery** staff permission exposes delivery mode only (no prices, no payouts).
- Authorization is **RLS plus RPC checks against tables**, not the JWT alone. Claims are small: role keys, `seller_ids`, `admin_perm_version`; admin money actions re-check permissions in the database because a revoked permission stays in a JWT until it expires [V pattern].
- **Maker-checker:** every `*.approve` permission requires maker ≠ checker, enforced in the RPC.

### 2.5 Permission gate (planned)

`PermissionGate` in each panel: spinner while the profile loads; staff with a missing permission see "Access denied"; sidebar filters links with the same keys. Defense in depth, mirroring the pattern in the reference project:

1. Sidebar filtering (UX only).
2. `PermissionGate` on the route.
3. RLS and RPC permission checks (the real control).

### 2.6 Seller delivery mode (offline-first PWA)

IndexedDB outbox (Dexie) for proof events (OTP check, GPS, photo hash, COD collected, failed attempt), each with a client UUIDv7 idempotency key and monotonic sequence; the server's unique constraint makes retries safe and the server's state wins on conflict. Background Sync is not available on iOS Safari [V], so the queue also drains on open, `online`, `visibilitychange` and a foreground timer, with a visible pending count and "Sync now". Location is foreground-only while a drop is open; PWAs cannot track in the background, which is the trigger for a native seller app. Details: `05-system-design.md` §8.5.

---

## 3. Backend Architecture

### 3.1 Edge Functions inventory (planned)

Functions in `supabase/functions/<name>/index.ts`; shared Deno code in `_shared/`. All webhook functions verify signatures on the **raw body**, insert into `payments.webhook_event` (unique `(provider, provider_event_id)`), enqueue, and return 200.

| Function | Trigger | Role |
|---|---|---|
| `auth-send-sms` | Supabase Auth Send SMS hook | DLT SMS via MSG91, WhatsApp OTP fallback; replaces Supabase's built-in SMS. Hook key verified against the CLI 3.5.0 config schema: `auth.hook.send_sms` (`enabled`, `uri`, `secrets`) plus `functions.auth-send-sms.verify_jwt=false` in `supabase/config.jsonc`. **Built and deployed (2026-12-09)** with a sandbox provider (sends nothing) and a dormant MSG91 adapter that waits on DLT approval P0-5; the hosted hook is enabled in the dashboard, not via config. Fixed test OTPs come from Supabase test numbers (Auth skips the hook for them). Setup, env contract and go-live steps: `supabase/functions/auth-send-sms/README.md` |
| `create-payment-order` | Storefront | Create PA order with split and idempotency key; store `pa_order_id` |

**Not an Edge Function:** the custom-claims hook is implemented as a Postgres function, `identity.custom_access_token_hook(jsonb) returns jsonb`, wired via `auth.hook.custom_access_token` in `supabase/config.jsonc` — Supabase's documented pattern for this specific hook type (no HTTP round trip, works offline). This changes the PRD Appendix A.4 list (`auth-custom-claims` is not a `supabase/functions/*` entry); see `docs/DBSCHEMA.md` migration `0004_identity`.

| `pa-webhook` | Payment aggregator | Payments, refunds, vendor settlements, deposit payments |
| `hyperlocal-webhook` | Porter / Shadowfax | Booking and tracking events → provider adapter queue |
| `courier-webhook` | Courier aggregator (All-India) | Same pattern |
| `delivery-quote` | Checkout | Hyperlocal quote (cached ~10 min) |
| `whatsapp-webhook` | Meta Cloud API | Seller Accept/Reject, customer confirmations, delivery receipts |
| `kyc-callback`, `gsp-callback` | KYC vendor, GSP | Async verification results |
| `nch-intake` | Email/manual path | Grievance intake (no public NCH API found [V]) |

**Hosted Edge Functions may not export OTLP spans [U]**; instrument Next.js and the worker with OpenTelemetry and correlate Edge logs by trace id (supabase-js propagates trace headers [V]).

### 3.2 Worker (planned, `apps/worker`)

Node + TypeScript on **ECS Fargate (Mumbai)**, session-mode or direct DB connection with its own role and a fixed pool of 10–20 [V]. Organised by module (`src/<module>/{consumers,jobs,adapters}`).

| Component | Job |
|---|---|
| Outbox relay | `SELECT … FOR UPDATE SKIP LOCKED`, lease, fan out to pgmq lanes |
| Lanes | `payments` (highest), `orders`, `delivery`, `notify`, `index`, `ai` (budget-capped), `settlement` and `recon` (singletons via advisory lock) |
| Consumers | idempotent, write effect + `inbox` row in one transaction; DLQ after `read_ct` > 5 |
| Adapters | PA, Porter → Shadowfax, courier aggregator, GSP, KYC, MSG91, WhatsApp, maps, LLM gateway |
| Sagas | checkout, cancel, return, settlement with `deadline_at` |
| Timers | seller accept timer + IVR escalation, dispatch cut-off auto-cancel, pickup expiry, trust-engine timers, COD ageing, Segment C turnover monitor |
| Revalidation | outbox events → `revalidateTag(tag, 'max')` plus a CloudFront invalidation [V] |
| Settlement and reconciliation | weekly settlement with maker-checker; daily reconciliation of gateway, splits, hyperlocal invoices, courier COD, seller COD, deposits, stock, ledger |

### 3.3 Database schema (core relationships)

Source of truth will be `supabase/migrations/*`, never generated types. Module list and key RPCs: `05-system-design.md` §3 and Part B; full table inventory: PRD Appendix A.5.

```mermaid
erDiagram
  seller ||--o{ listing : sells
  seller ||--o{ seller_staff : employs
  product ||--o{ listing : has
  customer ||--o{ order : places
  order ||--|{ order_item : contains
  order ||--|{ shipment : splits_per_seller
  shipment ||--o{ shipment_event : logs
  shipment ||--o| delivery_proof : proves
  order ||--o{ payment_attempt : paid_by
  payment_attempt ||--o{ refund : refunded_by
  order_item ||--o{ journal_entry : posts
  journal_entry ||--|{ journal_line : balances
  seller ||--o{ seller_receivable : owes
  seller ||--o{ security_deposit : holds
  settlement_run ||--o{ payout : pays
  shipment ||--o{ return_request : may_have
```

Key invariants: one shipment per seller and pickup address; order items snapshot price, tax, HSN, seller identity, commission rate **and rate-row id**; ledger lines balance per entry at commit; stock `on_hand - reserved >= 0` by CHECK.

### 3.4 RLS patterns (planned)

- **Customer-scoped:** `customer_id = (select auth.uid())`.
- **Seller-scoped:** `seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))`, with `seller_id` indexed on every seller-owned table; clients also pass the filter explicitly so the planner uses the index [V].
- **Seller staff:** additive policies keyed on `staff_has_permission(uid, 'module.action')`; fine distinctions (for example cancel vs edit) enforced by a trigger, not a single policy.
- **Admin:** permission check against tables, with audit rows in the same transaction.
- **Public:** serviceable, live listings only; shop and maker pages.
- **Rule:** clients never write ledger, stock, status, config or audit tables; they call RPCs. pgTAP tests assert cross-seller reads fail and direct protected writes fail.
- **Avoid:** joins in policies; un-wrapped `auth.uid()` (always `(select auth.uid())`) [V].

### 3.5 Scheduled jobs

| Where | Job |
|---|---|
| pg_cron (in-database) | reservation sweeper (every minute), pg_partman maintenance (hourly), prior-price snapshot, `cron.job_run_details` purge (daily), enqueue weekly settlement and daily reconciliation |
| Worker | everything with outbound calls or long runtime (settlement, reconciliation, provider polling, GSTIN re-check, licence-expiry alerts, retention and erasure jobs) |

pg_cron is a trigger only; heavy work stays in the worker [V].

---

## 4. Third-Party Integrations

All outbound calls go through `packages/adapters` (timeout from measured p99, full-jitter backoff, retry budget, idempotency key, circuit breaker only where a real fallback exists). Every request and webhook payload is stored (redacted) for replay and reconciliation.

### 4.1 Payment aggregator (decided by the client: Razorpay; plan in `docs/RAZORPAY-PLAN.md`)

Rewritten 2026-12-16 (DBSCHEMA C-166); the earlier text was written for Cashfree Easy Split with Razorpay as a fallback. **[V]** = read on an official Razorpay or RBI page, **[U]** = unverified, ask Razorpay in writing (`RAZORPAY-PLAN.md` K1).

- **Eligibility is the first gate.** Route needs domestic turnover above ₹40 lakh (GST-3B) or export turnover above ₹5 lakh (bank FIRC) in FY26 or FY25, and Payer-Payee Transparency confirmed in writing; a first-year business with no returns may submit a self-declaration, whose acceptance at zero revenue is not stated. "No business category has been exempted"; review takes 5 to 7 business days [V]. Razorpay's own answer for early-stage businesses is a two-step flow (payments settle to us, we pay sellers through RazorpayX Payouts) [V], which means Korza holds customer money: **[VERIFY, counsel]** and against PRD 6.4 item 1. Route's loss was "services discontinued effective 1 Jan 2026" for accounts that did not qualify by 31 Dec 2025, not a blanket withdrawal [V].
- **Order and split:** `POST /v1/orders` (`receipt` unique, max 40 characters, `notes`, optional `transfers[]` with `on_hold`); the seller share is a held transfer per linked account, made with the order so the money never reaches Korza's settlement [V].
- **Hold and release:** `PATCH /v1/transfers/{id}` with `on_hold` and an optional `on_hold_until`; with no value the hold is indefinite [V]. **No maximum hold period is stated on any page [U]**; the "45 days" of the Cashfree text was never a Razorpay fact. The day-40 rule is a Korza rule until Razorpay answers.
- **Refunds with transfers:** `reverse_all: true` reverses transfers first, but not for a partial refund on a multi-account payment; there the per-transfer reversal API is called first. A reversal after the seller was settled needs balance in the linked account or it errors; refunds are funded from the platform's main balance [V]. A seller already paid and out of balance leaves a negative `seller_payable`.
- **Linked accounts:** `POST /v2/accounts` (+ stakeholder, product config, bank `PATCH`); 24-hour cooling before a transfer is accepted; state names `requested`, `needs_clarification`, `under_review`, `activated`, `suspended`; no documented `rejected` state [V/U]. Needs plain PAN and bank number, so a KMS-backed decrypt service must exist first (`RAZORPAY-PLAN.md` F2).
- **Webhooks:** HMAC-SHA256 over the raw body, header `X-Razorpay-Signature`; unique `x-razorpay-event-id`; at-least-once, unordered, retried with backoff for 24 hours, then the webhook is disabled; answer within 5 seconds with a 2xx; **no timestamp header, so no stale-time window**; 11 published source IP ranges [V]. There is no event for "a linked account's settlement was paid": poll `GET /v1/transfers?expand[]=recipient_settlement` [V].
- **Idempotency:** refunds `X-Refund-Idempotency` plus a unique `receipt`; direct transfers `X-Transfer-Idempotency`; payouts `X-Payout-Idempotency`; orders only the unique `receipt`. **None documented for transfers from a payment, transfer reversals or linked-account creation, and no retention period is stated for any key [V/U].** Our business keys and the unique journal key stay the guard.
- **COD:** outside Razorpay; the seller's COD receivable and the security deposit stay manual (0073, 0074).
- **Fees:** gateway fee on the full payment plus a transfer fee per linked account, both with GST; the figure in the docs (0.25%) is an example, not our rate card [V/U].
- **Written questions:** `RAZORPAY-PLAN.md` K1 (Q1 to Q30) replaces the checklist in `02-tech-research.md` §12 for Razorpay.

### 4.2 Hyperlocal delivery (Porter primary, Shadowfax secondary)

- **Porter:** Get Quote (also flags unserviceable), Track Order (max 1 call per minute per order), webhooks; only two-wheeler orders can be booked through the API [V]. **Not found:** auth method, UAT, webhook authentication, COD and OTP support, weight limit, minimum volume [U]. Contract details sit on a Porter page; request the API contract in writing.
- **Shadowfax:** no official docs found; third-party lists manifest, label, tracking, cancel, NDR [U]. Treat as unverified until a contract and docs exist.
- **Adapter contract:** `quote · book · track · cancel · parseWebhook(raw) → CanonicalEvent[] · capabilities`. Canonical status ranks; lower rank stored but does not move state, except explicit back-edges such as Porter `Reopened` [V]. Dedupe `(provider, external_ref, canonical_status, provider_ts)`. Quote cache key by geohash7 pair, vehicle, weight band, 10-min TTL.
- **Fallback chain:** Porter → Shadowfax → slot offer / pickup / ops desk.
- **Read 2026-12-16, plan in `HYPERLOCAL-PLAN.md`:** the Porter API contract (a Notion page) does not render to a fetch, so every [U] above is still open; the Porter enterprise page says trips are prepaid from a wallet [U, marketing page]; no Shadowfax developer documentation was found. Build runs on a `mock` provider only.

### 4.3 Courier aggregator (All-India phase)

Shiprocket or NimbusPost behind the same adapter interface. Shiprocket Quick advertises API access and a 50 km radius [V]; Quick-specific endpoints are not public [U]. COD remittance reconciled daily; only Segment A sellers can ship out of state.

### 4.4 WhatsApp and SMS

- **WhatsApp Cloud API (direct):** status webhooks `sent`, `delivered`, `read`, `failed` [V]. **If the user reads the message while the chat is open, no `delivered` event is sent; `delivered` and `failed` can both arrive for one message.** The fallback rule is therefore: treat `read` as delivered, wait T for any of `delivered/read`, and send SMS only on `failed` or timeout.
- **Pricing:** India figures conflict across sources (marketing ₹0.86–1.09, utility/authentication ₹0.115–0.145) [U]; confirm in Business Manager.
- **SMS:** MSG91 via the Auth Send SMS hook; DLT template ID in the request and variables mapped in the vendor dashboard; delivery reports by webhook configured in the dashboard [V]. **Supabase's default SMS limit is 30 messages per hour per project and resends are 1 per 60 s per number [V]**: raise and load-test the project limit before launch, alongside our own per-number, device, IP and ASN limits.

### 4.5 KYC, e-sign, GSP, accounting

KYC vendor (Surepass or Signzy) for GSTIN, PAN, bank penny-drop, Aadhaar via the vendor's UIDAI arrangement only; e-sign via Digio or Signzy; GSP (ClearTax or Masters India) for GSTR-8, e-invoice, e-way bill, enrolment-number checks; Zoho Books or Tally export. Callbacks arrive on `kyc-callback` and `gsp-callback`.

### 4.6 Maps, call masking, support

Google Places/Geocoding on the checkout path, self-hosted OSM routing for ETA later; Exotel for masked calls and IVR; Freshdesk or Chatwoot for support. Jaipur geocode bake-off before committing (`02-tech-research.md` §4).

### 4.7 AI (listing assistant at launch)

Async job on the `ai` lane: strip EXIF/GPS → self-hosted background removal → Sarvam speech-to-text → **PII redaction** → LLM through a LiteLLM gateway (per-key budgets, budget fallbacks, Presidio guardrail [V]) → schema, banned-claim and HSN-master validation → seller approves; **AI never publishes, prices or assigns HSN**. India-region availability of the chosen model is **[VERIFY — vendor]**.

---

## 5. Key Architectural Decisions and Trade-offs

| Decision | Why | Trade-off |
|---|---|---|
| **Modular monolith, one Postgres, schema per module** | Strong consistency for money and stock; one deploy for a small team; extraction later by strangler fig | Discipline needed to keep boundaries (DB roles + dependency-cruiser + pgTAP enforce them) |
| **Business logic in Postgres RPCs** | One place for authz, idempotency, state and ledger in one transaction; clients cannot bypass rules | SQL-heavy codebase; needs strong pgTAP and property tests; keep plain Postgres for portability |
| **Outbox table + relay → pgmq** | Atomic state change and event; portable truth with a Supabase-native transport | At-least-once delivery means every consumer must be idempotent; no built-in DLQ (we build it) |
| **Orchestrated sagas by the worker** | One place for state and compensations | Worker becomes critical; deadlines and manual queues needed |
| **Caches and replicas are display-only** | Prevents oversell and double refunds | Some pages show slightly stale price/stock; checkout always recomputes |
| **Search in Postgres first (hybrid + RRF)** | No extra system; derived index can be rebuilt or swapped later | Hinglish quality unproven until the eval set exists |
| **Paise/bps integers, double-entry append-only ledger** | Exactness and auditability | More code than a balance column; reversals instead of edits |
| **No own riders, hubs or rider app** | Asset-light; avoids gig-worker obligations | Depends on seller self-delivery discipline and hyperlocal partners |
| **Sellers collect their own COD; deposit + limit + netting** | Makes same-day local delivery possible at launch | Unrecovered receivable risk; needs COD pause, ageing and forfeit rules |
| **Customer pays delivery; seller may fund a free-delivery threshold** | Keeps hyperlocal unit economics viable | Cart conversion pressure; test thresholds |
| **PWA for seller delivery mode** | One codebase, no store review | No background location; native seller app is the escape hatch |
| **AI is assistive only** | DPDP and misleading-claim risk | Seller must approve every draft |

### 5.1 Platform decision gate: Supabase vs AWS RDS/Aurora (open, must be closed before build)

**Verified facts** [V unless marked]: a contractual 99.9% SLA exists only on Supabase **Enterprise**; no documented automatic failover; the multi-AZ HA product (Multigres) is public alpha and outside the SLA; **a PITR restore takes the project offline for a time that grows with database size and no figure is published**; read replicas need the exact region chosen at project creation and Mumbai support is not listed [U]; default Postgres is 17 (**no native `uuidv7()`**; generate in the app); `pgmq` is not found on RDS. RDS Multi-AZ failover is typically 60–120 s (single standby) or under 35 s (two readable standbys); Aurora has a credit-based Multi-AZ SLA.

**Recommendation:** start on Supabase **only if all gates pass**; otherwise go to RDS/Aurora Multi-AZ in Mumbai from day one.

| Gate | Pass condition |
|---|---|
| G1 | Timed PITR restore on a realistically sized staging database meets the 1-hour RTO |
| G2 | A read replica can be created in `ap-south-1` |
| G3 | OTP/SMS rate limit raised and load-tested for launch volume |
| G4 | Business accepts no contractual SLA on Pro, or buys Enterprise |
| G5 | pg_partman, pgmq, pgvector (≥ 0.8), PostGIS, btree_gist, pg_trgm, pgTAP confirmed on the project. **Partly verified 2026-12-09** on the dev project `jdcnfxvvqmokionjwcxn` (Free plan, Seoul): PostgreSQL 17.12 with pg_partman 5.3.1, pgmq 1.5.1, pgvector 0.8.2, PostGIS 3.3.7, btree_gist 1.7, pg_trgm 1.6, pgcrypto 1.3, pg_cron 1.6.4 and pgTAP 1.3.3 all created by migration `0001` and used by `0002`–`0003`. Still open: `ltree` (not created yet), re-checking on the Mumbai production project and plan tier, and the PG17 constraint-trigger-on-partition question (DBSCHEMA C-7). |

**If RDS/Aurora is chosen:** replace Auth (Cognito or self-hosted GoTrue), PostgREST (self-hosted or a thin API layer), Storage (S3), Queues (SQS, or relay on the worker), Edge Functions (Lambda or the worker). RLS, RPCs, ledger and outbox schema carry over unchanged because they are plain Postgres (rule D1). Decision owner: `[TBD]`; record the outcome in `05-system-design.md` §39.

### 5.2 Hosting decision (storefront)

**Recommended:** Next.js 16.4.x on **ECS Fargate (Mumbai) behind CloudFront**, with a Valkey-backed `cacheHandlers` entry (Upstash's self-hosted tag-revalidation tutorial is tested on 16.4 [V]). Requirements [V]: same build and the same `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` on every instance, a `deploymentId` for skew protection, shared storage for the cache, and **`revalidateTag` plus an explicit CloudFront invalidation** because `revalidateTag` clears only the Next.js server cache. Whether CloudFront can stream-concatenate PPR shells is unconfirmed [U]. **Run a 2-week proof of concept with two instances behind the load balancer** (tag invalidation, `use cache` consistency); fall back to **Vercel `bom1`** if it fails (ISR cost scales with traffic and the control plane sits outside India, so a DPA and a CERT-In log plan are needed). Do not depend on OpenNext yet.

---

## 6. Deployment and Environments

| Environment | Stack | Notes |
|---|---|---|
| `local` | Supabase CLI + Docker, Valkey, local worker | seed data, pgTAP |
| `staging` | separate Supabase project, **explicitly `ap-south-1`** | the general "South Asia" area can deploy elsewhere [V]; provider sandboxes |
| `production` | separate project, Pro or higher with **PITR on** (or Enterprise / RDS per §5.1) | read replica added for admin/BI in Wave 1 |

- **Frontend:** storefront on ECS Fargate + CloudFront (§5.2); seller and admin are static builds on CloudFront or Cloudflare; admin behind Cloudflare Access or an IP allow-list.
- **Edge Functions:** deployed separately from the SPA (`supabase functions deploy`). **Stale undeployed functions are a first-line debug check**: git can hold a fix while production runs the previous bundle. CI deploys functions and records the deployed version.
- **Database:** migrations in `supabase/migrations/` applied by CI; expand → migrate → contract; `lock_timeout` 5 s; regenerate types after migrating (types do not apply schema).
- **Secrets:** AWS Secrets Manager for the worker and Edge Function secrets in Supabase; never committed; PII keys in AWS KMS (envelope encryption; do not use pgsodium column encryption, which is pending deprecation [V]).
- **CI/CD (GitHub Actions):** typecheck, lint, dependency-cruiser, pgTAP, Vitest, property tests, bundle budgets, Semgrep, Trivy, gitleaks, Playwright smoke; preview environments per PR; k6 spike test before launch and before each sale.
- **Observability:** OpenTelemetry (Next.js on Node, worker) to an India collector with 180-day log retention (CERT-In); Sentry for errors; SLO alerts with multi-window burn rates; status page.
- **DR:** PITR + nightly logical dump and storage replication to Hyderabad; quarterly restore drill; the 1-hour RTO is proven by drill, not assumed.

---

## 7. Known Risks / Sharp Edges (planned state)

1. **Platform gate (§5.1) is open.** Supabase Pro has no SLA and no failover story; do not promise 99.9% externally until G1–G4 pass.
2. **Day-40 release rule rests on an unconfirmed vendor hold limit.** Razorpay publishes no maximum hold; get the real maximum in writing (RAZORPAY-PLAN Q9, Q10) before building release.
3. **Refund-after-release can fail or stall** if the platform balance is short or the linked account cannot cover the reversal; keep a Razorpay balance float, a seller reserve and a platform-funded refund path.
4. **No documented idempotency key on Razorpay transfers from a payment, reversals or linked-account creation** (refunds, direct transfers and payouts have one); our own business keys, action rows and unique ledger keys are the protection.
5. **Late capture or lost webhook** can leave a captured payment with no confirmed order; the saga, poller and daily reconciliation are the safety net, so none of them can be skipped.
6. **Hot platform ledger accounts** cause row contention; use on-demand or sharded balances.
7. **Permission-key drift** between panels, RPC checks and Edge Functions; keep one generated source (`packages/shared`).
8. **Hindi/Hinglish quality** in search, LLM and speech is unproven until the eval set is built.
9. **Seller self-delivery fraud** (fake "delivered"): OTP + GPS + photo, customer spot checks, SLA ladder.
10. **Unrecovered COD receivables:** deposit, limit, ageing pause, forfeit.
11. **WhatsApp fallback gap:** missing `delivered` when the chat is open can cause duplicate SMS; handle `read` as delivered.
12. **Multi-instance Next.js cache** needs a shared handler and CDN purge; unvalidated until the PoC.
13. **Edge Function tracing** is limited; do not rely on Edge spans for incident forensics.
14. **Provider docs and prices change** (Meta, Google, Ola, TRAI, vendor API versions); pin versions and re-check before signing.
15. **Timeline:** compliance dates (E-Commerce Amendment 1 Jan 2027, DPDP duties 13 May 2027) land before a 22–26 week build ends; every compliance item is mandatory on launch day.

---

## Quick map for a new engineer

| I need to… | Start here |
|---|---|
| Understand the product and rules | `03-PRD.md`, then `04-local-maker-model-analysis.md` |
| Know *how* to build any change | `05-system-design.md` §0 (rules D1–D18) and §35 (definition of done) |
| Add a storefront page | `apps/storefront`, per-route table in `05` §8.1, cache tags in `05` §6 |
| Add a seller/admin page | route + `PermissionGate` + sidebar item + RLS/RPC permission + shared permission map |
| Change money, stock or status | a Postgres RPC with idempotency key, ledger entry, transition RPC, outbox row, pgTAP + property tests |
| Add a provider | adapter in `packages/adapters` (canonical statuses, raw payloads, dedupe, fallback), webhook Edge Function, contract tests |
| Change a fee or rate | effective-dated row (no overlap), notice period, snapshot on order items; TS fee-engine parity test |
| Add a table that grows with orders | partition with pg_partman from day one, retention policy |
| Debug "works locally, not in prod" | deployed Edge Function version vs git, secrets, region, pooler mode (port 6543 vs 5432), replica lag |
| Look up vendor limits and contradictions | Section 4 here, `02-tech-research.md` §11–12, `05` §38 |

---

## Sources (this document's verification round)

Supabase: [regions](https://supabase.com/docs/guides/platform/regions) · [read replicas](https://supabase.com/docs/guides/platform/read-replicas) · [backups](https://supabase.com/docs/guides/platform/backups) · [SLA](https://supabase.com/docs/guides/platform/sla) · [Multigres](https://supabase.com/docs/guides/database/multigres) · [auth rate limits](https://supabase.com/docs/guides/auth/rate-limits) · [auth hooks](https://supabase.com/docs/guides/auth/auth-hooks) · [client-side tracing](https://supabase.com/docs/guides/observability/client-side-tracing)

AWS: [Aurora SLA](https://aws.amazon.com/aurora/sla/) · [RDS Multi-AZ failover](https://docs.aws.amazon.com/en_en/AmazonRDS/latest/UserGuide/Concepts.MultiAZ.Failover.html) · [RDS extension versions](https://docs.aws.amazon.com/AmazonRDS/latest/PostgreSQLReleaseNotes/postgresql-extensions.html)

Payments and delivery: [Cashfree Easy Split](https://docs.cashfree.com/docs/easy-split-1) · [Easy Split overview](https://docs.cashfree.com/reference/easy-split-overview) · [on-demand vendor settlement](https://docs.cashfree.com/docs/easy-split-vendor-on-demand-settlement) · [split refunds](https://www.cashfree.com/docs/payments/split/refund/scenarios) · [vendor settlement webhooks](https://www.cashfree.com/docs/api-reference/payments/previous/v2023-08-01/split/webhooks/vendor-settlement-webhooks.md) · [Razorpay settlement hold](https://razorpay.com/docs/api/payments/route/modify-settlement-hold.md) · [Razorpay Route FAQs](https://razorpay.com/docs/payments/route/faqs) · [Porter API](https://porter.in/api-integrations) · [Shiprocket Quick](https://shiprocket.in/quick) · [WhatsApp status webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status) · [MSG91 OTP reports](https://msg91.com/help/webhook-new/how-to-receive-otp-delivery-reports-via-webhook)

Frontend and tooling: [Next.js 16](https://nextjs.org/blog/next-16) · [cacheHandlers](https://nextjs.org/docs/app/api-reference/config/next-config-js/cacheHandlers) · [self-hosting](https://nextjs.org/docs/app/guides/self-hosting) · [CDN caching](https://nextjs.org/docs/app/guides/cdn-caching) · [PPR platform guide](https://nextjs.org/docs/app/guides/ppr-platform-guide) · [Upstash self-hosted caching](https://upstash.com/docs/redis/tutorials/nextjs_self_hosted_caching.md) · [OpenNext](https://opennext.js.org/news/2026-03-25-3-years-of-opennext) · [Vercel bom1 pricing](https://vercel.com/docs/pricing/regional-pricing/bom1) · [next-intl root params](https://next-intl.dev/blog/nextjs-root-params) · [shadcn monorepo](https://ui.shadcn.com/docs/monorepo) · [Turborepo](https://turborepo.dev/docs) · [Expo monorepos](https://docs.expo.dev/guides/monorepos/) · [EAS Update](https://docs.expo.dev/deploy/send-over-the-air-updates/)

Everything else is sourced in `05-system-design.md` §40.
