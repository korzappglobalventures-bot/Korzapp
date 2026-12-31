# Korza — questions for the client, with a recommended answer

**Purpose.** This is `CLIENT-QUESTIONS.md` turned into a decision sheet: every question the client needs to answer, each with our recommended answer and a one-line reason, so the client can simply tick "agree" or write in a different number. Nothing here is decided — these are recommendations only, until the client confirms. Vendor/account signups (Cashfree, DLT, WhatsApp, Porter/Shadowfax, etc.) are tracked separately in `docs/VENDOR-DEPENDENCIES.md`, not repeated here.

**How to use this.** For each row: tick "Agree with recommendation" or write a different value in "Your decision." Leave blank only if you genuinely need more time — the engineering default shown will keep running until you answer.

---

## Part 1 — Money

| # | Question | Recommended answer | Why | Your decision |
|---|---|---|---|---|
| 1a | Commission: per-category rates (beyond the flat 1%) | Keep flat 1% for all categories at launch; revisit once category-level margin data exists (3–6 months post-launch) | Per-category rates need real margin data per category, which doesn't exist pre-launch; a flat rate is simplest to explain to first sellers | |
| 1b | Commission min/max range | 0.5%–5%, configurable per category later | Gives room to move without a schema change, caps surprise for sellers | |
| 1c | Commission notice period for rate increases | 30 days | Standard marketplace practice (Amazon/Flipkart use 30–45 days); keeps seller trust | Decided: 30 days (2026-12-31) |
| 1d | Commission base (excludes GST?) | Yes, exclude GST from commission base | Charging commission on tax collected on the government's behalf is non-standard and looks exploitative to sellers | Decided: Yes, exclude GST (2026-12-31) |
| 1e | 0% introductory commission for new sellers | Yes, 0% for first 30 days or first 20 orders, whichever comes first | Classic acquisition lever; low cost at launch volumes, easy to remove later | |
| 2 | COD fee (charged to customer) | ₹0 at launch; introduce ₹15–25 flat fee only if COD return/RTO rates become a problem | Charging a COD fee before proving demand risks killing conversion in a cash-preferring market like Kota | |
| 3 | Customer platform fee | ₹0 — do not introduce at launch | Platform fees are a trust-eroding surprise at checkout; add only once there's a clear value prop to point to | Decided: ₹0; the customer pays only the delivery fee (2026-12-31) |
| 4a | Security deposit amount per seller | ₹2,000–5,000 flat at launch, independent of tier | Simple to communicate; avoids building a tier system before there are enough sellers to tier | |
| 4b | COD limit cap tied to deposit | COD limit = 10× deposit amount (e.g. ₹5,000 deposit → ₹50,000 cumulative outstanding COD) | Simple ratio ties risk exposure to skin-in-the-game without a bespoke underwriting model | |
| 5 | Self-delivery fee cap per distance band / free-delivery threshold | Cap ₹60 for 0–5 km, ₹100 for 5–15 km; free delivery above ₹499 order value | Keeps self-delivery competitive with hyperlocal rates once Porter/Shadowfax pricing is known; threshold matches common Indian e-commerce norm | |
| 6a | COD caps by pincode/value | Cap COD at ₹5,000 per order everywhere at launch (no pincode differentiation yet) | Pincode-level risk data doesn't exist yet; a flat cap is a safe starting point | |
| 6b | Prepaid-incentive structure | 2% discount or ₹20 off for prepaid orders under ₹2,000 | Nudges toward prepaid without needing gateway features beyond what's already built | |
| 6c | Partial COD | Not at launch | Added complexity for low proven demand; revisit post-launch if sellers ask for it | |
| 6d | Advance payment for made-to-order orders | 30% advance, balance COD/prepaid on dispatch | Protects seller production cost without requiring full prepayment from the customer | |
| 7 | Wishlist cap | No cap (keep current default) | Confirmed-safe; no reason to add friction | |
| 8 | Guest cart limits (7 days / 120 per min / 50 lines) | Keep current defaults | Already running safely in dev; no evidence they need to change | |
| 9 | Search query-log rate limit (10s de-dupe / 600 per min) | Keep current defaults | Already running safely in dev; no evidence they need to change | |

## Part 2 — Timing

| # | Question | Recommended answer | Why | Your decision |
|---|---|---|---|---|
| 10a | Return window per category | 7 days for most categories; 0 days (no returns) for perishables and made-to-order/customised items | Matches typical Indian marketplace norm and avoids absorbing losses on perishable/custom goods | |
| 10b | Who pays reverse-delivery | Customer pays for "changed mind" returns; seller pays for defective/wrong-item returns | Standard split that discourages frivolous returns while protecting customers from seller error | |
| 11 | Review window | Same as return window (7 days post-delivery) | Keeps one clock instead of two; customers naturally review around the same time they'd return | |
| 12 | Ticket SLA hours | First response: 24 hours; resolve: 72 hours | Reasonable for a small support team at launch scale; tightened later once staffed | |
| 13 | Grievance acknowledge/resolve deadlines (48h / 1 month) | Keep current defaults | These already match the legal minimum under the Consumer Protection (E-Commerce) Rules; no reason to extend | |
| 14 | Data-erasure cooling-off period | Keep current default (7 days) | Reasonable minimum, already running in dev | |
| 15 | Made-to-order address-change states | Allow address change while "in production," block only once "ready"/"dispatched" | Reduces failed-delivery risk without blocking legitimate early-stage changes | |
| 16 | Maximum made-to-order lead time (21 days) | Keep as already decided | Already confirmed 2026-12-07; no change needed | Decided: 21 days (2026-12-31) |

## Part 3 — Trust / compliance

| # | Question | Recommended answer | Why | Your decision |
|---|---|---|---|---|
| 17a | Trust-promise wording | "Delivered within 24 hours of seller pickup confirmation, or your delivery fee is refunded" | Narrow, measurable promise the current build can actually verify (pickup-to-delivery timestamp exists) | |
| 17b | Refund cap per incident | Delivery fee only, not full order value | Keeps the monthly budget predictable while still being a meaningful guarantee | |
| 17c | Monthly budget | Start with ₹10,000/month pilot budget, reviewed after 2 months of real data | Small enough to not be a real financial risk, large enough to be meaningful marketing | |
| 17d | Who funds it | Platform (not sellers) at launch | Removes a reason for sellers to resist the guarantee; revisit cost-sharing once volume is known | |
| 18 | Grievance officer's name/contact | Appoint the incorporation signatory as interim grievance officer until a dedicated hire exists | Legally required before any real customer complaint needs a contact; a placeholder is a compliance risk today | |
| 19 | Support model | In-house, WhatsApp + ticket system, Hindi + English, 10am–7pm IST at launch | Matches target market (Kota) and keeps cost low until support volume justifies outsourcing | |

## Part 4 — Scope / open questions

| # | Question | Recommended answer | Why | Your decision |
|---|---|---|---|---|
| 20 | Product customisation fields in scope now? | Defer to post-launch (Wave 1) | Needs a CA ruling on tax treatment of price adjustments plus new seller screens — not worth blocking M1 launch | Owner decided to build this now (2026-12-14), ahead of the standing recommendation to defer — the CA tax-treatment question on the price delta remains open regardless. (Not a client decision; this column was never filled in by the client.) |
| 21 | Guest wishlist needed? | No, keep signed-in-only | No stated demand yet; adds engineering cost for an unconfirmed need | |
| 22 | North-star metric | "Orders delivered on promise with no complaint, per week" (PRD's suggestion) | Ties directly to the trust-promise feature and is simple to report weekly | |
| 23 | Launch city and hero categories | Launch city confirmed as Kota (2026-12-21); suggest groceries, home essentials, and local snacks/sweets as the 3 hero categories | Kota is the confirmed launch city; these categories have reliably high repeat-purchase frequency for local marketplaces | |
| 24 | Brand name, domain, legal entity name | **No recommendation — this is a pure identity choice only the client can make** | Blocks trademark filing, PA/DLT/WhatsApp applications and app-store accounts; needs client's own naming, not an engineering guess | |
| 25 | Field-team budget (2–4 seller-success agents) | Budget for 2 agents at launch, scale to 4 once seller count exceeds 50 | Matches the ≥50 seller launch target without overstaffing before there's demand | |
| 26 | Year-one volume / cost / demand-gen budget | **No recommendation — needs the client's own financial model** | This is a business planning input, not something engineering can safely guess at | |
| 27 | Investor / FDI status | **No recommendation — factual, client-only** | Affects legal structuring; not an engineering decision | |

---

## Part 5 — Legal/CA-only questions (no engineering recommendation possible)

These need a lawyer/CA's professional opinion, not ours. Listed here for completeness — see `CLIENT-QUESTIONS.md` Part 3 for full context.

| # | Question |
|---|---|
| 1 | GST rounding sequence (line-level vs. invoice-total) |
| 2 | Seller eligibility segments A/B/C — is the 3-way split legally sound? |
| 3 | GST on commission, TCS, TDS treatment |
| 4 | Is multi-seller staff membership an intended case, or should it be prevented? |
| 5 | Does a cross-state address change affect "place of supply" and GST already calculated? |
| 6 | DPDP Act core-duty dates and 2026 e-commerce amendment — which deadlines land before/after launch? |
| 7 | Rider classification (gig-worker status) and any gig-worker levy |
| 8 | Legal retention periods for invoices, ledger entries, audit/consent records |

---

_Compiled 2026-12-14 from `CLIENT-QUESTIONS.md`. Recommendations reflect common Indian local-marketplace practice and what the current build can already measure/enforce — they are starting points for discussion, not final figures. Business values the client confirms here become `config_value` rows per `CLAUDE.md`; nothing is implemented until confirmed._

**Added 2026-12-31 (client):** same-day delivery inside the city is possible (seller self-delivery with slots and a cut-off; rider delivery after Porter). Not a promise the platform guarantees: no promise date or "same day" label is built yet (STOREFRONT-BACKLOG section 2).

**Added 2026-12-31 (client):** a customer who cancelled 2 orders in the last 30 days pays a fee equal to the order's delivery fee on the next cancel after the seller has accepted; to the platform; prepaid: from the refund; COD: a debt added at the next checkout; everywhere, no distance exception. Plan and open questions: `docs/CANCELLATION-FEE-PLAN.md`. Not built.
