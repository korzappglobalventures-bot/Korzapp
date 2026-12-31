# Korza — Phases and Delivery Plan (PHASES.md)

## 1. How to use this document

**Purpose.** `PHASES.md` is the delivery sequence for Korza: what is built and decided in which phase, what must be true to enter and leave each phase, and what to do if a phase fails. It sequences the scope in `03-PRD.md` §10 and Appendix B; it does not change scope. Where this file and the PRD disagree on *what*, the PRD wins; on *how*, `05-system-design.md` wins; on *when*, this file wins.

**Conventions.**
- Time is relative: **W0** is the day the client approves this plan and the company-formation work starts. No calendar dates appear here. (For orientation only: the baseline notes that DPDP core duties and the e-commerce amendment fall inside or just before the launch window; see §13.)
- `[TBD]` and `[VERIFY]` mean not decided. Do not guess them (CLAUDE.md rule 5). Every one is logged in §15 with a "needed by" phase.
- Durations are estimates to confirm in sprint planning (PRD §10).
- Each phase is written blueprint-style: it can be handed to someone with no prior context. It states goal, scope in/out, entry criteria, work packages, dependencies, parallel lanes, roles, verification, exit gate, rollback/kill criteria and risks.
- Migration order refers to the DBSCHEMA.md migration sequence (§8 of this file gives the module-by-phase matrix it must match).

**Assumed team (from `01` baseline; confirm).** 8–9 people for the 22–26 week build.

| Role | Count | Owns |
|---|---|---|
| Tech lead / architect | 1 | `05` compliance, platform gate, reviews of money/permission code |
| Backend / database engineers | 2–3 | schema, RPCs, ledger, worker, integrations |
| Frontend engineers | 2 | storefront (Next.js), seller and admin SPAs |
| Mobile / PWA engineer | 0–1 | seller delivery mode, offline queue; Expo app in Wave 1 |
| QA / SDET | 1 | pgTAP, property tests, E2E, load |
| Product / design | 1 | PRD, UX, Hindi copy review |
| Founder / ops side | 1+ | approvals, legal, field team, vendor contracts |
| Seller success (field) | 2–4 `[TBD — budget, PRD §11 item 3]` | seller onboarding, cohort |
| Finance / CA (external) | retainer | GST rounding, TDS/TCS, deposit accounting |

**Rules for every phase** (apply without repeating): each task meets the Definition of Done in `05` §35; each migration ships with RLS policies and pgTAP tests; money paths ship with idempotency keys, balanced ledger entries and property tests; every user- or money-critical path has metrics and an alert plus a kill switch; Hindi and English strings ship together.

---

## 2. Phase overview

| # | Phase | Window | One-line goal | Exit gate (short) |
|---|---|---|---|---|
| 0 | Setup, approvals, demand validation, platform gates | W0–W4 (build starts W2 if gates pass) | Start every long-lead approval, close G1–G5 and the hosting PoC, choose hero categories | All long-lead approvals submitted; G1–G5 decided; hosting decided; hero categories chosen |
| 1 | Launch MVP build (one city) | W2–W26 (about 22–26 weeks) | Everything marked Launch in PRD §4 | Launch checklist (PRD §10.1) complete; go/no-go signed |
| 1a | Pre-launch seller cohort | last 6–8 weeks of Phase 1 | 50–100 hand-picked sellers with live listings | ≥ 50 live sellers with ≥ 5 listings each `[TBD]` |
| 2 | Wave 1 | launch to month 3 | Wallet, rewards, Q&A, AI features, native apps, packaged food | Refunds within 24 h ≥ 98%; payouts match to the paisa; first-sale rate on target |
| 3 | Wave 2 | months 3–6 | Visual search, size and fit, ads v1, personalisation, perishables if food holds | Repeat rate and seller retention rising |
| 4 | All-India shipping | after the Wave 1 gate | Courier aggregator, NDR, courier COD remittance | Positive contribution margin per order in the launch city |
| 5 | Later | months 6–12+ | Second city, membership, B2B, ONDC, live commerce, gated categories | Network runs without founders in the loop |

Phase 1 is split into milestones M0–M6 in §5. Phases 2–5 are intentionally less detailed; they are re-planned at their entry gate with real data (§14).

---

## 3. Critical path and parallel lanes

```mermaid
flowchart LR
  subgraph Legal["Legal / approvals lane (long poles)"]
    A1[W0 Company, PAN, TAN, bank] --> A2[GST e-commerce operator + TCS]
    A1 --> A3[Domain + website + policy pages]
    A2 --> A4[PA onboarding + written answers]
    A2 --> A5[WhatsApp Business verification]
    A1 --> A6[DLT entity, headers, templates]
    A1 --> A7[D-U-N-S, Play and Apple org accounts]
    A4 --> A8[PA sandbox keys]
    A4 --> A9[PA production + split settlement live]
    A6 --> A10[SMS OTP live on DLT]
    A5 --> A11[WhatsApp templates approved]
  end
  subgraph Plat["Platform lane"]
    P1[W0 Gates G1-G5] --> P2{Supabase or RDS/Aurora?}
    P3[W0 Hosting PoC 2 wk] --> P4{ECS Fargate or Vercel bom1?}
    P2 --> B1
    P4 --> B1
  end
  subgraph Build["Build lane"]
    B1[W2 Repo, CI, envs, M0] --> B2[M1 Walking skeleton]
    B2 --> B3[M2 Money core]
    B3 --> B4[M3 Delivery + seller]
    B4 --> B5[M4 Trust, returns, settlement]
    B5 --> B6[M5 Hardening]
    B6 --> B7[M6 Go/no-go + launch]
  end
  subgraph Biz["Business lane"]
    C1[W0 Demand validation + hero categories] --> C2[Unit economics per delivery mode]
    C2 --> C3[Commission and deposit defaults decided]
    C3 --> C4[Field team + seller cohort W16-W26]
  end
  A9 --> B3
  A10 --> B2
  A11 --> B4
  C3 --> B3
  C4 --> B7
  A7 --> B7
```

**Critical path (longest chain to launch):** company → GST → PA onboarding and production approval → money core (M2) → settlement and returns (M4) → hardening and pen test (M5) → go/no-go (M6). If PA production approval is later than W16, M2 cannot be tested end to end and launch slips week for week.

**Parallel lanes that must run from W0:** (1) legal and approvals, (2) platform gates and hosting PoC, (3) demand validation and unit economics, (4) Hinglish eval set and Kota geocode bake-off (`02` §13), (5) hiring/contracting of field team and support.

---

## 4. Phase 0 — Setup, approvals, demand validation, platform gates (W0–W4)

**Goal.** By W4 every long-lead approval is submitted, the two open platform decisions (database platform, storefront hosting) are decided on evidence, and the client has chosen the launch city and hero categories. Engineering may start M0 at W2 only when the gates in §4.4 have a decision.

### 4.1 Scope
- **In:** company and tax registrations, PA and messaging approvals, legal decisions, vendor contracts and rate cards, unit-economics model, demand validation, platform gates G1–G5, hosting PoC, Hinglish eval set, geocode bake-off, hiring.
- **Out:** product code beyond PoC throwaway and the repo scaffold.

### 4.2 Entry criteria
- Client approval of the plan and a named owner for each lane.
- Budget approval for company formation fees and the PoC infrastructure.

### 4.3 Work packages

| ID | Package | Owner | Output / done when |
|---|---|---|---|
| P0-1 | Company, PAN, TAN, bank account | Founder | Certificate of incorporation, bank account open |
| P0-2 | GST registration as e-commerce operator, TCS registration | Founder + CA | GSTIN; operator cannot use composition |
| P0-3 | Domain, brand name, website with all policy pages (draft), trademark filing | Founder + product | Needed by PA, Meta and app stores; filing (not registration) is enough to launch |
| P0-4 | PA onboarding: **Razorpay chosen by the client (2026-12-16)**; apply for Route and send the 40 written questions of `RAZORPAY-PLAN.md` K1 (supersede `02` §12) | Founder + tech lead | Written answers stored in the repo; partner chosen (PRD §11 item 9) |
| P0-5 | DLT registration (entity, headers, templates incl. OTP) | Founder | Approved templates; first rejection round expected |
| P0-6 | WhatsApp Business verification and templates | Founder | Verified WABA; templates submitted |
| P0-7 | D-U-N-S, Google Play and Apple org accounts, privacy policy | Founder | Accounts exist (Expo customer app is Wave 1, but accounts take 2–4 weeks) |
| P0-8 | Legal decisions: seller GST eligibility (A/B/C), wallet/PPI scope, rider classification, FDI | Founder + lawyer/CA | Written advice; resolves the `[VERIFY — lawyer/CA]` on segments |
| P0-9 | Vendor contracts and rate cards: **Porter, Shadowfax**, KYC, GSP, telephony, WhatsApp BSP, SMS | Founder | Written rate cards, API access, sandbox/UAT |
| P0-10 | Unit-economics model per delivery mode (SELF, HYPERLOCAL, PICKUP) using real quotes | Product + finance | Required before build freeze (PRD §6.5) |
| P0-11 | Demand validation: waitlist, pre-launch social campaign, 3–4 hero categories chosen | Founder + marketing | Hero categories decided; waitlist baseline `[TBD target]` |
| P0-12 | Hire or contract seller-success team and support | Founder | Names/contracts (PRD §11 items 3, 10) |
| P0-13 | Platform gates G1–G5 (§4.4) | Tech lead + backend | Recorded decision in `05` §39 and `ARCHITECTURE.md` §5.1 |
| P0-14 | Storefront hosting PoC, 2 weeks (§4.5) | Tech lead + frontend | Recorded decision in `05` §39 |
| P0-15 | Hinglish eval set (search, assistant, speech) and Kota geocode bake-off | Product + backend | Eval set committed; geocoder chosen. Eval set is the prerequisite for any Wave 1 AI choice |
| P0-16 | Repo scaffold: Turborepo + pnpm, CI skeleton, dependency-cruiser, branch rules | Tech lead | Repo green on empty modules (starts W2) |
| P0-17 | Name owners: grievance officer, privacy lead, finance compliance, incident on-call; NCH Convergence application started; CERT-In contact | Founder | Names in a table (PRD §10.1 last item) |

### 4.4 Platform gate (G1–G5) execution
Run in W0–W2 on a throwaway Supabase project in `ap-south-1`.

| Gate | Test | Pass condition | If it fails |
|---|---|---|---|
| G1 | Seed a staging DB to a realistic size (target size `[TBD]`) and run a timed PITR restore | Restore time meets the 1-hour RTO | Move to RDS/Aurora Multi-AZ |
| G2 | Create a read replica in `ap-south-1` | Replica exists in Mumbai | Move to RDS/Aurora or drop replicas from launch and record the risk |
| G3 | Raise the SMS/OTP limit; load-test at expected launch volume `[TBD]` | Limit raised and held under test | Use an external OTP/SMS path through the worker |
| G4 | Business decision | Client accepts no SLA on Pro, or buys Enterprise | Move to RDS/Aurora |
| G5 | Create all extensions: pg_partman, pgmq, pgvector ≥ 0.8, PostGIS, btree_gist, pg_trgm, pgTAP | All present. **Result so far:** all present and working on the Seoul dev project (versions in `ARCHITECTURE.md` §5.1); repeat on the Mumbai project before this gate closes | Move to RDS/Aurora (pgmq is absent on RDS: replace with relay on the worker or SQS) |

**Decision rule.** All five pass → Supabase. Any fail → RDS/Aurora Multi-AZ Mumbai from day one. Because rule D1 keeps the schema plain Postgres, RLS, RPCs, ledger and outbox schema are unchanged either way; only Auth, API exposure, Storage, queues and functions change (`ARCHITECTURE.md` §5.1). Decision owner: tech lead and founder `[TBD]`.

### 4.5 Hosting PoC (2 weeks, W0–W2)
Next.js 16.4.x on ECS Fargate (Mumbai) behind CloudFront with a Valkey `cacheHandlers` entry. Test with two instances behind the load balancer: tag invalidation plus explicit CloudFront invalidation, `use cache` consistency, same `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` and `deploymentId`, PPR shell streaming through CloudFront `[VERIFY]`, Valkey Lua lock parity `[VERIFY]`. **Pass:** a tag revalidation is visible on both instances and at the edge within the agreed bound `[TBD]`. **Fail:** use Vercel `bom1` (needs a DPA and a CERT-In log plan).

### 4.6 Dependencies and parallelism
All P0 packages are independent except: P0-2 needs P0-1; P0-4, P0-5 (partly), P0-6 and P0-7 need P0-1/P0-2/P0-3; P0-10 needs P0-9 quotes; P0-16 waits for P0-13/14 decisions. Lanes: legal (P0-1…9, 17), business (P0-10…12), platform (P0-13…16).

### 4.7 Verification
Each approval has a submission receipt stored in the repo's compliance folder. Gates have a written test log. The unit-economics model is reviewed by the CA.

### 4.8 Exit gate (all measurable)
- [ ] Submission receipts for: GST, PA, DLT, WhatsApp, D-U-N-S/app-store accounts, trademark, NCH application started
- [ ] Written PA answers received, or escalated with a named fallback `[TBD]`
- [ ] G1–G5 decided and recorded in `05` §39
- [ ] Hosting decision recorded
- [ ] Launch city and 3–4 hero categories chosen by the client
- [ ] Unit-economics model exists for every delivery mode; commission defaults are decided or a dated decision meeting is booked
- [ ] Seller-success lead hired or contracted

### 4.9 Rollback / kill criteria
- **Kill/replan** if the unit-economics model shows negative contribution in every delivery mode at plausible rates, or demand validation misses the agreed waitlist threshold `[TBD]`: stop build spend and re-run brainstorming on the wedge (baseline `[FIX]`: Amazon/Flipkart already refund at pickup; Meesho charges 0% commission).
- If PA onboarding is refused by both Cashfree and Razorpay: stop; the marketplace split model is the product. Escalate to a lawyer and a third provider (not researched, `02` §11).

### 4.10 Risks
PA eligibility and hold mechanics (Rs 40 lakh turnover test; day-40 rule); DLT template rejections; Meta verification; legal ambiguity on seller GST eligibility. Mitigation: submit early, keep a named fallback per vendor.

---

## 5. Phase 1 — Launch MVP (W2–W26)

**Goal.** A compliant one-city marketplace with SELF, HYPERLOCAL and PICKUP delivery, seller-collected COD with deposits, weekly settlement and the trust guarantee, in the launch-wave categories. Everything marked Launch in PRD §4 and Appendix B.

**Entry criteria.** Phase 0 exit gate passed (or W2 start with open items explicitly accepted by the client in writing and listed in §15).

**Sequencing principle.** Build a **walking skeleton** first (thin end-to-end path through every layer), then **vertical slices** (one customer-visible capability at a time across schema → RPC → worker → UI → tests → runbook). No module is built "horizontally complete" before another starts, because ledger, inventory and order correctness only show up when they run together.

### 5.1 Milestones

| Milestone | Weeks | Theme | Exit (measurable) |
|---|---|---|---|
| M0 Foundations | W2–W4 | Repo, envs, CI, observability, base schema, auth | CI green with all gates in `05` §35/§36; local → staging deploy works; an empty request traces end to end |
| M1 Walking skeleton | W4–W8 | auth → catalog → cart → COD order → ledger entry → invoice | One COD order placed in staging produces a reservation, an order, a balanced journal entry, a gapless invoice number and an outbox event consumed once |
| M2 Money core | W8–W13 | Prepaid payments, webhooks, refunds, double-entry hardening, tax, idempotency, state machines | Property tests pass; webhook replay and out-of-order replay yield identical state; one prepaid order to refund works in PA sandbox |
| M3 Delivery and seller | W12–W18 | Seller panel, KYC, listings, stock types, SELF/HYPERLOCAL/PICKUP, deposits and COD receivables | A seller onboards on a low-end phone, lists, accepts an order, delivers with OTP proof; Porter fails over to Shadowfax in staging |
| M4 Trust, returns, settlement | W16–W22 | Returns, QC, claims, disputes, trust engine, weekly settlement with maker-checker, admin panel, notifications | Settlement run matches the calculator to the paisa on seeded data; killed worker mid-settlement does not double pay |
| M5 Hardening | W20–W25 | Performance, load test, chaos drills, pen test, DPDP, dark-pattern audit, legal checks | Load test at 10× peak passes; pen test passed; restore test done; chaos drills pass |
| M6 Launch | W24–W26 | Go/no-go, soft launch, public launch, hypercare | Go/no-go checklist (§11) all green |

Milestones overlap on purpose (see lanes below). The 22–26 week range is carried from the PRD; the baseline warns that 28 weeks is realistic if approvals slip (`01` timeline note). Treat W26 as the commitment line and decide at the M3 exit whether to re-baseline (§14).

### 5.2 M0 — Foundations (W2–W4)

| Package | Content |
|---|---|
| Repo and tooling | Turborepo + pnpm monorepo per PRD A.3 layout; TypeScript strict; ESLint; dependency-cruiser boundaries (apps never import another module's schema) |
| Environments | `local` (Supabase CLI/Docker, Valkey, worker), `preview` per PR, `staging` (production-like, sized for G1 and load tests), `prod`; secrets in a vault, no secrets in repo (gitleaks) |
| CI/CD | typecheck, lint, dependency-cruiser, pgTAP, unit, property tests, bundle budgets, Semgrep/Trivy/gitleaks, migrations applied to a fresh DB (`05` §36 CI gates); migrations with `lock_timeout` 5 s |
| Observability | OpenTelemetry traces, structured logs with correlation id, metrics and dashboards, alerting and on-call rota; error tracking; uptime probes; 180-day India log retention plan (CERT-In). **Known gap (2026-12-09):** the worker is ESM, so OpenTelemetry auto-instrumentation needs the `node --import` loader hook and the SDK started before `pg`/`http` load; today it starts from `index.ts` and will not reliably emit those spans. Fix when the collector is chosen (see `apps/worker/src/core/otel.ts`) |
| Base schema | Migrations for `platform` (config, feature_flag, audit_log partitioned, outbox_event, idempotency_key, inbox), `identity`, `compliance` seeds; roles and RLS helpers; seed data |
| Auth | Mobile OTP (5-min life, 3 tries, 30 s resend, 5/h per number), device binding, SMS-pumping defence, admin 2FA. OTP over DLT-approved SMS needs P0-5; until approved use sandbox/test numbers only |
| Design system | Tokens, statusMap and shared components per `DESIGN.md` |
| Worker skeleton | Outbox relay → pgmq lanes, inbox consumers, DLQ on `read_ct`, health endpoint |
| Exit | See §5.1 |

### 5.3 M1 — Walking skeleton (W4–W8)

**Thin path:** sign in with OTP → browse a seeded product → add to cart → checkout with COD (no payment partner needed) → stock reserved → order created → balanced journal entry → invoice with gapless number → outbox event → notification stub → order visible in a bare seller view and a bare admin view.

| Package | Content | Tables arriving |
|---|---|---|
| Catalog slice | category, product, sku, listing, media, hsn_rate (seeded), price | `catalog.*`, `pricing.price`, `pricing.commission_rate` |
| Inventory slice | Conditional-UPDATE reservation, CHECK constraint, stock movement | `inventory.stock`, `reservation`, `stock_movement` |
| Cart/checkout slice | Cart RPCs, price re-validation, idempotent place-order RPC | `cart.*`, `oms.order`, `order_item` (with snapshot incl. commission bps and row id), `oms.transition` |
| Ledger slice | Chart of accounts, journal entry/line, deferred balance trigger, COD pending entries | `ledger.account`, `journal_entry`, `journal_line` |
| Tax slice | Invoice counter per issuer per FY, invoice and lines, GST split | `tax.invoice_counter`, `invoice`, `invoice_line` |
| Surfaces | Storefront shell (Cache Components), bare seller and admin SPAs with login | n/a |

> **Progress (2026-12-09):** phone-OTP login is built in all three apps against the `auth-send-sms` hook (sandbox provider; test numbers 9999900001/2 use OTP 123456). Seller and admin have a role gate that fails closed. Still open in this row: admin 2FA (TOTP, AAL2), real SMS (P0-5), the seller onboarding path that creates a seller scope, and the hosted project's exposed-schemas setting must include `api` for the gate's RPC calls.
> **Progress (2026-12-10):** the database foundation (migrations 0001–0014, 0030–0037) and the COD thin path are built and tested at the database level: catalog browse, cart, `place_order`, COD confirmation, pending ledger entry, gapless invoice (placeholder tax), outbox events, order reads, addresses. Storefront pages (catalog, cart, checkout, orders) and bare seller/admin order views are built; CI is green. Still open for M1: the manual end-to-end run, the notification stub (worker), property tests (ledger nets to zero; concurrent reserves), the Playwright COD test, admin 2FA, seller onboarding. Dev admin test account added (2026-12-10): phone 9999900003, role ops_admin, in `supabase/seed/dev_demo.sql` behind a dev-marker guard.
> **Progress (2026-12-10, AAL2):** server-side admin 2FA is written: migration `0040` makes `api.has_permission` require an `aal2` JWT for platform-scope roles (DBSCHEMA C-33), adds `api.holds_permission` for the admin role gate (UI routing only), and drops `staff_membership.mfa_enrolled`. pgTAP `identity/002` covers admin at aal1 (denied) and aal2 (allowed) and seller/customer unaffected. Not yet applied to hosted dev; CI runs the pgTAP.
| Tests | One E2E (Playwright) for the COD path; property test: every entry nets to zero; concurrent reserves never below 0 | n/a |

**Exit:** the §5.1 M1 criterion; the pgTAP suite proves cross-seller isolation and that direct writes to protected tables fail. **Rollback:** the skeleton lives behind feature flags and a staging-only database; abandon by dropping the environment.

### 5.4 M2 — Money core (W8–W13)

| Package | Content | Dependency |
|---|---|---|
| Payment adapter | Payment intent/attempt, hosted checkout, webhook ingestion on raw body with signature verification, `payments.webhook_event`, inbox idempotency | PA sandbox keys (P0-4) |
| Refunds | Refund RPC, partial refunds, refund SLA clock | adapter |
| Ledger hardening | Two-phase pending entries, hot-account sharding, account balances, reconciliation job and `recon_break` | M1 ledger |
| State machines | Full transition tables for order, shipment, payment, refund, return stubs | M1 |
| Fee engine | Commission, delivery fee, GST on commission, TCS/TDS computation; SQL = TS to the paisa; GST rounding rule per `05` §24 `[VERIFY — CA]` | CA decision needed by W10 |
| Saga | Orchestrated checkout and cancellation sagas with compensations | worker |
| Config | Effective-dated config with exclusion constraints; commission scopes | decisions in §15 |
| Tests | fast-check property tests (net-zero, netting reversal), provider contract fixtures, replay and out-of-order tests, k6 smoke | n/a |

**Exit:** §5.1 M2 criterion. **Rollback:** payments behind a kill switch that forces COD-only or "checkout paused" banner; ledger migrations are forward-only, with a compensating-entry runbook, never deletes.

### 5.5 M3 — Delivery and seller (W12–W18)

| Package | Content | Tables arriving |
|---|---|---|
| Seller onboarding | Assisted KYC, segments A/B/C with intra-state lock for B/C, enrolment number, bank verification, documents | `parties.*` |
| Listing tools | Stock types (ready, one-of-a-kind, made-to-order with 21-day cap and capacity slots), customisation fields, photo/voice-to-listing basics, pricing helper | `inventory.capacity_*`, `catalog.customisation_field` |
| Delivery modes | SELF with zones, fee caps `[TBD]`, OTP + GPS + photo proof (offline queue on PWA); HYPERLOCAL via Porter then Shadowfax with fallback; PICKUP with codes | `logistics.*` (except courier) |
| Deposits and COD | Security deposit, COD limit, netting, COD pause, seller receivable | `ledger.security_deposit`, `deposit_movement`, `seller_receivable`, `hold`, `seller_reserve` |
| Serviceability | Pincode serviceability, delivery fee bands, COD pincodes | `logistics.pincode`, `serviceability`, `delivery_fee_band` |
| Notifications | WhatsApp Accept/Reject, SMS fallback (treat `read` as delivered), templates | `platform.notification_log` |
| Storefront | Shop pages, maker stories, search (Postgres hybrid + RRF), product page, checkout with delivery options | search objects |

**Exit:** §5.1 M3 criterion, plus: SELF delivery tested on low-end phones; store pickup tested; Porter-down chaos drill in staging. **Rollback:** each delivery mode behind its own flag; disabling HYPERLOCAL leaves SELF and PICKUP running.

### 5.6 M4 — Trust, returns, settlement (W16–W22)

| Package | Content | Tables arriving |
|---|---|---|
| Returns | Return request, QC result, claim, dispute, refund at verified pickup | `returns.*` |
| Trust engine | Refund within 24 h of verified pickup, auto-compensation on non-delivery breach, caps and monthly budget `[TBD]` | `compliance.*` rules, ledger entries |
| Settlement | Weekly runs, eligibility (delivered + return window closed + no open claim), payout, maker-checker, held-amount rules, day-40 rule | `ledger.settlement_run`, `payout` |
| Admin panel | Delivery exceptions desk, category waves, seller-success console, compliance centre, finance with receivables and deposits, fraud rules | n/a |
| Reviews, support | Reviews, support tickets and SLA timers, grievance page | `reviews.*`, `support.*` |
| Compliance | Policy versioning and acceptance, consent ledger, prior-price service, dark-pattern self-audit tooling | `compliance.*` |
| Tax | Segment A/B/C invoicing, credit notes, TCS, TDS on seller-collected cash, GSTR-8 reporting for Segment C `[VERIFY — CA]` | `tax.*` completion |

**Exit:** §5.1 M4 criterion. **Rollback:** settlement runs in dry-run mode first for two cycles; payouts are manual-release behind maker-checker until dry-run diffs are zero.

### 5.7 M5 — Hardening (W20–W25)

| Area | Checks (all must have written evidence) |
|---|---|
| Performance and load | k6: 10× peak on checkout and search, webhook burst; budgets for LCP/INP `[TBD thresholds]`; SMS rate-limit test (G3) |
| Chaos drills | PA down; Porter down (fails over); WhatsApp down (SMS); worker killed mid-settlement (no double pay); DB restore drill |
| Security | Book CERT-In empanelled pen test 4–6 weeks ahead (book at W14); fix criticals/highs; WAF, Turnstile, rate limits; secrets rotation; RLS review; Semgrep/Trivy clean |
| Privacy (DPDP) | Notices, consent ledger, erasure jobs, retention, breach runbook (72 h DPDP, 6 h CERT-In), named privacy lead, PII envelope encryption |
| Legal and policy | Terms, privacy notice, returns, shipping, seller policy, grievance officer page, versioned; seller agreement covers self-delivery duties, customer-data use, deposit terms and the SLA ladder; display seller details and country of origin |
| Compliance audits | Dark-pattern self-audit and certificate; NCH Convergence Programme application filed; Segment A/B/C invoicing tested with the CA |
| Operations | Runbooks per `05` §37 rehearsed; on-call rota; sale-day control room; support team trained |
| Data | Backups, PITR, restore test passed against the 1-hour RTO; reconciliation clean for 2 consecutive weeks of staging data |

### 5.8 M6 — Go/no-go and launch (W24–W26)
See §11 (go/no-go), §12 (launch-day plan) and §13 (hypercare).

### 5.9 Parallel lanes inside Phase 1
- **Lane A, database/ledger:** M0 base schema → M1 ledger → M2 hardening → M4 settlement.
- **Lane B, storefront:** M0 design system → M1 shell → M3 search/PDP → M4 returns/help/privacy centre.
- **Lane C, seller/admin SPAs:** M1 bare → M3 seller → M4 admin.
- **Lane D, integrations/worker:** M0 relay → M2 PA → M3 Porter/Shadowfax/WhatsApp → M4 settlement jobs.
- **Lane E, QA/ops:** continuous; owns pgTAP, property tests, E2E, then load, chaos and runbooks in M5.
- **Lane F, field:** cohort recruitment from W16 (see §6).

Constraint: lanes A and D share ledger and inventory RPCs; one engineer reviews every RPC that moves money, stock or status (tech lead).

### 5.10 Phase 1 exit gate
PRD §10.1 launch checklist complete, plus §11 go/no-go.

### 5.11 Rollback / kill criteria (Phase 1)
- **Re-baseline trigger:** at the M3 exit, if remaining estimate exceeds the W26 line by more than 3 weeks, cut scope in this order: (1) AI-assisted listing basics to manual, (2) seller analytics, (3) supporting reviews features, (4) Hindi coverage of admin-only strings; never cut ledger correctness, COD gating, trust engine or compliance items.
- **Do not launch** with any unchecked item in PRD §10.1 or §11, even if the date is passed.
- **Kill switches** at launch: payments, each delivery mode, COD, checkout, coupons, search, outbound WhatsApp.

### 5.12 Risks (Phase 1)
Ledger/inventory correctness under sale-day spikes; PA approval and hold mechanics; schedule collision (DLT, Meta, app-store review rounds, DPDP landing at launch); Hindi/Hinglish quality; hyperlocal provider coverage and price in the launch city; fake "delivered" by self-delivering sellers (OTP, GPS, disputes, SLA ladder); unrecovered COD receivables (deposit, limit, pause).

---

## 6. Phase 1a — Pre-launch seller cohort (W16–W26)

**Goal.** Seller supply and listings exist on day one so first customers see a real market.

- **Scope in:** field onboarding of 50–100 hand-picked sellers in clusters; first listings; training on delivery mode; Verified Maker badge checks; seller agreement signing; deposit collection test; demand campaign running (waitlist to launch invitations).
- **Scope out:** open self-signup (opens after launch hypercare, §13).
- **Entry criteria:** M3 seller onboarding usable on staging by W16; field team hired (P0-12); seller agreement approved by the lawyer.
- **Work packages:** (1) cluster map and recruitment list, (2) onboarding sessions with low-end phone checks, (3) listing photo and description support, (4) delivery-mode training and a mock delivery, (5) deposit and COD training, (6) seller WhatsApp group with escalation, (7) weekly cohort review.
- **Roles:** seller-success lead and 2–4 field agents; product owns the onboarding funnel dashboard.
- **Verification:** onboarding funnel (invited → KYC complete → first listing → 5 listings → mock order accepted).
- **Exit gate:** ≥ 50 live sellers with ≥ 5 listings each `[TBD]` (PRD §10); the first-sale tracker is live.
- **Rollback:** if fewer than half the target at W22, delay public launch rather than launch thin (PRD §2.1 goal 4: sellers who never sell leave). Re-plan with the client.
- **Risks:** demand without sellers or sellers without buyers; field cost; seller digital literacy.

---

## 7. Approvals and lead-time table (start-by dates relative to W0)

Lead times are estimates `[U]` from `02` §8 unless marked. "Start by" assumes the item is on the critical path; "needed by" is the latest week the approval must be usable.

| # | Item | Lead time | Start by | Needed by | Depends on | Owner | Notes |
|---|---|---|---|---|---|---|---|
| 1 | Company, PAN, TAN, bank account | 1–2 wk | W0 | W2 | none | Founder | Gates almost everything |
| 2 | GST (e-commerce operator) + TCS | 1–3 wk | W1 (after 1) | W5 | 1 | Founder + CA | Operator cannot use composition |
| 3 | Shops & Establishment, Udyam, PT, PF/ESI | 1–4 wk | W2 | W10 | 1 | Founder | State-specific |
| 4 | Trademark filing | file now; 8–18 mo to register | W1 | filing before launch | brand name `[TBD]` | Founder | Filing is enough to launch |
| 5 | PA onboarding + 8 written questions (long) | 2–4+ wk | W2 (questions out W0) | sandbox W6, production W16 | 1, 2, 3 | Founder + tech lead | Production approval gates M2 end-to-end testing |
| 6 | DLT: entity, headers, templates (long) | 1–2 wk plus rejection rounds | W2 | W10 for OTP in staging with real SMS; W20 for all templates | 1 | Founder | Main schedule risk |
| 7 | WhatsApp Business verification + templates (long) | 1–3 wk | W3 | W14 for Accept/Reject in staging | 2, 3 | Founder | Needs GST, incorporation, website |
| 8 | TRAI 1601 series | when onboarding reaches it | W12 | W20 | provider contract | Founder | For service calls |
| 9 | Google Play and Apple org accounts (D-U-N-S, privacy, deletion) | 2–4 wk incl. review | W2 (D-U-N-S) | W20 for Wave 1 app readiness | 1 | Founder | Complete Android developer verification early |
| 10 | Grievance, nodal, resident officers; display rules | before launch | W12 | W22 | people hired | Founder | E-Commerce Rules and the amendment `[VERIFY dates]` |
| 11 | NCH Convergence Programme application | unknown | W4 (ask DoCA) | filed by W22 | 1 | Founder | No public API `[VERIFY]` |
| 12 | DPDP readiness | build in M0–M5 | W2 | W24 | n/a | Tech lead + privacy lead | Core duties date vs launch window `[VERIFY]` |
| 13 | CERT-In: point of contact, 180-day logs, 6-hour runbook | before launch | W4 | W22 | n/a | Tech lead | |
| 14 | Pen test (CERT-In empanelled) | book 4–6 wk ahead | book W14 | test W20–W23 | stable staging | Tech lead | Fix window needed before W25 |
| 15 | Category licences (FSSAI, BIS, Legal Metrology) | per category | per category | per category | hero categories | Sellers; platform enforces display | Food is Wave 1; none at launch |
| 16 | Rider classification and insurance; gig-worker rules | legal advice early | W2 | before launch of HYPERLOCAL | lawyer | Founder | Provider riders are the provider's; own-fleet is Not planned |
| 17 | EPR (CPCB) where applicable | per category | per category | per category | categories | Founder | |
| 18 | KYC vendor, GSP, Porter, Shadowfax, telephony, BSP contracts | 1–2 wk each | W0 | rate cards W4; sandboxes W8 | none | Founder | Porter webhook and Shadowfax API `[VERIFY]` |
| 19 | Deposit bank account | 1–2 wk | W4 (after 1) | W16 | 1 | Founder + CA | Needed by deposit test (M3) |
| 20 | ONDC onboarding | post-launch | after Phase 3 | n/a | n/a | n/a | Optional; catalog stays ONDC-mappable |

If any "needed by" slips by more than 2 weeks, apply the mutation protocol (§14) for the dependent milestone.

---

## 8. Module-by-phase matrix (aligned to schema migration order)

Migration order proposed for DBSCHEMA.md; each row is one or more migrations, each with RLS and pgTAP tests. A schema never references a later schema, except through ids carried in events.

| Order | Schema (module) | Key tables | Arrives | Notes |
|---|---|---|---|---|
| 1 | `platform` | config_value, feature_flag, idempotency_key, inbox, outbox_event, notification_log | M0 | extensions, helper functions, pg_partman setup |
| 2 | `audit` | audit_log (partitioned) | M0 | append-only, optional hash chain |
| 3 | `identity` | user_profile, role, permission, user_role, device, staff_membership | M0 | |
| 4 | `compliance` (base) | policy_version, policy_acceptance, consent_record | M0 base; M4 full | dark_pattern_audit, ranking_version arrive M4 |
| 5 | `parties` | seller (+ segment fields), seller_warehouse, seller_document, seller_bank_account, customer_profile | M1 minimal, M3 full | seller_delivery_settings, self_delivery_zone, maker verification in M3 |
| 6 | `catalog` | category, product, sku, listing, media, hsn_rate, brand, attribute | M1 | customisation_field in M3 |
| 7 | `pricing` | price, price_history, commission_rate, commission_rate_request | M1 | coupon, promotion: M4 (coupons) |
| 8 | `inventory` | stock, reservation, stock_movement | M1 | capacity_plan, capacity_slot in M3 |
| 9 | `cart` | cart, cart_item | M1 | |
| 10 | `ledger` (core) | account, account_balance, journal_entry, journal_line | M1 | |
| 11 | `oms` | order, order_item, transition, shipment (minimal) | M1 | shipment_event, cancellation, saga, saga_step_log in M2–M3 |
| 12 | `tax` | invoice_counter, invoice, invoice_line | M1 | credit_note, tcs_record, tds_record in M2/M4 |
| 13 | `payments` | payment_intent, payment_attempt, refund, webhook_event | M2 | partitioned monthly |
| 14 | `logistics` | pincode, serviceability, delivery_fee_band, provider_account, provider_quote, provider_booking, delivery_proof, pickup_code, tracking_event | M3 | courier_account, awb, ndr_case, cod_remittance only in Phase 4 |
| 15 | `ledger` (money ops) | security_deposit, deposit_movement, seller_receivable, hold, seller_reserve, settlement_run, payout | M3 (deposits, receivables), M4 (settlement) | |
| 16 | `returns` | return_request, qc_result, claim, dispute | M4 | |
| 17 | `reviews`, `support` | review, ticket, message, grievance, sla_timer | M4 | question/answer in Wave 1 |
| 18 | `growth` | field_visit, seller_cohort, first_sale_tracker | M3 (cohort tracking from W16) | |
| 19 | `search` | search documents/indexes, query_log | M3 | pgvector only when Wave 1 NL search arrives |

Courier tables are created only in Phase 4. Wallet, rewards, Q&A: Wave 1. Ads, personalisation tables: Wave 2. Rule: do not create tables for later phases ahead of need (YAGNI), except where a launch table must carry a forward-compatible column (e.g. `delivery_mode` includes COURIER from day one, with checks keeping it disabled).

---

## 9. Environments, CI and observability (acceptance by M0)

| Item | Acceptance test |
|---|---|
| Local | `supabase start` + seed + worker runs from a clean clone in one documented command |
| Preview | Every PR gets an isolated preview with migrations applied to a fresh DB |
| Staging | Production-like sizing and region; synthetic data at realistic volume for G1 and load tests; scrubbed, never real PII |
| Prod | Two-person approval for deploys and migrations; rollback procedure written; kill switches wired |
| CI gates | The list in `05` §36 passes; failing any blocks merge |
| Observability | One trace id from storefront through RPC, outbox, worker and provider call; dashboards for checkout funnel, payment success, outbox lag, DLQ depth, ledger imbalance (must be zero), reservation failures, webhook errors |
| Alerting | Pages for: ledger imbalance, DLQ growth, recon break above threshold, payment webhook failures, outbox lag, settlement job failure, OTP/SMS failure rate |
| Secrets | Vault; rotation runbook; gitleaks in CI |
| Backups | Daily backup, PITR, quarterly restore test; first test before M5 |

---

## 10. Phase 2–5 specifications (summary, re-planned at each entry gate)

### 10.1 Phase 2 — Wave 1 (launch to month 3)
- **Goal:** retention and trust at scale in the launch city.
- **Scope in:** wallet and rewards (check PPI scope, P0-8), Q&A, natural-language search (pgvector ≥ 0.8; Hinglish eval set first), AI review summary, Hindi assistant, exchange, more seller WhatsApp actions, seller analytics, fraud models, customer native apps (Expo; accounts from Phase 0), packaging kits, packaged food category (FSSAI).
- **Scope out:** perishables, ads, courier.
- **Entry criteria:** Phase 1 hypercare closed (§13); Hinglish eval set exists; legal advice on wallet/PPI in writing.
- **Work packages:** per feature, each as a vertical slice with its own migration, tests, flag and runbook. Order of build is by measured launch pain, to be set at entry.
- **Dependencies:** wallet needs ledger accounts and a legal ruling; AI features need the eval set and PII-never-reaches-the-model test; native apps need store accounts and review rounds (2–4 weeks).
- **Exit gate (PRD §10):** refunds within 24 h ≥ 98%; payouts match to the paisa (100%); first-sale rate on target `[TBD]`.
- **Rollback:** every Wave 1 feature behind its own flag; a failed AI feature falls back to the Postgres hybrid search or hides the assistant.
- **Risks:** Hindi quality; wallet regulatory scope; app-store rejection; packaged food compliance (FSSAI display, expiry rules).

### 10.2 Phase 3 — Wave 2 (months 3–6)
- **Scope in:** visual search, size and fit, ads v1, price-history badges, personalisation, seller pricing suggestions; perishables only if the food wave holds.
- **Entry:** Wave 1 gate passed; enough orders for ranking signals `[TBD volume]`.
- **Exit:** repeat rate and seller retention rising (PRD §10); thresholds `[TBD]`.
- **Rollback:** ads and personalisation behind flags with a ranking-version record (`compliance.ranking_version`) so a change can be reverted and audited; ads must be labelled (dark-pattern rules).
- **Risks:** ranking fairness and dark-pattern exposure; cold start.

### 10.3 Phase 4 — All-India shipping
- **Scope in:** courier aggregator, labels, NDR, courier COD remittance, out-of-state rules for Segment A, "ships within [state] only" for B and C.
- **Entry gate:** positive contribution margin per order in the launch city (PRD §2.1 goal 3, §10); written courier rate cards; Wave 1 gate passed.
- **Work packages:** courier adapter and tables (`courier_account`, `awb`, `ndr_case`, `cod_remittance`), tax place-of-supply and e-way bill handling `[VERIFY — CA]`, COD remittance reconciliation, serviceability expansion, return-to-origin handling.
- **Exit:** per PRD §10 it is the gate for All-India; define its own exit as delivery-promise ≥ 90% for COURIER and RTO trending down `[TBD]`.
- **Rollback:** pincode-level enable/disable; revert to in-city only by flag.
- **Risks:** RTO and NDR losses; courier COD cash delays; B/C seller state rule enforcement.

### 10.4 Phase 5 — Later (months 6–12+)
- **Scope in (candidates, not commitments):** second city, membership, B2B, ONDC (catalog and logistics), live commerce, gated categories when verification exists.
- **Entry:** network runs without founders in the loop (PRD §10); second-city playbook written from Kota data.
- **Plan:** each item gets its own mini-plan at entry; no detailed work packages now.

---

## 11. Go / no-go checklist (end of M5)

Decision meeting at W24. All items must be Yes. Any No needs a dated fix or a delay.

**Product and money**
- [ ] Walking-skeleton path plus prepaid, COD, refund, return, cancellation and weekly settlement pass E2E in staging and in production smoke
- [ ] Ledger imbalance is zero; reconciliation clean for 2 consecutive weeks; payout statement equals calculator to the paisa
- [ ] COD gate, deposit, COD limit, netting and COD pause tested end to end
- [ ] Trust-engine caps and monthly budget decided and configured `[TBD]`

**Approvals and legal (PRD §10.1)**
- [ ] Company, GST (e-commerce operator), TCS registration
- [ ] PA live with split settlement; refund and delayed-release flows tested
- [ ] DLT and WhatsApp templates approved
- [ ] Terms, privacy notice, returns, shipping, seller policy and grievance page published and versioned
- [ ] Categories with HSN, GST rates, return windows and fees configured
- [ ] Segment A/B/C invoicing, intra-state lock, Segment C GSTR-8 and TDS tested with the CA
- [ ] Seller agreement covers self-delivery duties, customer-data use, deposit terms and the SLA ladder
- [ ] NCH Convergence application filed; dark-pattern self-audit done and certificate displayed; prior-price service live
- [ ] DPDP notices, consent ledger, erasure jobs and breach runbook ready; CERT-In point of contact named
- [ ] Named owners: grievance officer, privacy lead, finance compliance, incident on-call

**Delivery**
- [ ] Serviceable and COD pincodes configured; Porter and Shadowfax connected with fallback tested; seller delivery mode tested on low-end phones; store pickup tested

**Platform**
- [ ] Gates G1–G5 closed with a recorded decision; hosting decision recorded
- [ ] Load test at 10× peak passed; chaos drills passed; pen test passed (no open critical/high)
- [ ] Monitoring, alerts, backups, PITR and restore test done; runbooks (`05` §37) rehearsed
- [ ] Kill switches verified in production

**People and supply**
- [ ] Pre-launch cohort live (≥ 50 sellers × ≥ 5 listings `[TBD]`); demand campaign running
- [ ] Seller onboarding guide and Academy basics; support team, SLAs and escalation ready

**Decision record:** date (relative week), decision, named approvers, open risks accepted.

---

## 12. Launch-day plan

1. **Soft launch (W25–W26).** Invite-only: cohort sellers plus waitlist customers in small batches. Cap orders per day `[TBD]` via config. Daily review of money, delivery and support metrics.
2. **Public launch.** Enable open customer signup; seller signup stays invite-only until hypercare exit.
3. **Launch-day control room** (per `05` §37): tech lead, on-call engineer, finance compliance owner, seller-success lead and support lead on one channel; roles and a rota written the week before.
4. **Pre-launch freeze:** no schema or money-path deploys 48 hours before launch except fixes approved by the tech lead.
5. **Day-of checks:** gateway and webhook health, OTP/SMS delivery, WhatsApp template delivery, provider health (Porter, Shadowfax), outbox lag, DLQ depth, ledger imbalance, stock reservations, kill-switch test.
6. **Rollback ladder:** (1) flag off the affected feature; (2) pause checkout; (3) COD-only or prepaid-only; (4) revert deploy (forward-compatible migrations only). Every step is rehearsed.

---

## 13. Hypercare and post-launch (launch to launch + 4 weeks)

- **Cadence:** daily standup on metrics for 2 weeks, then twice weekly; a weekly review of the PRD §2.2 metrics with the client.
- **Watch list:** refund within 24 h of verified pickup; non-delivery compensation without the customer asking (100%); payout equals calculator (100%); delivery-promise hit rate per mode (≥ 90%); COD receivable older than 7 days (< 2% of monthly COD commission); RTO vs prepaid; seller first sale within 30 days; tickets per 100 orders; NCH complaints per 1,000 orders; payment success rate.
- **Targets are hypotheses:** per PRD §2.2 they are agreed with the client after four weeks of real data `[TBD]`.
- **Exit from hypercare:** two consecutive weekly settlement runs with no manual correction; no Sev-1 for two weeks; DLQ and recon breaks cleared; backlog of launch bugs triaged.
- **Then:** open seller self-signup in stages; start the Wave 1 plan with real data (§14 mutation protocol).
- **Compliance after launch:** the e-commerce amendment and DPDP dates relative to launch are tracked in §15 `[VERIFY]`; the baseline notes that every compliance item is mandatory on launch day.

---

## 14. KPIs per phase (from PRD §2.2 and §10)

| Phase | KPIs and gates | Target |
|---|---|---|
| 0 | Approvals submitted; G1–G5 decided; hero categories chosen; waitlist | all submitted; waitlist target `[TBD]` |
| 1 (build) | Gate pass rate in CI; staging reconciliation; load test | 10× peak passes; ledger imbalance 0 |
| 1a | Live sellers with ≥ 5 listings | ≥ 50 `[TBD]` |
| Launch | Active sellers and listings | `[TBD]` (e.g. 50 sellers, 2,000 listings) |
| Launch | Refund within 24 h of verified pickup | ≥ 98% |
| Launch | Non-delivery compensation without asking | 100% |
| Launch | Payout statement vs calculator | 100% to the paisa |
| Launch | Delivery-promise hit rate per mode | ≥ 90% |
| Launch | Made-to-order lead-time accuracy | ≥ 90% |
| Launch | Seller COD receivable > 7 days | < 2% of monthly COD commission |
| Launch | New sellers with a first sale in 30 days | `[TBD]` (e.g. ≥ 60%) |
| Launch | Support tickets per 100 orders; NCH complaints per 1,000 | falling month on month |
| Wave 1 gate | Refunds within 24 h ≥ 98%; payouts to the paisa; first-sale rate | as set |
| Wave 2 gate | Repeat rate and seller retention | rising (thresholds `[TBD]`) |
| All-India gate | Contribution margin per order in the launch city | positive (target by month 6) |
| Later gate | Network runs without founders in the loop | qualitative `[TBD]` |

**North-star** `[TBD — confirm with client]`; suggested: orders delivered on promise with no complaint, per week.

---

## 15. Decision log (`[TBD]` / `[VERIFY]` with "needed by")

| # | Decision / verification | Source | Needed by | Owner |
|---|---|---|---|---|
| 1 | Launch city (Kota, confirmed 2026-12-21) and 3–4 hero categories | PRD §11 #1 | Phase 0 exit (W4) | Client |
| 2 | Commission defaults per category, min/max, notice period, base, 0% intro period, COD fee, customer platform fee | PRD §11 #2 | before M2 fee engine (W8) | Client |
|  | ↳ **Partly decided 2026-12-10 (client):** platform default commission **1% for everything**, editable by the super admin. **Notice period for increases decided 30 days (client, 2026-12-31; dev row via `supabase/seed/dev_commission_notice.sql`, production needs two-person approval).** **COD fee decided: ₹0 at launch (owner, 2026-12-31; recommended default accepted). A ₹15 to 25 flat fee is only to be considered if COD return or RTO rates become a problem; that would need a new decision, a config row and fee-engine work. Nothing is built or changed: every order already bills 0 (`cod_fee_paise`).** **Customer platform fee decided: none, the customer pays only the delivery fee (client, 2026-12-31).** Still open: per-category rates, min/max, commission base, intro period, customer platform fee. | | before M2 fee engine (W8) | Client |
| 3 | Field team budget (2–4 agents) | PRD §11 #3 | Phase 0 exit | Client |
| 4 | Security deposit amounts and tiers, COD limit cap, forfeit period | PRD §11 #4 | before M3 deposits (W12) | Client |
| 5 | Self-delivery fee cap per distance band; free-delivery threshold | PRD §11 #5 | before M3 (W12) | Client |
| 6 | COD policy: caps, prepaid incentive, partial COD, made-to-order advance | PRD §11 #6 | before M1 COD gate (W4) | Client |
| 7 | Trust promise wording, caps, budget, funder | PRD §11 #7 | before M4 (W16) | Client |
| 8 | Return windows per category; reverse-delivery payer | PRD §11 #8 | before M4 (W16) | Client |
| 9 | Payment partner (after written answers) | PRD §11 #9 | W6 | Client + tech lead |
| 10 | Support model: in-house vs outsourced, hours, languages | PRD §11 #10 | before M4 (W16) | Client |
| 11 | Named owners: grievance, privacy, finance compliance, on-call | PRD §11 #11 | W22 | Client |
| 12 | Year-one volume forecast; running and demand budget | PRD §11 #12 | Phase 0 exit | Client |
| 13 | Investor and FDI status | PRD §11 #13 | Phase 0 exit | Client |
| 14 | Brand, domain, legal entity name | PRD §11 #14 | W0 (blocks everything) | Client |
| 15 | North-star metric | PRD §2.2 | Phase 0 exit | Client |
| 16 | Supabase vs RDS/Aurora (G1–G5) | `05` §38 #2, ARCH §5.1 | W2 | Tech lead |
| 17 | Storefront hosting after PoC | ARCH §5.2 | W2 | Tech lead |
| 18 | GST rounding sequence (line vs invoice level) | `05` §24 | W10 | CA |
| 19 | **Superseded by #93 (2026-12-16): the partner is Razorpay.** Open for Razorpay: real maximum hold, time limit to create a transfer after capture, idempotency-key retention, Route eligibility for a pre-revenue account (`RAZORPAY-PLAN.md` K1) | `05` §38 #5 | W6 | Tech lead |
| 20 | Porter webhook authentication and payload; Shadowfax API details | `05` §38 #6 | before M3 (W12) | Backend |
| 21 | WhatsApp receipt timing for SMS fallback threshold | `05` §38 #6 | before M3 notifications (W14) | Backend |
| 22 | Valkey parity for Lua locks | `05` §38 #7 | PoC (W2) | Tech lead |
| 23 | Ledger presentation of seller output GST, TDS base, deposit accounting | `05` §38 #8 | before M4 (W16) | CA |
| 24 | Seller eligibility segments A/B/C | PRD §11 | W4 | Lawyer/CA |
| 25 | Dates: DPDP core duties and e-commerce amendment relative to launch; Legal Metrology country-of-origin dates conflict | `01` §7 | W8 | Lawyer |
| 26 | Wallet/PPI scope | `02` §13 | Phase 2 entry | Lawyer |
| 27 | Rider classification and gig-worker levy | `02` §8 #16 | before HYPERLOCAL launch | Lawyer |
| 28 | NCH technical integration | `02` §8 #11 | W22 | Founder |
| 29 | Pre-launch cohort target (≥ 50 sellers × ≥ 5 listings) and other `[TBD]` KPI numbers | PRD §2.2/§10 | W4 | Client |
| 30 | Day-40 hold rule vs vendor facts (Razorpay publishes no maximum hold; the rule is Korza's until Q9 is answered) | `05` §38 | W6 | Tech lead |
| 31 | Re-provision the dev Supabase project (`jdcnfxvvqmokionjwcxn`, Seoul `ap-northeast-2`) in `ap-south-1` Mumbai before any real user data exists (D15, DPDP) | `05` §39 | before any non-dev seller/customer signs up | Tech lead |
| 32 | Every admin account must have an email, used only as the TOTP account label (Supabase Auth returns 500 "Error generating QR Code" for a phone-only user, found 2026-12-10). Admins still sign in with phone OTP plus TOTP. Assisted admin onboarding must collect an email. The enrol screen shows a clear message when it is missing | `05` §39 | before the first real admin is created | Tech lead |
| 33 | Retention period for customers' browsing history (recently viewed). Today only a count cap applies (config `recently_viewed.max_items`, default 50) and the customer can clear it; there is no time-based expiry. Does DPDP notice wording need a period? | DBSCHEMA C-81 | before launch (privacy notice) | Client + privacy lead |
| 34 | Retention period for the customer's delivery pin (the optional browser-location point saved on an address, and its copy on each order in `oms.order_dropoff_point`). Today it is kept until the customer removes it or is erased; the order copy stays with the order. Also: the radius for the dispute evidence, `delivery.proof_radius_m` (about 200 m is only a suggestion). Does the DPDP notice need to name the pin and a period? | DBSCHEMA C-93 | before launch (privacy notice) | Client + privacy lead |
| 35 | **Grievance clocks, `[VERIFY, counsel]`.** The PRD says only "48 h acknowledge, 1 month resolve". The code applies: the 48 h clock stops when the grievance leaves `received` by any edge (a direct reject or escalate counts as a response); the one-month clock keeps running through `escalated` and stops only at resolved or rejected. Each recorded breach is permanent (insert-only), so a wrong rule writes wrong evidence. Counsel to confirm both rules, and whether a warning before breach is wanted (a `[TBD]` config row) | DBSCHEMA C-102 | before launch | Client + counsel |
| 36 | Retention period for the Verified Maker workshop location (the point a seller records on a verification request, kept in `parties.seller_maker_verification.geo`; staff-only, never public). **It cannot be erased today:** `erase_user` refuses any user who owns a seller, so the stripping step (`compliance.strip_maker_personal_data`, C-112) never runs for a real owner; a seller who asks for erasure is blocked. Needs a rule for erasing a seller owner, or a seller-level removal of the point. Also: whether `ops_admin` should hold `sellers.verify_maker` (today only `super_admin` and `field_agent` do). Does the DPDP notice need to name the point and a period? | DBSCHEMA C-109 | before launch (privacy notice) | Client + privacy lead |
| 37 | **Review edit window.** How long after delivery may a customer change their review (days)? Config `reviews.edit_window_days`, read like `reviews.window_days`; **no row is seeded, so today there is no limit** (and no number has been invented). Deleting one's own review is never limited. Also `[TBD wording]`: the six report reasons shown to customers and staff (draft English and Hindi in `reviews.json` and `adminReviews.json`) | DBSCHEMA C-110 | before launch | Client |
| 38 | **Checkout delivery rules, Part A (0109, DBSCHEMA C-114), built and accepted by the owner 2026-12-15; the answers below stay `[TBD, client]`.** Built on developer defaults the client must confirm: (a) a seller with SELF on and **no zone row at all** serves every pincode (keeps today's behaviour), a seller with zone rows but **none active** serves nothing by SELF; (b) the cut-off boundary: an order placed at or after the cut-off books slots from the next day, none = today; (c) how many days ahead a slot can be booked (config `delivery.slot_window_days`, developer default 3, no seeded row); (d) a seller whose only mode is HYPERLOCAL cannot receive orders until HYPERLOCAL is built; (e) whether the customer should see a promise date (needs lead times and the PRD 5.10 heuristic, not built); (f) the delivery fee: built in 0118 (row #58); the tax on it stays `[VERIFY - CA]`. | PRD 5.9, 5.10 | before launch | client |
| 39 | **Who may read the Sellers directory (`sellers.view`, 0111, DBSCHEMA C-115), `[TBD, client]`.** Seeded to `super_admin` and `ops_admin` only (the owner agreed the key on 2026-12-15; the full role matrix is PRD 3.5, a business decision). Whether `support_agent`, `compliance_officer`, the finance roles or `field_agent` should also read it, and whether the key should join the admin entry gate | DBSCHEMA C-115 | before launch | Client |
| 40 | **Does a seller ever reach `live`, and what do the other statuses do to listings? `[TBD, client]`.** No edge leads from `approved` to `live`, `warned`, `on_hold` (only `live -> on_hold` is seeded, 0014), `suspended` or `closed`; sellers sit in `approved`. **Warning: `search.live_rows` and the shop pages (0100) show a seller only when `status = 'approved'`, so a seller moved into `warned`, `on_hold`, `suspended` or `live` would lose all listings and the shop page at once unless those readers are widened in the same change.** The owner must say, per status, whether listings stay visible. Nothing was built | DBSCHEMA C-115, C-40 | before any seller action is built | Client |
| 41 | **Seller actions in the admin directory (warn, put on hold, suspend, reinstate, close), `[TBD, client]`. Close and Delete were built on the owner's decision (2026-12-16, 0176, C-171); warn, hold, suspend and reinstate are not built.** Needed: which edges exist, who may do each (`sellers.suspend` is held by `super_admin` and `ops_admin`), whether a reason is required, whether a second person must approve (maker-checker), and the effects on listings (see #40), open orders and shipments, payouts and settlement, the seller's notification and the seller's own view. The mock dialogs were removed; the detail screen says "not available yet" | DBSCHEMA C-115 | before launch | Client |
| 42 | **Directory items with no source, `[TBD / VERIFY - CA]`.** The GST-threshold alert (turnover per PAN, alert at about 80% of the threshold for segment C, PRD 4.3) needs a turnover record and the threshold amount (`[VERIFY - CA]`); a commission override per seller does not exist (overrides are per product in `pricing.commission_rate`); a field-agent visit log has no table. All three are shown as "not available yet" | DBSCHEMA C-115 | when the fee engine and the Seller Success console are scoped | Client + CA |
| 43 | **Staff access defaults, `[TBD, owner]` (0112, DBSCHEMA C-116).** Built on developer defaults the owner confirmed in principle on 2026-12-15 and still has to ratify: a request waits 7 days (`staff.request_expiry_days`), an invitation lasts 3 days (`staff.invite_expiry_days`, shorter on purpose), 60 phone lookups an hour per admin (`staff.lookup_rate_per_hour`); none of the three has a config row. Also: every grant and every restore needs a second person, and suspend or remove of an active super_admin too; whether any role may later be granted in one step (would be an approved config row, none today) | DBSCHEMA C-116 | before the first real admin | Owner |
| 44 | **Can one person hold both `finance_maker` and `finance_checker`? `[TBD, owner]`.** Nothing stops it today. Settlement already enforces maker ≠ checker per action by user id, so a person holding both still cannot approve their own request; the question is whether the roles should also be mutually exclusive per person. No rule is built. Question for the owner: yes or no (CLIENT-DECISIONS A 27) | PRD 3.5 | before the first real finance staff | Owner |
| 45 | **Three open points on admin access, `[TBD - client]` / `[TBD, owner]`.** (a) The role-to-permission matrix is a DRAFT (0005) the owner has not signed off; the Admin users screen shows it straight from the database, labelled as a draft. (b) Who besides `super_admin` may hold `admins.manage` (the key that gates the whole desk): today only `super_admin`, and `admins.manage` is deliberately NOT an entry key, so a person holding only that key cannot open the admin app (pinned by a unit test). (c) Who the first two real `super_admin` people are: names and an email each, needed before launch because every grant, restore and super_admin change needs a second person; they are inserted by hand (LAUNCH-READINESS; CLIENT-DECISIONS A 7). Granting any role to a real person before (a) is confirmed is a risk the owner accepts knowingly | DBSCHEMA 25.2, 25.3, C-116, C-119 | before the first real admin | Owner + client |
| 46 | **Not built, on purpose: session revocation.** A suspended or removed person fails every permission on the very next call, because `api.has_permission` reads their membership live, so there is nothing a revocation would add. Proven by `tests/identity/004` (C-119). Revisit only if some admin path ever trusts the token alone | DBSCHEMA C-119, `05` staff access paragraph | not needed | Developer |
| 47 | **Not built, waiting on the client: IP allow-list for admins `[TBD - client]`.** The old screen showed one, but it was a mock with no source. Needs the client to say whether staff work from fixed addresses and whether it is wanted at all | PRD 4.3 | before launch, if wanted | Client |
| 48 | **Not built, a separate build: seller-side staff access.** Seller owners add their own staff in the seller app; the platform desk (0112) is platform scope only. Its exact module grants are `[TBD - client]` (0005) | PRD 3.5 | later | Owner |
| 49 | **Not built, by design: accounts for people who have never signed in.** A person must sign in once (phone OTP) so an account exists; only then can staff be requested for that number. The desk never creates logins | DBSCHEMA C-116 | by design | Developer |
| 50 | **Not built, waiting on DLT and the provider: telling the invited person.** No SMS or email goes out (P0-5 DLT, MSG91 keys). Today the admin tells them out of band, and the request screen warns about this and shows the invite expiry; the invite lapses after 3 days | LAUNCH-READINESS | with real SMS | Developer + owner |
| 51 | **Not built: policy versions and acceptance (admin Compliance desk, 0116, C-120).** `compliance.policy_version` and `policy_acceptance` (DBSCHEMA §20) have no migration. Publishing needs the real legal text, an acceptance flow on login and a second approver, none of which exist; the mock panel was removed because it showed made-up versions | LAUNCH-READINESS | when counsel supplies the text | Owner + counsel |
| 52 | **Not built: ranking versions (0116, C-120).** `compliance.ranking_version` is not built and the "How we rank" page is a placeholder. The disclosure must match the real ranking, so a published made-up version would mislead customers (Consumer Protection E-Commerce Rules). Removed from the desk | LAUNCH-READINESS | when ranking is final and its parameters are approved | Owner + developer |
| 53 | **Not built: prior-price check log (0116, C-120).** The prior price itself is live (0069). A log of checks is derived data with nothing to review yet, so the mock panel was removed | LAUNCH-READINESS | when a prior-price rule needs an audit trail | Developer |
| 54 | **Not built: any staff action on an erasure or export request `[VERIFY - counsel]` (0116, C-120).** "Run now", "cancel" and "override a block" are legal decisions about a person's data and are not built. The desk is read only. The daily job and the customer's own cancel remain the only paths | LAUNCH-READINESS | with counsel's rule for who may decide | Owner + counsel |
| 55 | **Dark-pattern audit register: what is built and what is not (0116, C-120).** Built: an insert-only register, a private PDF bucket and a record form for `compliance.audit_manage`. Not built: a public certificate or any "passed" mark on a public page (owner decision for later), reading a report back (needs an Edge Function), a second signer (the PRD requires none), the bucket's retention (`[VERIFY - counsel]`; the bucket is on no sweep allowlist and a file whose record failed stays in it). The 13-pattern list is `[VERIFY - counsel]` against the gazette text. The first real audit has not been recorded | LAUNCH-READINESS | with counsel | Owner + counsel |
| 56 | **Compliance desk permissions, draft (0116, C-120, CLIENT-DECISIONS A 28).** `compliance.view` and `compliance.audit_manage` are seeded to `compliance_officer` and `super_admin` only. Whether support or the grievance officer should see the desk, and whether recording an audit needs a second person, are the owner's call. The retention of erasure and export request rows is `[TBD, client / counsel]` | CLIENT-DECISIONS | before real staff are added | Owner |
| 57 | **Admin Customers directory: open owner questions (0127, C-131, CLIENT-DECISIONS A 29).** (a) **Who holds `customers.view`:** seeded to `super_admin`, `ops_admin` and `support_agent` as a draft; whether `grievance_officer` and `compliance_officer` need it, and whether a support agent may see every customer, is a business decision. (b) **Reveal the full phone number:** not built; it needs a second-person rule (who asks, who approves, how long it shows, the audit row). (c) **Account suspension, restore and fraud rules:** not built and no edge or write RPC exists; which states, who may act, reasons and effects are the owner's, and they depend on returns and refunds (not built) and a trust-and-safety backend. (d) **Number-lookup limit:** `customers.lookup_rate_per_hour` is a technical default of 60 with no config row; whether a stricter limit is wanted is the owner's. (e) **Retention of the lookup and view audit rows** follows the audit log rule (not decided). | CLIENT-DECISIONS A 29, LAUNCH-READINESS | open |
| 58 | **The SELF delivery fee at checkout (0118, DBSCHEMA C-122), built; decisions taken by the developer on the owner's instruction to use the recommended ones, each `[TBD, client]` until the client confirms.** (a) cancelling before dispatch refunds the fee with the items; (b) returns are not touched (the returns rules do not exist); (c) COD collects the fee at the door (cash = items + fee); (d) the fee is its own invoice line with 0 tax, `[VERIFY - CA]`; (e) for SELF the fee goes to the seller with no commission on it; (f) the cap `delivery.self_fee_cap_paise` has no value, no row = no cap. The rule: zone fee, else the seller's flat fee, 0 at or above 'free above' for the shop's items, PICKUP always 0. | PRD 5.9 | before launch | client, CA |
| 59 | **Admin reports: KPI definitions and permission, draft (0125, C-129, CLIENT-DECISIONS A 31).** `reports.view` is held by `super_admin` and `ops_admin` only; the median (not average) hours, "placed = confirmed at least once, cancelled orders still counted" and "item value placed" instead of GMV were chosen by the developer on the owner's "take the recommended decisions" (2026-12-15). Open: who else sees reports, the GMV rule `[VERIFY - CA]`, the promised delivery date (on-time %), the returns module (return and RTO rates). No target or threshold exists; each is a `[TBD]` client decision. |
| 60 | **Catalog governance and category waves: open questions (0128, 0129, C-132, C-133, CLIENT-DECISIONS A 32).** (a) Deactivating, or moving, a category that has published, in-review or paused products is refused today; should live products ever be hidden with their category, or kept? (b) Restricting a category or adding a licence leaves live listings live but stops a seller from resubmitting an edited one (no licence data model exists); grandfather them, or require the licence on the next edit? (c) The licence vocabulary (bis, cosmetics, drug_licence, fssai, legal_metrology, toys) is the PRD words only; confirm. (d) HSN: no retroactive start date, and no notice period `[VERIFY - CA]`. (e) What `wave` should enforce, if anything (a platform "open wave" setting and a rule at submit would be a new design). (f) The keys `catalog.govern`, `hsn.edit` and `hsn.approve` are drafts, and category edits need no second person. (g) The category tree and the attributes per category are the client's to author; Hindi names and labels need a column. (h) 2026-12-26: at the owner's request a DEV DRAFT of 32 more categories (18 top-level groups in all) and 98 attribute rows was seeded on hosted dev from `supabase/seed/dev_catalog_categories.sql` (dev guard, idempotent, nothing deactivated, `restricted` stays false; `required_licences` is `{fssai}` on the 8 packaged food categories only, because any other required licence still gives the unclearable gap `category_licence`, see C-279). It is not a client decision: the client confirms or changes the list, which attributes are required, the licence rules per category (food, cosmetics, health, toys, electronics, jewellery hallmark) and whether medicines and other regulated goods are refused; then the seed becomes a migration. Not built: banned keywords and the takedown desk, duplicate merge, brand authorisation, the per-seller licence checklist, blocked claims. | Open |
| 61 | **Return rules, the first set (built R1, 0121, C-125; returns stay off until these rows exist).** Return window per category and the default, what cannot be returned, the reasons list (en and hi) with each marked "changed my mind" or "a fault", photos required or not, partial returns by quantity. Config keys `returns.enabled` (the switch, with `returns.reason_codes`), `returns.window_days.default`, `returns.fault_ignores_window`, `returns.photos_required`. | `docs/RETURNS-PLAN.md` §4 rows 1 to 5, 21 | before returns can be switched on | Client |
| 62 | **Who pays the return pickup, and what happens to the delivery fee and the commission on a return.** | PRD §11 #8, CLIENT-DECISIONS A 30, plan rows 6, 19, 22 | before returns can be switched on | Client |
| 63 | **When the refund goes out (at verified pickup or after the seller check) and the exact wording of the 24-hour promise.** Until answered the build uses "after the check". | PRD 5.6, plan rows 7, 8 | before launch | Client + counsel |
| 64 | **Seller and staff time limits:** seller answer time, pickup attempts and expiry, seller claim window (PRD suggests 3 days), dispute limits. | plan rows 9 to 12 | before returns can be switched on | Client |
| 65 | **Who bears the cost of a bad return** (the cost-bearer table the PRD cites is missing) and the abuse limits per customer. | plan rows 13, 14 | before launch | Client |
| 66 | **Refunds on cash-on-delivery orders and wallet credit.** | plan rows 16, 17 | before launch (COD returns) | Client + counsel |
| 67 | **Who approves refunds, above what amount**, and who holds `returns.view`, `returns.manage` (drafted: `super_admin`, `ops_admin`, `support_agent`), `claims.decide`, `disputes.decide`. | plan row 15 | before launch | Client |
| 68 | **GST credit note on a return, TCS and TDS reversal.** Placeholder zero-tax credit note in R2; one TCS reversal per order item blocks partial returns. | plan row 24, `0013_tax.sql` | before real money | CA |
| 69 | **Retention of return photos and refund UPI ids; erasure of a user with an open return.** R1 refuses erasure while a return is open (`open_return`) and, on erasure, blanks the note and customer reasons and replaces photo paths (files stay until a sweep rule exists, R2). | plan row 23 | before launch (privacy notice) | Client + counsel |
| 70 | **Commission rounding and base (0130, C-134, CLIENT-DECISIONS A 41).** Settlement computes commission as floor(line total x bps / 10000) per item; PRD 6.2.7 and D4 say half-up. Slice 1 keeps floor so no number moves. **Built, switched off (0143, C-143):** every settlement site now reads the mode stored on the order item, a trigger stamps new items from the approved config row `commission.rounding` (`"half_up"`), and no row is seeded, so nothing changes until the owner and the CA approve the row. It affects only orders placed after the row is in force; orders already placed keep floor for delivery, earnings and returns. **Base DECIDED 2026-12-31: excludes GST** (CLIENT-DECISIONS-RECOMMENDED 1d; delivery fee was already excluded, see A 30) — no code change, since every commission call site already uses `line_total_paise`, the taxable (pre-GST) value, and GST itself stays a 0 placeholder; the decision binds how real GST must be wired in later. Rounding mode is still open. `[VERIFY - CA]` on whether GST is ever charged ON the commission fee itself (a separate question). | PRD 6.2.7 | before real money | Owner, CA |
| 71 | **Commission rate rules built on our suggestions (0130, C-134, CLIENT-DECISIONS A 42).** (a) A category rate applies to its sub-categories, nearest first. (b) Variants share the product and category rate; a price band is judged on the price of the variant being ordered. (c) Increases on live listings need the config row `commission.notice_days` (no row: they cannot be scheduled); the number of days is the client's. (d) `fees.approve` for `super_admin` and `finance_checker`. (e) The first-three-months-free promotional rate is not offered. (f) Slice 2 (0131, C-135): min and max per category are checked on every change but no number is invented, so no guardrail exists until the client gives the values and a maker and a checker create the config rows `commission.min_bps` and `commission.max_bps` (scope `category:{id}` or `global`). (g) A shop OWNER may ask for a LOWER rate on one live product, with a reason; a higher rate cannot be requested. One staff member with `fees.approve` decides; a rejection needs a reason. (h) Bulk changes (category with sub-categories, seller or brand) give each product its own product rate and so override the category rate for those products; at most 500 products per run (`commission.bulk_max_rows`, a developer default, no row = 500). (i) Sellers are told in the app when a rate changes (wording en and hi is a draft). | PRD 6.2 | before launch | Owner |
| 72 | **Search by pincode: wording and default (built 0141, C-141).** Two states have soft words that are drafts: a seller with NO zone row (the rule serves every pincode) shows "Seller has not set delivery areas", and a PICKUP-only seller shows "Pickup only, no delivery to {pincode}" and is not deliverable. Does the client want different words, and should the "deliverable only" filter be on by default once a pincode is set (today it is off and the cards say it in words)? The client's served-pincode list (PHASES §15 #38) would let "area not set" become "not served" | DBSCHEMA C-141 | before launch | Client |
| 73 | **Search ranking weights and the "How we rank" text (built 0142, C-142).** The four signals (stock, published rating, recency, delivery to your pincode) exist; NO weight is approved, so ranking is relevance only. The client must choose the four weights (0 to 100 percent each) and may change K (reviews for a full rating boost, 5) and D (days a new listing keeps its boost, 90), each as an approved `platform.config_value` row with two different people. The page text, including "Korza does not sell positions in search results; paid positions will be labelled Sponsored" and its Hindi, is a draft that the client and counsel must approve; `compliance.ranking_version` (#52) is still not built. DECIDED 2026-12-17: the weights stay unset until the client gives the four numbers in writing and counsel approves the page; a developer does not pick them (CLIENT-DECISIONS A 87; steps in `docs/runbooks/search-ranking-weights.md`). **Client gave the numbers 2026-12-31: "relevance 40%, stock 20%, rating 20%, delivery 15%, recency 5%".** There is no "relevance" weight in the built formula (0142) — relevance is always the base score, never a percent dial; the four real weights add up to that many percent of the base score as an EXTRA boost on top (so the client's own four real numbers — stock 20, rating 20, recency 5, delivery 15 — are used exactly as given; their sum, 60, is the maximum extra boost, leaving relevance always dominant, matching the spirit of the stated "40% relevance"). A DEV-ONLY seed exists for testing (`supabase/seed/dev_search_rank_weights.sql`) but **ranking is still OFF in production**: it needs counsel's sign-off on the "How we rank" page text and two different real staff to create and approve the rows on the admin Config screen (unchanged from the 2026-12-17 decision). | DBSCHEMA C-142 | before the ranking is changed from relevance-only | Client + counsel |
| 74 | **Vector / semantic search (decision written, not built).** Recommendation: not in phase 2. Needs an embedding vendor (cost, a query leaving our database), the Hinglish eval set (P0-15) and real query logs showing a gap that spelling help and synonyms cannot fix. See 05 §7 | 05 §7 | when real zero-result data exists | Owner |
| 75 | **Spelling help (built 0140, C-140): Hindi review of the new sentences and a native check of the synonym list (the second batch of 122 rows is in `docs/hindi-review/search-synonyms-hindi.csv`, 0154 / C-154)** (the correction uses the suggestion terms, so a bad synonym or term shows up in "Did you mean"). Drafts in `docs/hindi-review/hindi-strings-storefront-search.csv` | DBSCHEMA C-140 | before launch | Client |
| 76 | **COD returns: who pays the customer (written plan, not built, `docs/RETURNS-COD-PLAN.md`).** We pay the customer and recover from the seller, or the seller pays directly and we only track it. Everything in the plan assumes the first. | `[TBD, client]` | Owner / client | Before R4 is built |
| 77 | **COD returns: where the money goes and the customer's choices.** UPI id, bank account or both; cash from the pickup person; store credit instead (A 39). The value is stored encrypted, shown masked, dev key only until KMS. | `[TBD, client]` | Owner / client | Before R4 |
| 78 | **COD returns: who bears the cost and the recovery order.** Same rule as prepaid (#65) or another; the order of recovery from the seller (payable, COD remittance, deposit), a due date, and what happens when it stays unpaid. | `[TBD, client]` | Owner / client | Before R4 |
| 79 | **COD returns: times.** How long the customer has to give a destination, finance's time to pay after the check, what happens if no destination is ever given. Config rows `returns.cod_destination_days` and `returns.cod_refund_sla_hours`, no default. | `[TBD, client]` | Owner / client | Before R4 |
| 80 | **COD returns: abuse limits and the second approver amount.** Counts per customer, the amount above which two approvers are needed, the same-destination flag, who reviews a flag. All config keys with no seeded row. | `[TBD, client]` | Owner / client | Before R4 |
| 81 | **COD returns: retention of the refund destination and the proof of transfer, and the accounting of the commission reversal and credit note.** | `[TBD, client]` / `[VERIFY - CA]` | Owner / CA | Before real money |
| 82 | **Pincode in the header and the readable pincode cookie (built 2026-12-16, no migration).** The header shows "Deliver to {pincode}" or "Add pincode"; to show it on a static page without a request, the chosen pincode is also kept in a plain (JavaScript-readable) cookie `korza_pin`, six digits, area level, no account data, 180 days, set and cleared with the httpOnly cookie `korza_pincode` (which stays the one the server trusts). **Counsel / client:** does the cookie notice or privacy page need to list it, and is a readable copy acceptable (the alternative is one server request per page view for visitors who chose a pincode). Header wording en and hi is a draft (Hindi review #75). | `features/search/header-pincode.tsx`, `pincode.ts` | before launch | open |
| 83a | **Brand filter and rating sort (built 2026-12-16, `0156`, C-156).** Dormant brand filter (no brand data, no seller screen for `brand_id`: owner decision on whether sellers pick a brand and who approves new brands). Optional `search.sort.rating_min_reviews` `[TBD, client]`. New Hindi strings (`filters.brand*`, `sortOptions.rating`) join the draft in #75. | Open |
| 83 | **Notifications: DLT template ids and the approved wording of the 15 starter messages (en and hi).** All 30 texts are drafts used only by the sandbox; an approved SMS template cannot be saved without a DLT id, a WhatsApp one without a provider template id. | `[TBD, client]` / `[VERIFY, counsel]` | Before any real send | Owner / client / counsel |
| 84 | **Notifications: choose the provider and switch sending on.** Nothing is sent until the approved config rows `notify.send_enabled` (true) and `notify.provider.<channel>` exist, made by two different people; there is no real provider adapter yet (MSG91 and a WhatsApp provider wait on P0-5). | `[TBD, client]` | Before launch | Owner |
| 85 | **Notifications: quiet hours for promotional messages** (config `notify.quiet_hours`, 'HH:MM-HH:MM' IST; no row = none; never delays order or legal messages), and whether any promotional message is wanted at launch. | `[TBD, client]` / `[VERIFY, counsel]` | Before promotions | Owner / counsel |
| 86 | **Notifications: grievance messages.** Wording of `grievance_received`, `grievance_acknowledged`, `grievance_resolved`; a message for a rejected grievance (none sent today); how the complainant's copy reaches someone who gave only an email (no email path until a provider exists, `copy_sent_at` stays empty). | `[VERIFY, counsel]` | Before launch | Counsel |
| 87 | **Notifications: retention.** Jobs 30 days (`notify.job_retention_days`), log one year, recipient hash with a secret pepper; whether the hash is needed at all. Developer defaults, not business rules. | `[TBD, client]` / `[VERIFY, counsel]` | Before launch | Owner / counsel |
| 88 | **Notifications: who can see the desk, and the per-person limit.** Key `notifications.view` is a draft for `super_admin`, `ops_admin`, `compliance_officer` (CLIENT-DECISIONS A 49); per-recipient limit `notify.rate_per_recipient_hour` default 10 is a developer value. | `[TBD, client]` | Before launch | Owner |
| 89 | **Coupons: who pays and how commission and refunds treat a discount (slice 1 is built, the rest follows this).** Recommended: `line_total_paise` becomes what the customer pays for the line (after the discount); commission is on the net amount for a seller-funded discount and on the gross for a platform-funded one (PRD 6.2.7 base rule; the fee engine is read, not changed); a refund is the net paid per line and the coupon share goes back to its funder; the discount is shared over lines by **largest remainder** as `05` §24 says (an earlier note proposed half-up with the remainder on the last line; the spec wins). The GST treatment of the discount stays the 0 placeholder `[VERIFY - CA]`. One coupon per order; the delivery fee is not discounted; a customisation price is inside the discount base. CLIENT-DECISIONS A 54 to A 57. |
| 90 | **Coupons: approval.** `coupons.approval_threshold_paise` (the platform's share of a budget above which a second person must approve) has no value and **no row**; with no row every platform-funded coupon needs a second person. Keys `coupons.manage` (`super_admin`, `ops_admin`) and `coupons.approve` (`super_admin`, `finance_checker`) are drafts. CLIENT-DECISIONS A 58, A 59. |
| 91 | **Coupons: limits and the shop's own discounts.** No cap is seeded: the most a percent coupon takes off, the largest percent, the largest budget, the longest window, and the most a shop may give away are per-coupon fields or `[TBD, client]` config rows. Whether a shop's own discount is self-serve or needs staff approval, and a cap on the percent a shop may give. A split between Korza and a shop needs the shop's opt-in (first-sale programme and sale events, not built). CLIENT-DECISIONS A 60, A 61. |
| 92 | **Coupons: abuse, wording, first order.** Code-attempt limits per person and per address (config keys, developer defaults, no row); the customer-facing reasons a code did not apply in English and Hindi (drafts only, they never say whether a code exists); what "first order" means (recommended: the account has no earlier order that was not cancelled before dispatch). CLIENT-DECISIONS A 62, A 63. |
| 93 | **Razorpay: which path after Razorpay answers.** Route (P1), the two-step flow where Korza holds the money (P2, needs a counsel opinion), or launch COD-first and add prepaid later (P3). Route needs turnover above ₹40 lakh or an accepted first-year self-declaration plus Payer-Payee Transparency; a pre-revenue marketplace probably does not qualify at launch (`RAZORPAY-PLAN.md` A). Slices S1 to S3 are useful on every path and need no answer. Recommendation: send Q1 to Q8 now, build S1 to S3, decide when the written answer exists. | `RAZORPAY-PLAN.md` A, J; C-166 | before S4 | Client |
| 94 | **Razorpay fees: who bears them.** Gateway fee, transfer fee per linked account and GST on both: platform expense or passed to the seller; whether a refund returns the fee is unknown (Q20). Recommendation: platform bears the gateway fee at launch. | B4 | before S6 | Client |
| 95 | **Chargebacks: who bears a lost dispute** (platform, seller, or by fault). Recommendation: seller if proof of delivery is missing or the seller was at fault, written in the seller agreement. | B3, S7 | before S7 | Client |
| 96 | **Refund speed and wording.** Normal (5 to 7 working days) or instant (fee, unknown amount); customer text separating "refund sent" from "in your account"; who pays an instant fee. Recommendation: normal speed with honest wording. | G2 | before S3 | Client |
| 97 | **Release rule.** Delivered plus return window days (`returns.window_days`, #61 still open) and the day-40 fallback; the day-40 rule is Korza's until Razorpay states a maximum hold (Q9, Q10). | C | before S5 | Client |
| 98 | **Payment methods.** UPI, cards, netbanking, wallets, EMI, saved cards; international cards off. Recommendation: UPI, cards, netbanking at launch. | E | before S2 | Client |
| 99 | **Prepaid for sellers with no active linked account.** Recommendation: COD only for that shop; a mixed cart says which shop blocks prepaid. | F4 | before S4 | Client |
| 100 | **Counsel `[VERIFY, counsel]`:** may a marketplace that is not a payment aggregator receive a settlement and pay sellers after delivery (P2)? Do COD and security deposits staying outside Razorpay raise any issue? | A3 | before any P2 work | Client / counsel |
| 101 | **CA `[VERIFY, CA]`:** who deducts GST TCS and income-tax TDS when Razorpay moves the money, the current notified rates, when TDS falls due (credit or payment), GST on commission and on Razorpay's fee, ITC. List in `RAZORPAY-PLAN.md` H. All placeholders stay 0 until answered. | H | before S5 | Client / CA |
| 102 | **KMS and decrypt service** for PAN and bank numbers (needed to create linked accounts); no real PAN or bank number is entered before it exists. | F2 | before S4 | Tech lead / Client |
| 103 | **Float and alert thresholds** for the Razorpay balance, hold age and webhook silence (developer defaults first). | I | before S8 | Tech lead |
| 104 | **Release eligibility and payout mode (S5a, migration 0175, C-170).** (a) Does a return the seller rejected (`pickup_rejected`) hold the seller's money until staff or the customer closes it (built as NOT blocking, so money is not held for ever)? (b) Who may switch a seller between manual and Route payout (built: `payments.payout_mode.manage`, `super_admin` only, one person plus a reason, no second approver)? (c) Open grievances on the order block release (built; confirm the scope, any open grievance on the order blocks). The release flag `payments.release.enabled` and the window row `returns.window_days.default` (#61) must both be approved before anything is ever marked eligible. | C1, B6 item 9, G1 | before S5 | Client / Tech lead |
| 105 | **Coupons: money rules after a discount.** Recommended and built: commission on the net price for a seller-funded discount and on the gross for a platform-funded one; a platform-funded part is a platform expense (`promo_expense`) reversed pro rata on a return; a delivered return does not give the coupon use back. Needs the client and the CA to confirm. CLIENT-DECISIONS A 71. |
| 106 | **Coupons: GST on a discount `[VERIFY - CA]`.** A discount given before supply normally lowers the taxable value; a platform-funded one may not. Tax stays the 0 placeholder, so invoices show the net amount. CLIENT-DECISIONS A 72. |
| 107 | **Coupons: customer rules.** One coupon per order; an explicit code beats an automatic one; a customer cannot decline an automatic coupon; a code that does not apply at the last step stops the order instead of being dropped; a guest keeps a code unchecked until sign-in. Drafts, recommended. CLIENT-DECISIONS A 73. |
| 108 | **Hyperlocal: customer fee model.** Recommended: partner fare plus a platform buffer (config `hyperlocal.fee_buffer_paise` or `_bps`, no seeded value), shown per shop at checkout and frozen on the shipment. `[TBD, client]` the buffer and whether bands are used. **Built in H3 (0173):** the mechanism exists (`hyperlocal.fee_buffer_paise`, `_bps`, `fee_cap_paise`); HYPERLOCAL is offered only after an approved row `hyperlocal.fee_model` = "fare_plus_buffer" exists, so the client's answer is the switch. | PRD 5.9 | before go-live | client |
| 109 | **Hyperlocal: who pays a cancellation after a rider is assigned.** Amazon and Flipkart put shipping cost on the seller; our PRD says the customer pays delivery. Recommended: free cancel before assignment; after assignment the platform absorbs the partner's fee until the first real rate card is known, then decide. `[TBD, client]` | PRD 5.9 | before H4 | client |
| 110 | **Hyperlocal: COD.** Recommended: offered only if the partner's written answer says it collects cash; until then HYPERLOCAL is prepaid only. `[TBD, client; U vendor]` | PRD 5.3 | before H3 | client |
| 111 | **Hyperlocal: tax and books.** GST on the delivery fee and on the buffer, TDS and TCS on the partner invoice. `[VERIFY, CA]`; postings are built with 0 placeholders. | PRD 6 | before H4 | CA |
| 112 | **Hyperlocal: raw event retention and rider data.** Recommended 90 days for raw payloads, no rider phone stored. `[TBD, client]` (config `hyperlocal.raw_event_retention_days`); gig-worker rules `[VERIFY, lawyer]` (row 27). | PRD 8 | before launch | client, lawyer |
| 113 | **Seller brands: who may add one.** (The bulk upload sheet now has an optional `brand` column, matched by name, never created.) Built (0177, C-173): any approved seller adds up to 10 own brands (developer default, config `catalog.brand_max_per_seller`), unverified, usable only by that seller; platform and verified brands are usable by all. Open: (a) DECIDED 2026-12-17: a new brand does NOT wait for staff approval, it shows on that shop's own products and in the filter at once (CLIENT-DECISIONS A 85), (b) brand authorisation for gated brands (PRD 4.3) (the staff screen to set `verified` is built, 0185, C-185; DECIDED 2026-12-17: one person plus a reason, no second approver, CLIENT-DECISIONS A 86), (c) the per-seller limit, (d) rename and delete rules, (e) the Hindi wording (draft, joins #75). | Open |
| 114 | **Seller coupons: who approves.** Recommended: every shop coupon waits for one Korza approver until the first month of coupons is seen to be clean, then turn on the approved row `coupons.seller_self_serve`. Built that way; no row, so approval is on. `[TBD, client]` | PRD Promotions | before the first shop coupon | client |
| 115 | **Seller coupons: limits.** Recommended starting limits for the approved rows `coupons.seller_max_percent_bps` (for example 3000 = 30%), `coupons.seller_max_budget_paise` (a per-coupon cap) and `coupons.seller_max_days` (for example 90). None is seeded, so there is no limit until the client approves values. `[TBD, client]` | PRD Promotions | before the first shop coupon | client |
| 116 | **Seller coupons: who may make one.** Built: the shop OWNER only (it spends the shop's money); a manager cannot. Recommended to keep it so at launch. `[TBD, client]` | PRD Promotions | before launch | client |
| 117 | **Seller coupons: staff powers and automatic coupons.** Built: staff may pause or end a shop coupon with a written reason, the shop sees the reason, and a staff pause cannot be undone by the shop until staff lift it; staff cannot edit it. A shop may have up to 5 automatic coupons (a technical default, row `coupons.seller_max_auto`) and 50 open coupons (row `coupons.seller_max_open`). Recommended: confirm, and decide whether a shop coupon may ever be automatic at all. `[TBD, client]` | PRD Promotions | before launch | client |
| 118 | **Search synonyms: who edits and how the Hindi review is done (built 0181, C-181).** Built: an admin desk (`super_admin`, `ops_admin`, one person, audit row, no second approver) where a native reader works through the list with the "checked" filter and tick. Open: (a) who holds the key (CLIENT-DECISIONS A 81), (b) whether a second approver is wanted for a synonym, (c) CSV round trip of `docs/hindi-review/search-synonyms-hindi.csv` instead of typing, (d) the Hindi wording of the screen (draft, joins #75). | Open | **CSV round trip (no migration, admin only):** the desk can download the words as a sheet (`term,equivalents,language,checked,verdict,suggestion`) and read a reviewed sheet back: verdict `ok` marks checked, `change` takes the suggestion, `remove` deletes, `add` creates, empty leaves the row; the whole plan is shown first and nothing is saved until the staff member applies it (removal needs a tick); each row goes through the existing one-row RPCs, so each has its own audit row and version check (sheet limits 1 MB, 2000 rows are developer values). Not built: a one-call batch RPC, a restore button.
| 119 | **Coupon try limits: the numbers (built 0164, C-164).** Technical defaults chosen by the developer, no row seeded: 20 tries a minute and 30 refused tries an hour per signed-in person, 20 saves a minute per guest cart, tries forgotten after 24 hours. They stop scripts, not people. Recommended: keep. Open: whether the client wants other numbers (approved rows `coupons.apply_per_minute`, `apply_failures_per_hour`, `guest_set_per_minute`, `attempt_retention_hours`). | Client / owner |
| 120 | **Coupon abuse thresholds.** The "fast redemption" flag turns on only when the approved row `coupons.signal_burst_per_hour` exists; none is seeded because the number is a business choice. Recommended: set it after the first real campaign shows a normal hour; until then the counts show without a flag. | Client |
| 121 | **Per-IP limit.** The spec asked for a limit per person and per IP. Per IP is not built: the database sees the storefront server's address, not the customer's. Recommended: a rate-limit rule at the CDN or firewall for the cart and checkout routes, set when the production host is chosen. | Owner (infrastructure) |
| 122 | **What happens on abuse.** No coupon is paused automatically. Recommended: staff read the signals panel and pause by hand; an alert and an auto-pause would need a rule the client approves (how many redemptions, which coupons, who is told). | Client |
| 123 | **Real gold, silver and diamond jewellery: not offered.** Owner decision 2026-12-26: Korza lists artificial jewellery only (category "Artificial jewellery", no gold or silver in the material list, no hallmark field). What real jewellery would need (rate-based pricing, BIS hallmark and a HUID per piece, jeweller registration, insured delivery, return rules, GST `[VERIFY - CA]`) is written in `docs/REAL-JEWELLERY-PLAN.md`; nothing is built. | owner request 2026-12-26 | when the client wants real jewellery | Deferred |

---

## 16. Plan mutation protocol

Plans change. Changes are recorded, not silent.

1. **Triggers:** a "needed by" date in §7 slips more than 2 weeks; a gate fails; a decision in §15 changes scope; a milestone exits late by more than 1 week; a new law or vendor change.
2. **Allowed mutations:** split a milestone; insert a step; skip a step with a recorded reason; reorder steps that have no dependency; abandon a step. Each mutation states: what changes, why, effect on W26 and on the critical path, effect on `PRD`/`05`.
3. **Never mutate without sign-off:** anything in Design Rules D1–D18; money, permissions, schema contracts; compliance items in PRD §10.1; the order of the walking skeleton before slices.
4. **Scope-cut order (when time is short):** see §5.11; cut features, never correctness or compliance.
5. **Who approves:** tech lead for sequencing and technical splits; founder/client for scope or date changes; CA/lawyer for compliance changes.
6. **Record:** append a line to a change log at the bottom of this file: relative week, change, reason, approver. If a rule, flow, table or event changed, update `05-system-design.md` (and the PRD if scope changed) in the same change (CLAUDE.md rule 4).
7. **Re-planning checkpoints (mandatory):** end of Phase 0; M1 exit (W8); M3 exit (W18, re-baseline decision); go/no-go (W24); end of hypercare; each phase entry gate.
8. **Resume protocol for a cold start:** read this file's phase section, its entry criteria and the change log, then the latest exit-gate status; every work package states its own context so it can be executed without reading earlier ones.

### Change log
| Week | Change | Reason | Approver |
|---|---|---|---|
| — | Initial plan | — | — |
