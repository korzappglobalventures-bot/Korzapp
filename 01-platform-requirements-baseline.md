# Korza Ecommerce: Consolidated Requirements Baseline (v1, 2026-12-05)

Single source of truth distilled from the four earlier docs (Role Research, Module Spec, Competitive Strategy Parts 1 and 2), with every fix from the review applied. Items tagged **[FIX]** correct or change the earlier docs. Items tagged **[VERIFY]** need a lawyer or CA before scope freeze. Tech and vendor choices live in `02-tech-research.md`.

---

## 1. Product definition

Multi-vendor marketplace, India, single-city launch, four roles on one shared core.

| App | Role | Form |
| --- | --- | --- |
| Storefront | Customer | Web (SSR) + Android/iOS |
| Seller panel | Merchant | Mobile-first web, WhatsApp channel |
| Rider app | Delivery partner | Android-first, offline-capable |
| Admin panel | Super admin + sub-admins | Web |

**Wedge (trust-first):** (1) refund sent within 24 h of verified return pickup; (2) auto-compensation on non-delivery; (3) one honest seller fee card + live profit calculator; (4) Hindi/Hinglish AI-assisted shopping and selling; (5) local-first delivery with own riders.

**[FIX] Wedge caveats:** Amazon/Flipkart already refund at pickup in many cases, and Meesho charges 0% commission. Validate the differentiator with real sellers and buyers before building around it. Payout is "N days after eligibility", never worded as "2-3 days" alone (eligibility = delivered + return window closed + no open claim, so real wait is 10-13 days). Consider pay-at-delivery with a return reserve.

## 2. Non-negotiable engineering rules

1. Modular monolith, one deployable, per-module schema, no cross-module table access.
2. Money = double-entry append-only ledger, integer paise, reversals only.
3. Idempotency keys on every payment, refund, payout, webhook.
4. Inventory reserve via atomic conditional update; reservations expire; DB check keeps stock >= 0.
5. Transactional outbox for events; sagas with compensations for order/cancel/return.
6. State machines for order, shipment, return, seller, rider.
7. Price/tax/HSN/seller snapshot on every order item.
8. Gapless invoice numbering per GSTIN per FY (max 16 chars, alphanumeric with / and -).
9. Webhooks are payment source of truth; client success screens informational.
10. All rules (fees, windows, COD caps, TCS/TDS rates, thresholds) in effective-dated config, never in code.
11. Maker-checker for money-changing and high-risk admin actions; admins never edit history, only post reasoned adjustments.
12. Daily reconciliation: gateway vs payments, ledger vs payouts, COD collected vs deposited, stock vs movements.

## 3. Module inventory (merged)

### Customer (C1-C12 + additions)
Auth/account, address book (pincode + map pin + optional DIGIPIN + address-quality score), home/discovery, search (typo, Hindi, Hinglish, transliteration, country-of-origin filter), product page (prior price, seller ID, delivery promise by pincode, COD flag, legal disclosures), cart/wishlist, checkout (full price break-up on first screen, no pre-ticked add-ons), orders/tracking/delivery code, returns/exchange/refunds, reviews (verified buyers only), wallet/rewards (refund/cashback credits only, **[FIX] no top-up; get RBI-PPI opinion before gift cards/store credit [VERIFY]**), help/grievance, consent centre.
Additions: Q&A, back-in-stock/price alerts, bundles, referral, delivery preferences, comparison, size guide, exchange flow, WhatsApp commerce, lite mode/PWA, local store discovery, gifts, pickup points, warranty. **[FIX] New:** masked buyer-seller chat after order, notification preference centre.

### Merchant (M1-M13 + additions)
KYC, store profile, staff roles, catalog (single/bulk/photo-to-listing), inventory, pricing/offers, order mgmt, returns/claims, payments/settlements, health/performance, analytics, ads (later), notifications. Additions: live profit calculator (same fee engine as settlement), appeals centre, Seller Academy, catalog intelligence, weight/dimension audit, compliance vault (licences, EPR, expiry), WhatsApp ops, holiday mode, sandbox. **[FIX] New:** GTIN/barcode management, multi-warehouse return addresses, self-ship support, ledger-line dispute button.

### Delivery (D1-D11 + hub console)
Registry/onboarding, shifts, task list, pickup/scan, delivery proof, NDR, COD collection, cash deposit, return pickup, earnings, safety/SOS. Hub console: inbound/outbound scan, sort, dispatch, live map, COD close, RTO batching. Additions: route optimisation, learned drop points, pre-delivery WhatsApp "Are you home?", instant payout, gig-worker registry. **[FIX] New:** device attestation + mock-GPS detection, OTP revealed only after geo-fenced "arrived".

### Admin (A1-A16 + additions)
Dashboard, roles/2FA, customer/seller mgmt, fleet, catalog governance, order control, returns/disputes, fee engine, finance/settlement, promotions, logistics config, CMS, support desk, trust & safety, reports. Additions: prior-price service, ranking transparency + Sponsored labels, NCH integration + grievance workbench, dark-pattern audit kit, seller identity/disclosure service, policy versioning + acceptance log, privacy/consent centre, gig-worker compliance board, IP/counterfeit desk, EPR tracker, finance workbench, tax/e-way assistant, incident mgmt + status page, data platform, AI platform, omnichannel support, sale-day control room. **[FIX] New:** effective-dated HSN/GST rate master, translation-management system, pincode + holiday master, accounting export (Tally/Zoho), legal/law-enforcement request desk, cost/budget dashboard (messaging, AI, maps, KYC, promise payouts). **Product safety/recall moves P2 -> P1** (CPA 2019 liability).

### Shared services (S1-S16) + [FIX] new services
Original 16 (identity, KYC, catalog, inventory, pricing/promotions, cart, OMS, payments, ledger/settlement, tax/invoicing, logistics, returns, notifications, search, reviews, support) plus: **Rules/Config + Feature flags**, **Trust Guarantee Engine**, **Delivery Promise Engine**, **Compliance service** (prior price, policy versions, consent, grievance, gig registry), **Fraud/Risk**, **Fee engine** (owner for A9; used by calculator and settlement).

## 4. Corrected state machines

**Shipment:** `pending_payment -> confirmed -> seller_accepted -> ready_to_ship -> picked_up -> in_transit -> out_for_delivery -> delivered`.
Branches: `payment_failed`, `cancelled` (before pickup), `delivery_failed -> out_for_delivery | rto_initiated`, `rto_initiated -> rto_in_transit -> rto_received (hub scan-in; prepaid refund fires) -> rto_delivered (seller confirms)`.
**[FIX] Added:** `lost_in_transit`, `damaged_in_transit`, `delivered_disputed`.
**Return:** `return_requested -> pickup_scheduled -> return_picked_up (verified; 24h refund clock starts) -> hub_qc -> refunded`; **[FIX] added** `pickup_rejected`, `qc_failed_claim`, `return_cancelled`.
Mixed orders: one status per seller shipment.

## 5. Key workflows (rules only; full detail in the Part 2 doc)

- **Login:** mobile OTP, 5-min life, 3 tries, 30 s resend, 5/h per number + device/IP limits. **[FIX]** add SMS-pumping defence (country allowlist, captcha, per-ASN limits); recycled-number check before wallet use.
- **Checkout:** cart revalidated on open; reservation 15 min; webhook confirms. **[FIX]** late-capture handling: if payment succeeds after reservation expiry, re-reserve if stock exists else auto-refund. **[FIX]** unmatched debit: query gateway status first; refund only if truly not captured (banks auto-reverse; blind refund double-refunds).
- **COD gate (ordered):** pincode enabled -> value cap (partial COD) -> risk score (prepaid only) -> trusted (no confirm) -> others (WhatsApp/OTP confirm). **[FIX]** cap open unconfirmed COD orders per customer to stop stock hoarding.
- **Delivery:** delivery code (not "OTP", to avoid bank-OTP-scam confusion), revealed to rider only after geo-fenced arrival; open-box option for high value with explicit claim-limit warning.
- **NDR:** reason codes, 2-4 h customer response target, 3 attempts then RTO. Address quality drives most RTO.
- **Returns:** refund *sent* within 24 h of verified pickup; instant refund for trusted users; refunds to source; **[FIX]** COD refunds need verified UPI/bank (penny-drop) captured at return request.
- **Disputes:** customer pays first, then cost allocation; seller 48 h reply; one appeal.
- **Settlement:** eligible orders -> engine nets with config at order date -> preview exceptions -> maker/checker -> payout -> webhook -> statements.
- **Seller worked example (illustrative rates):** Customer pays 1,050 = item 1,000 + 5% GST. Commission 8% = 80, closing 20, shipping 60, GST 18% on fees = 28.80, GST-TCS 5.00, income-tax TDS 1.00, net payout 855.20. **[FIX]** add payment-gateway fee expense, wallet/coin liability and seller-recovery receivable accounts to the ledger. **[VERIFY]** revenue recognition and TDS base.
- **Delivery promise:** **[FIX]** show a confidence % only after enough per-lane history; before that show the date only (an unsupported confidence claim is a misleading claim).

## 6. Legal, tax and compliance register [VERIFY all with lawyer + CA]

| Area | Rule / status | Build impact |
| --- | --- | --- |
| E-Commerce (Amendment) Rules 2026 | Notified 9 Sep 2026, in force 1 Jan 2027: prior price (lowest in prior 30 days), ranking disclosure + paid labels, annual dark-pattern self-audit + certificate, seller ID/email on listing, seller name on invoice at same prominence, NCH integration (**not confirmed in search; check gazette**), copy of complaint to complainant, bundled-fee limits | Prior-price service, rank page, Sponsored tags, audit kit, grievance workbench |
| Grievance | Acknowledge 48 h, resolve 1 month | Support timers |
| GST TCS (s.52) | 0.5% (since 10 Jul 2024; some sources still say 1%, confirm notification); GSTR-8 by 10th; operator must register | Config rate; monthly job |
| Income-tax TDS on sellers | 0.1%; Income-tax Act 2025 s.393(1) from 1 Apr 2026 (**unverified**); Form 26Q; PAN/Aadhaar mandatory | Config rate; quarterly job |
| **[FIX] Seller GST registration** | Earlier doc says "sellers must be GST-registered"; intra-state goods sellers below threshold may be exempt from compulsory e-commerce registration. Decides whether small sellers can join | CA decision, gating logic |
| E-invoice | >= 5 cr turnover for B2B; >= 10 cr report within 30 days; B2C QR rules differ | IRN via GSP |
| E-way bill | Consignment threshold (commonly 50,000; state rules vary) | Tax assistant |
| RBI Payment Aggregator (15 Sep 2025) | Non-bank PA: 15 cr net worth at application, 25 cr by yr 3; escrow with scheduled bank; T+1 merchant settlement; COD outside escrow | **Buy** authorised PA with split settlement; do not become one. Validate that "hold payout until return window closes" fits the PA contract |
| **[FIX] Prepaid instruments** | Multi-seller wallet/gift cards may need RBI PPI authorisation | Wallet = refund/cashback credits only; counsel opinion |
| **[FIX] FDI marketplace rules** | If foreign investment: marketplace cannot own inventory; limits on single-vendor share | Affects own-brand, re-commerce, fulfilment plans |
| DPDP Act + Rules 2025 | Notified 13 Nov 2025; main duties from 13 May 2027; **[FIX] breach: intimation without delay, detailed report within 72 h**; SPDI Rules 2011 continue until then | Consent ledger, erasure/export, retention, breach runbook |
| Legal Metrology | Disclosures; country-of-origin filter (Feb 2026 amendment vs 1 Jul 2027; dates conflict) | Build at launch |
| TRAI DLT | Entity, headers, templates for all SMS incl. OTP | Register 2+ weeks pre-launch |
| WhatsApp Business | Template approval, opt-in | Provider onboarding |
| Gig workers | Code on Social Security (21 Nov 2025); rate and start date not notified as of Oct 2026; Rajasthan 2023 Act; **[FIX] other states have passed/proposed laws** | Registry, accrual, state-by-state check |
| EPR | CPCB common portal; sellers told to register (Aug 2026) | Capture EPR numbers |
| FSSAI / BIS / category licences | Per category | KYC doc rules |
| Dark-pattern guidelines 2023 | 13 patterns | Audit before launch and yearly |
| IT Act / intermediary rules | Takedown, grievance | Legal desk |
| CPA 2019 product liability | Platform exposure | Recall module |

**[FIX] Timeline reality:** a 28-week build from Dec 2026 ends ~July 2027, after 1 Jan 2027 and after DPDP (13 May 2027). Every compliance item is mandatory on launch day.

## 7. Scope reality check [FIX]

Part 2 added ~25 P0 items but the team stayed 8-9 people / 28 weeks. Either (a) cut P0 to a minimal compliant core and push AI, route optimisation, hyperlocal, gig-registry automation to Wave 1, or (b) extend the plan. Recommended P0 core: auth, catalog, search (basic), cart/checkout, payments via PA, COD gate (rules), OMS, seller panel (KYC, listing, orders, payouts, calculator), rider app (scan, delivery code, NDR, COD ledger, returns), admin (A1-A14), ledger, settlement, prior-price, policy versioning, consent, grievance, notifications (SMS+WhatsApp), incident basics. Launch next-day in city; same-day only in a pilot zone.

## 8. Unit economics (first deliverable before build) [FIX]

Per-order model must include: commission + closing + shipping revenue vs rider/3PL cost, gateway MDR (cards ~2%, UPI mostly zero), SMS/WhatsApp cost, support cost, COD handling and RTO loss, promise payouts, refunds on abuse, KYC/maps/AI cost, hosting. Illustrative gross take on a 1,000 item is 160; confirm it covers costs.

## 9. Decisions still open (client)

Launch city and same-day radius; rider model (employee/gig/agency); launch categories and licences; seller eligibility (GST-registered or not); fee model **and who pays shipping (customer vs seller)**; COD policy; trust promise wording, caps, budget; return windows and reverse-shipping cost; payout cycle and reserve model; payment partner and EMI/pay-later; languages; stock model (pickup vs hubs/WMS); support model; named owners (grievance, privacy, finance compliance, on-call); year-one volume; running-cost budget; investor/FDI status.

## 10. Security baseline

OTP rate limits + device binding; short-lived tokens with refresh rotation; admin 2FA + IP rules; ownership checks on every API; no card data (PA hosted checkout/tokenisation); KYC docs and bank details encrypted at rest; call masking; OWASP Top 10, dependency scan, secrets vault, WAF/bot protection on login/checkout/coupons; audit log on every privileged write; quarterly restore test; pen-test before launch and yearly.

## 11. Reliability targets (starting)

Product/search p95 < 300 ms server; checkout p95 < 800 ms excl. gateway; 99.9% monthly availability; RPO <= 5 min; RTO <= 1 h; load test at 10x peak with spike (not smooth) profile.
