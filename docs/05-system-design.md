# Korza: System Design — High-Level and Low-Level (v1, 2026-12-08)

**Status:** Binding engineering design for the build. Companion to `03-PRD.md` (what to build) — this document says **how** to build it.
**Precedence:** `03-PRD.md` wins on product scope and business rules. This document wins on architecture, data design, flows and engineering conventions. `01` and `02` are background; where they conflict with this document (for example NestJS vs Supabase), this document and the PRD win.
**Evidence tags:** **[V]** confirmed in a source (listed in Section 40). **[U]** standard practice or design judgement; confirm before relying on an exact number. **[VERIFY]** must be checked before it is built.

**How to use this document for every task**

1. Find the module the task touches (Section 3) and read its rules in Part B.
2. Check the task against the **Design Rules checklist (Section 0)**. A change that breaks a rule needs an explicit, written exception in the PR.
3. If the task adds a flow, add it to Part C in the same PR. If it changes a rule, update this document in the same PR.

---

## 0. Design Rules checklist (binding)

| # | Rule |
|---|---|
| D1 | One deployable codebase per surface, **one Postgres database**, one schema per module. A module never reads or writes another module's tables; it calls that module's RPCs or reads its views. |
| D2 | Clients never write money, stock, order/shipment/return status, ledger, config or audit tables. Every such change goes through **one `security definer` RPC** that checks permission, ownership, state and idempotency. |
| D3 | Every money, refund, payout, booking and webhook operation carries an **idempotency key derived from business identity** (never a fresh random value on retry). |
| D4 | Money is **integer paise (`bigint`)**, rates are **basis points (`int`)**. No floats in SQL, TypeScript or JSON. Rounding is half-up per order item, in one SQL function mirrored by one TS function with shared golden tests. |
| D5 | Ledger is **double-entry, append-only**, balanced at commit. Corrections are reversing entries. Nothing updates or deletes a posted line. |
| D6 | Status changes go only through the module's **transition RPC** (transition table + guard + version check + event row + outbox row, one transaction). |
| D7 | Every state change that others care about writes an **outbox row in the same transaction**. Consumers are idempotent (inbox table). Delivery is at-least-once. |
| D8 | **Webhooks: verify → persist (unique event id) → 200 → process async.** Polling and daily reconciliation back up every webhook. |
| D9 | Stock reserve = **atomic conditional UPDATE + CHECK constraint**; multi-SKU locks in sorted order. Never read-then-write. |
| D10 | Never decide money, stock or status from a **cache or read replica**. Caches and replicas serve display and reports only. |
| D11 | Every rule (fees, rates, windows, caps, thresholds) is an **effective-dated row** with a no-overlap exclusion constraint. Orders snapshot the value **and** the row id. |
| D12 | Every outbound call goes through the **adapter library**: timeout, jittered backoff, retry budget, idempotency key, circuit breaker only where a real fallback exists. |
| D13 | RLS on every exposed table; policies use `(select auth.uid())` / `(select auth.jwt())`, index the filtered columns, and avoid joins. |
| D14 | Every privileged write writes an **audit row in the same transaction**. Logs carry request/trace ids, never raw PII. |
| D15 | No PII leaves India-hosted systems without a DPA; **PII is redacted before any LLM call**; AI never publishes, prices or assigns HSN without a human. |
| D16 | Every new **event, log or ledger-line table** (append-only, grows with events) is **partitioned from day one** (pg_partman) with a retention policy, as listed in Section 4. Core order-family tables (`order`, `order_item`, `shipment`, `invoice`) stay unpartitioned at launch and are revisited at the volume trigger in Section 4. |
| D17 | Every feature that can hurt the platform under load has a **kill switch** (config row) and a degradation order (Section 10). |
| D18 | Every flow has tests at the right layer: pgTAP for RPC/RLS, property tests for money, contract tests for providers, k6 for hot paths (Section 36). |

---

# PART A — HIGH-LEVEL DESIGN

## 1. Quality attributes and scale assumptions

| Attribute | Target | Source |
|---|---|---|
| Availability (storefront, checkout) | 99.9% monthly | PRD 8.7 |
| Product page / search server p95 | < 300 ms | PRD 8.2 |
| Checkout API p95 (excl. gateway) | < 800 ms | PRD 8.2 |
| Core Web Vitals (mid-range Android, 4G) | LCP < 2.5 s, INP < 200 ms, CLS < 0.1 | PRD 8.2 |
| RPO / RTO | ≤ 5 min / ≤ 1 h (PITR gives _2 min worst case [V]) | PRD 8.7 |
| Webhook → processed lag p99 | < 60 s | this doc |
| Refund sent ≤ 24 h after verified pickup | ≥ 98% | PRD 2.2 |
| Load headroom | 10× normal peak, spike profile | PRD 8.2 |

**Year-one sizing assumption [U, replace with the client's forecast]:** ≤ 1,000 sellers, ≤ 100k SKUs, ≤ 5k orders/day normal, ≤ 50k orders/day on a sale day, ≤ 200 checkout requests/s at spike. Every design choice below holds at 10× this on a single Postgres primary; Section 14 lists the triggers for the next step.

## 2. Component architecture

```
 Customers / Sellers / Seller delivery staff / Admins
        │
 Cloudflare: DNS · WAF · bot management · Turnstile · rate limits · Waiting Room (sale days) · CDN
        │
 ┌──────┴─────────────────┬──────────────────────┬──────────────────┬───────────────────────────┐
 Storefront (Next.js 16,   Seller PWA (Vite SPA,  Admin (Vite SPA,   Inbound webhooks
 Cache Components, tags,   offline delivery mode) IP allow-list,      PA · Porter · Shadowfax ·
 Mumbai host)              static on CDN          2FA) static on CDN  WhatsApp · MSG91 · GSP · KYC
        │                        │                      │                    │
        └──────────────┬─────────┴──────────────────────┘                    ▼
                       │  `api` schema (views + RPCs), RLS          Supabase Edge Functions:
                       ▼                                           verify signature → insert
 ┌──────────────── Supabase Postgres (ap-south-1 Mumbai, PITR) ───────────── webhook_event → 200
 │ module schemas: identity parties catalog pricing inventory cart oms payments ledger tax
 │ logistics returns reviews support trust compliance notify search growth config platform audit
 │ outbox_event (same txn as state change) · pgmq queues · pg_cron (triggers only)
 └─────┬─────────────────────────┬──────────────────────────────┬────────────────────────────
       │ read replica             │ outbox relay                  │ WAL/PITR; nightly logical
       ▼ (reports/BI, Wave 1)     ▼                               ▼ dump → S3 ap-south-2 (DR)
  Metabase / admin reports   Worker (Node + TS, ECS Fargate, Mumbai)
                             ├ outbox relay → pgmq lanes
                             ├ cache + search invalidation → Next.js revalidateTag
                             ├ notification dispatcher (WhatsApp → SMS)
                             ├ provider adapters (PA · Porter→Shadowfax · GSP · KYC · courier)
                             ├ AI pipeline (LiteLLM gateway · Sarvam · BiRefNet)
                             └ settlement · reconciliation · pollers · timers
  Valkey (ElastiCache Mumbai): rate limits · OTP counters · quote cache · single-flight locks · sale-day stock gate — never truth
  OpenTelemetry → collector in India → traces / metrics / logs (180-day India retention, CERT-In)
  Secrets: AWS Secrets Manager · PII keys: AWS KMS envelope encryption
```

**Placement rule (where code runs):**

| Kind of work | Runs in |
|---|---|
| Reads for UI | `api` views / read RPCs through PostgREST (RLS) |
| Any money, stock, status change | Postgres RPC (`security definer`) |
| Webhook intake, auth hooks, short provider calls on a user request (quote, create payment order) | Edge Function (≤ 400 s wall, 2 s CPU, 256 MB [V]) |
| Outbound integrations, long jobs, retries, settlement, reconciliation, AI | Worker |
| Time triggers (sweeper, partition maintenance, enqueue jobs) | pg_cron (≤ 8 concurrent jobs, each < 10 min [V]) |

## 3. Module map (bounded contexts)

| Module (schema) | Owns | Key RPCs (examples) | Emits |
|---|---|---|---|
| `identity` | users, roles, permissions, devices, staff membership | `assign_role`, `invite_staff` | `user.*` |
| `parties` | seller, KYC, segments, bank accounts, delivery settings, zones, customer profile | `submit_kyc`, `approve_seller`, `set_delivery_settings` | `seller.*` |
| `catalog` | categories (waves, licences), attributes, products, SKUs, listings, media, HSN master | `create_listing`, `publish_listing` | `listing.*` |
| `pricing` | prices, price history (prior price), commission rates, coupons, promotions, **fee engine** | `compute_order_item_economics`, `set_commission_rate` | `price.changed` |
| `inventory` | stock, reservations, movements, capacity plans/slots | `reserve`, `commit`, `release`, `book_capacity` | `stock.changed`, `capacity.full` |
| `cart` | carts | `add_item`, `checkout_preview` | — |
| `oms` | orders, order items (snapshots), shipments, events, sagas | `place_order`, `transition_shipment`, `cancel_order`, `get_my_order_timeline`, `change_my_order_address`, `get_my_order_invoices` (0059, DBSCHEMA C-62) | `order.*`, `shipment.*` |
| `payments` | payment intents/attempts, refunds, webhook events | `apply_payment_captured`, `request_refund` | `payment.*`, `refund.*` |
| `ledger` | accounts, journal, balances, settlement runs, payouts, holds, reserves, receivables, deposits | `post_entry`, `prepare_settlement`, `approve_settlement` | `settlement.*`, `receivable.*`, `deposit.*` |
| `tax` | invoices, credit notes, counters, TCS/TDS records | `issue_invoice`, `issue_credit_note` | `invoice.issued` |
| `logistics` | pincodes, serviceability, fee bands, provider accounts/quotes/bookings, delivery proof, pickup codes, tracking events | `quote_delivery`, `submit_delivery_proof` | `shipment.*` (via oms) |
| `returns` | return requests, QC, claims, disputes | `request_return`, `record_qc` | `return.*` |
| `trust` | guarantee timers, promise breaches, compensations, caps | `evaluate_promise` | `promise.breached` |
| `reviews`, `support` | reviews/Q&A; tickets, grievances, SLA timers; the insert-only SLA breach record `support.sla_breach` (grievances, C-102; tickets plug in later) | `grievance_transition` (internal), `record_grievance_breaches` (internal, called by the cron sweeper `support.sweep_sla` every 5 min and inside every grievance transition), `grievance_assign` | `grievance.*` (incl. `grievance.ack_overdue`, `grievance.resolve_overdue`), `review.published`, `review.unpublished` |
| `compliance` | policy versions, acceptance, consent ledger, dark-pattern audit, ranking versions | `record_consent` | `consent.changed` |
| `notify` | templates, notification log, preferences | `enqueue_notification` | — |
| `search` | derived product documents, synonyms, query logs | `search_products` | — |
| `growth` | field visits, cohorts, first-sale tracking; customer wishlist (`growth.wishlist_item`, C-69); customer recently viewed (`growth.recently_viewed_item`, C-81) | `wishlist_add`, `wishlist_remove`, `wishlist_list`, `wishlist_product_ids`, `record_product_view`, `recently_viewed_products`, `clear_recently_viewed` | — |
| `config` / `platform` / `audit` | effective-dated config, feature flags, outbox, inbox, idempotency keys, audit log | `set_config`, `set_flag` | — |

**Support clocks (C-102, `[VERIFY, counsel]`).** A grievance has two statutory clocks whose due dates are stored on the row and never move: acknowledge (48 h) and resolve (one month). The acknowledge clock stops when the grievance leaves `received` by any edge; the resolve clock keeps running through `escalated` and stops at resolved or rejected. A breached clock is written once to `support.sla_breach` (insert-only, never edited or deleted) by `support.record_grievance_breaches`, from the 5-minute pg_cron sweep and from inside the status change that stops a clock late, with one audit row and one outbox event. Nobody is notified outside the admin queue until a real message channel exists (DLT, MSG91); the grievance officer works from the breach badge and banner on `/grievances`. The ticket sweeper is not built (no approved SLA-hours config, so no timers exist).

**Boundary enforcement**

- **Database:** each module's RPCs are owned by a per-module role with grants only on its own schema; only `api` is exposed to PostgREST. pgTAP asserts role A cannot touch schema B [V pattern, Section 40].
- **Code (worker, shared packages):** `dependency-cruiser` in CI: a module is imported only through its `index.ts`; type-only imports count; start from a baseline so only new violations fail [V].
- **Contracts:** between modules = RPCs + versioned events (`id`, `type`, `version`, `occurred_at`, `actor`, `aggregate_seq`). Never shared tables.

**Extraction triggers (strangler fig, not before):** a module needs a different scaling profile (search, AI, media), a different runtime (Python ML), or a separate team. Route through a facade, run both, shift traffic, delete the old path [V].

## 4. Data architecture

**Write path:** client → `api` RPC → module tables + `outbox_event` + `audit_log` in one transaction.

**Read path (CQRS-lite):**

| Reader | Reads from | Freshness |
|---|---|---|
| Storefront listing/PDP/search | `search.product_doc`, `catalog.listing_card` (denormalised, updated by outbox consumer) + Next.js cache | seconds |
| Cart and checkout | Live normalised tables via RPC (`checkout_preview`, `place_order`) | always live |
| Seller dashboard | Per-seller daily rollups updated incrementally by consumers | ≤ 1 min |
| Seller order lists | Live tables with covering partial indexes, keyset pagination | live |
| Admin/finance reports, Metabase | Read replica (from Wave 1; Supabase replicas need ≥ Small compute, inherit primary size, up to 2 below XL [V]) | replica lag, alerted |

Avoid `REFRESH MATERIALIZED VIEW` on hot paths; if used, `CONCURRENTLY` on a schedule. Read-only RPCs reach replicas only with `rpc(..., { get: true })` [V].

**Partitioning and retention [U intervals]:**

| Table | Partition | Retention |
|---|---|---|
| `ledger.journal_entry`, `ledger.journal_line` | monthly | permanent (tax/legal; cold partitions archived, never dropped) [VERIFY — CA] |
| `oms.shipment_event`, `logistics.tracking_event`, `provider_event_raw` | monthly | 3 years hot → archive |
| `platform.outbox_event` (published), `platform.inbox` | weekly | 30 days |
| `payments.webhook_event` | monthly | 8 years (money evidence) [VERIFY] |
| `audit.audit_log` | monthly | ≥ 180 days hot in India (CERT-In), then archive |
| `notify.notification_log` | monthly | 1 year |
| `search.query_log` | weekly | 90 days |

pg_partman `run_maintenance_proc()` hourly via pg_cron; `create_parent` takes an ACCESS EXCLUSIVE lock — run it in migrations only [V]. The partition key must be in every PK/unique constraint, so global-unique keys (idempotency) live in unpartitioned tables.

## 5. Async architecture

```
RPC txn ─► outbox_event ─► relay (worker, SKIP LOCKED, lease) ─► pgmq lane ─► consumer ─► effect + inbox row (one txn)
                                                                     │ read_ct > 5
                                                                     ▼
                                                                  <lane>_dlq ─► admin ops/finance queue (replay button)
```

- **Outbox table is the source** (portable to any Postgres); **pgmq is the transport** inside Supabase [V]. pgmq is at-least-once: `read(queue, vt, qty)` hides a message for `vt` seconds; unacknowledged messages reappear with `read_ct+1`. Use `archive` (audit trail), never `pop` for anything that matters [V]. No built-in DLQ — build it on `read_ct` [V].
- **Lanes (separate queues, separate concurrency):**

| Lane | Priority | Examples |
|---|---|---|
| `payments` | highest | capture, refund confirmations, late-capture handling |
| `orders` | high | accept timers, auto-cancel, saga steps |
| `delivery` | high | hyperlocal booking/fallback, tracking poll |
| `notify` | medium | WhatsApp/SMS/email/push |
| `index` | medium | search docs, cache revalidation, seller rollups |
| `ai` | low, budget-capped | photo/voice-to-listing |
| `settlement`, `recon` | singleton (advisory lock) | weekly settlement, daily reconciliation |

- **Ordering:** global order is not guaranteed. Consumers that care use `aggregate_seq` and park out-of-order events.
- **Retries:** exponential backoff with jitter via `set_vt`; classify errors retryable (5xx, timeout) vs terminal (4xx, validation → DLQ with reason).
- **Backpressure:** consumers read batches sized to free slots; alert on queue depth and oldest-message age; the AI lane pauses when its budget is spent.
- **Graceful shutdown:** on SIGTERM stop reading, finish in-flight within ECS `stopTimeout` (≤ 120 s); long jobs checkpoint per seller and resume.
- **pg_cron** only triggers (sweeper every minute, partition maintenance hourly, enqueue daily/weekly jobs, purge `cron.job_run_details` daily) [V].
- **Escalation to other tools:** CDC/Debezium only if relay lag breaks its SLO; Temporal only if a saga needs > _8 steps or week-long human waits.

## 6. Caching strategy

| Layer | Caches | Invalidation |
|---|---|---|
| Cloudflare CDN | images (AVIF/WebP transforms), static assets, panel bundles, public HTML shells | purge by URL/tag from the worker |
| Next.js `'use cache'` + `cacheTag` (requires `cacheComponents`) [V] | product, listing, shop, category, CMS data | outbox → worker → signed route → `revalidateTag(tag, 'max')`; `updateTag` inside Server Actions for read-your-own-writes [V] |
| `'use cache: private'` [V] | per-user bits (cart count, wishlist hearts) | per request + client router only |
| Valkey | rate-limit and OTP counters, hyperlocal quotes (10 min), single-flight locks, sale-day stock gate | TTL + explicit delete |
| Postgres | truth | — |

**Tag scheme:** `product:{id}`, `listing:{id}`, `shop:{id}`, `category:{id}`, `price:{sku}`, `stock:{sku}`, `collection:{id}`, `cms:home`, `policy:{key}`. Long `cacheLife` + tags; never rely on short timers.

**Never cached (D10):** available stock or reservations; price/tax/fees at cart revalidation and checkout; payment status; COD eligibility; seller COD limit; wallet balance; anything personalised at the CDN. PDP may *display* cached price/stock; cart and checkout RPCs are authoritative.

**Stampede protection:** in-process single-flight → Valkey `SET NX` lock with owner token and compare-and-delete → probabilistic early refresh → TTL jitter on bulk-loaded keys [V].

**Multi-instance Next.js:** a custom `cacheHandlers` entry (Valkey-backed) is required once the storefront runs more than one instance [VERIFY].

## 7. Search architecture

**Launch: hybrid search inside Postgres** in one SQL function `search.search_products(query, filters, pincode, page)`:

1. **Normalise** the query: lowercase, strip diacritics, transliterate Devanagari ↔ Latin and keep both forms, apply a spelling-variant dictionary learned from query logs (chappal/chapal, kurta/kurtha), protect brand and craft terms.
2. **Filter first:** category, price, country of origin, serviceable to pincode, in stock or capacity available, category wave live.
3. **Three retrievers:** `tsvector` GIN (`simple` config for Hindi/Hinglish tokens), `pg_trgm` GIN for typos, `pgvector` HNSW on BGE-M3 embeddings.
4. **Fuse with Reciprocal Rank Fusion**, start k ≈ 50–60, tune on Korza's own query set [V].
5. Optional rerank (bge-reranker-v2-m3) for the top 50 in Wave 1.

- HNSW defaults `m=16`, `ef_construction=64`; filters can starve results, so use pgvector ≥ 0.8 with `set local hnsw.iterative_scan = relaxed_order` inside the RPC (session settings are lost through the transaction pooler) [V].
- Zero-result queries fall back to an LLM/IndicTrans rewrite (Flipkart reports _21% of queries are code-mixed [V]).
- `search.product_doc` is derived from the outbox and can be rebuilt from scratch at any time.
- **Built at M1 (0048-0052 and 0055, DBSCHEMA C-44..C-52 and C-56):** one phonetic Latin key for Latin, Hinglish and Devanagari text (same function for documents and queries); `product_doc` holds stable text only and price, stock and purchasability are joined live for the candidate window; trigram runs only when fewer than 12 exact hits exist; RRF k = 60; keyset paging with `has_more` (no totals); facets from the window; the document is refreshed by pg_cron until the catalog outbox projector exists. Vector retrieval, rerank and pincode serviceability are Phase 2.
- **Move to Typesense/Meilisearch (self-hosted Mumbai)** when search p95 > 300 ms at peak, catalog > _0.5–1M SKUs, or facet load hurts the primary [U]. **OpenSearch** only for learning-to-rank at scale. Both are a new consumer; the write path does not change.
**Spelling and zero-result help (0140, DBSCHEMA C-140).** When a first page finds nothing the storefront asks `api.search_help` once: corrected queries built from `search.suggestion` with the phonetic key, trigram similarity and a small bounded edit distance (no new extension), each one checked against the real retrieval and the live join so it always finds a live product; or, when filters are set and the query finds products without them, the count without the filters. `search.search_products` is untouched, so a normal search pays nothing.
**Pincode and ranking (0141, 0142; DBSCHEMA C-141, C-142).** Search shows or filters by what a shop can deliver to the visitor's pincode through the one rule `parties.delivery_offer`, in a set-based form (`search.delivery_states`) that a pgTAP file proves equal to the rule; one batched read per list of cards, the pincode never logged. Relevance can be reranked by four real signals (stock, published rating, recency, delivery) with weights from approved config rows, none seeded, so ranking is the retrieval score until the client approves weights; the public "How we rank" page is generated from the approved rows (`api.get_ranking_disclosure`).

**Hindi synonyms, second batch (2026-12-16, `0154`, C-154):** 122 rows added to `search.synonym` after the Hinglish eval set showed that most failures were missing words; NDCG@10 0.737 to 0.896, zero-result 4.8% to 0.3% on the synthetic seed (and the same migration re-keys 9 synonym rows that hosted dev had stored with old phonetic keys). Limits: phrases are not synonyms, a synonym ranks like an exact match, 3-letter words still match as a prefix. The words await a native-speaker read (PHASES §15 #75).

**Search engine fix (2026-12-16, `0155`, C-155):** a synonym can be a phrase (up to 3 words, one unit), a word is a prefix only from 4 letters, and the products that match the query words exactly are listed before those that match only a synonym. NDCG@10 0.896 to 0.923 on the Hinglish eval, latency unchanged (within 2%).
**Brand filter and sort by rating (2026-12-16, `0156`, C-156):** `filters.brand` and `facets.brands`, sort `rating` (displayed average, then review count, then newest; unrated last; optional `[TBD, client]` row `search.sort.rating_min_reviews`). The brand filter is dormant until a seller screen sets `brand_id`; a brand rename shows after the nightly rebuild.
**Seller brand picker (2026-12-16, `0177`, C-173):** a seller picks a platform, verified or own brand for a product, or adds one of their own (unverified, private to them, at most `catalog.brand_max_per_seller`, default 10); the moderator sees the brand and its verified flag. The brand filter of 0156 now has data once products carry brands. Open: PHASES §15 #113.
**Search synonym admin desk (2026-12-17, `0181`, C-181):** staff with `search.synonyms.manage` add, edit, delete and tick "checked" on synonyms in admin `/search-synonyms`, see how many live products each word matches before saving, and try a search to see how the engine reads it. One person, audit row per change; shoppers see a change within about an hour (page cache).

**Vector search: decision (2026-12-16, not built).** pgvector 0.8.2 is installed on hosted dev (`vector`, created in 0001), so availability is not the blocker. What is missing: (1) an embedding source. BGE-M3 (the design choice, multilingual, 1024 dimensions) would be an outside service (a hosted inference API) or a self-hosted model: a new vendor, a monthly cost, and the visitor's typed query leaving our database on every non-trivial search (a privacy review and a DPDP notice line; product text is public catalogue data and is not the concern). Supabase's built-in small model is English-first and weak on Hindi and Hinglish. (2) Quality evidence: the Hinglish eval set now exists (`tests/search/hinglish/`, 354 queries, baseline 2026-12-16: NDCG@10 0.744, zero-result 5.4%; failures are missing synonyms, not meaning), and the 56 golden queries were tuned together with the rules, so no score today can show that vectors help. (3) Size: about 4 KB per product at 1024 dimensions (half with half-precision vectors) before the HNSW index, so roughly 120 MB at 30,000 products and 400 MB at 100,000, on a small instance that already needs 140 to 330 ms per search under load. **Recommendation: do not build in phase 2.** Build when the real query log shows a zero-result or low-click rate that spelling help, synonyms and the phonetic key cannot fix, and after the Hinglish eval set exists; then start with query-time embeddings of rare zero-result queries only, behind the existing flag `search.semantic_off`. Open question for the owner: PHASES §15 #74.
- "How we rank" page and Sponsored labels read from `compliance.ranking_version`.

**Rating filter and the Verified Maker mark (0123, 0124; DBSCHEMA C-127, C-128).** Search has a `min_rating` filter (1 to 4, on the average as the card shows it, published reviews only): it narrows the retrieved candidate ids before the live join, so ranking (RRF) and the normaliser are untouched, paging and facets follow it, and an unfiltered search pays nothing. The Verified Maker mark on cards is NOT a column on the search read model or on `search.live_rows`: it is one batched read per rendered list, `api.maker_marks(slugs)`, the same rule as the shop page's `verified_maker`, cached like the card ratings. Search, category, shop, recently viewed, home rails and the wishlist all use it; a card whose seller is not in the answer shows no mark.

## 8. Frontend architecture

### 8.1 Storefront (Next.js 16 App Router)

- `cacheComponents: true`; every route is a **static shell with dynamic parts streamed in Suspense**. Any `cookies()`, `headers()` or `searchParams` read outside Suspense makes the whole route blocking [V].
- **Pincode personalisation:** read the `pincode` cookie in a small uncached component inside Suspense and pass it as an argument to cached functions (bounded key space). Promise/serviceability cached as `promise(listingId, pincode)` with a short `cacheLife`.
- **Server Actions** for storefront UI mutations (cart, wishlist, address) — they only call RPCs. **Route handlers** for external callers (revalidate hook, payment return, sitemaps). Payment webhooks stay in Edge Functions.
- **Auth:** `@supabase/ssr` `createServerClient`; Next.js 16 `proxy.ts` (formerly middleware) refreshes the session with `getClaims()`; matcher limited to `/account`, `/checkout`, `/orders`, `/cart` so catalogue pages never pay for it [V]. One exception, the catalogue pages `/c/{slug}`, `/shop/{slug}` and `/p/{slug}` (and their `/hi/` forms): a streamed page cannot answer 404 once Partial Prefetching has sent its shell, so the proxy checks the slug first (no session work) and rewrites an unknown one to the static 404 page `/{locale}/missing`. Categories are checked against an in-memory list (one read a minute per server, one every 10 s at most on a miss; DBSCHEMA C-220); shops and products by the page's own RPC (`api.get_shop`, `api.get_product_by_slug`), one call per slug with the answer remembered per server (known 10 min, unknown 1 min, failed 10 s, 5000 slugs per kind; DBSCHEMA C-221). Any failure lets the request through, so the page answers as before.

| Route | Shell | Cached (`use cache`) | Streamed dynamic | Invalidated by |
|---|---|---|---|---|
| `/` | static | CMS banners and curated collections incl. Deals (built, C-94: `api.get_home_content`, `use cache` tagged `cms:home` and `collection:{id}`, empty CMS renders nothing); "New makers" is a curated collection the admin fills in | "Delivers today near you" (pincode), recently viewed (private; built, C-81: a `<Suspense fallback={null}>` server component, the page itself stays static) | `cms:home`, `collection:*` |
| `/c/[slug]` | static | facets + first page per (category, sort, filters) | pincode badges, price/stock overlay | `category:*`, `listing:*` |
| `/s` | static frame | popular queries only, short | results | — |
| `/p/[slug]` | static | product, offers, prior price, reviews summary | pincode promise & fee, COD flag, live stock, other sellers | `product:*`, `price:*`, `stock:*` |
| `/shop/[slug]` | static | shop profile, maker story, first product page (built, C-105: `api.get_shop`, `api.list_shop_products`, `use cache` tagged `catalog` and `shop:{slug}`, one-minute revalidate; sort and keyset cursor in the URL) | distance, delivers-today (not built) | `shop:*` |
| `/cart` | static frame | — | whole cart (private, revalidated on open) | — |
| `/checkout` | dynamic, `noindex` | — | everything | — |
| `/account`, `/orders/*` | static frame | — | all user data | — |
| legal/help | static | versioned CMS | — | `policy:*` |

### 8.2 Performance budgets (CI-enforced) [U numbers]

**Status (2026-12-14): measured, report-only, not yet enforced.** The CI job "Bundle budgets" builds the storefront against a fresh local Supabase stack and reports per page; every step is `continue-on-error` and only warns, so no push fails on it. Tools: `scripts/checks/first-load-js.mjs` (first-load JS, CSS and preloaded fonts per page, ceilings in `scripts/checks/perf-budgets.json`), `size-limit` (`.size-limit.json`) and Lighthouse CI (`lighthouserc.json`, median of 5 runs, all assertions `warn`). Ceilings are the numbers measured on 2026-12-14 from a local production build plus 15% (a ratchet: lower them when a measurement improves, never raise them to make a run pass). **The 170 KB first-load JS target below is met on every measured page (157 to 168 KB gzip, 2026-12-22; product 168.3 KB, cart 167 KB)**; it was 220 to 257 KB after the first pass, from about 330 KB before. The second pass (2026-12-22): the check no longer counts Next's `noModule` polyfill script (about 38 KB, never downloaded by a browser that runs modules, so it was never part of a real first load); `@korza/ui` declares `"sideEffects": ["**/*.css"]` so unused components (dialogs, the OTP form) are dropped; the client chrome of every page gets its words as plain props from the server (shop and locale layouts) instead of translating in the browser (`features/search/header-strings.ts`, `features/catalog/status-strings.tsx`, the install banner), and the root layout has no site-wide `IntlProvider`, which together took both languages' `search` and `catalog` messages and next-intl's formatter and ICU parser (about 30 KB) out of every page. Guard tests in `client-bundle.test.ts`. **Precompiled messages (third pass, 2026-12-22):** `apps/storefront/next.config.ts` does by hand what next-intl's experimental `messages.precompile` does (its plugin also demands an `i18n/request.ts`, which this app avoids): every file in `packages/i18n/locales` goes through `next-intl/extractor/catalogLoader`, which compiles each ICU message at build time, and `use-intl/format-message` is aliased to its parser-free `format-only` build. Product 179 to 170 KB, cart 202 to 167, login 167 to 158. **Rule that follows:** a plain message stays a plain string, but one with an argument, plural or tag becomes an array, so read messages only through a translator (`t`, `createTranslator`), never as `messages.x.y` text, and never import a message file in client code (`features/cart/route-error.tsx` now gets its words from the shop layout). Vitest still uses the raw files and the full formatter, so the message text itself stays tested; the precompiled path is covered by a guard test (`client-bundle.test.ts`) and was checked in a production build and `next dev` on 46 pages in both languages. **Review forms load on first use (fourth pass, 2026-12-22):** the write, report, ask, answer, edit and delete forms live in `features/reviews/review-forms.tsx`, loaded through `React.lazy` (`lazy-forms.tsx`, one chunk for all six) only when a form is shown: the report form when its disclosure first opens, answer, edit and delete after their button, the ask form for a signed-in visitor and the write form for an eligible buyer (both still rendered on the server, so their HTML is there before the code). A signed-out visitor loads none of them. While the code loads a skeleton holds the form's place. Product page 170.1 to 168.3 KB. Still on every page: `tailwind-merge` (8.7 KB). **Condition to make the job blocking:** 10 consecutive green runs on `main` and at least one week of data, then remove the `continue-on-error` lines and pass `--strict`; tighten the ceilings from the real CI numbers first (the CI job runs on an empty catalogue, so it cannot measure image LCP; that is measured locally with the demo seed, see `docs/STOREFRONT-BACKLOG.md` section 13). A guard test (`apps/storefront/src/lib/client-bundle.test.ts`) keeps client components from importing the `@korza/i18n` barrel at runtime, which was the largest single cause (60 KB gzip of every app's messages in each shop page).

- First-load JS ≤ 170 KB gz on PDP/category; CSS + fonts ≤ 100 KB. `size-limit` + Lighthouse CI; RUM via `web-vitals` → PostHog.
- Server Components by default; client components only for variant picker, add-to-cart, gallery. `next/dynamic` on scroll for maps, reviews, Q&A. Long tasks split with `scheduler.yield()` (fallback `setTimeout`) [V].
- Images: AVIF → WebP via CDN loader, explicit `sizes`, width/height always set, only the LCP image gets `priority`/`fetchPriority="high"`. Low-data mode (`Save-Data` or cookie) lowers quality and disables carousels/autoplay.
- Fonts: `next/font`, Latin + Devanagari subsets, two weights, `display: swap` with metric-adjusted fallbacks.
- Third parties: no tag manager; analytics lazy and only after consent; Turnstile only on login/checkout.

### 8.3 SEO

`Product`/`Offer`/`AggregateRating`/`BreadcrumbList` on PDP; variants as `ProductGroup` + `hasVariant` + `variesBy` [V]. One canonical per product group (`?v=` for variants). Filtered category URLs canonical to the base page except a curated allowlist. `/` English, `/hi/` Hindi with `hreflang` `en-IN`, `hi-IN`, `x-default`; locale passed as an argument to cached functions [V]. Sitemaps via `generateSitemaps()` ≤ 50,000 URLs per file, keyset queries [V].

### 8.4 Seller and admin panels (Vite SPA)

- TanStack Router (file routes, auto code-splitting, zod-validated search params) + TanStack Query (`queryOptions` factories per module in `packages/shared`).
- **Optimistic updates only for non-money, non-stock actions** (notes, tags, drafts). Accept order, pack, price, stock, refunds, payouts wait for the RPC result, then invalidate [V pattern; rule from D2].
- Large tables: TanStack Table + Virtual; **keyset pagination** (`WHERE (created_at, id) < ($1,$2) ORDER BY created_at DESC, id DESC LIMIT 50`); no OFFSET, no exact counts on big tables; exports run as worker jobs.
- Forms: react-hook-form + zod schemas from `packages/shared`; the RPC re-validates. Money inputs are paise integers. The profit calculator calls the **same fee-engine TS module** as tests compare against SQL (Section 24).

### 8.5 Seller delivery mode (offline-first PWA)

- **Shipped in M1 (C8, PWA basics):** `src/sw.ts` precaches the app shell only and serves it for every same-origin navigation (offline boot), plus a same-origin image cache (CacheFirst, 60 entries, 30 days). Rules live in `apps/seller/src/sw-policy.ts`: only GET, same-origin, non-API paths are ever answered from a cache; Supabase (cross-origin) and `/auth|rest|functions|storage|realtime|rpc|api/` paths are never read from or written to a cache. The worker is hand-written Cache API code, because the `workbox-*` runtime modules are not direct dependencies. A new version waits behind an in-app "New version available, reload" banner. Delivery routes, "today's drops" NetworkFirst, the outbox and sync below are M3.
- **Storefront PWA (installable, no offline shopping):** `apps/storefront/public/sw.js` (hand-written, no dependency, registered in production only) caches `/_next/static/*`, the icons and same-origin images (60 entries, 30 days) and nothing else; navigations always hit the network and fall back to the static `/offline.html` (no product data) only when it fails. Pages, RSC payloads, `/api/*`, Supabase, cart, price and stock are never cached, because a stale price or stock number is a business bug. Rules are tested in `apps/storefront/src/features/pwa/sw-policy.test.ts`.
- `vite-plugin-pwa` with `injectManifest`; precache shell + delivery routes; images CacheFirst with expiry; "today's drops" NetworkFirst (3 s timeout); never cache mutation responses [V].
- **IndexedDB outbox (Dexie):** each proof event (OTP check, GPS, photo hash, COD collected, failed attempt) gets a client UUIDv7 `idempotency_key`, device `captured_at` and a monotonic sequence, then is sent to `submit_delivery_proof`, which has a unique constraint on the key. The server rejects events that conflict with the state machine and returns the current state; the client never overwrites server state.
- **Background Sync is not available on iOS Safari** [V]; the guaranteed path drains the queue on app open, `online`, `visibilitychange` and a foreground timer; UI shows pending count and "Sync now".
- Geolocation `watchPosition(enableHighAccuracy)` only while a drop is open; store accuracy; re-ask if worse than _100 m; the server measures the distance to the customer's optional drop-off pin with PostGIS `ST_Distance` and records a verdict against `delivery.proof_radius_m` (_200 m suggested `[TBD]`) as dispute evidence; it never blocks the handover (DBSCHEMA C-93). No background location in a PWA — that is the trigger for a native seller app.
- Camera via `capture="environment"`; compress in a Web Worker (`OffscreenCanvas`, WebP, _1280 px, _0.7) → SHA-256 in the event → upload through a signed Storage URL.

### 8.6 Shared frontend packages

`packages/ui` (shadcn/ui + Tailwind v4 `@theme` tokens + Storybook), `packages/i18n` (ICU messages en/hi shared by next-intl and use-intl; CI lint for missing keys; never concatenate fragments), `packages/db-types` (`supabase gen types` in CI, never hand-edited), `packages/shared/api` (hand-written zod-validated wrappers per RPC, because generated RPC types have known gaps [V]).

## 9. Integration architecture

**Adapter library (D12)** used by every outbound call:

| Concern | Rule |
|---|---|
| Timeout | per dependency, from measured p99 |
| Retry | capped exponential backoff with **full jitter**; only idempotent calls or calls with an idempotency key [V] |
| Retry budget | token bucket per dependency so retries cannot amplify an outage [V] |
| Circuit breaker | only where a real fallback exists (Porter→Shadowfax, WhatsApp↔SMS→voice OTP, Google→Ola geocode); open state tested in CI [V] |
| Raw payloads | every request/response and inbound webhook stored (redacted) for replay and reconciliation |
| Kill switch | each provider can be disabled by a config row |

**Webhook ingest (D8):** verify HMAC over the **raw body** (Razorpay: HMAC-SHA256 of the raw body vs `X-Razorpay-Signature`, hex [V]; Cashfree, if ever used: `x-webhook-timestamp + rawBody`, HMAC-SHA256, Base64); reject timestamps outside ±5 min **where the provider sends one (Razorpay sends none: C-167, the event id and idempotent transitions replace it)**; accept old and new secrets during rotation [V]; insert `webhook_event` with PK `(provider, provider_event_id)`; return 200; process from the queue. A valid signature does not stop replays — the unique key does [V].
**Dispute webhooks, as built (0192, DBSCHEMA C-192).** `payment.dispute.created / action_required / under_review / won / lost / closed` go to `api.apply_dispute_event` through the same consumer (verify, record, apply, archive in one transaction). The dispute is matched to the payment through the payment's order id (else the payment id); states only move forward, a won or lost row never changes (a conflict sets `needs_review` and writes an audit row); an open or under_review dispute blocks release (`parties.release_blockers` returns `open_dispute`); a lost one is booked once under `dispute:{id}:lost`. The alert window is the config key `payments.dispute.alert_hours` (developer default 72). The dispute response and evidence pack are not built.

**Provider anti-corruption layer (hyperlocal, courier):** interface `quote · book · track · cancel · parseWebhook(raw) → CanonicalEvent[] · capabilities {cod, otp, multiDrop, maxWeightKg}`. Canonical statuses with a rank; lower-rank events are stored but do not move the state machine except explicit back-edges (Porter `Reopened` = driver reassignment, not cancel) [V]. Dedupe key `(provider, external_ref, canonical_status, provider_ts)`. Poll any active booking whose last event is older than N minutes (Porter track: max 1 call/min/order [V]). Quote cache key `(provider, pickup_geohash7, drop_geohash7, vehicle, weight_band)`, 10-min TTL.

## 10. Spike, flash-sale and degradation design

1. **Admission (outside in):** Cloudflare Waiting Room on sale routes (FIFO or lottery; Turnstile-failed bots to an endless queue) [V] → per-user/IP **token bucket** in Valkey on add-to-cart, coupon, OTP, checkout → **checkout concurrency cap** per process.
2. **Hot SKUs:** Valkey `DECR` gate in front of the Postgres reserve; Postgres conditional UPDATE remains the truth (D9).
3. **Bulkheads:** separate connection budgets and worker lanes: checkout + payment webhooks > order ops > browse > reports/AI.
4. **Degradation order (shed from the bottom, via kill switches):** recommendations → AI summaries → natural-language search → non-critical notifications → seller analytics refresh. **Never shed:** payment webhooks, order state changes, health checks.
**Kill switches and flags, as built (0119, 0120, DBSCHEMA C-123, C-124).** Defined switches only: `checkout.disabled` (maintenance mode), `cod.disabled`, the per-shop switches `cod` and `self_delivery` (`platform.seller_switch`), and the site notice `banner.maintenance`. A switch with no code path is not defined (hyperlocal provider, coupons, sale mode wait for their feature). Enforcement is on the server only: `place_order` and `checkout_preview` read `platform.flag_on` and `platform.seller_switch_on` (one primary-key read each, inside the call that already runs, never live-cached); `parties.delivery_offer` stops offering SELF; the page only explains. A change takes effect on the next order or preview; the site notice is cached by the storefront for 1 minute (`cacheLife("minutes")`), so about a minute plus one page view. A read error or a missing row means "not applied" (today's behaviour). An order already placed is never changed. Staff change a switch from the admin Flags desk with `api.flag_set` (`flags.manage`, AAL2, required reason, version check, one audit row, no second approver). **Update (0189, C-189):** `prepaid.disabled` (0184) is also enforced in `place_order` (a prepaid order is refused with `prepaid_disabled`; COD unaffected), `checkout_preview` reports `switches.prepaid_open`, the storefront hides the online option, and the Flags desk lists it; in-progress payments, captures and webhooks are still never blocked.

5. **Rehearse:** k6 spike test at 10× at least 3 weeks before launch and before each sale; every runbook exercised on staging.

## 11. Security architecture

- **Zero trust between components:** clients hold anon key + user JWT only; service role only in the worker and Edge Functions (Secrets Manager); per-module DB roles; reporting role read-only on the replica; dev/MCP roles never write to production.
- **Admin:** Cloudflare Access or IP allow-list + mandatory 2FA + short sessions (access token _10 min); fine-grained permissions re-checked in the database for money actions, not only from JWT claims.
- **Auth hook claims (small):** role keys, `seller_ids`, `admin_perm_version`. The hook keeps required claims (`iss, aud, exp, iat, sub, role, aal, session_id, email, phone, is_anonymous`); execute granted only to `supabase_auth_admin` [V].
- **PII:** bank, PAN, KYC refs in a `pii` schema encrypted at application level with AWS KMS envelope keys (pgsodium TCE is pending deprecation — do not use [V]); other tables hold tokens or masked values; **a plain PAN or bank number exists only in memory inside the decrypt Edge Function (`decryptKycField`, no HTTP route returns it): the ciphertext comes from the service-role-only `api.kyc_decrypt_grant`, which audits every grant (never the value), caps grants per minute and alerts on a burst; production uses AWS KMS and refuses a KEK in the environment (DBSCHEMA C-180, `docs/runbooks/kms-setup.md`)**; call masking between parties; PII redacted before LLM calls.
- **Edge:** WAF managed rules, bot management, Turnstile on OTP/login/coupon/checkout, OTP rate limits per number/device/IP/ASN, +91 allowlist, sent-vs-verified ratio alert (SMS pumping).
- **Supply chain/CI:** Semgrep, Trivy, gitleaks, Dependabot/Renovate, ZAP; CERT-In empanelled pen test before launch.

## 12. Observability and SLOs

- **Tracing:** OpenTelemetry with W3C `traceparent` across Next.js (`instrumentation.ts`, Node runtime), Edge Functions (Deno OTel over HTTP, explicit propagator) [V], worker (NodeSDK). Put the trace id in RPC arguments / `application_name` so slow queries link to traces. Export to a collector in India.
- **Metrics:** RED per RPC/route; USE for DB, pooler, Valkey, queues; queue depth and age per lane; replica lag.
- **SLIs and error budgets:** checkout availability 99.9%; checkout p95 < 800 ms; webhook→processed p99 < 60 s; refund-in-24h ≥ 98%; settlement run success 100%; payment success rate vs baseline. Alert with **multi-window, multi-burn-rate** rules (page at 14.4× over 1 h/5 min and 6× over 6 h/30 min) [V]. Signed error-budget policy freezes feature work when spent.
- **Business alerts:** payment success drop, order-rate drop, refund timer at 18 h, settlement split near day 40, recon breaks, DLQ growth.

## 13. Environments, backups and DR

- `local` (Supabase CLI), `staging`, `production` — separate Supabase projects, **explicitly in ap-south-1** (choosing the general "South Asia" area may place it elsewhere [V]).
- Production: Pro plan or higher, **PITR on** (_2 min worst-case RPO; turns off daily backups) [V]; quarterly restore drill into a scratch project with a timed RTO.
- DR: nightly logical dump + Storage replication to S3 in Hyderabad (ap-south-2). Supabase does not publish failover time, so the 1-hour RTO is **proven by drill** [VERIFY]. Schema stays portable (D1, plain Postgres) so RDS Multi-AZ remains a `pg_dump` away.

## 14. Scaling roadmap (do these in order, only when the trigger fires)

| Step | Trigger | Action |
|---|---|---|
| 1 | Any slow query | `pg_stat_statements`, index advisor, `EXPLAIN ANALYZE` |
| 2 | CPU > 70% sustained after tuning | Bigger compute (launch on Medium/Large) |
| 3 | Reports/BI load on primary | One read replica for admin/BI |
| 4 | Catalog read load | More edge caching (tags), not replicas |
| 5 | Search p95 > 300 ms or > _1M SKUs | Typesense/Meilisearch consumer |
| 6 | Event tables too large | Archive cold partitions to S3/Parquet |
| 7 | Relay lag SLO broken | CDC (logical replication) |
| 8 | Write throughput beyond largest compute, or contractual HA | RDS/Aurora, then consider extracting search/AI/media services |

---

# PART B — LOW-LEVEL DESIGN

## 15. Conventions

| Item | Convention |
|---|---|
| IDs | `uuid` v7 (time-ordered, index-friendly) for entities, **generated in the application** (Supabase default is Postgres 17, which has no native `uuidv7()`; native support arrived in PG18 [V]); `bigserial` for high-volume internal rows (journal lines, events). Public order numbers are separate human codes. |
| Time | `timestamptz` stored UTC; displayed IST; financial year `YYYY-YY` from 1 April |
| Money | `*_paise bigint`, `*_bps int`; amounts travel in JSON as integers or strings |
| Names | `snake_case`; tables singular; RPCs verb_noun (`place_order`); events `aggregate.past_tense` |
| Status columns | `text` + CHECK (easier to evolve than enums), changed only by transition RPCs |
| Soft data | `jsonb` only for snapshots, raw payloads and extensible attributes — never for money totals |
| Concurrency | `version int` on mutable aggregates (optimistic lock) |
| Errors | RPCs raise with stable codes (`out_of_stock`, `illegal_transition`, `stale_version`, `idempotency_conflict`, `forbidden`); clients map codes, never parse messages |
| Migrations | `supabase/migrations/` is truth; expand → migrate → contract for breaking changes; `lock_timeout` 5 s |

**Standard RPC template**

```sql
create function api.<verb_noun>(p_idempotency_key text, ... ) returns <type>
language plpgsql security definer set search_path = '' as $$
begin
  -- 1. authz: actor from (select auth.uid()); permission + ownership check against tables (not only claims)
  -- 2. idempotency: claim platform.idempotency_key (scope, key, request_hash); replay if completed
  -- 3. lock rows in a fixed order (FOR UPDATE), check version/state guards
  -- 4. do the change; write event row, outbox row, audit row (if privileged)
  -- 5. store response on the idempotency row; return
end $$;
revoke all on function api.<verb_noun> from public, anon;  grant execute ... to authenticated;
```

## 16. Ledger

Reference designs: Square Books (account / entry / posting), Stripe Ledger (immutable log), Modern Treasury (mutable only while pending), TigerBeetle two-phase transfers [V].

```sql
create table ledger.account (
  id bigserial primary key,
  code text not null,          -- seller_payable, seller_receivable, seller_reserve, seller_deposit_liability,
                               -- commission_revenue, delivery_fee_revenue, gst_output_on_fees, tcs_payable,
                               -- tds_payable, pa_escrow_clearing, courier_cod_receivable, gateway_fee_expense,
                               -- promise_payout_expense, customer_refund_payable, wallet_credit_liability,
                               -- customer_order_liability
  owner_type text not null check (owner_type in ('platform','seller','customer','provider')),
  owner_id uuid,
  normal_side text not null check (normal_side in ('debit','credit')),
  unique nulls not distinct (code, owner_type, owner_id)   -- platform accounts have null owner_id; plain UNIQUE would allow duplicates
);
create table ledger.journal_entry (          -- monthly partitioned (Section 4): PK and unique keys must contain the partition key
  id bigserial,
  idempotency_key text not null,            -- 'order_item:{id}:delivered', 'settle:{run}:{seller}'; global uniqueness lives in ledger.journal_key
  -- primary key (id, effective_at)         -- exact DDL: DBSCHEMA.md §13
  kind text not null,                       -- sale, fee, refund, netting, reversal, deposit, payout, adjustment
  status text not null default 'posted' check (status in ('pending','posted','voided')),
  reverses_id bigint references ledger.journal_entry(id),
  source_type text, source_id text,
  effective_at timestamptz not null, created_at timestamptz not null default now(), created_by uuid not null
);
create table ledger.journal_line (
  id bigserial primary key,
  entry_id bigint not null references ledger.journal_entry(id),
  account_id bigint not null references ledger.account(id),
  direction char(1) not null check (direction in ('D','C')),
  amount_paise bigint not null check (amount_paise > 0)
);
-- deferred constraint trigger: sum(D) = sum(C) per entry at commit
-- triggers reject UPDATE/DELETE on lines and on posted entries (only pending → posted | voided)
create table ledger.account_balance (account_id bigint not null, shard int not null default 0,   -- shard > 0 only for hot platform accounts
  posted_paise bigint not null, pending_paise bigint not null, last_line_id bigint not null, version int not null,
  primary key (account_id, shard));
-- ledger.journal_key (idempotency_key text primary key, entry_id bigint) is the global unique guard,
-- because a UNIQUE on a partitioned table must include the partition key. Exact DDL: DBSCHEMA.md §13.
```

**Rules**

- Money moves only through `ledger.post_entry(key, kind, lines[])`. The unique key in `ledger.journal_key` (inserted in the same transaction) is the final guard against double posting. `post_entry` also checks sum(D) = sum(C) in-function as a backstop, because constraint-trigger propagation to partitions on PG17 is [VERIFY].
- **Pending (two-phase)** entries for: funds held under delayed split until release; refund initiated → confirmed by webhook; payout initiated → confirmed. Pending resolves exactly once, by posting or voiding.
- Balances updated in the same transaction for seller accounts; **platform hot accounts** (`pa_escrow_clearing`, `commission_revenue`) computed on demand or sharded into N rows to avoid row contention. Nightly job recomputes balances from lines and alerts on drift.
- **One payout rail per money (0175, C-170).** The same `seller_payable` must never be paid twice. Money inside a Razorpay transfer is *held* (marker `payments.shipment_hold`, every state except settled and reversed). `parties.finance_json.available_paise` = payable - held - reserved - receivable; the manual settlement RPCs refuse an amount that fits only because held money is counted (`route_managed`), `admin_net_receivable` refuses a seller whose `payments.seller_payout_mode` is `route`, and a daily check records a critical `payments.invariant_break` when held money exceeds the payable or open requests overlap it. `oms.shipment.settlement_eligible_at` is written only by the hourly sweep, which **fails closed** (no approved `payments.release.enabled` row = OFF; no approved `returns.window_days.default` row = never eligible); the release job must re-check `parties.release_blockers` at pick time.
- Every seller has payable, receivable, reserve and deposit sub-accounts. Settlement nets receivable against payable **inside one entry**.
- Example (PRD 6.3, prepaid ₹1,050, 8% commission) — on capture: D `pa_escrow_clearing` 105,000 / C `customer_order_liability` 105,000 (Section 28 step 5). On delivery: D `customer_order_liability` 105,000 / C `seller_payable` 94,960 · C `commission_revenue` 8,000 · C `gst_output_on_fees` 1,440 · C `tcs_payable` 500 · C `tds_payable` 100 (paise). Output GST ₹50 remains the seller's liability inside their payable [VERIFY — CA on presentation].

## 17. Idempotency

```sql
create table platform.idempotency_key (
  scope text not null, key text not null,
  request_hash bytea not null,                  -- sha256 of canonical request; mismatch → 422 idempotency_conflict
  status text not null default 'in_progress' check (status in ('in_progress','completed','failed')),
  recovery_point text,                          -- phase marker for multi-step requests
  response_code int, response_body jsonb,
  locked_until timestamptz not null default now() + interval '60 seconds',
  created_at timestamptz not null default now(),
  primary key (scope, key)
);
```

Claim with `INSERT … ON CONFLICT DO NOTHING RETURNING`; if no row: `completed` → replay stored response; `in_progress` with live lease → 409; expired lease → take over with `UPDATE … WHERE locked_until < now()` [V, Stripe/Brandur]. Keys kept 7 days (money keys are also permanent through `journal_entry.idempotency_key`). Outbound calls reuse the same business key, e.g. refund `rf_{return_id}`, release `rel_{run}_{split}` [V].

## 18. Outbox and inbox

```sql
create table platform.outbox_event (
  id bigserial primary key,
  aggregate_type text not null, aggregate_id text not null, aggregate_seq bigint not null,
  event_type text not null, version int not null default 1,
  payload jsonb not null, occurred_at timestamptz not null default now(),
  published_at timestamptz, attempts int not null default 0, locked_until timestamptz,
  unique (aggregate_type, aggregate_id, aggregate_seq)
);
create index on platform.outbox_event (id) where published_at is null;
create table platform.inbox (consumer text, event_id bigint, processed_at timestamptz default now(),
  primary key (consumer, event_id));
```

Relay: `select … where published_at is null and (locked_until is null or locked_until < now()) order by id limit 500 for update skip locked` → set lease → send to pgmq lanes by `event_type` → stamp `published_at`. Consumers write their effect and the `inbox` row in one transaction [V].

## 19. State machines

```sql
create table oms.transition (
  machine text, from_state text, to_state text,
  delivery_mode text not null default '*',                                 -- '*' = any (a PK column cannot be an expression or null)
  required_permission text, requires_reason bool not null default false,
  primary key (machine, from_state, to_state, delivery_mode)
);
```

One transition RPC per machine (order, shipment, return, seller, seller COD status, saga): `select … for update` → version check (`stale_version`) → transition exists (`illegal_transition`) → permission + **guards in SQL** → update status and `version` → event row → outbox row [V]. Guards examples: `delivered` (SELF) requires a `delivery_proof` with `otp_verified` and GPS within _200 m; `refunded` requires `return_picked_up`; `packed` requires a pack-proof photo id. Column privileges prevent `UPDATE status` from anywhere else. States and transitions are those in PRD 5.1.

## 20. Sagas

Single database → most steps are local transactions; saga state only where external calls exist (PA, hyperlocal partner, GSP, payouts). **Orchestrated by the worker** [V].

```sql
create table oms.saga (
  id uuid primary key, kind text not null,          -- checkout, cancel, return, settlement
  subject_id text not null, step text not null,
  status text not null check (status in ('running','compensating','completed','failed','manual')),
  context jsonb not null, next_attempt_at timestamptz, deadline_at timestamptz not null,
  attempts int not null default 0, version int not null default 0, unique (kind, subject_id)
);
create table oms.saga_step_log (id bigint generated always as identity primary key,
  saga_id uuid not null references oms.saga(id), step text not null, action text not null check (action in ('do','undo')),
  result text, idempotency_key text unique, at timestamptz not null default now());
```

| Saga | Steps → compensations |
|---|---|
| Checkout | reserve (→ release) · create payment order (→ expires) · capture → confirm (late capture → re-reserve or auto-refund) |
| Cancel | cancel partner booking · release stock · refund (two-phase) · reverse ledger |
| Return | schedule pickup → verified pickup → refund (24 h timer) → QC → claim / recover from seller |
| Settlement | collect → preview → checker approve → pending entry → PA release (idempotent) → webhook posts or voids (void → requeue) → statement |

Every saga has `deadline_at`; past it → `manual` + ops ticket.

**Account and privacy centre (built 0064, DBSCHEMA C-63).** Customer-facing DPDP rights live in the `compliance` module: a consent ledger (append-only), a data export (worker job, private bucket, 7 days, signed link per click) and erasure (cooling-off from config `compliance.erasure_cooling_off_days`, cancel during it, blocked while an order, refund or dispute is open, daily job anonymises the login and personal data and never touches invoices, ledger, audit or consent proof). Identity always comes from the token. See DBSCHEMA C-63 for the exact steps and what survives.

**Admin Compliance desk (built 0116, DBSCHEMA C-120).** Read-only over what the `compliance` module really holds: erasure and export requests (status and dates, the phone as the last two digits, never a user id or a file path), consent counts per purpose, recorded `support.sla_breach` counts, and an insert-only register of the yearly dark-pattern self-audit (13 fixed patterns, a private `compliance-reports` bucket, no public certificate). Keys `compliance.view` and `compliance.audit_manage` (AAL2, `compliance_officer` and `super_admin`). Policy versions, ranking versions and the prior-price log are not built (PHASES §15 #51 to #53); no staff action on erasure or export exists (#54).

**Admin Reports (built 0125, DBSCHEMA C-129).** Read-only, live aggregates over the real tables, no read model (display only, D10): three RPCs `api.admin_report_orders`, `admin_report_supply`, `admin_report_service` taking `p_window` (`last_7d`, `last_30d`, `current_fy`; IST edges, 1 April financial year, at most 366 days), gated on `reports.view` (AAL2; `super_admin`, `ops_admin`). Counts, sums and medians only, never an id or free text, so no audit row. Every KPI has one definition, written in the C-129 row and in the migration header. A KPI with no source is removed from the screen and listed in its "what is not measured yet" note (on-time delivery, HYPERLOCAL and COURIER, return and RTO rates, GMV); an empty window shows "no data yet", never a 0 rate. CSV export is built in the browser from the fetched aggregates. Measured cost: about 600 ms for the orders report at a synthetic 50,000 orders; no index until real volume needs one.
**Product photo variants (built 0117, DBSCHEMA C-121).** The seller's browser makes up to three WebP files per photo: the original (longest side 1600 px) and a 640 px and a 1280 px wide copy, a size only when narrower than the original; each file under 1 MiB and uploaded with a one-year `cacheControl` (names are unique and never overwritten). Names: `{uuid}.webp` (old photo, no variants), `{uuid}_640-1280-1450.webp` (variant widths, then the original's width), `{uuid}-640.webp` (a variant file). `catalog.media.storage_path` holds the original's name, so the storefront reads the widths from the path it already gets and builds `srcset` and `sizes` on the plain `img` tag (`imageSources` in `apps/storefront/src/features/catalog/image-url.ts`; no `next/image`, no Vercel image quota); the original stays the fallback `src`. The add RPC checks that every listed variant exists. Storage policies, the live guard and the orphan sweep treat a variant as part of its original (`catalog.product_media_base`): a variant is referenced exactly when its original is.

**Storage orphan sweep (built 0097, DBSCHEMA C-100).** A worker job in the `platform` module (`apps/worker/src/platform/jobs/storage-orphan-sweep.ts`) deletes Storage files that no row references and that are older than a grace period (default 7 days, floor 1). The database decides everything that protects data: an **allowlist of six buckets** (`product-media`, `store-logos`, `pack-proof`, `delivery-proof`, `data-exports`, `return-evidence`; the sixth since 0133, C-137), each with its own reference rule; other buckets, `kyc-documents` and `payout-proof` included (retention `[VERIFY]`), are refused. It is a **dry run unless** the approved config row `storage.orphan_sweep.mode = delete`, the worker env `STORAGE_SWEEP_ALLOW_DELETE=true` and a completed, non-aborted dry run of that bucket that listed at least one file and finished within `storage.orphan_sweep.dry_run_max_age_days` (default 7, developer-chosen technical value; 0101, C-104) all hold. **Runbook before approving the delete row:** read the latest dry-run candidate list (`platform.storage_sweep_run.paths`) of every bucket; the flow is dry run, owner reads the full list, a second person approves the config row, the next run deletes. One advisory lock per pass, per-bucket cadence from the run table (default 24 h), batches of 100 re-checked right before deletion, a cap per run, and an abort (nothing deleted) when the reference query fails, nothing is referenced, or orphans exceed 20% of the bucket and 20 files. Every run is a row in `platform.storage_sweep_run`; a dry run keeps every candidate path. The safety values are technical values chosen by the developer, not business rules.

## 21. Inventory and made-to-order capacity

```sql
create table inventory.stock (sku_id uuid, location_id uuid, on_hand int not null, reserved int not null default 0,
  primary key (sku_id, location_id), check (reserved >= 0 and on_hand - reserved >= 0));
create table inventory.reservation (id uuid primary key, order_id uuid, sku_id uuid, location_id uuid,
  qty int not null check (qty > 0), status text not null check (status in ('held','committed','released','expired')),
  expires_at timestamptz not null, idempotency_key text unique);
create index on inventory.reservation (expires_at) where status = 'held';

-- reserve, per SKU in ascending sku_id order; 0 rows → out_of_stock, abort txn
update inventory.stock set reserved = reserved + $qty
 where sku_id = $1 and location_id = $2 and on_hand - reserved >= $qty;

create table inventory.capacity_slot (seller_id uuid, sku_group text, day date, capacity int not null, used int not null default 0,
  primary key (seller_id, sku_group, day), check (used <= capacity));
-- book earliest day with room within 21 days → sets ready_by; none → listing pauses (capacity.full)
```

Lifecycle: `held` (15 min) → `committed` on capture / COD confirm → stock deducted on dispatch (`stock_movement` row) → restock after QC pass. pg_cron sweeper every minute releases expired holds with `FOR UPDATE SKIP LOCKED`. One-of-a-kind = `on_hand 1`. Stock changes only through `stock_movement` rows (reconciled daily) [V].

## 22. Gapless invoice numbering

```sql
create table tax.invoice_counter (issuer_id text, doc_type text, fy text, last_no int not null default 0,
  primary key (issuer_id, doc_type, fy));
-- inside the short invoice txn, at dispatch time:
insert into tax.invoice_counter values ($issuer, 'INV', $fy, 0) on conflict do nothing;
update tax.invoice_counter set last_no = last_no + 1
 where issuer_id = $issuer and doc_type = 'INV' and fy = $fy returning last_no;
alter table tax.invoice add unique (issuer_id, doc_type, fy, number);
```

Sequences leave gaps on rollback, so a locked counter row is required; never batch [V]. Issuer = seller GSTIN, or enrolment/Udyam number. Separate series per doc type (invoice, bill of supply, credit note). Number format ≤ 16 chars `[A-Z0-9/-]`, asserted. Never delete an invoice; cancel with a credit note.

## 23. Effective-dated config and rates

```sql
create extension if not exists btree_gist;
create table pricing.commission_rate (
  id bigserial primary key,
  scope text not null check (scope in ('product','category_band','category','platform')), scope_id text not null,
  rate_bps int not null check (rate_bps between 0 and 5000),
  valid tstzrange not null, created_by uuid not null, approved_by uuid, check (approved_by <> created_by),
  exclude using gist (scope with =, scope_id with =, valid with &&)
);
```

Same shape for `config_value`, `hsn_rate`, `delivery_fee_band`, TCS/TDS rates, return windows, COD caps [V]. Never edit a live row: close its range and insert a new one. Increases start no earlier than `now() + notice_period` (enforced in the RPC). Lookup at order time: product → category_band → category → platform where `valid @> order_placed_at`. Order items store the **value and the row id**.

## 24. Money math and the fee engine

**[VERIFY — CA]** Sources disagree on whether the GST portal and e-invoice expect per-line rounding or rate-wise totals rounded once. Do not build invoice totals until the CA fixes one sequence; any residual goes to an explicit round-off field, never into hand-edited tax amounts (`RULES.md` §4).

Order of computation per order item (all in paise, half-up once per line):

1. Item price (GST-inclusive or exclusive per config).
2. Allocate order-level coupons and seller-funded discounts across lines by **largest remainder**, weighted by line value, ties by line index [V].
3. Taxable value per line.
4. GST by place of supply: intra-state → total GST first, CGST = floor(half), SGST = remainder; inter-state → IGST.
5. Commission on taxable value (base per PRD 6.2.7).
6. GST on fees.
7. TCS (Segments A, B) and TDS (per PAN, including seller-collected cash).

`pricing.compute_order_item_economics(...)` (SQL) is the single implementation used by settlement; `packages/shared/fee-engine` (TS) is the mirror used by the profit calculator. **Parity test:** 10k randomized carts must match to the paisa.

**As built (slice 1, 0130, C-134):** the commission part of the engine is `pricing.commission_rate_for` (the lookup: product, then per category level nearest first the price band and the category row, then platform) and `pricing.commission_paise(base, bps)` = floor(base x bps / 10000), the rule settlement computes inline (half-up per the line above is a separate decision, PHASES §15 #70). The seller calculator is `api.commission_quote`; its TypeScript mirror and the parity test come in slice 2. GST on fees, TCS and TDS are not built (`[VERIFY - CA]`).

**As built (slice 2, 0131, C-135):** every rate row is written by `pricing.fee_apply_rate`; guardrails (`commission.min_bps`, `commission.max_bps`, no values seeded) are part of `pricing.fee_check_shape`; a shop owner can ask for a lower product rate (`api.seller_request_rate_change`, decided by one `fees.approve` holder); staff bulk changes are batches of product-level proposals decided as one (`api.fees_bulk_*`, cap `commission.bulk_max_rows`, default 500); sellers get `commission_change` and `commission_request_decided` notifications. The TypeScript mirror of the money rule is `packages/shared/src/fee-engine`, checked against `pricing.commission_paise` by `tests/property/commission.parity.test.ts`.

**As built (slice 3, 0143, C-143):** commission rounding has a mode, `floor` or `half_up` (PRD 6.2.7). `pricing.commission_paise(base, bps, mode)` is the one rule; the item snapshot `oms.order_item.commission_rounding` is stamped by a trigger from the approved config row `commission.rounding` (no row = floor), and delivery posting, COD confirmation, earnings, the finance reads and the return reversal all use the item's own mode. The shared TypeScript `commissionPaise(base, bps, mode)` matches it; `api.commission_quote` says which mode is in force. Switched off until the row is approved.

**Coupons, slice 1 (0160, C-160; slices 2 to 4 follow):** the model and the admin desk, with nothing priced yet. A coupon is `pricing.coupon` (percent or flat, cap, minimum order, budget, per-user limit, finite validity, first-order and auto-apply flags, scope seller AND categories AND products, `seller_share_bps` = who pays). **A staff coupon is 100% platform-funded**; a shop funds only coupons it creates itself in the seller app (slice 3); a split needs the shop's opt-in and belongs to the first-sale programme and sale events (not built). Activation needs every required field (`pricing.coupon_missing`); a platform-funded budget above the approved row `coupons.approval_threshold_paise`, or with no row, needs a second person (`coupons.approve`, not the creator or requester). An active coupon's money fields never change: raise a budget or extend a date by copying it to a new draft, which is approved again. Planned rules for the pricing step (0161 onward, PHASES §15 #89): one function used by `get_cart`, `checkout_preview` and `place_order`; the discount is shared over the lines by **largest remainder** (the §24 rule above, order-level discount first, then tax); `line_total_paise` is what the customer pays; commission is on the net for a seller-funded discount and on the gross for a platform-funded one; one coupon per order; the delivery fee is not discounted; a redemption is created in the `place_order` transaction with an atomic budget update and released on cancel, failed payment and expiry.

**Coupons, slice 2 (0161, 0162, C-161, C-162):** built as planned above. One rule `pricing.coupon_quote` is called by `cart.preview_for` and `api.place_order` with the same lines in the same order; the code lives on `cart.cart.coupon_code`; largest-remainder allocation in `pricing.allocate_discount`; `order_item.line_total_paise` is the net amount and `commission_base_paise` the commission base; the redemption is created in the `place_order` transaction (coupon row locked after the cart row, guarded budget UPDATE) and a trigger on the order status confirms or releases it; books use the new `promo_expense` account and returns reverse the platform part pro rata. Kill switch `coupons.disabled`. Abuse limits (0164) and seller discounts (0163) follow.

**Coupons, slice 3 (0163, C-163):** a shop owner makes and runs the shop's own coupons in the seller app and pays all of the discount (`seller_share_bps = 10000`; slice 2 already books it: the commission base is the net price and the platform part is 0). A shop coupon is approved by one Korza person (`coupons.approve`, not the requester) unless the approved row `coupons.seller_self_serve` is true (PHASES §15 #114); the guardrails `coupons.seller_max_percent_bps`, `seller_max_budget_paise` and `seller_max_days` are approved rows with no seeded value (#115); the open-coupon cap (50) and the automatic-coupon cap (5) are developer-chosen technical defaults with an optional row each. Staff can pause or end a shop coupon with a reason and a staff pause is a hold the shop cannot lift (#117). `pricing.coupon_quote` considers automatic coupons only of no shop or of a shop in the cart, so one shop's automatic coupons cannot crowd out the others in the 50-candidate window.
**Coupons, slice 4 (0164, C-164):** a signed-in person may try at most 20 codes a minute and have 30 refused tries an hour (guest cart: 20 saves a minute); these are developer-chosen technical limits (config rows if approved, none seeded). `api.apply_coupon` returns a refusal instead of raising it so that the try is remembered; the answer for too many tries is `too_many_attempts` and never says whether a code exists. The try log (`pricing.coupon_attempt`) holds no code or contact and is purged after 24 hours. `api.coupon_abuse_signals` gives counts only to `coupons.manage` or `coupons.approve`. No per-IP limit in the database (the database sees only the server's address) and no automatic pause: PHASES §15 #119 to #122.

## 25. Snapshots and audit

`oms.order_item` stores immutable: title, SKU attributes, customisation (the chosen values as `{code: {label, type, value, value_label, price_delta_paise}}`, frozen at `place_order`; the unit price and line total include the delta, C-99), seller id, legal name, GSTIN/Udyam, segment, HSN, GST rate bps, place of supply, MRP, price, discount allocation, taxable value, commission bps **and rate row id**, fee config version, stock type, lead time, return policy snapshot, delivery mode, promise. Money and tax never re-join live tables.

```sql
create table audit.audit_log (
  id bigserial, at timestamptz not null default now(), actor_id uuid, actor_role text,
  action text not null, target_type text, target_id text, reason text, request_id text,
  before jsonb, after jsonb,                    -- PII masked
  prev_hash bytea, row_hash bytea,              -- optional hash chain; daily anchor to S3 Object Lock
  primary key (id, at)
) partition by range (at);
```

`UPDATE`/`DELETE` revoked; written in the same transaction as every privileged write.

## 26. RLS and authorization

```sql
-- good: evaluated once per statement, uses index on seller_id
create policy seller_reads_own on oms.shipment for select to authenticated
  using ( seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])) );
```

- `(select auth.uid())` / `(select auth.jwt())` wrappers; index every policy column; avoid joins — use `security definer` helpers with `set search_path = ''` or the `seller_ids` claim [V]. Clients also pass the filter explicitly (`.eq('seller_id', …)`).
- Customers see only their own orders; sellers see only shipments where they are the seller, and only the customer data needed for delivery until delivery completes (DPDP minimisation); staff permissions from `identity.staff_membership`.
- pgTAP tests per policy: cross-seller reads fail; direct writes to ledger/stock/status fail.

## 27. Database settings and connections

| Client | Connection | Notes |
|---|---|---|
| Next.js server, Edge Functions | transaction pooler `:6543` | **prepared statements off**; no `SET`, `LISTEN`, advisory locks, cross-txn temp tables [V] |
| Worker | session mode `:5432` or direct; own DB role; fixed pool 10–20 | needs advisory locks, `LISTEN`, long settlement txns [V] |
| Migrations, `pg_dump` | direct | |

Rule: direct + pooler backend connections must stay below `max_connections` (Medium 120, Large 160; Auth/Storage/PostgREST share the budget) [V].

| Role | `statement_timeout` | `lock_timeout` | `idle_in_transaction_session_timeout` |
|---|---|---|---|
| `anon` | 3 s (default) [V] | — | — |
| `authenticated` | 5 s [U] | 2 s | 15 s |
| worker | 60 s | — | — |
| migrations | — | 5 s | — |

After changing role timeouts: `NOTIFY pgrst, 'reload config'` [V]. Isolation: `READ COMMITTED` for operations protected by conditional updates and row locks; `REPEATABLE READ` for reconciliation and statements; `SERIALIZABLE` only for rare multi-row invariants, with retry on `40001`.

**Index playbook:** B-tree for lookups; **partial** for hot subsets (`shipment(seller_id, promise_at) where status in (…open…)`, `reservation(expires_at) where status='held'`); **covering** (`INCLUDE`) for seller order lists; **BRIN** on `created_at` in append-only partitions; **GIN** on stored `tsvector` and `gin_trgm_ops`; **HNSW** for vectors; **GiST** for PostGIS zones and exclusion constraints. Hot platform counters (sale GMV, coupon totals) sharded into N rows; coupon budgets by conditional `UPDATE … WHERE used < budget`; per-user limit by unique `(coupon_id, user_id)`.

---

# PART C — FLOWS

Placement codes: **RPC** Postgres function · **EF** Edge Function · **W** worker · **CRON** pg_cron.

## 28. Checkout to settlement (happy path)

1. **Revalidate** — RPC `checkout_preview`: price, stock/capacity, serviceability, COD gate (PRD 5.3), delivery mode per shop (PRD 5.9); EF `delivery-quote` if the hyperlocal quote is > 10 min old.
   **Built at M1 (0109, DBSCHEMA C-114):** `checkout_preview(p_address_id)` returns per shop the modes offered for that address (`parties.delivery_offer`: SELF inside the seller's active zones, or everywhere when the seller has no zone row; PICKUP when on; HYPERLOCAL and COURIER never, not built), the recommended mode and the slots; `place_order(.., p_delivery)` takes the customer's per-shop choice, re-runs the same rule and refuses with `delivery_mode_unavailable`, `delivery_choice_invalid` or `delivery_slot_invalid`; the slot is stored on the shipment. The cut-off decides only the earliest bookable day. No fee, promise date or auto-cancel yet.
   **Delivery fee (0118, DBSCHEMA C-122):** `parties.delivery_fee` gives each shop's SELF fee (zone fee, else the seller's flat fee, free at or above the seller's free-above, capped by the approved config row when one exists, PICKUP 0); `place_order` stores it per shipment and in the order total; the payment intent, COD cash, invoice (own line, 0 tax `[VERIFY - CA]`), refunds and the books at delivery all follow that one number.
2. **Place order** — RPC `place_order(idem)`, one txn: order + shipments `pending_payment`; reserve (sorted SKUs); reservations `expires_at = now()+15 min`; snapshot items; outbox `order.placed`.
3. **Payment order** — EF `create-payment-order`: Razorpay `POST /v1/orders` with a compact unique `receipt` (max 40 characters), `notes` carrying our order and intent ids, and `transfers[]` with `on_hold: true` from `payment_intent.split_details` once Route is live; store `pa_order_id`; the client opens Standard Checkout (plan: `RAZORPAY-PLAN.md` E) [V]. **Built in S2 (0184, C-184; nothing deployed):** the function reads the amount from our intent, reuses the stored Razorpay order on a retry, recovers a lost answer with `GET /v1/orders?receipt=`, and returns only the Razorpay order id and the public key id; the database refuses a live key without an approved `payments.model` row. The success callback goes to the same function (`confirm`): signature over our stored order id, Razorpay's own payment record (captured, same order, same amount), then the idempotent capture; the webhook stays the settling source.
4. **Webhook** — EF `pa-webhook`: verify raw-body HMAC → enqueue `payments` through `api.enqueue_payment_webhook` (0170; the worker consumer then verifies again, dedupes into `webhook_event` and applies) → 200; a failed enqueue answers 5xx (S1 built, not deployed; RAZORPAY-PLAN D2).
5. **Capture** — W → RPC `apply_payment_captured`: attempt captured; reservations committed; order `confirmed`; ledger D `pa_escrow_clearing` / C `customer_order_liability`; outbox `payment.captured`. Client success screen only reads this state.
6. **Notify** — W: customer confirmation; seller WhatsApp Accept/Reject; timers (IVR at _2 h, auto-cancel at cut-off).
7. **Seller acts** — RPC `transition_shipment` (also from EF `whatsapp-webhook` after number + PIN check): `seller_accepted` → (made-to-order) `in_production` → `ready` → `packed` (pack-proof photo required).
8. **Fulfil** — on `shipment.packed` W: SELF → delivery mode; HYPERLOCAL → fresh quote, book via adapter; PICKUP → `ready_for_pickup`, pickup code sent.
8a. **HYPERLOCAL fulfil (docs/HYPERLOCAL-PLAN.md, C-174)** — the worker books after `packed` through the provider interface (quote cache about 10 minutes, key `book:{shipment}:{attempt}`, fallback to the next provider by priority, never a retry of a booking the partner accepted); partner events arrive as signed webhooks on the pgmq `delivery` lane or by polling, and `logistics.apply_provider_event` applies them (dedupe, rank rule, every missing shipment step walked in order).
9. **Deliver** — SELF: RPC `api.seller_confirm_delivery` (code check, GPS point, insert-only proof with the distance and a `radius_check` evidence verdict; the radius never rejects, C-93); HYPERLOCAL: partner webhook → canonical `delivered`. Stock committed → deducted; ledger recognition entry (Section 16); invoice issued (Section 22); return-window timer starts.
10. **Eligibility** — CRON: `delivered_at + window` passed and no open claim → `settlement_eligible`.
11. **Settlement (weekly)** — W: preview (fee config at order date, net COD receivable, reserves) → checker approves → pending entry → release = `PATCH` of each held transfer (`on_hold: false`, action row first) → the poller confirms the recipient settlement (there is no webhook for it) and posts the pending entry → statements. Any split near **day 40** released regardless, with a `seller_reserve` posted. **[VERIFY — vendor]** Razorpay publishes no maximum hold; the day-40 rule is a Korza rule until it answers (RAZORPAY-PLAN Q9, Q10). A refund is funded from the platform balance and a reversal after settlement needs balance in the linked account [V]. See `ARCHITECTURE.md` §4.1 and `RAZORPAY-PLAN.md` B, C.

## 29. Failure branches

| Case | Handling |
|---|---|
| Reservation expires before capture | CRON sweeper releases; order `payment_expired`; PA order expiry handles the payment side |
| Late capture | RPC re-reserves; success → continue; failure → `cancelled_late_capture` + refund `refund:{payment_id}:late` + customer message |
| Debited, no webhook | W polls PA at T+5/15/60 min; SUCCESS → apply; FAILED/PENDING past bank auto-reversal → no blind refund; ambiguous → finance ticket |
| Provider refund refused or failed (0183, C-183) | insufficient balance → refund waits (`awaiting_float`, timer paused, alert); payment too old or not refundable, or the partner reports the refund failed → `manual` (ledger entry stays pending; finance records the partner reference, a different person confirms); an unknown outcome after a crash is resolved by fetching the refund by receipt, never by calling again |
| Same order paid twice (0183, C-183) | the second payment stays a failed `duplicate_capture` attempt; a refund keyed by the attempt returns exactly that payment (D `pa_escrow_clearing` / C `customer_refund_payable`), the original order's books and refund cap are untouched |
| Seller rejects / misses cut-off | cancel shipment, release stock, proportional refund, seller health event, goodwill credit via trust engine |
| Partner cancels / unavailable | adapter emits `booking_cancelled`; rebook with secondary (max 2 tries); else slot offer / `mode_changed` / ops desk |
| Delivery failed / refused | SELF/HYPERLOCAL → `returned_to_seller`, refund on seller confirm or after 24 h; COURIER → RTO chain, refund at `rto_received` |
| Settlement release fails | retry ×3 with same key and backoff → finance queue; page finance if near the PA hold limit |
| Worker dies mid-job | message reappears after `vt`; idempotent handlers + checkpoints prevent double effects |

## 30. Notification pipeline

Domain event → `notify` lane → dedupe `(template_key, entity_id, recipient, version)` unique in `notification_log` → consent/category check (transactional vs marketing) → quiet hours (marketing 21:00–09:00 IST [U]) → locale (hi/en) → template registry row (`channel`, `provider_template_id`, `dlt_template_id`, `dlt_header`, `variables[]`, `version`; variables validated against DLT slots) → send primary (WhatsApp for alerts, MSG91 SMS for OTP) → receipts via EF webhooks → fallback to SMS only on `failed` or when none of `delivered`/`read` arrives within T. **Treat `read` as delivered**: WhatsApp sends no `delivered` event when the user reads the message with the chat open, and `delivered` and `failed` can both arrive for one message [V] → cost logged per message.

**As built (migrations 0150 to 0153, C-150 to C-153).** The uniqueness key lives on `notify.job` `(event_id, template_key, channel, recipient_kind, recipient_ref)` and replaces the `notification_log` dedupe above. Flow: outbox relay (fan-out list in `outbox-relay.ts`) to the pgmq lane `notify` (dead letters in `notify_dlq`), planner consumer calls `notify.plan_event`, dispatcher claims jobs with a lease, renders the template (single pass, control characters removed, links shown as `[link]`, values cut at 60 characters, no re-expansion), sends through the `ProviderAdapter` interface (`name`, `real`, `send`), and reports with `notify.job_finish`. Retry uses exponential backoff with jitter; a dead job creates one fallback job on the next channel. Per-recipient rate limit is a config key. **Nothing is sent by default** (see C-150); the sandbox provider has `real=false` and the worker refuses `NOTIFY_SANDBOX_FAIL` in production. The delivery code is never put in a message; the dispatch message sends the customer to the order page. The complainant's grievance copy goes by phone first and sets `copy_sent_at` only after a real send. Worker env: `NOTIFY_DISPATCH_INTERVAL_MS`, `NOTIFY_BATCH_SIZE`, `NOTIFY_SEND_TIMEOUT_MS`, `NOTIFY_HASH_PEPPER` (optional; unset in production stores no recipient hash), `NOTIFY_SANDBOX`, `NOTIFY_SANDBOX_FAIL`. Not built: a real provider, DLT registration, receipts and webhooks, email, quiet-hours value, returns messages.

## 31. Reconciliation (W, daily, singleton)

| Job | Compares | Match key |
|---|---|---|
| Gateway | PA settlement report ↔ payment attempts ↔ ledger | payment id, amount |
| Splits | PA vendor report ↔ payouts | transfer/split id |
| Hyperlocal | partner invoice ↔ bookings | booking id, fare ± tolerance |
| Courier COD (All-India) | remittance file ↔ delivered COD shipments | AWB, amount |
| Seller COD | SELF COD deliveries ↔ seller receivables | shipment id |
| Deposits | deposit bank statement ↔ deposit movements | UTR |
| Stock | stock ↔ Σ stock movements | SKU, location |
| Ledger | account balances ↔ Σ lines | account |

Each run writes `recon_run` + `recon_break` (type, severity, amount, suggested fix, owner); breaks open finance tickets. Fixes are always posted adjustments with maker-checker.

**Built for held transfers (slice S5, migrations 0201 and 0202, DBSCHEMA C-201, C-202; written, not run on any database, no Razorpay call):** one SQL net function (`parties.shipment_net_parts`) feeds both the delivery posting and the transfer plan; a prepaid order on the approved `route` model carries one on-hold transfer per shipment; release is a set-value PATCH after the eligibility sweep and the gates in `parties.release_blockers`; a reversal is sent once and confirmed from the observed amount; a transfer the provider shows as moved while we hold it is `unknown` (converse guard) and needs a person. Defaults awaiting the owner: open return blocks, open grievance does not.

**Built for the cutover (slice S8, migration 0203, DBSCHEMA C-203; written, not run on any database, no Razorpay call):** `api.admin_payments_go_live_checks()` is read only and returns 28 fixed-key gates (pass, fail or not_checkable, each with a plain reason and a runbook step); no audit row is written because the output holds no personal data; each gate fails closed. The trigger `payments.payment_intent_mock_latch` makes the mock provider impossible in production: once any approved `payments.model` row has existed, a `mock` intent is refused on a database without the dev marker (before 0203 this was only a convention). The shared key guard accepts a live key only in production. Runbook: `docs/runbooks/razorpay-cutover.md`.

**Built for the gateway row (slice S6, migration 0193, DBSCHEMA C-193; written, not yet run on any database):** the worker poller reads `GET /v1/settlements/recon/combined` for one settlement day (daily after a configured IST hour, intraday for today), forwards every row untouched to `api.recon_ingest_rows`, and `parties.recon_evaluate` does all matching in SQL with a tolerance of zero paise (payment id, refund id, settlement id / UTR). Breaks are evidence rows (`payments.recon_break`, insert-only apart from status and counters, one per subject, re-seen not duplicated); a day with no rows is a finding, never a pass; a transfer row is a break until slice S5 can match it. Fee entries (`pgfee:`) and the settlement entry (`pasettle:`) are posted only from clean rows and are idempotent. Alerts use the outbox event `payments.recon_break`; a freshness check opens `recon_stale` when no run completed lately. The Razorpay report's `credit` net-of-fee formula is [UNVERIFIED] and guarded (an inconsistent row posts nothing). The other rows of the table above (hyperlocal, courier COD, deposits, stock, ledger) are not part of this slice.
**Linked accounts, as built (slice S4, migration 0197, DBSCHEMA C-197; written, not applied; no provider call ever made).** One `payments.linked_account` row per seller (ids, state, reason code, requirement codes; never a PAN, account number or provider text). The worker job `link-approved-sellers` claims leased sellers (idle unless the approved rows `payments.linked_account.enabled` and provider razorpay exist) and calls the Edge Function `razorpay-link-seller` with the service-role bearer plus a 60-second HMAC token bound to the body; the function reads PAN and bank only through `decryptKycField`, writes an intent row (`provider_action`, kind `la`) before each call, and treats a lost answer as UNKNOWN (never repeated; staff confirm or attach). State follows the provider by webhook (`product.route.*`, kind `account`, applied through `api.linked_account_apply_event`: deduped by event id, ignored when older than the newest applied provider time, never creates an unknown account) and by the poller handler `linked_accounts`. `parties.route_in_force()` gates everything: only with provider razorpay AND an approved `payments.model` = route does a shop need an activated, cooled account (default 24 hours after creation or a bank change) to take a prepaid order; `place_order` and `create_payment_intent` refuse with `prepaid_unavailable_shop`, `checkout_preview` lists the blocked shops, cash on delivery is never touched. Admin Finance has a Linked accounts tab and the seller Payments screen shows a plain-words notice.

## 32. AI listing pipeline

1. Seller uploads 3 photos + Hindi voice note (panel or WhatsApp) to private Storage → `ai_job` row → `ai` lane.
2. W: strip EXIF/GPS → background removal (self-hosted BiRefNet) → STT (Sarvam) → **PII redaction** (Presidio + recognisers for phone, Aadhaar, PAN, UPI) → LLM via **LiteLLM** (per-key budgets, budget fallbacks to cheaper models, Presidio guardrail [V]) with structured JSON output (title hi/en, category, attributes, description, HSN suggestion + confidence).
3. Validate: schema, banned claims ("handloom", "GI" without certificate), HSN against the master.
4. Draft listing `ai_draft`; seller approves in one tap or "हाँ"; HSN needs explicit confirmation; photos labelled "enhanced".
5. Store prompt version, model, tokens, cost per job; traces in Langfuse; Promptfoo golden Hinglish set in CI.

## 33. Self-delivered COD and deposits (PRD 5.10)

On SELF COD `delivered`: ledger D `seller_receivable` / C commission, GST on fees, TCS, TDS. `parties.seller.cod_status` transitions via its machine: limit check in the COD gate uses **live** receivable + open SELF COD exposure vs (deposit + pending prepaid payouts, capped). Weekly settlement nets receivable from payable in one entry. CRON ageing: any receivable > 7 days → `cod_paused`; > N days → forfeit proposal (maker-checker) against `seller_deposit_liability`.

---

# PART D — QUALITY

## 34. Repository and module code layout

Per PRD Appendix A.3, plus: `packages/shared/fee-engine`, `packages/shared/api` (RPC wrappers), `packages/adapters` (provider adapter library), `packages/db-types` (generated). Worker organised by module (`apps/worker/src/<module>/{consumers,jobs,adapters}`) mirroring DB schemas, with shared plumbing in `apps/worker/src/core`; the folder map is `STRUCTURE.md`; dependency-cruiser enforces imports through `index.ts`.

## 35. Definition of done for any task

- [ ] Design Rules D1–D18 respected (or written exception)
- [ ] Migration in `supabase/migrations/`, types regenerated, RLS policies + pgTAP tests
- [ ] Money paths: idempotency key, ledger entry balanced, property tests
- [ ] New events documented (name, version, payload) and consumers idempotent
- [ ] Metrics/traces for the new path; alert if it is user- or money-critical
- [ ] Kill switch if it can hurt the platform under load
- [ ] Hindi and English strings; mobile-first UI; performance budget passes
- [ ] This document and PRD updated if a rule or flow changed

## 36. Testing strategy

| Layer | Tool | Must cover |
|---|---|---|
| DB functions & RLS | pgTAP (Supabase local) | every RPC; cross-seller isolation; direct writes to protected tables fail; illegal transitions rejected |
| Money invariants | fast-check property tests vs real Postgres (Testcontainers) | every entry nets to zero; fee engine SQL = TS to the paisa; netting + reversal returns to zero; concurrent reserves never below 0 |
| Unit | Vitest | adapters' status mapping, validation, pure helpers |
| Provider contracts | sandboxes (Cashfree, Razorpay, Porter UAT) + recorded fixtures | signature verification on raw bodies; duplicate and out-of-order replay gives identical final state |
| E2E | Playwright | checkout per payment method and delivery mode, return, delivery-mode offline sync, admin maker-checker |
| Load | k6 | 10× spike on checkout/search, webhook burst |
| Chaos | staging drills | PA down, Porter down (fails over), WhatsApp down (SMS), worker killed mid-settlement (no double pay) |
| Reconciliation | seeded mismatches | expected `recon_break` rows |
| AI | Promptfoo + native-speaker golden set | Hinglish quality, banned claims, PII never reaches the model |

Convention for Playwright specs that need hosted dev (`playwright.cod.config.ts`): they are listed in that config's `testMatch` and in `DEV_PROJECT_SPECS` of `playwright.config.ts` (so the fake-env project skips them), they are NOT run in CI (the `e2e-and-property-tests` job is still a placeholder, and CI must not depend on hosted dev), every row they create carries a random `E2E-<name>-<8 hex>` prefix, and `afterAll` removes it through the app's own RPCs, even when a test fails. Seller specs delete with `seller_delete_product` (0081), which refuses a variant that ever had stock; those are archived and reported. Speed or volume checks are off unless an env flag is set.

**Playwright is not a CI gate today.** The CI job `e2e-and-property-tests` is a placeholder (`echo` only, `continue-on-error`), so no browser spec runs in CI, including `checkout-zones.spec.ts` (0109). Browser specs run by hand against hosted dev through `playwright.cod.config.ts`; only pgTAP, unit and component tests are CI-enforced. Do not write that CI covers a browser flow.

CI gates: typecheck, lint, dependency-cruiser, pgTAP, unit, property tests, bundle budgets, Semgrep/Trivy/gitleaks; migrations applied to a fresh DB.

## 37. Runbooks required at launch

Gateway outage · OTP/SMS outage · WhatsApp outage · hyperlocal provider outage · courier outage · price/stock bug (kill switch + reversal) · data breach (DPDP 72 h, CERT-In 6 h) · DB failover/restore · sale-day control room · DLQ growth · recon break above threshold.

---

# PART E — OPEN ITEMS

## 38. To verify before build

1. ~~Native `uuidv7()`~~ — closed: Supabase default is Postgres 17, so UUIDv7 is generated in the app.
2. Read replicas in ap-south-1 (need the exact region chosen at project creation; Mumbai support not listed) and a **timed PITR restore** (a restore is an outage of unpublished length; no SLA below Enterprise, no documented failover) — the platform gate G1–G5 in `ARCHITECTURE.md` §5.1 must pass, or move to RDS/Aurora Multi-AZ. Also raise the Supabase SMS limit (default 30/hour per project).
3. pgvector ≥ 0.8 (iterative scan), PostGIS, pg_partman, pgmq, btree_gist on the Supabase project.
4. Next.js 16 pinned version: `cacheHandlers` for multi-instance hosting, `generateSitemaps` index, next-intl root params.
5. **Payment partner is Razorpay (client decision).** Open and in writing (`RAZORPAY-PLAN.md` K1): whether a pre-revenue marketplace gets Route (turnover ₹40 lakh or a first-year self-declaration, Payer-Payee Transparency), the maximum hold period and what happens at it (none is published), the time limit to create a transfer after capture, idempotency-key retention, per-transfer settlement timing, and the rate card. Facts already read from official pages are in that plan, marked [V]. Cashfree is no longer the primary.
6. Porter webhook authentication and payload; Shadowfax API details; WhatsApp receipt timing for fallback threshold.
7. Valkey parity with Redis for Lua lock scripts.
8. Ledger presentation of seller output GST, TDS base, deposit accounting — CA.

**Reviews and Q&A (built, 0077, DBSCHEMA C-78).** Verified-purchase reviews only (a delivered or picked-up shipment event, window `reviews.window_days` `[TBD]`, no row = no deadline). Reviews, questions, customer answers and staff answers are moderated (`listings.moderate`, AAL2) before they show; a seller's answer on their own product and their reply to a published review show at once. The display aggregate is `reviews.rating_summary`, recounted by a trigger in the same transaction as the status change (the card projector does not exist yet); `review.published` / `review.unpublished` go to the outbox so a projector can replace the trigger's `listing_card` write later. The product page reads reviews and Q&A per request (they are not in the cached product payload), so a moderator's decision shows at once. **Follow-ups (0106, DBSCHEMA C-110):** a customer can edit or delete their own review (every real change goes back to moderation and clears the seller reply; delete is soft and keeps the purchase "already reviewed"), any signed-in customer can report a published review (a report never hides it or changes the rating; staff see counts, reasons and notes on the admin Reported tab, never the reporter), the seller gets an in-app notification once per published review, and product cards show stars from one extra read per list (`api.product_ratings`, only products with published reviews; `search.live_rows` is untouched).

**Admin Sellers directory (built, 0111, DBSCHEMA C-115).** Read only, on real data. `api.admin_sellers_list` (stable, keyset paging, search by name, slug and city, a total capped at 1000) and `api.admin_seller_detail` (volatile: one audit row per open, `parties.seller.directory_view`, no personal value stored) are gated on the new permission `sellers.view` (`super_admin`, `ops_admin`; AAL2). The list carries no tax identifier; the detail carries GSTIN, Udyam, enrolment, PAN and the bank account as last four only, never a phone, email or grievance contact. The directory covers the six post-KYC statuses; applications in KYC stay in the KYC queue. There are no action buttons and no status edges (PHASES §15 #40, #41); the detail shows a "not available yet" section for the GST-threshold alert, a seller commission override, the field-visit log and the actions. There is no seller status audit trail beyond the application events and the maker history. **Seller success funnel (built, 0114, C-118):** `api.admin_seller_funnel()` (same permission, counts only) feeds a panel at the top of `/sellers`: lead (not available, no source), KYC submitted, KYC approved, first listing, live with 5 products (now), first sale, each with the share of the previous stage; the last two are not nested.

**Admin Customers directory (built, 0127, DBSCHEMA C-131).** Read only, on real data. `api.admin_customers_list` (volatile: a phone, order, ticket or grievance number lookup writes one audit row with only its kind and counts against `customers.lookup_rate_per_hour`, default 60 an hour per staff member; a name PREFIX of 3 or more characters, a customer id, a status filter and keyset paging write none; a total capped at 1000) and `api.admin_customer_detail` (volatile: one audit row per open). Gate `customers.view` (`super_admin`, `ops_admin`, `support_agent`, a draft), AAL2 through `api.has_permission`. The phone is always masked to its last two digits; the answers never hold an email, street address, pincode, GPS pin, delivery code, payment detail, message or review text, wishlist contents, browsing history, device or IP, and an erased account returns only its status and dates (pgTAP proves the key set and the values). A filter shared by a count and a page is written out in the RPC and not in a helper function with its own `search_path`, which the planner never inlines. No write, no reveal of the full phone, no fraud or return count: see PHASES §15 #57.
**Admin catalog governance and category waves (built, 0128 and 0129, DBSCHEMA C-132, C-133).** Real data replaces the two UI-only mocks. Categories and attributes: `api.admin_categories_list`, `admin_category_detail`, `admin_category_create`, `admin_category_update`, `admin_category_attributes`, `admin_attribute_save`, `admin_attribute_delete`, gate `catalog.govern` (`super_admin`, `catalog_moderator`, a draft), AAL2. Nothing is hidden or broken silently: a category with published, in-review or paused products cannot be deactivated or moved (the storefront and search require the product's own category to be active, and the search read model stores ancestors), restricting or licensing a category keeps live listings live and returns the impact, an attribute in use cannot change type or lose an option, making one required applies only at the next submit, removing one keeps the values on the products. `wave` is a label that nothing reads. HSN rates: a proposal table `catalog.hsn_rate_change` plus `admin_hsn_rates`, `admin_hsn_proposals`, `admin_hsn_propose`, `admin_hsn_decide`, `admin_hsn_withdraw`; `hsn.edit` proposes, `hsn.approve` decides, a different person always (SQL and CHECK); approval closes the open row and inserts the new one in one transaction. No rate is seeded and nothing reads `catalog.hsn_rate` yet (GST is the 0 placeholder, `[VERIFY - CA]`). The change history on the waves detail screen comes from `audit.audit_log` and starts at the first change made through these RPCs. Not built: banned keywords and takedowns, duplicate merge, brand authorisation, a per-seller licence checklist, blocked claims, wave gating: PHASES §15 #60.
**Staff access management (built, 0112, DBSCHEMA C-116).** The Admin users desk is on real data and is privileged access management: every function is gated on `admins.manage` (`super_admin` only; AAL2 through `api.has_permission`, unchanged) and none uses `holds_permission`. A grant is a **request** another `admins.manage` holder must approve (the requester and the person it is about never can); approval creates an `invited` `staff_membership` that holds nothing; the person completes TOTP and activates it with an aal2 token within 3 days (config `staff.invite_expiry_days`); a request itself lapses after 7 days (`staff.request_expiry_days`), checked lazily. Restore, and suspend or remove of an active super_admin, also need a second person; every other suspend or remove is one step with a mandatory reason. The last usable super_admin (a verified factor counted from `auth.mfa_factors`) can never be suspended or removed. People are found by exact phone number only, and an unknown number returns a normal `{found: false}` so the attempt stays audited and rate-limited. Reads return the last four digits only and a boolean MFA state. A suspension or removal bites on the very next call: `api.has_permission` reads `staff_membership` live, so the same valid aal2 token fails every permission at once, and an `invited` person holds nothing before activating (pgTAP `identity/004`, DBSCHEMA C-119). That is why **no session revocation is built**: the token stays valid but proves nothing the database does not re-check. The admin app's 60-second positive cache only decides which screens are drawn; every RPC asks again. A person who holds only `admins.manage` cannot enter the admin app (it is not an entry key; unit-tested). Erasure and export (0115): `erasure_blockers` already refuses anybody with an invited, active or suspended membership, so staff are removed first; for a removed or lapsed person `erase_user` clears the free text of the access requests and membership reasons that name them (ids, kinds, statuses and times stay), and the data export gains a `staff_access` key with their own memberships and requests, never the free text or other people's ids. Grants made by hand in `user_role` show as legacy and can only be removed.

## 39. Decisions recorded here

| Decision | Choice | Why |
|---|---|---|
| Outbox transport | outbox table + relay → pgmq | portable truth + Supabase-native transport |
| Saga style | orchestrated by worker | one place for state and compensations |
| Search at launch | Postgres hybrid + RRF | no extra system; derived index allows a later swap |
| Cache truth boundary | caches/replicas display-only | prevents oversell and double refunds |
| Hot platform ledger accounts | on-demand / sharded balances | avoids row contention |
| Panels optimistic updates | non-money only | money waits for the server |
| PII encryption | app-level envelope (KMS), not pgsodium | pgsodium pending deprecation |
| Storefront hosting | ECS Fargate (Mumbai) + CloudFront + Valkey `cacheHandlers`; Vercel `bom1` as fallback; 2-week PoC first | full India control and fits the worker stack; OpenNext not ready [V] |
| Database platform | Supabase only if gates G1–G5 pass, else RDS/Aurora Multi-AZ | no SLA or documented failover below Supabase Enterprise [V] |
| Dev Supabase project region | `jdcnfxvvqmokionjwcxn` is `ap-northeast-2` (Seoul), used 2026-12-09 to test migrations since local Docker was unavailable | **Dev/scratch only.** D15 requires India-hosted storage for PII; production must be re-provisioned in `ap-south-1` (Mumbai) before any real user row exists. Decided with the user; tracked as decision log item in `PHASES.md` §15. |

## 40. Sources

Supabase: [connecting](https://supabase.com/docs/guides/database/connecting-to-postgres) · [compute and disk](https://supabase.com/docs/guides/platform/compute-and-disk) · [regions](https://supabase.com/docs/guides/platform/regions) · [backups/PITR](https://supabase.com/docs/guides/platform/backups) · [read replicas](https://supabase.com/docs/guides/platform/read-replicas) · [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) · [RLS performance](https://supabase.com/docs/guides/database/postgres/row-level-security-performance) · [access-token hook](https://supabase.com/docs/guides/auth/auth-hooks/custom-access-token-hook) · [pgmq](https://supabase.com/docs/guides/queues/pgmq) · [cron](https://supabase.com/docs/guides/cron) · [Edge Function limits](https://supabase.com/docs/guides/functions/limits) · [pg_partman](https://supabase.com/docs/guides/database/extensions/pg_partman) · [HNSW](https://supabase.com/docs/guides/ai/vector-indexes/hnsw-indexes) · [hybrid search](https://supabase.com/docs/guides/ai/hybrid-search) · [timeouts](https://supabase.com/docs/guides/database/postgres/timeouts) · [pgsodium](https://supabase.com/docs/guides/database/extensions/pgsodium) · [Vault](https://supabase.com/docs/guides/database/vault) · [SSR Next.js](https://supabase.com/docs/guides/auth/server-side/nextjs) · [type generation](https://supabase.com/docs/guides/api/rest/generating-types) · [pgmq DLQ pattern](https://dev.to/mwiginton/supabase-queues-in-production-dead-letter-queues-retries-and-poison-messages-with-pgmq-28dp)

Ledger and correctness: [Square Books](https://developer.squareup.com/blog/books-an-immutable-double-entry-accounting-database-service/) · [Stripe Ledger](https://stripe.com/blog/ledger-stripe-system-for-tracking-and-validating-money-movement) · [Modern Treasury immutability](https://www.moderntreasury.com/journal/enforcing-immutability-in-your-double-entry-ledger) · [TigerBeetle two-phase](https://docs.tigerbeetle.com/coding/two-phase-transfers/) · [pgledger](https://github.com/pgr0ss/pgledger) · [Stripe idempotency](https://docs.stripe.com/api/idempotent_requests) · [Brandur idempotency keys](https://brandur.org/idempotency-keys) · [outbox (Encore)](https://encore.dev/articles/transactional-outbox-pattern) · [saga (Microsoft)](https://learn.microsoft.com/azure/architecture/reference-architectures/saga/saga) · [saga (AWS)](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/saga.html) · [state transitions (thoughtbot)](https://thoughtbot.com/blog/inserting-state-transitions-in-postgres) · [Shopify inventory reservations](https://shopify.engineering/scaling-inventory-reservations) · [invoice numbers vs sequences (Cybertec)](https://www.cybertec-postgresql.com/en/postgresql-sequences-vs-invoice-numbers/) · [temporal constraints](https://betterstack.com/community/guides/databases/postgres-temporal-constraints/) · [largest remainder](https://blog.devgenius.io/the-missing-penny-problem-and-the-1792-voting-rule-that-fixes-it-e1e2fa443c50)

Architecture and resilience: [modular monolith data boundaries](https://milanjovanovic.tech/blog/how-to-keep-your-data-boundaries-intact-in-a-modular-monolith) · [dependency-cruiser boundaries](https://kindatechnical.com/software-architecture/enforcing-module-boundaries-with-archunit-spring-modulith-and-dependency-cruiser.html) · [strangler fig (AWS)](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/strangler-fig.html) · [timeouts, retries, jitter (AWS)](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter) · [graceful degradation](https://newrelic.com/blog/best-practices/design-software-for-graceful-degradation) · [Cloudflare Waiting Room](https://www.cloudflare.com/waiting-room) · [cache stampede](https://redis.antirez.com/fundamental/cache-stampede-prevention.html) · [OWASP webhooks](https://cheatsheetseries.owasp.org/cheatsheets/Webhook_Security_Cheat_Sheet.html) · [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks) · [SRE alerting on SLOs](https://sre.google/workbook/alerting-on-slos/) · [Flipkart Hinglish queries](https://arxiv.org/abs/2208.03713)

Frontend: [Cache Components](https://nextjs.org/docs/app/getting-started/cache-components) · [cacheTag](https://nextjs.org/docs/app/api-reference/functions/cacheTag) · [use cache: private](https://nextjs.org/docs/app/api-reference/directives/use-cache-private) · [generateSitemaps](https://nextjs.org/docs/app/api-reference/functions/generate-sitemaps) · [Next.js OpenTelemetry](https://nextjs.org/docs/app/guides/open-telemetry) · [Trendyol INP](https://web.dev/case-studies/trendyol-inp) · [scheduler.yield](https://developer.chrome.com/blog/use-scheduler-yield) · [Background Sync support](https://caniuse.com/background-sync) · [vite-plugin-pwa injectManifest](https://vite-pwa-org.netlify.app/workbox/inject-manifest) · [product variants structured data](https://developers.google.com/search/docs/appearance/structured-data/product-variants) · [next-intl root params](https://next-intl.dev/blog/nextjs-root-params) · [TanStack optimistic updates](https://github.com/tanstack/query/blob/main/docs/framework/react/guides/optimistic-updates.md)

Integrations: [Cashfree webhook signatures](https://www.cashfree.com/docs/payments/online/webhooks/signature-verification) · [Cashfree on-demand settlement](https://cashfree.com/docs/payments/split/settlements/on-demand) · [Cashfree refunds](https://www.cashfree.com/docs/api-reference/payments/latest/refunds) · [Razorpay settlement hold](https://razorpay.com/docs/api/payments/route/modify-settlement-hold.md) · [Porter API](https://porter.in/api-integrations) · [LiteLLM budgets](https://docs.litellm.ai/docs/proxy/key_budgets) · [LiteLLM budget fallbacks](https://docs.litellm.ai/docs/proxy/budget_fallbacks) · [LiteLLM PII masking](https://docs.litellm.ai/docs/proxy/guardrails/pii_masking_v2)
