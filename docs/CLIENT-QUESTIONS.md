# Korza — questions and decisions for the client

**Purpose.** Every item below is something only you (the client/founder) can decide, approve, or set in motion — not an engineering choice. Each item names where it comes from in the project docs, so it can be checked again later. Where the engineering build already picked a safe placeholder number just to keep moving, that default is shown — you can simply confirm it, or give us a different number.

**How to use this.** Skim each table. For anything you can answer now, just write the answer next to the item (or tell us, and we'll fill it in). Anything you can't answer yet, leave blank — we'll keep using the interim default (clearly marked below) until you do.

_Compiled 2026-12-12 from `docs/PHASES.md` §4, §7, §15; `docs/03-PRD.md` §10–11; `docs/DBSCHEMA.md` §29.1–29.4; `docs/RULES.md`; `docs/STOREFRONT-BACKLOG.md`; `CLAUDE.md`._

---

## Part 1 — Accounts and approvals you need to obtain

These are not decisions — they're actions with lead times. Several block engineering work downstream, so the earlier they're started, the less they slow the build. ("Start by" / lead times are from `docs/PHASES.md` §7; "W0" = the week the project starts.)

| # | What to obtain | Lead time | Start by | What it unblocks | Source |
|---|---|---|---|---|---|
| 1 | **Company incorporation, PAN, TAN, bank account** | 1–2 wk | W0 | Almost everything else on this list needs the company to exist first | PHASES §7 row 1 |
| 2 | **GST registration as e-commerce operator + TCS registration** | 1–3 wk | W1, after #1 | Required before any real transaction; operator GST cannot use the composition scheme | PHASES §7 row 2 |
| 3 | **Shops & Establishment, Udyam, Professional Tax, PF/ESI** (state-specific) | 1–4 wk | W2 | Standard business compliance | PHASES §7 row 3 |
| 4 | **Trademark filing** (not full registration — filing is enough to launch) | 8–18 months to register, but file now | W1 | Needs the brand/legal entity name decided first (Part 4 below) | PHASES §7 row 4 |
| 5 | **Payment aggregator onboarding** (Cashfree primary, Razorpay in parallel) — includes sending the 8 written questions below | 2–4+ weeks | W2 (questions sent W0) | Production approval gates end-to-end payment testing; this is on the critical path | PHASES §7 row 5; PRD §11 item 9 |
| 6 | **DLT registration** (entity, headers, SMS templates incl. OTP) | 1–2 wk + rejection rounds (expect at least one) | W2 | Real SMS/OTP in production — currently running on a sandbox provider only | PHASES §7 row 6; CLAUDE.md current-state line |
| 7 | **WhatsApp Business verification + templates** | 1–3 wk | W3 (needs GST + incorporation + website first) | Seller Accept/Reject notifications, order updates via WhatsApp | PHASES §7 row 7 |
| 8 | **Google Play / Apple developer org accounts** (D-U-N-S, privacy policy) | 2–4 wk incl. review | W2 | Any native customer app | PHASES §7 row 9 |
| 9 | **Vendor contracts and rate cards: Porter, Shadowfax (hyperlocal/courier delivery), KYC vendor, GSP, telephony, WhatsApp BSP, SMS provider** | 1–2 wk each | W0 | Real delivery dispatch (HYPERLOCAL/COURIER are entirely unbuilt pending these); real SMS | PHASES §7 row 18; CLAUDE.md ("need Porter/Shadowfax and Shiprocket/NimbusPost accounts") |
| 10 | **Deposit bank account** (to hold seller security deposits) | 1–2 wk, after #1 | W4 | Seller deposit collection testing | PHASES §7 row 19 |
| 11 | **Lawyer/CA engagement** for the legal decisions in Part 3 below | — | as early as possible | GST rounding, seller eligibility segments, DPDP dates, rider classification — all blocked on this | PHASES §4.3 (P0-8) |
| 12 | **Named owners: grievance officer, privacy lead, finance compliance, incident on-call** | before launch | W12–W22 | Legally required contact points; the real grievance officer's name/contact is still a placeholder in the product today | PHASES §15 item 11; PRD §11 item 11; DBSCHEMA C-66 |
| 13 | **NCH Convergence Programme application** (National Consumer Helpline) | unknown lead time — ask the Dept. of Consumer Affairs | W4 | Regulatory requirement before launch | PHASES §7 row 11 |
| 14 | **CERT-In**: named point of contact, 180-day log retention plan, 6-hour breach runbook | before launch | W4 | Security/compliance launch gate | PHASES §7 row 13 |
| 15 | **Pen test booking** (CERT-In empanelled firm) | book 4–6 weeks ahead | book by W14 | Must pass before launch; needs a fix window before the deadline | PHASES §7 row 14 |

### The 8 written questions for Cashfree / Razorpay (send both, in writing)
From `docs/02-tech-research.md` §12 — these must be answered in writing before a payment partner is finally chosen:

1. Does our marketplace model (delayed split, release after the return window, up to ~45 days) comply with RBI PA Directions and your product terms?
2. We are pre-revenue — how does the ₹40 lakh turnover test and the Payer-Payee Transparency declaration apply? Is self-declaration accepted?
3. Can T+1 settlement to us, with split/hold to sellers, run from delivery (not from payment capture)? What happens at the 45-day limit?
4. How do refunds work after a split — partial refunds, disputes, chargebacks, proportional vendor debits, refund SLAs?
5. How are COD orders handled in split accounting (they're outside escrow), and what reconciliation reports do you provide?
6. Exact fees: MDR by payment instrument, per-split fee, payout fees, penny-drop fee, EMI fees; any pending UPI MDR changes?
7. Do you support UPI AutoPay, card tokenisation, EMI/cardless EMI, risk tooling, webhook signatures and idempotency?
8. What onboarding documents, timeline, and seller-KYC requirements apply, and is there a batch-onboarding limit for sellers?

---

## Part 2 — Business values you need to decide

These are numbers, caps, and percentages — not technical choices. Grouped by theme. Where the build already uses a safe placeholder so work could continue, it's marked **(current default)** — you can just confirm it.

### Money

| # | Question | What breaks without an answer | Current default (if any) | Source |
|---|---|---|---|---|
| 1 | **Commission:** default rate per category, min/max range, notice period for rate increases, commission base (does it exclude GST?), 0% introductory period for new sellers? | Fee engine cannot finalise; sellers see only a flat placeholder | **1% flat on everything**, decided 2026-12-10, editable by super admin. Per-category rates, min/max, notice period, base, intro period: still open | PHASES §15 item 2; DBSCHEMA C-17 |
| 2 | **COD fee** (charged to customer for paying cash) | No COD fee charged today | none set (0) | PRD §11 item 2 |
| 3 | **Customer platform fee** (if any) | None charged today | none set (0) | PRD §11 item 2 |
| 4 | **Security deposit:** amount per seller/tier, COD limit cap tied to it, forfeit period | Deposits are recorded by hand with no amount rule; COD risk is unmanaged | no amount set — a finance maker currently types in a number per seller with no policy behind it | PHASES §15 item 4; DBSCHEMA C-75 |
| 5 | **Self-delivery fee cap** per distance band, and the free-delivery threshold | Sellers could set delivery fees without any ceiling, or a ceiling is simply absent | **No cap at all** — if you want a cap, we need the number; currently no `delivery.self_fee_cap_paise` row exists, so none is enforced | PHASES §15 item 5; DBSCHEMA C-60 |
| 6 | **COD policy:** caps by pincode and value, prepaid-incentive structure, partial COD, advance payment for made-to-order orders | No pincode/value-based COD limits exist | `cod.max_order_paise` exists as a config key but has no approved value | PRD §11 item 6 |
| 7 | **Wishlist cap** (max items a customer can save) | No cap enforced | **No cap** (confirmed-safe default) | DBSCHEMA C-69 |
| 8 | **Guest cart limits:** retention days, max new carts/minute, max lines per cart | Dev-safe limits already running; fine to just confirm | **7 days retention, 120 new carts/min, 50 lines/cart** | DBSCHEMA C-54; STOREFRONT-BACKLOG §(guest cart) |
| 9 | **Search query-log rate limit** (how fast one search gets logged again; global cap per minute) | Prevents search log from being spammed; currently safe for dev traffic | **10 seconds de-dupe, 600 logged searches/minute globally** | DBSCHEMA C-51 |
| 10 | **Trust-promise budget and funder** (see Trust/compliance below — listed again there) | — | — | PHASES §15 item 7 |

### Timing

| # | Question | What breaks without an answer | Current default (if any) | Source |
|---|---|---|---|---|
| 11 | **Return window** per category, and who pays reverse-delivery (customer or seller) | Returns/refunds feature (the whole `returns` schema) is not built at all because this isn't decided | **None** — the product page literally says "return window to be confirmed" | PRD §11 item 8; DBSCHEMA C-73, C-74 |
| 12 | **Review window** (how long after delivery a customer can leave a review) | Not enforced | Follows the return window once that's set | DBSCHEMA §29.3 assumption 6 |
| 13 | **Ticket SLA hours** (first-response and resolve targets for support tickets) | No SLA clock runs on tickets today; the breach-sweeper that would alert staff isn't built either | **None configured** — no timer starts until you approve the hours | DBSCHEMA C-76 |
| 14 | **Grievance acknowledge/resolve deadlines** | Already running on legal minimums | **48 hours acknowledge, 1 month resolve** (fixed at submission time) | DBSCHEMA C-66 |
| 15 | **Data-erasure cooling-off period** (days between a customer requesting account deletion and it actually happening) | Dev-safe default running | **7 days** | DBSCHEMA C-63; STOREFRONT-BACKLOG |
| 16 | **Made-to-order address-change states** — should a customer be allowed to change their delivery address while an order is "in production" or "ready", not just "confirmed"/"accepted"? | Currently narrower than it might need to be; a one-line fix once you decide | Address change allowed only while `confirmed`/`seller_accepted` | STOREFRONT-BACKLOG §(order tracking); DBSCHEMA C-62 |
| 17 | **Maximum made-to-order lead time** | — | **21 days, already decided** 2026-12-07 | PRD §11 (decided table) |

### Trust / compliance

| # | Question | What breaks without an answer | Current default (if any) | Source |
|---|---|---|---|---|
| 18 | **Trust-promise wording, refund caps, monthly budget, and who funds it** (the 24-hour refund promise when a seller verifies pickup) | The entire trust-engine feature (auto-compensation on delivery breach) is unbuilt pending this | None | PHASES §15 item 7; PRD §11 item 7 |
| 19 | **Grievance officer's real name and contact details** | A placeholder is shown publicly on the storefront footer today — this is a legal-display requirement, not just UX | Config rows exist but are empty; nothing is shown until you approve them | DBSCHEMA C-66; CLAUDE.md |
| 20 | **Support model:** in-house vs. outsourced, hours, languages | Staffing/tooling decision that affects whether a staff ticket-desk screen is even worth building yet | — | PRD §11 item 10 |

---

## Part 3 — Legal / CA questions specifically

These need your lawyer and/or CA, not just a number from you.

| # | Question | Why it matters | Source |
|---|---|---|---|
| 1 | **GST rounding sequence:** round at the line level, or round once on the rate-wise invoice total? Sources disagree on what the GST portal/e-invoice system expects. | Every invoice total in the product is currently a **zero-GST placeholder** until this is decided — nothing real can be invoiced | RULES.md line 57; DBSCHEMA C-18/C-23 (`[VERIFY — CA]`); PHASES §15 item 18 |
| 2 | **Seller eligibility segments A/B/C** (GST-registered / composition / enrolled-unregistered) — is this three-way split legally sound, and what documentation does each require? | Onboarding, invoicing document type (tax invoice / bill of supply / self-invoice), and the intra-state-only lock for segments B/C all depend on this | PRD §11 (decided table, flagged `[VERIFY — lawyer/CA]`); PHASES §15 item 24 |
| 3 | **GST on commission, TCS, and TDS treatment** — none of these are currently posted anywhere in the ledger | Seller earnings and settlement figures shown today are commission-only estimates with these taxes explicitly excluded | DBSCHEMA C-74, C-64, C-75 (`[VERIFY — CA]` throughout) |
| 4 | **Is a staff member working across more than one seller a real, intended case — or should it be prevented?** (Found 2026-12-12: a test account could belong to two sellers at once; one earnings screen broke on it, now fixed, but the underlying business question is still open.) | Affects whether multi-seller staff accounts should be allowed to exist at all, and how several screens disambiguate which seller's data to show | DBSCHEMA C-68 (explicitly flagged `[TBD — client]`) |
| 5 | **Does a cross-state address change (before dispatch) affect "place of supply" and the GST already calculated on the order?** | Currently refused outright for a cross-state change, specifically because this hasn't been confirmed | DBSCHEMA C-62 (`[VERIFY — CA]`) |
| 6 | **DPDP Act core-duty dates and the 2026 e-commerce amendment — which deadlines actually land before or after our launch date?** | Compliance timeline risk — both laws are assumed to apply at launch, but exact dates relative to a real launch date are unconfirmed | PRD §11 (risks); PHASES §7 row 12; `docs/01` §7 |
| 7 | **Rider classification** (gig-worker status) for delivery partners, and any gig-worker levy that applies | Needed before HYPERLOCAL delivery (via Porter/Shadowfax) can legally launch | PHASES §15 item 27; §7 row 16 |
| 8 | **Legal retention periods** for invoices, ledger entries, and audit/consent records | The privacy centre currently tells customers "some order records are kept as the law requires" with no number behind it | DBSCHEMA §29.4; C-63 |

---

## Part 4 — Open technical/scope questions that need a client answer, not a number

| # | Question | Context | Source |
|---|---|---|---|
| 1 | **Are product customisation fields (personalisation at purchase — e.g. engraving, size notes) in scope for the current build phase?** The database schema for this already exists, but nothing writes to it yet; building it needs seller screens, cart/checkout validation, and a CA ruling on how the price adjustment is taxed. **Owner decided to build this now (2026-12-14), ahead of the standing recommendation to defer — the CA tax-treatment question on the price delta remains open regardless.** It is built (text and choice fields, prepaid only; DBSCHEMA C-99); the client has not been asked and has not confirmed it. | Explicitly deferred as "its own task" in the product-page work | STOREFRONT-BACKLOG §2; DBSCHEMA C-73 |
| 2 | **Is a guest wishlist (save-for-later without signing in) needed?** Today wishlist is signed-in-customers-only by design; a guest version is on the backlog with no stated demand yet. | — | DBSCHEMA C-69; STOREFRONT-BACKLOG |
| 3 | **North-star metric** — what single number should the whole team optimise for? | PRD suggests *"orders delivered on promise with no complaint, per week"* as a starting idea, but this is not yet confirmed by you | PRD §2.2 (`[TBD — confirm with client]`) |
| 4 | **Launch city and the 3–4 "hero" categories** for launch (the owner confirmed Kota on 2026-12-21; the hero categories are still open) | Blocks catalog seeding, logistics zone setup, and policy text that names a city | PHASES §15 item 1; PRD §11 item 1 |
| 5 | **Brand name, domain, and legal entity name** | Blocks trademark filing, PA/DLT/WhatsApp applications, and the app-store accounts — this is week-0 critical | PHASES §15 item 14 ("blocks everything") |
| 6 | **Field-team budget** (2–4 seller-success agents in the launch city) | Needed to plan the pre-launch seller cohort (target: ≥ 50 sellers × ≥ 5 listings each) | PHASES §15 item 3; PRD §11 item 3 |
| 7 | **Year-one volume forecast, running-cost budget, and demand-generation budget** | Needed for the unit-economics model, which must show positive contribution before build spend continues | PHASES §15 item 12; PRD §11 item 12 |
| 8 | **Investor and FDI status** | Affects legal structuring decisions early | PHASES §15 item 13; PRD §11 item 13 |

---

## A note on what's *not* on this list

Some items that look like open questions are actually already decided (commission default 1%, made-to-order cap 21 days, no owned rider fleet, who pays delivery — see PRD §11's "Decided by the client" table) or are purely technical choices the engineering team owns (database platform, hosting, which Edge Function does what). Those aren't repeated here. If anything above looks like it was already answered in a conversation that isn't reflected in the docs, tell us — we'll update the source document in the same change, per CLAUDE.md's "docs are living documents" rule.
