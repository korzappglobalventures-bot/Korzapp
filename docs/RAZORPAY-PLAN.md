# Razorpay plan and build status

Status (2026-12-17): the plan below was written 2026-12-16 and reviewed twice. **Built in the repo, test mode only, nothing deployed, no Razorpay call ever made, provider row `mock`:** S1 (0170), S5a (0175), S4a (0180), S3 (0183), S2 (0184); in progress: S6, S7 and gap fixes (0193 to 0189). **S4 (linked accounts, 0197) is built in the repo, not applied. Not built, by design, until Route is approved in writing and Q9 to Q13 and Q31 to Q33 are answered: S5 (held transfers and release), S8 (cutover).** Each slice has its own "Built" note under section J. Owner steps for the first live test: `docs/runbooks/razorpay-test-mode-checklist.md`; the probe `scripts/razorpay/probe-test-mode.mjs` answers several [U] items in minutes once test keys exist.

Status: first pass, written 2026-12-16. **Nothing in this file is built.** No code, migration, Edge Function, key or Razorpay call exists for it. The client chose Razorpay as the payment partner. This file says what that choice needs, what is unknown, the smallest safe build slices, and what must be obtained in writing before any money moves.

Reading rule used throughout: **[V]** = read on an official Razorpay or RBI page (URL in the source list at the end, read 2026-12-16). **[U]** = not found on an official page, or seen only in a search summary or blog; it needs a written answer from Razorpay (list in K1). **[VERIFY, counsel]** and **[VERIFY, CA]** = legal or tax, not ours to decide. A number that is not in an official page is not in this file. Several pages were read through a summariser, so a quote may be slightly shortened; the RBI paragraph numbers must be checked against the PDF before anyone cites them.

Related: `ARCHITECTURE.md` §4.1 (rewritten by this change), `05-system-design.md` §16, §17, §28, §29, §31, §38, `RULES.md` §4 and §7, `DBSCHEMA.md` C-166 to C-168, `PHASES.md` §15 #93 to #103, `CLIENT-DECISIONS.md` section E, `RETURNS-PLAN.md` R5, `RETURNS-COD-PLAN.md`.

---

## 0. The ten findings, the biggest risk, and the verdict

1. **Route is gated, and a pre-revenue marketplace probably fails the gate.** Route needs domestic turnover above ₹40 lakh (proof: GST-3B returns) or export turnover above ₹5 lakh (proof: bank FIRC), in FY26 or FY25, **and** Payer-Payee Transparency (the linked account must directly interface with the customer) confirmed in writing. A first-year business with no GST returns "may submit a self-declaration confirming your turnover", which is recorded for audit; the page does not say a declaration of zero passes. Razorpay says "no business category has been exempted" and, for early-stage businesses, points to a two-step flow instead [V S-ROUTE, S-FAQ]. Our internal text said "withdrawn from 1 Jan 2026"; the real wording is: the compliance deadline was 31 Dec 2025, and services were discontinued effective 1 Jan 2026 for accounts that did not qualify [V S-FAQ]. Same event, but it is a criteria gate, not a blanket withdrawal.
2. **The "two-step flow" Razorpay offers an early-stage business means Korza holds customer money.** Customer payments "settle to your account" and "you then initiate transfers to vendors … manually" (RazorpayX Payouts) [V S-FAQ]. That contradicts PRD 6.4 item 1 ("funds sit in the aggregator's escrow, never in Korza's own account") and the PRD legal row "do not hold customer funds". Whether it is lawful for a marketplace that is not a licensed aggregator is **[VERIFY, counsel]**. No RBI sentence found says it is banned; none says it is allowed (RBI MD para 10(b) bars a PA from running a marketplace, which is the other direction) [V S-RBI, summariser]. We do not build it without counsel.
3. **The seller-money hold is documented as unlimited, not as a fixed maximum.** `PATCH /v1/transfers/{id}` with `on_hold` and an optional `on_hold_until`; "if no value is passed, the settlement is put on hold indefinitely" [V S-HOLD]. No maximum hold period appears on any page read, and no page says what happens at a maximum [U]. The "45 days" in our docs was a Cashfree assumption that was never confirmed and has no Razorpay basis. We keep our own day-40 rule as a config, and ask Razorpay in writing (Q9).
4. **Hold has to be a held transfer, not a late transfer, if Korza must not touch the money.** The domestic standard settlement cycle is T+2 [V S-SETTLE]; that a payment's untransferred remainder settles to Korza's bank on that cycle is our reading of the settlement formula (net = payment − transfer − fees …), so it is an inference to confirm (Q12b). If we only create the transfer at release, the seller share would sit in Korza's settlement. The held transfer is what keeps the seller share out of Korza's settlement. So the transfer is made at order creation (or at capture) with `on_hold: true`, and the release is the `PATCH`.
5. **Idempotency is better than Cashfree's, and still incomplete.** Refunds: header `X-Refund-Idempotency` and a `receipt` that is unique per payment. Direct transfers: `X-Transfer-Idempotency`. Payouts: `X-Payout-Idempotency`. Orders: only the unique `receipt` (max 40 chars). **Transfers from a payment, transfer reversals, hold edits and linked-account creation have no documented key.** Nothing says how long any key is remembered [V S-REFUND, S-DIRECT, S-XPAY, S-ORDERS; gaps U]. RULES line 50 and ARCHITECTURE §4.1 said "no key"; both were written for Cashfree and are corrected (C-166). Our rule stands: business-identity keys, unique journal key as the last guard, intent row written before every non-idempotent call.
6. **There is no webhook for "the seller's settlement was paid".** The event list has `transfer.processed`, `transfer.failed`, `settlement.processed`, no `transfer.settled` [V S-WH all.md]. Confirmation that a seller was paid must come from polling `GET /v1/transfers?expand[]=recipient_settlement` (fields `status`, `utr`) [V S-TRF-FETCH]. The reconciliation poller is therefore a required part of the money path, not an extra.
7. **Webhook delivery has no timestamp header documented, so RULES §7's "reject stale timestamps" cannot be applied to Razorpay.** The guards are: HMAC over the raw body (`X-Razorpay-Signature`), the unique `x-razorpay-event-id`, and state-machine idempotency. Delivery is at-least-once, unordered, retried with exponential backoff for 24 hours, and the webhook is **disabled** after 24 hours of failures until someone re-enables it in the Dashboard [V S-WH]. A disabled webhook is a silent outage; the poller and an alert on "no webhook in N minutes" are mandatory (C-167).
8. **Refunds of a split payment are not symmetric.** `reverse_all: true` reverses transfers before refunding, but "for partial refunds on a multi-account payment" it cannot be used; the transfer reversal API must be called per transfer first [V S-REF-REV]. Our carts are multi-seller, and returns are partial, so this is the normal case. Reversal after the seller was settled needs sufficient balance in the linked account, otherwise it errors [V S-REV]; that case becomes a negative `seller_payable`, which 0132 already allows.
9. **Linked accounts need the plain PAN and bank account number, which we deliberately do not have.** Our KYC stores ciphertext and the last four digits; revealing a full value needs KMS and an Edge Function that are not built (CLAUDE.md, 0073). So Route onboarding is blocked on a decrypt service that is itself a security build (F2). A new linked account also has a 24-hour cooling period before it can receive transfers [V S-XFER], so "approved" does not mean "can sell prepaid" the same minute.
10. **Tax placeholders cannot be filled by this research.** Razorpay Route docs say nothing about TCS or TDS; no official text found says whether a payment aggregator is the "operator" for GST s.52 or 194-O; the TCS rate is 0.5% on a Razorpay blog and capped at 1% by the statute, the notification was not read; 194-O is 0.1% in the official table. All stay `[VERIFY, CA]` and the existing 0 placeholders stay (H).

11. **Two payout rails can pay the same money (found in review, repo-verified).** `parties.finance_json` computes `available = payable − reserved − receivable` with no return-window wait, and `seller_request_settlement` lets a seller ask for it (0073). A seller credited at delivery could request a manual payout of the same `seller_payable` that is already inside a held Razorpay transfer. The plan makes the rails exclusive per seller and adds an invariant (B6 item 9, G1).
12. **"No config row = no wait" is fail-open for release.** The return window `returns.window_days` has no row (#61), and nothing yet computes `oms.shipment.settlement_eligible_at` (column exists, 0011). The Razorpay release must fail **closed**: no row, no release (C).
13. **Razorpay refuses a transfer below a minimum, and its own pages disagree on the minimum** ("at least 100" in paise, "minimum ₹100" and "minimum ₹1" on three pages) [V pages, U meaning]. A small seller share would break order creation unless the plan has a rule (B6 item 10); the number is read from config and tested in test mode.
14. **The repo has no code that decides a shipment is eligible for payout.** `oms.shipment.settlement_eligible_at` exists (0011) and nothing writes it; release needs a new sweep that fails closed (C, slice S5a).
15. **The duplicate-capture refund in G3 was wrong for the current data model** (refunds are per intent, not per payment); it needs an `attempt_id` on the refund and a separate booking (G3).

**Single biggest risk.** We build the whole payment stack around Route and Razorpay then declines Route for a pre-revenue account (or approves it with a hold ceiling shorter than our return window). The plan removes that risk by cutting the work so that **slices 1 to 3 are useful under every outcome** (provider interface, checkout, refunds on the platform account, all in Razorpay TEST mode) and **slices 4 to 6 start only after Razorpay's written answer**. Under no path does money move before the K1 answers and the counsel opinion exist, and **the database itself refuses a live Razorpay key until an approved row names the payment model** (S2).

**Is Route achievable for us, and how sure am I?** Probably **not at launch**; my own estimate is about 70%, unsourced (no official page gives an approval rate). Reason: the published criteria are turnover- and proof-based, a pre-revenue company has no GST-3B turnover, and the only relief on the page is a first-year self-declaration whose acceptance for a zero-revenue marketplace is not stated. Razorpay's own early-stage answer is the two-step flow, not an exemption. It could still be approved case by case (the FAQ routes the review to a person, 5 to 7 business days), which is why the written questions go out now, and why they are cheap to ask. If Route is refused, the lawful options are: (a) counsel signs off on the two-step structure; (b) launch COD-first with the manual finance desk already built, and add prepaid when turnover qualifies (re-application is allowed in a later financial year [V S-FAQ]); (c) another aggregator, which faces the same RBI criteria, so it is not an escape. Option (b) is the only one with no legal question, and the product already works that way.

---

## A. Eligibility and legal first

### A1. What Razorpay says (all [V] unless marked)

| Item | Wording or fact | Source |
|---|---|---|
| Availability | Route is "available in" India and Malaysia | S-ROUTE |
| Basis | "As per RBI Payment Aggregator guidelines issued in September 2025, businesses must meet the following criteria to access or continue using Route" | S-ROUTE |
| Turnover | One of: domestic above ₹40 lakh (proof: GST-3B cumulative taxable outward supplies; several periods may be combined) or export above ₹5 lakh (proof: one bank FIRC covering a date range inside a financial year), in FY26 or FY25 | S-ROUTE, S-FAQ |
| First-year / non-GST | A first-year business with no returns filed yet, or a business exempt from filing, "may submit a self-declaration confirming your turnover", recorded for audit. **Not stated:** whether a declaration below the threshold qualifies | S-FAQ |
| Payer-Payee Transparency | "The third party listed as your linked account must directly interface with your customers to provide goods or services"; you submit a written confirmation of the Route use case; Razorpay's approval counts as the valid declaration | S-ROUTE |
| Categories | "no business category has been exempted" | S-FAQ |
| Review | 5 to 7 business days from submission. Unmanaged accounts reply to the compliance email from routepriority@razorpay.com; managed accounts use the account manager; support at razorpay.com/support | S-FAQ |
| Denial | "All Route services on your account were discontinued effective January 1, 2026"; reapply once the turnover criteria are met in a later financial year | S-FAQ |
| Early stage | "We understand this is challenging for early-stage businesses"; use "a two-step payment flow where customer payments settle to your account", then transfer to vendors yourself, "such as through Razorpay Payouts" | S-FAQ |
| Test mode | A linked account made in Test mode can be used in Live mode and the reverse. **Not stated:** whether a new account gets Route in Test mode before the check | S-FAQ [U] |
| Fees | Gateway fee on the full payment plus a separate transfer fee per linked account, both subject to GST; the official worked example uses 0.25% and 18% GST and says the fee is taken from your balance. It is an example, not our rate card | S-FAQ, S-FEE |

### A2. RBI (Master Direction on Regulation of Payment Aggregators, RBI/DPSS/2025-26/141, 15 Sept 2025) [V via summariser; check the PDF]

- Para 5(b): a non-bank entity needs authorisation to operate as a PA. Para 10(a): a PA aggregates funds only for merchants it has a contract with.
- Para 10(b): "A PA business shall not carry out marketplace business." Para 13(f): a PA must ensure a marketplace it onboards does not accept payments for a seller who is not onboarded. **Consequence for us:** every seller whose prepaid order we take must be an onboarded linked account (see F4).
- Para 16(a): a non-bank PA keeps merchant funds in a separate escrow account with a scheduled commercial bank, used only for authorised PA business.
- Table 1, credit to the merchant's account: "as per the agreement between the PA and the merchant", fair and equitable. No T+1 and no "settle from delivery" rule was found in the text. Law-firm summaries agree; one blog's "T+1 from April 2026" conflicts with the RBI text and is discarded.
- Para 10(f): refunds go to the original method of payment.
- **Not found:** any sentence that bans, or permits, a marketplace receiving a settlement and paying sellers out of it. That is the question for counsel.

### A3. Paths, stated plainly

| Path | What it is | Lawful? | Matches the PRD? | What it needs |
|---|---|---|---|---|
| **P1. Route** | Customer money stays with Razorpay (a licensed PA); seller share is a held transfer; Korza receives only its own commission and tax shares | Yes for Korza, on Razorpay's criteria (Razorpay carries the PA authorisation) | Yes (PRD 6.4 items 1 to 3) | Razorpay's written approval (A4 questions) |
| **P2. Two-step** | Everything settles to Korza's account; Korza pays sellers by RazorpayX Payouts after delivery plus the window | **[VERIFY, counsel]** Korza would hold customer money for sellers; no official text found either way | No (PRD 6.4 item 1 and legal row) | A written legal opinion, a separate holding account, PRD changes, RazorpayX current account |
| **P3. COD-first** | Launch with COD and the manual finance desk; add prepaid later | Yes | Yes (prepaid is "Launch" in the PRD, so the owner must accept the scope change) | Owner decision. Everything already built works |
| **P4. Other aggregator** | Cashfree Easy Split etc. | Same RBI criteria apply to every PA, so it is not an escape [V S-RBI: the criteria come from the PA directions] | Yes if approved | Same turnover problem |

The RazorpayX Payouts rail itself (header `X-Payout-Idempotency`, modes IMPS/NEFT/RTGS/UPI, current account required, `payout.*` webhooks) is documented [V S-XPAY], so P2 is technically buildable. It is not a plan until counsel says it is lawful.

### A4. What to send to Razorpay now (the Route application, in writing)

1. The written Route use-case confirmation: Korza is an online marketplace; each linked account is a local seller who directly sells to the customer; Korza is the storefront; prepaid funds are held until delivery plus a return window; COD and seller security deposits stay outside Razorpay.
2. A turnover declaration. **The owner and the CA decide what is declared; we do not.** Our records show no revenue.
3. The questions in K1 (Q1 to Q40).
4. A request to enable Route in **Test mode** and Direct Transfers (needed for coupon top-ups, see B6).

---

## B. Money model

### B1. Razorpay objects mapped to ours

| Razorpay | Fields that matter | Our object |
|---|---|---|
| Order | `amount` (paise), `currency` INR, `receipt` (unique, max 40 chars, "treated as an idempotency key"), `notes` (15 pairs), optional `transfers[]` with `on_hold`, `on_hold_until`. Status `created`, `attempted`, `paid`; no more payments once `paid`; a payment started earlier and authorised later is auto-refunded [V S-ORDERS] | `payments.payment_intent` (`pa_order_id`, `split_details`) |
| Payment | `created`, `authorized`, `captured`, `refunded`, `failed`. Default is auto-capture; authorised-but-not-captured payments are auto-refunded after 3 days; late bank authorisation can arrive up to 3 days later [V S-CAP, S-LATE] | `payments.payment_attempt` |
| Transfer | `created`, `pending`, `processed`, `failed`, `reversed`, `partially_reversed`; `settlement_status` null, `pending`, `on_hold`, `settled`; `amount` at least 100 paise; sum over a payment cannot exceed the captured amount [V S-TRF-PAY] | new `payments.transfer` (S5) |
| Refund | `pending`, `processed`, `failed`; `speed` `normal` (5 to 7 working days) or `optimum` (instant where possible, fee returned if it falls back to normal); fails on a payment older than 6 months; many partial refunds allowed up to the captured amount [V S-REFUND] | `payments.refund` |
| Settlement | Domestic standard T+2 working days; instant is an add-on; net = payment ± adjustment − refunds − fee − tax − transfer; Razorpay may hold a settlement for risk [V S-SETTLE] | reconciliation input (S6) |
| Dispute | phases fraud, retrieval, chargeback, pre-arbitration, arbitration; lost = amount deducted from your account; `respond_by` on the object [V S-DISP] | new `payments.dispute` (S7) |
| Linked account | `POST /v2/accounts`, stakeholder, product config, activation states (F1) | new `payments.linked_account` (S4) |

### B2. Ledger accounts on Razorpay's model

Existing accounts (DBSCHEMA §25.5): `pa_escrow_clearing` (asset: money held for us at the aggregator or in transit), `customer_order_liability`, `seller_payable`, `seller_receivable`, `seller_reserve`, `seller_deposit_liability`, `commission_revenue`, `gst_output_on_fees`, `tcs_payable`, `tds_payable`, `gateway_fee_expense`, `customer_refund_payable`.

**Planned additions (not created; C-168):** `gst_input_on_fees` (GST on Razorpay's fee, ITC treatment `[VERIFY, CA]`), `chargeback_expense`, `bank_operating` (Korza's own bank, to book Razorpay settlements to Korza; the chart has no bank account today, so "money moved to our bank" cannot be posted). `seller_deposit_liability` stays out of Razorpay entirely (PRD 5.10 and 6.4 item 6).

### B3. Postings per event (paise; accounts use today's names; **D** debit, **C** credit)

Keys follow RULES: derived from business identity.

| Event | Entry (key) | Lines | Status |
|---|---|---|---|
| Capture (`payment.captured`) | `capture:{attempt_id}` (exists, 0039) | D `pa_escrow_clearing` / C `customer_order_liability`, full amount | built |
| Razorpay fee on the payment (from the daily recon rows, which carry `fee` and `tax` per payment and per transfer [V S-RECON]; never estimated) | `pgfee:{payment_id}` | D `gateway_fee_expense` (fee) · D `gst_input_on_fees` (tax) / C `pa_escrow_clearing` | S6 |
| Transfer fee per linked account | `trffee:{transfer_id}` | same shape as above | S6 |
| Delivery (exists, 0073/0118) | `delivered:{shipment}` | D `customer_order_liability` / C `seller_payable` (sales − commission) · C `commission_revenue` (+ later `gst_output_on_fees`, `tcs_payable`, `tds_payable`) | built |
| Release requested (`PATCH on_hold=false`) | `rel:{transfer id}` **pending**, written in the same transaction as the action row | D `seller_payable` / C `pa_escrow_clearing` | S5 |
| Release confirmed (poller sees the transfer's recipient settlement `processed` with its UTR, or the recon row `settled`) | resolves `rel:{transfer id}` to posted. Failed or reversed: void | — | S5 |
| Korza settlement from Razorpay (`settlement.processed`, matched to the settlement report) | `pasettle:{settlement_id}` | D `bank_operating` / C `pa_escrow_clearing` (commission and tax shares that were never held) | S6 |
| Return refund before release | `return_reversal:{id}` (exists, 0132) + `refund:{refund_id}` (exists, 0044); the transfer reversal is a custody move inside Razorpay | no extra line: custody stays in `pa_escrow_clearing` | S3, S5 |
| Return refund after release, reversal succeeded | as above, plus `trfrev:{action id}` | D `pa_escrow_clearing` / C `seller_payable` (recovery: the `seller_payable` that 0132 debited goes back to zero) | S5 |
| Return refund after release, reversal impossible (seller balance too low) | as above, no recovery entry | `seller_payable` stays negative; recovery by netting, reserve or deposit forfeit (maker-checker, existing) | S5 |
| Seller-bears-cost claim (0134) | claim entry | seller leg through `seller_payable`; platform-bears leg through `promise_payout_expense` (existing) | built |
| Chargeback lost, before delivery | `dispute:{id}:lost` | D `customer_order_liability` / C `pa_escrow_clearing`; reverse the held transfer | S7 |
| Chargeback lost, after delivery | `dispute:{id}:lost` | D `chargeback_expense` / C `pa_escrow_clearing`; if the seller bears it: D `seller_payable` / C `chargeback_expense` and a transfer reversal | S7 |
| COD, deposits, remittances | unchanged (0035, 0073, 0074) | outside Razorpay | built |

**Parity rule (new):** the transfer amount sent to Razorpay is computed by `payments.transfer_plan(order)`, which **calls the same shared SQL function** as `parties.finance_on_delivered` for the commission lookup, rounding mode, delivery-fee ownership and tax legs (the formula is never written twice, even while every tax leg is 0). At release, a check compares the transfer amount with what `delivered:{shipment}` credited to `seller_payable`; a mismatch blocks the release and opens a finance ticket. A later cancel, reject or claim does not break it, because those paths reverse the transfer first (B6 items 4, 11). This catches a changed tax rule, a rounding change (0143) or a coupon change between order time and delivery.

### B4. Fees and who pays

Published figures were read through a summariser and one page result looked unreliable (flat 2% for all methods, "Route: 0.25% + Platform Fees", UPI "zero MDR, 2% platform fee"); **none of it goes into the plan as a number [U]**. Our rate card comes from Razorpay in writing (Q27 to Q29). Whether the platform or the seller bears the gateway fee, the transfer fee and the GST on both is a client decision (PHASES §15 #94). Refund fees, from Razorpay's refund FAQ and instant-refund page [V]: normal refunds carry no charge; **the fee and tax charged on a captured payment are not reversed by a refund**; an instant refund has a fee (amount not on the pages read, Q27) and that fee is returned if the refund falls back to normal speed. So a refunded order still costs Korza its gateway fee: the books post fees from the recon rows and never reverse them on a refund. Whether a reversed transfer's transfer fee is returned is not stated (Q28).

### B5. Our promises, and how each is kept

| Promise | Mechanism |
|---|---|
| Seller money is released only when delivered and the return window rules say so | Held transfer, indefinite hold, explicit release by our worker after `settlement_eligible` (the existing eligibility sweep); dispute or open return blocks release |
| Refund within the stated time | `payments.refund` timer exists (0132 `returns.refund_sla_hours`); the timer measures Razorpay `processed`, which is not the bank credit; speed choice in PHASES §15 #96 |
| Never pay before the customer is safe | Hold is never time-limited by us (`on_hold_until` is not set), so a forgotten release leaves the seller unpaid, not the customer exposed |
| Customer funds never in Korza's account | Only on P1. On P2 it is not true and PRD 6.4 changes |

### B6. Edge cases that change the money model

1. **Platform-funded discounts (coupons 0160).** The customer pays less than the item value, but the seller's net is computed on the full price, so the sum of seller transfers could exceed the captured amount, which Razorpay refuses ("cannot exceed the order amount") [V S-TRF-ORD]. Resolution: transfer only what the customer paid for at order time; pay the platform-funded part by a **direct transfer** at release (`POST /v1/transfers`, an on-demand feature enabled by support, needs balance [V S-XFER]; key `X-Transfer-Idempotency`). Coupon slices 0161/0162 wait for this answer (Q12).
2. **Multi-seller order, one payment.** One payment, several transfers. **One transfer per shipment** (not per seller): a seller with two shipments in one order has two transfers; every release, reversal and parity check is per shipment. Build-time check: confirm `oms.shipment` can hold only one shipment per seller and location per order; the plan does not depend on it.
3. **SELF delivery fee** belongs to the seller (0118): it is inside that shipment's transfer. HYPERLOCAL and COURIER fees (not built) belong to the platform.
4. **COD receivable netting (changed after review).** A held transfer's amount is fixed. `api.admin_net_receivable` (0073) books D `seller_payable` / C `seller_receivable` **without** touching Razorpay, so for a Route seller the seller would still receive the full transfer and the receivable would already be cleared. Rule: for a seller whose `payout_mode` is `route`, `admin_net_receivable` is **disabled**; the receivable is collected by remittance (the manual flow, unchanged), or by a partial transfer reversal done through an action row in the same step as the netting entry. Release amount is always `min(transfer amount − confirmed reversals, shipment's seller_payable credit after claims, netting and reserve)`; if the transfer is larger, the difference is reversed first.
5. **Seller reserve** (PRD 5.7): same mechanism, a partial reversal of the held transfer. With an indefinite hold it is rarely needed; it stays config-driven and later.
6. **TCS and TDS** are not transferred to the seller: the transfer is net of them and the amounts stay in Korza's balance and settle to Korza's bank. Both are 0 today. `payments.transfer_plan` and `parties.finance_on_delivered` **call one shared SQL function** for the net, even while every tax leg is 0, and the property test runs with non-zero rates.
7. **The platform's refund float.** Refunds are paid "from the merchant balance, not directly from the original payment"; with too little balance the call fails with "Your account does not have enough balance to carry out the refund operation", and the fix is to add funds or wait for more payments [V S-REFUND-INST, S-REFUND-FAQ]. Whether the request is queued is not stated [U] (Q21). Korza's commission settles to its bank, so the balance can be low. Sequence for a refund of a payment with transfers: **reverse first, wait until the reversal is confirmed (the response plus a poll of `amount_reversed`; there is no `transfer.reversed` event [V]), then refund.** A refund short of balance gets the state `awaiting_float` and pauses the refund SLA timer (0132 `returns.refund_sla_hours`); an alert fires at a configured floor. No Razorpay API for a payment-gateway balance was found (`/v1/banking_balances` belongs to RazorpayX) [U], so the float is estimated from the recon report (S6).
8. **A Razorpay-held settlement for risk** can delay Korza's cash; monitor.
9. **Exclusive payout rail per seller, enforced in the database (found in review, repo-verified).** `parties.finance_json` computes `available = payable − reserved − receivable` with no return-window wait, and a seller can request it (0073). Rule: config `payments.payout_mode` per seller (`manual` or `route`). For a `route` seller: `api.seller_request_settlement`, `admin_settlement_decide`, `admin_record_payout` and `admin_net_receivable` **refuse** prepaid money (error `route_managed`), enforced server side, not only in the UI; `finance_json.available_paise` excludes amounts held at Razorpay so the seller screen never shows held money as available. Only non-Route money (adjustments, a remitted COD balance) stays requestable. Invariant checked daily: `seller_payable (posted) = Σ held and in-flight transfers + Σ amount a manual request may still take`; any difference is a `critical` break. Without this the first Razorpay seller could be paid twice.
10. **Minimum transfer.** Razorpay refuses a transfer below its minimum, and its pages state it three ways ("at least 100" in paise, "minimum ₹100", "minimum ₹1") [V pages, U meaning]. Config `payments.transfer.min_paise` (no value; read from Q33's answer and from a test-mode probe). Rule: a shipment whose seller share is below it, or exactly 0, creates **no transfer**; the amount stays in `seller_payable` and is paid by the next transfer or the manual rail ("dust" line on the finance desk). Orders are never refused for it.
11. **Seller rejects or cancels after payment, before delivery.** Same helper as a return: `payments.refund_with_reversal(shipment)` reverses that shipment's held transfer fully, waits for confirmation, then refunds. `api.cancel_my_order`, `seller_reject_shipment` (0045), delivery-failed and RTO refunds, and the late-capture refund of an order that was created with `transfers[]` all call it. **`reverse_all` is never used**: it is documented for full refunds and for single-account partial refunds, and nothing documents that it reverses pro rata [V S-REF-REV; U for pro rata] (Q31).
12. **Number of transfers in one order and one payment** is not stated on any page read [U] (Q32). The checkout refuses a prepaid cart above `payments.max_transfers_per_order` (config, no value until answered) and says which shops to split.
13. **Compensation if a reversal succeeded and the refund then fails** (`manual`, a payment older than 6 months, float): the shipment's share is back in Korza's balance. If the order remains valid, the helper restores the transfer with a **direct transfer** (key `X-Transfer-Idempotency`, action row `restore:{shipment}`) and holds it again; if the refund is final, nothing to restore. Both are action-table rows.
14. **Two payments on one intent.** The second capture is a duplicate (0039 stores it as a failed attempt with `duplicate_capture`). It is **not** part of the order's books; see G3 for how it is refunded and booked.

---

## C. Hold and release

| Question | Answer |
|---|---|
| How is "release after delivery and the return window" expressed? | Create each shipment's transfer with `on_hold: true` and **no** `on_hold_until`. Release = `PATCH /v1/transfers/{id}` with `{"on_hold": false}`. "If the hold is disabled on T+15 day, the amount will be settled to the Linked Account by the next working day" [V S-HOLD]. A timed hold settles "on the next business day" after the time [V S-SCHED] |
| Why not set `on_hold_until`? | A date makes money flow by itself when the date passes. A bug or an outage on our side would then pay sellers before the return window. Indefinite hold fails safe |
| Real maximum hold? | **Not stated on any official page read [U]** (the hold, schedule-settlement, create-transfer and FAQ pages all read for it). The only numeric bound is the Unix range for `on_hold_until` (946684800 to 4765046400), which is not a duration. Q9 asks for a number in writing |
| What happens at a maximum? | **Unknown [U]** (Q10). Because it could be auto-release or auto-reversal, the **converse guard** below is mandatory from day one |
| The day-40 rule (PRD 5.7 item 3) | **Contradicts the safe hold design.** It forces payment while the return window may still be open and exists only because of a vendor hold limit that Razorpay has not stated. Recommendation (PHASES §15 #97, a client decision, the PRD is not changed here): drop the forced release; keep "day 40" only as an alert and as the trigger for a human decision; revive the forced release plus reserve only if Razorpay names a maximum. Until the client answers, nothing forces a release |
| Linked-account settlement timing | A new linked account gets the main account's schedule; a linked account's schedule can only equal or exceed it, and changing it needs Razorpay Support; the account's schedule "overrides" `on_hold` as the minimum time before settlement [V S-SCHED, S-TRF-PAY]. One dashboard page says "2 working days". UPI-destination accounts are not bound by T+N [V]. So the seller sees money on the next working day after release or after the account's cycle; **the seller wording must not promise a day count** (PRD 5.7 wording rule) |

### C1. Eligibility (new: a sweep must be built, and it fails closed)

The repo has no writer for `settlement_eligible`: the status value and the column `oms.shipment.settlement_eligible_at` exist since 0011 and nothing sets them; 0073 says "no waiting period … no row, no wait" (harmless there because a human approves each manual payout). So the Razorpay path adds **slice S5a**, a sweep that sets `settlement_eligible_at` only when **all** hold: the shipment is delivered or picked up; the return window has elapsed, taken from each item's own snapshotted return policy (0121 snapshots it per item; confirm at build) or `returns.window_days.default`; no open return, claim, refund, dispute or grievance hold; the order is not under a staff hold. **A missing window setting means "never eligible", not "eligible now", and `payments.release.enabled` with no row means OFF.** A test pins both.

### C2. The release job and the per-transfer state machine

States on `payments.transfer`: `held` → `release_intended` → `released` → `settled`; side branches `reversing`, `partially_reversed`, `reversed`, `failed`, `unknown`. All changes take a row lock (`select … for update`) on the transfer **and** an advisory lock on the shipment, so release, reversal, refund, claim and dispute cannot interleave.

| Step | Rule |
|---|---|
| Pick | Worker job `release-eligible-transfers`, daily, singleton, advisory lock: shipments with `settlement_eligible_at <= now()`, transfer in `held`, linked account `active`, **no bank change pending (0080)**, no non-terminal refund, reversal or action row for that shipment, no open dispute |
| Amount | Recomputed at release: `min(transfer.amount − confirmed reversals, shipment seller_payable credit after claims, netting and reserve)`; a lower number first runs a partial reversal (B6 item 4) |
| Sequence | **One transaction first:** action row `payments.provider_action(key = rel_{transfer id}, kind = 'release', status = 'intended')` **and** the pending ledger entry `rel:{transfer id}`; commit; then `PATCH`; then mark the action done. A failure before the `PATCH` leaves a pending entry and an `intended` row that the sweeper resolves; never a payment with no entry |
| Idempotency | The `PATCH` sets a value, so repeating it is harmless. Recovery for an unknown outcome: `GET /v1/transfers/{id}` (`on_hold` false means done) |
| Bank account | The settlement account at Razorpay is `PATCH`ed **only after** a finance maker verifies the new account (0080), and no release runs from the moment a change is requested until Razorpay's penny test confirms it. The bank account id in force is recorded on the transfer row at release |
| Failure | 3 failed attempts go to the finance queue (saga `deadline_at`, then `manual`) |

### C3. The converse guard and alerts

- **Daily and after each release:** for every transfer we think is `held`, read Razorpay; if it shows `settlement_status` other than `on_hold` (`pending` or `settled`), or `status` reversed, **page at once** (money may have moved without us: an unknown vendor maximum, a support action, or a bug). That is the protection against the unknown maximum.
- `payments.hold_alert_days` has a conservative developer default (20 days, a technical alert, not a business rule) so a missing config row cannot silence it.
- Also alert: held transfer older than the alert age; an eligible shipment not released after 2 days; release attempts failing; a transfer with `settlement_status = on_hold` whose action row says released.

---

## D. Idempotency and consistency

### D1. Per call

| Call | Idempotency available [V] | What we do |
|---|---|---|
| `POST /v1/orders` | `receipt` unique, max 40 chars; a duplicate is rejected. **`unique_receipt` is not a parameter on Create Order** (the error-handling page mentions it; the order pages do not: ignore it). `GET /v1/orders?receipt=…` exists (page size up to 100) [V S-ORDERS-ALL] | Receipt = `pi` + intent id as 32 hex + attempt counter (`pa_attempt_no`, a new column) = 35 to 38 chars. The Razorpay order is **reused** for retries (E), so a new receipt is rare. After a crash between Razorpay's answer and our write: `GET /v1/orders?receipt=` finds it. The Razorpay order id is also written to the action row before the function returns |
| Create payment | none; docs say fetch the order's payments before retrying | We never create payments server side |
| `POST /v1/payments/{id}/refund` | header `X-Refund-Idempotency` (at least 10 chars; the page gives no maximum, so we keep it ≤ 36) and `receipt` (reuse on the same payment is rejected; max length not stated, so ≤ 36); 409 while the first is processing | **Wire key** = 2-letter kind + 32 hex derived from the business key (table below), identical in header and receipt; the business key stays in our tables and `notes` |
| Transfers inside an order | the order's unique receipt makes creation idempotent: transfers are created once with it; if payment is captured **later**, Razorpay creates the transfers after capture and retries a failed one at most 3 times on consecutive days [V S-XFER] | primary design |
| `POST /v1/payments/{id}/transfers` | **none** | Unique DB constraint `(payment id, shipment id)` on the action table inserted first, advisory lock per payment, then a `GET /v1/payments/{id}/transfers` check on `notes.korza_key`; two workers cannot both create |
| `POST /v1/transfers` (direct) | `X-Transfer-Idempotency` (4 to 36 chars, different body = `BAD_REQUEST`, 409 on a concurrent duplicate); "supported only on the Direct Transfers API" [V S-DIRECT] | coupon top-ups, restoring a reversed transfer |
| `PATCH /v1/transfers/{id}` (hold) | set-value, naturally idempotent | as C |
| `POST /v1/transfers/{id}/reversals` | **none**; partial and repeated reversals are allowed, so a blind retry would double-reverse | action row keyed by **our** action id (`trfrev:{action id}`, never a Razorpay id we may not have stored yet); before any retry `GET /v1/transfers/{id}` and compare `amount_reversed`; there is no `transfer.reversed` webhook [V], confirmation is by response and poll |
| `POST /v2/accounts` | **none found**; `reference_id` exists (request 1 to 512 chars; the response says 20 characters; uniqueness not stated) [V page, U semantics]; **the email must be unique** across accounts ("Merchant email already exists") [V] | One row per seller with a unique constraint written first; on an unknown outcome look the account up (lookup by reference or email is not documented [U], Q37) before creating again |
| RazorpayX `POST /v1/payouts` | `X-Payout-Idempotency` (4 to 36 chars), same key until processed or failed, new key after a failure; mandatory | only on P2 |
| Retention of any key | **not stated [U]** (Q14) | never rely on it for longer than minutes; our unique keys are permanent |

**Wire keys (all kinds in one table, no collisions, all ≤ 36 chars):** `wire = kind(2) + first 32 hex of sha256(business key)`. Kinds: `rf` return refund (business key `rf_return_{return id}`, 0132), `rc` cancel or reject refund (`rf_cancel_{shipment id}`, 0045), `rl` late-capture refund (`refund:{attempt id}:late`, 0039/0044), `rd` duplicate-payment refund (`rf_dup_{attempt id}`, G3), `rg` goodwill or claim refund (0134 key), `tr` direct-transfer top-up, `tx` restored transfer, `rv` reversal action, `rs` release action, `pi` order receipt. The map `business key → wire key` is stored on the action row; a unit test proves every existing business-key shape in 0039, 0044, 0045, 0132, 0134 yields a unique wire key within the length.

**Pattern for every non-idempotent call:** (1) insert an action row with a unique key and status `intended`, in the same transaction as the decision (and with the pending ledger entry where money moves); (2) call; (3) record the result and ids; (4) a sweeper re-reads rows stuck in `intended` older than N minutes and resolves them by fetching the Razorpay object, never by repeating the call blindly. Statuses: `intended`, `done`, `failed`, `unknown`. This is the existing saga `idempotency_key` pattern (05 §17, §20), extended; **one table `payments.provider_action` with a `kind` column** serves all of it (no separate "call", "transfer action" or "event" tables).

### D2. Webhooks

- **Source of truth (D8):** the verified webhook, plus the poller. The Checkout success callback is never state.
- **Signature:** HMAC-SHA256 over the **raw** body with the webhook secret, header `X-Razorpay-Signature`; "do not parse or cast the body" [V S-WH]. The Edge Function reads `await req.text()` and verifies with Web Crypto.
- **Dedupe:** `x-razorpay-event-id` is unique per event [V]; our `payments.webhook_event_key (provider, event_id)` already does this.
- **Timing:** answer within 5 seconds with a 2xx; any non-2xx is a failure and is retried with exponential backoff for 24 hours; after 24 hours of failure the webhook is disabled and an email goes to the alert address [V]. Our function only verifies, size-checks, enqueues to `pgmq` `payments` and returns 200; everything else is the worker. **If the enqueue fails the function returns 5xx** (never 200), so Razorpay retries; it never swallows an error. Subscribe the webhook only to the events in D3 (fewer events, less noise, less quota).
- **Order:** not guaranteed; `payment.authorized` is expected before `payment.captured` but not always [V]. Consumers must tolerate any order: `refund.processed` before our `mark_refund_pending`, `payment.captured` before the Edge Function stored `pa_order_id`, `payment.failed` after a later success on the same order.
- **How a payment is matched to an intent:** by the payment's `order_id`, which equals our `payments.payment_intent.pa_order_id`. The payment webhook payload carries the payment entity with `order_id` and `notes`, but **payment `notes` are not guaranteed to copy the order's notes** [V payload shows `notes` empty in samples], so we never rely on them. An unknown `order_id` triggers `GET /v1/orders/{id}` and a match on the order's `notes.korza_intent_id`; no match means recorded and flagged, never applied. **Refunds** carry our own `notes` and `receipt` (we set them), so a refund event is matched by `receipt`/`notes.korza_refund_id` when the Razorpay refund id is not stored yet.
- **Raw body path:** the Edge Function verifies the signature, then enqueues the **raw text** and the signature header unchanged into pgmq (`{kind, provider, raw_body, headers}`, the shape the worker consumer already reads); the worker verifies again with the secret list before any parse. No JSON re-serialisation anywhere on the path.
- **Replay:** no timestamp is documented, so there is no stale-time window (RULES §7 deviation, C-167). A valid-signature replay is stopped by the event-id key and by idempotent state transitions.
- **Secret rotation:** after a change, "use the old secret to validate retries of older events" [V]. Env holds a list: `RAZORPAY_WEBHOOK_SECRETS=current,previous`. Test and live have separate webhooks and separate secrets.
- **Setup:** Dashboard only (no creation API found); test-mode edits need the default OTP shown on the validate-test page; localhost needs a tunnel [V].
- **Source IPs** (11 addresses and ranges, published) [V S-IP]: **alert-only** logging of a mismatch, never a block, because the Edge Function platform may not expose the true client IP and the list can change.
- **Payload size:** not stated [U]; we cap at 256 KB (the worker's existing cap) and answer 413.
- **Alerts:** no webhook of any kind for 15 minutes during opening hours; webhook queue age; DLQ depth; a spike in `signature_ok=false` rows.

### D3. Events we consume

| Event | Action |
|---|---|
| `payment.captured` (primary), `order.paid` (second path, same apply) | `api.apply_payment_captured` (exists): confirm, ledger, late-capture and mismatch branches |
| `payment.authorized` | record only; with auto-capture it is followed by capture; a long gap alerts (bank pending) |
| `payment.failed` | `api.apply_payment_failed` (exists) |
| `payment.pending` | record only |
| `refund.created` | mark pending (find by `notes.korza_refund_id` if the Razorpay id is not stored yet) |
| `refund.processed` / `refund.failed` | `api.apply_refund_processed` / `_failed` (exist); failed goes to the manual path (G3) |
| `refund.speed_changed` | record; may change the customer message |
| `transfer.processed` / `transfer.failed` | update `payments.transfer`; failed alerts finance |
| `settlement.processed` | triggers a reconciliation pass; the page says it confirms initiation of the transfer, not bank credit [U] |
| `payment.dispute.created / under_review / action_required / won / lost / closed` | `payments.dispute` row, alert with `respond_by`, block release of that order, ledger on `lost` |
| `product.route.under_review / needs_clarification / activated`; `account.*` (VPA accounts only, India) | update `payments.linked_account`; whether they arrive on the platform webhook or per linked account is **not stated [U]** (Q17), so the poller reads product config too |
| `payment.downtime.started / resolved / updated` | ops alert; optional automatic `prepaid.disabled` suggestion |
| `payout.*` | only if P2 |

### D4. Polling fallback (missed webhooks)

Existing job `poll-open-intents` asks the provider about debited-no-webhook cases at T+5/15/60 minutes (05 §29); `fetchPaymentStatus` becomes `GET /v1/orders/{id}/payments` and **chooses the captured payment among the order's attempts** (the current interface returns one status). **One poller job with per-object handlers** (intents, refunds, transfers, linked accounts, settlements), not one job per object. Data sources, all read in batches:
- payments, refunds, transfers, settlements and adjustments for a day from `GET /v1/settlements/recon/combined?year=&month=&day=&count=` (up to 1000 rows per call; row fields `type`, `entity_id`, `debit`, `credit`, `fee`, `tax`, `on_hold`, `settlement_id`, `settlement_utr`, `payment_id`, `order_receipt`, `dispute_id`) [V S-RECON];
- "seller paid": `GET /v1/transfers?recipient_settlement_id=…` using the id from `settlement.processed`, and `GET /v1/transfers/{id}` for `settlement_status` and `amount_reversed` [V S-TRF-FETCH];
- open refunds one by one (`GET /v1/refunds/{id}`), linked accounts' product config.
Pace everything with a token bucket and full-jitter backoff on 429 (no numeric rate limit is published [V S-ERR]); a higher limit can be requested from Razorpay Support.

---

## E. Checkout and payment methods

**Recommendation: Standard Checkout (`checkout.js`) with server-created orders.** It keeps card data off our pages [PCI scope claim is a question, Q23], supports UPI intent and QR, cards, netbanking, wallets, EMI and Razorpay-handled saved cards under the RBI tokenisation rules (these specifics were not confirmed on an official page I read **[U]**, Q24), and is the documented path [V S-CHK]. A hosted page or payment links are not needed.

| Topic | Plan |
|---|---|
| Order creation | Edge Function `create-payment-order`: reads our `payment_intent` (amount from our database, never from the client), `POST /v1/orders` with amount, `INR`, compact receipt, `notes {korza_order_id, korza_intent_id}`, and `transfers[]` from `split_details` once Route is live. Returns the Razorpay order id and public key id only |
| Amount and currency lock | INR only; amount from the intent; the webhook amount is compared with the intent (existing `amount_mismatch` result); minimum ₹1 [V] |
| Success callback | Signature is `HMAC_SHA256(order_id + "|" + razorpay_payment_id, key_secret)`; use **our stored** order id, not the one Checkout returns [V S-CHK]. The check is a **hint** that moves the page to "confirming". State changes only by webhook or by a server-side fetch of the payment from Razorpay's API through the same idempotent apply function (never from client fields). That fast path removes most of the wait without breaking D8 | **The fast path has four mandatory checks, each with a test:** the payment's `order_id` equals our stored Razorpay order id; its amount equals the intent; its status is `captured`; the caller owns the order. The endpoint is rate-limited per user and per order.
| Modal vs redirect | Handler mode in a normal browser; `callback_url` with `redirect: true` (POST of the three fields to a route handler) for WebView and standalone PWA, because "the handler function is not supported" in a WebView [V S-CHK]. Verify on real devices in S2; this cannot be proved in a desktop browser or in CI |
| UPI | Intent on mobile web works with common apps; in an Android WebView it needs `webview_intent: true` and deep-link handling [U: seen only in a search summary of the WebView page]. Test VPAs `success@razorpay`, `failure@razorpay`; in test mode "payment cancellation will result in a successful payment" [V S-TEST], so cancellation paths cannot be proved in test mode |
| Retry and dismiss | `retry.enabled` default true; `ondismiss` runs on close and after a failure when retry is off; `timeout` in seconds. **Set `timeout` from the remaining reservation hold** (15 minutes by default, 0041) minus a margin, so the customer cannot pay after stock is released; a payment that still lands late goes through the late-capture path (0039) |
| Abandoned orders | Existing sweeper `expire_unpaid_prepaid_orders`. **No order expiry and no cancel or close API for a plain order was found [U]** (Q34), so a Razorpay order stays payable after we expired ours; it is harmless only because a late payment goes through the late-capture path. One more edge [V]: while an attempt on an order is `authorized` and not yet captured, a new payment cannot be started on that order. A late bank authorisation can arrive for up to 3 days; with auto-capture it is captured and then refunded by the late-capture rule (no stock) |
| Methods | Set in the Dashboard and by `checkout_config_id`; **international cards off**, EMI and wallets per client (PHASES §15 #98). Card restriction by network or BIN is available [V] |
| CSP | The storefront's Content-Security-Policy must allow the Checkout script (`https://checkout.razorpay.com/v1/checkout.js` is on the integration page) and its frames and API calls. **The other origins are not on the page read [U]** (Q24); the list is taken from Razorpay's answer and proved in the browser spec; a missing origin shows as a blocked-resource error, not a silent failure, and the UI then offers COD |
| Test mode | Same base URL, test keys; test cards accept any CVV and future expiry; mock bank OTP 4 to 10 digits succeeds, fewer fails; error-scenario cards exist for `BAD_REQUEST_ERROR` and `GATEWAY_ERROR` [V S-TEST]. Route, transfers, instant refunds, disputes in test mode: **not confirmed [U]** (Q18) |
| Replace the mock | One interface `PaymentProvider` (exists: `createOrder`, `verifyWebhookSignature`, `parseWebhook`, `fetchPaymentStatus`, `createRefund`, `fetchRefundStatus`). `RazorpayProvider` implements it in the worker; the Edge Function uses the same tiny HTTP client. `mock` stays for dev and tests, selected by the approved config row `payments.pa_provider` (exists). **The mock and the storefront `/pay` test page are never reachable in production**: `PAYMENTS_MOCK_ENABLED` plus the database dev marker already enforce it, and a new guard refuses an `rzp_test_` key outside dev and an `rzp_live_` key in dev |

**Retries reuse the same Razorpay order (optimisation, changes 0039).** An order allows several attempts and stays usable until `paid` [V S-ORDERS]. Today `create_payment_intent` reopens a failed intent with a **new** `pa_order_id` (0039). On Razorpay it should keep the same order while it is `created` or `attempted` and unexpired; a new Razorpay order is created only when the old one is `paid` or when our intent was expired. Fewer orders, no orphans, and the receipt stays 1:1 with the intent.

**Amounts.** Integers only: paise are `bigint` in Postgres and JSON numbers to Razorpay; the client rejects any value above `Number.MAX_SAFE_INTEGER` or non-integer before the call. A floating-point amount never reaches the wire (RULES §4).

**Data given to Razorpay (data minimisation, DPDP).** Send only what Checkout needs: the amount, our ids in `notes`, and the customer's phone and email only as optional prefill (config, default off; UPI works without email). No address, no order contents, no seller names in `notes`. A data-processing agreement with Razorpay and a line in the privacy notice are needed; erasure cannot delete Razorpay's own payment records, and the privacy centre text must say so (`[VERIFY, counsel]`).

**SDK vs fetch.** The official npm package needs Node 22.2 or higher and its Deno or edge support is not stated [V S-NODE; U for Deno]. No new dependency is allowed in this pass; the plan uses plain `fetch` with HTTP Basic auth against `https://api.razorpay.com/v1` and Web Crypto for HMAC. The same 60-line client file is shared by the Edge Function and the worker, with a parity test.

**Errors.** Fields: `code`, `description`, `field`, `source`, `step`, `reason`; branch on `reason` and `source`, not on text. `BAD_REQUEST_ERROR`: never resend unchanged. `GATEWAY_ERROR`: offer another method. `SERVER_ERROR` or 5xx: retry with backoff, same idempotency key and body, only after checking the call is safe to repeat. 429: back off with jitter; no numeric limit is published [V S-ERR].

---

## F. Seller onboarding as linked accounts

### F1. Razorpay's flow [V unless marked]

- **Composite call (recommended):** `POST /v2/accounts` creates the account and settlement destination in one atomic call. Fields: `type: route`, `email`, `phone` (digits, 8 to 15), `legal_business_name` (4 to 200 chars), `business_type`, `profile` (`category`, `subcategory`, registered address), `legal_info.pan` and `gst`, `contact_info` (chargeback, refund, support) [V S-ACC].
- **Standard flow:** account, then `POST /v2/accounts/{id}/stakeholders` (email required; name as per PAN; `kyc.pan` whose 4th letter is `P` for an individual), then `POST /v2/accounts/{id}/products` with `product_name: route` and `tnc_accepted`, then `PATCH .../products/{product_id}` with `settlements.account_number`, `ifsc_code`, `beneficiary_name` [V].
- **States:** product `activation_status` is `requested`, `needs_clarification`, `under_review`, `activated`, `suspended`; `requirements[]` lists `field_reference`, `resolution_url`, `reason_code` (`field_missing`, `needs_clarification`, `document_missing`). **A `rejected` state and the resubmission rules are not in the docs read [U]** (Q15).
- **Verification:** "Razorpay will transfer a nominal amount to the bank account details submitted" (penny test); VPA accounts verify in under 3 seconds [V S-ACC-HOW]. One page says a dashboard-created account is "activated immediately"; the API flow shows review states. Which applies to API accounts is **[U]**.
- **Webhooks:** `product.route.under_review`, `.needs_clarification`, `.activated`; `account.*` are for VPA accounts only [V].
- **Cooling period:** a new linked account can receive transfers only 24 hours after creation [V S-XFER].
- **Seller login:** the seller's Dashboard access is an optional toggle; whether API creation needs the seller to do anything on Razorpay's side is not stated [U] (Q15). No documented cap on the number of linked accounts or per-account fee **[U]** (Q25).
- A linked account is "regardless of your primary settlement schedule" 2 working days [V one page], see C.

### F2. The plain-value problem (a build dependency, slice 4a)

Today: `parties.seller` PAN is ciphertext with the last four; `parties.seller_bank_account.account_no_enc` is ciphertext; `encrypt-kyc-field` has **no decrypt route** and runs on a dev key (`APP_ENV` must be `dev` or `test`). So we cannot send the real PAN or account number to Razorpay.

Plan, as a security build before any linked-account call:
1. **Key store:** AWS KMS (the ARCHITECTURE choice) holds the key-encryption key. The function still needs AWS credentials in its own secrets, so KMS only helps if **the key policy allows decrypt to that one role alone**, logs every call, and a **decrypt-per-minute cap and an alert on bursts** exist; otherwise a leaked function secret reaches KMS anyway. The function holds no KEK in an environment variable in production. New envelope version tag in the ciphertext; old dev-key rows are re-encrypted or re-collected (**no real PAN or bank number is entered before this is done**, existing rule).
2. **Edge Function `razorpay-link-seller`** (platform JWT check **on**, called only by the worker with the service-role key; no browser origin allowed, no CORS; **plus a short-lived function-to-function secret** so a leaked key alone cannot call it): reads ciphertext through a definer RPC that only the service role can run, decrypts in memory, calls Razorpay, discards the plain values, stores only Razorpay ids and status.
3. **Who can trigger:** the worker job on a seller reaching `approved` (system actor), or an admin with a new key `payments.linked_account.manage` (AAL2, maker plus second person for re-linking). Never a seller.
4. **Audit:** every decrypt writes an `audit` row (actor, seller, field name, reason, request id; **never the value**). The row key is in the audit masked-key list.
5. **No logging:** the function never logs bodies; Razorpay error bodies are stored with the account number masked to last four.
6. **Erasure and retention:** KYC ciphertext follows the existing KYC retention (`[VERIFY]`); the seller owner cannot be erased while the shop exists (existing `erase_user` rule). On shop closure, ask Razorpay what removal exists (Q26); nothing is deleted from Razorpay by us today.
7. **Tests:** a unit test that no plain value reaches a logger; a pgTAP test that the decrypt RPC is service-role only and writes the audit row.

**Payload edge cases (found in review; each is an error state with a seller-facing message, never a raw Razorpay error):**
- *No verified bank yet:* bank is optional at KYC submit (0053), so an approved seller can have none: state `awaiting_bank`; no `PATCH` of settlements, prepaid unavailable.
- *PAN kinds:* the stakeholder needs an individual PAN (4th letter `P`), while KYC stores one PAN; companies, LLPs and partnerships need the business PAN plus a stakeholder PAN. Q15 asks what Razorpay accepts for sole proprietors and for sellers without GSTIN (GSTIN is optional for small sellers).
- *Name mismatch* between the bank beneficiary and the PAN holder: `needs_clarification` with a fix message.
- *Email uniqueness:* Razorpay requires a unique email per linked account ("Merchant email already exists") [V]. Two shops of one owner, or a seller using Korza's own email, would fail; the worker uses the seller's own email and, on conflict, shows the seller a message to give a distinct address (never a generated alias, which would route Razorpay mail to nobody).
- *Business name length* (4 to 200 characters) and phone digits (8 to 15) are checked before the call.
- *Razorpay mail:* Razorpay may send mail to the account email (dashboard access is an optional toggle, off by default for us).

### F3. How it plugs into KYC (0046 to 0053, 0080)

- Approval in the admin KYC desk (0053) stays the human decision. **A linked account is created after approval**, by the worker, not at submission (Razorpay verifies independently; our KYC is the first filter).
- `payments.linked_account (seller_id unique, provider, account_id, product_id, status, requirements jsonb, last_event_at, created_at)` replaces `parties.seller_bank_account.vendor_beneficiary_id` (a Cashfree leftover; C-167). States on our side: `not_created`, `creating`, `under_review`, `needs_clarification`, `active`, `suspended`, `failed`.
- `needs_clarification` shows the seller a plain list built from `requirements[]` (never raw Razorpay text) on the onboarding status page, and the admin KYC desk shows the same list. A resubmission is a `PATCH` through the same Edge Function.
- **Bank change after approval (0080):** a new bank account stays pending until a finance maker verifies it; it must also be sent as a `PATCH` of the product settlements and re-verified by Razorpay's penny test. While `bank_change_pending`, **no release for that seller** (held transfers just keep holding).
- **Account-number mismatch:** our verified bank must equal the one at Razorpay (last four and IFSC compared nightly; reconciliation break otherwise).

### F4. Approved sellers without an active linked account

| State | Can list? | Can sell prepaid? | Can sell COD? |
|---|---|---|---|
| `not_created`, `creating`, `awaiting_bank`, `under_review`, `needs_clarification`, `failed`, `suspended` | Yes | **No** (RBI 13(f): a PA must ensure the marketplace does not accept payments for a seller who is not onboarded) | Yes, under the existing COD gate (deposit, limit) |
| `active` but younger than 24 hours | Yes | **No** until cooling ends (a transfer to it would fail) | Yes |
| `active` and cooled | Yes | Yes | Yes |

`checkout_preview` returns per shop `prepaid_available`; a cart is prepaid only if **every** shop in it is. **The rule is enforced on the server, not only shown:** `place_order` and `api.create_payment_intent` re-evaluate every shop's linked-account state and the 24-hour cooling at the moment of the call (a linked account can be suspended between preview and payment) and refuse with `prepaid_unavailable_shop`; the order then stays `pending_payment` and the customer is offered COD, with stock released by the existing sweeper. This is a **design rule from Razorpay's mechanics** (a transfer to a missing or cooling account fails); the RBI para 13(f) reading stays `[VERIFY, counsel]`. A mixed cart shows which shop blocks prepaid and offers the COD path for that cart. New listing text, seller screen notice and Hindi strings are needed (drafts). Config switch per shop already exists as a pattern (`platform.seller_switch`, 0119).

---

## G. What changes in what is built

### G1. Keep, change, delete

| Built | Fate |
|---|---|
| `payments.payment_intent`, `payment_attempt`, `refund`, `webhook_event(_key)` (0012) | **Keep.** `pa_provider` default `'cashfree'` is wrong: drop the default and always set the provider (slice 1; C-167). `split_details` finally gets used |
| `api.create_payment_intent`, `apply_payment_captured/failed`, `request_refund`, refund apply functions (0039, 0044) | **Keep.** Provider branch in `create_payment_intent` (`mock` → `razorpay`) |
| Mock provider, `dev_simulate_payment`, `/pay` test page, `dev_process_mock_refunds` cron | **Keep for dev and tests**, unreachable in production |
| Worker `payments` consumers and jobs | **Keep**; add `RazorpayProvider` and new jobs |
| Seller `/payments`: balance, statement | **Keep.** Balance meaning changes slightly: "paid out" means a confirmed Razorpay recipient settlement (UTR), not a typed UTR |
| Seller **settlement request** (0073 `seller_request_settlement`, approve, processing, record payout) | **Keep as the manual rail, exclusive per seller (B6 item 9)** for sellers without an active linked account, for adjustments, and as the fallback if Route is refused. For a linked seller on Route, payouts are automatic after eligibility, so the request button is hidden (config `payments.payout_mode`: `manual` or `route`, per seller) |
| Weekly settlement runs (PRD 5.7) | Become a **daily release job** after the new eligibility sweep (C1); the schedule is a config; maker-checker applies to manual overrides (release of a blocked transfer, reversal), not to the routine release |
| Finance desk (`/finance`) | Keep. Add read-only lists: transfers, held amounts, ages, disputes, reconciliation breaks; actions: hold, release override, reverse with maker-checker and a reason |
| COD remittance, netting, receivables (0073) | **Keep unchanged** (outside Razorpay). Netting against a Razorpay payout is by partial reversal (B6 item 4) or by ledger only |
| Security deposits (0074) | **Keep unchanged**, separate Korza bank account, never through Razorpay |
| Bank account verify and change (0073, 0080) | Keep; add the Razorpay `PATCH` step and the release block |
| Returns refunds (0132 to 0135) | Provider swap only (G2) |
| `payments.refund` status `manual` | Keep: used for Razorpay failed refunds and refunds older than 6 months |
| Fee engine, commission rounding (0130, 0131, 0143), coupons (0160) | **Keep.** They feed `payments.transfer_plan`. Coupon platform-funding needs the direct-transfer answer (B6 item 1) |
| `vendor_beneficiary_id` column | Replace by `payments.linked_account`; drop the column in a later cleanup once no code reads it |

### G2. Returns on the real provider (0132 to 0135, RETURNS-PLAN R5)

| Our step | Razorpay call or state |
|---|---|
| `returns.issue_refund` → `api.request_refund` creates `payments.refund` (initiated) with pending ledger entry | worker executor `createRefund`: `POST /v1/payments/{id}/refund` with `amount`, `speed`, `receipt`, `notes {korza_refund_id}`, header `X-Refund-Idempotency`; response id stored → `mark_refund_pending` |
| Any refund of a payment that has transfers (cancel, seller reject, late capture, return, delivery failed, RTO) | **always** explicit per-shipment reversal first, wait for confirmation, then refund; `reverse_all` is **not used** (not documented as pro rata, Q31). One helper, `payments.refund_with_reversal(shipment)`, so no caller can skip it |
| Reversal confirmed, refund then fails (`manual`, payment over 6 months, `awaiting_float`) | compensating action: restore the transfer by a direct transfer with `X-Transfer-Idempotency` if the order stays valid (B6 item 13) |
| After release, seller balance sufficient | reversal succeeds, platform balance restored, then refund |
| After release, seller balance insufficient | reversal errors ("linked account does not have sufficient balance" [V]); refund still goes out from Korza's balance; `seller_payable` negative (0132 already allows); recovery through netting, reserve or deposit |
| `refund.processed` | `apply_refund_processed`; refund timer stops |
| `refund.failed` | `apply_refund_failed` → state `manual`; finance decides: retry, other method, or a bank transfer recorded by hand |
| Claim decision (0134): seller or platform bears the cost | ledger legs as today; the Razorpay side is only whether a reversal was possible |
| Refund timer (`returns.refund_sla_hours`, refund trigger) | measures to Razorpay `processed`; normal speed is 5 to 7 working days [V], so a short SLA needs `speed: optimum` (instant, fee [U]) or customer wording that separates "refund sent" from "in your account" (PHASES §15 #96) |
| COD returns | untouched (`manual_required`, RETURNS-COD-PLAN) |
| Payment older than 6 months | Razorpay refuses; goes to `manual` |

### G3. `late_capture` and `duplicate_capture` (corrected after review)

Refunds in the repo are **per intent, not per payment**: `payments.refund` has an `intent_id`, `payments.list_open_refunds` joins the intent's captured attempt, and the cap sums captured attempts only (0044). A duplicate payment is stored as a **failed** attempt with `duplicate_capture` and **no capture ledger entry** (0039). Calling `request_refund` for it would refund the original payment and leave the customer double charged. So:
- `payments.refund` gets an explicit `attempt_id` (and the provider payment id) and the executor refunds **that** payment; the cap for a duplicate is its own amount.
- Booking of a duplicate: on detection, **D `pa_escrow_clearing` / C `customer_refund_payable`** (the money did arrive and is owed back, key `dup:{attempt id}`); when the refund is processed, **D `customer_refund_payable` / C `pa_escrow_clearing`**. It never touches `customer_order_liability` or the order.
- Automatic or manual: the refund of a duplicate runs automatically after the amount and order checks, key kind `rd`. That a second payment on an already paid order is auto-refunded by Razorpay is **[U]** (seen only in a search summary), so we never wait for it; if Razorpay refunds it first, our refund call fails as already refunded and the row resolves by fetching `GET /v1/payments/{id}/refunds`.
- Late capture of an order created with `transfers[]` runs the same `refund_with_reversal` helper (B6 item 11), because the transfers exist as soon as the payment is captured.

---

## H. Tax (all `[VERIFY, CA]`; nothing decided here, placeholders stay 0)

What research found, and what is still open:

| Topic | Found | Open |
|---|---|---|
| TCS, CGST s.52 | Statute allows a rate up to 1% on net taxable supplies through an operator; remit within 10 days after month end; GSTR-8 monthly [V snippet]. Current notified rate 0.5% appears on a Razorpay blog, not on a notification I read [U] | Notification number and date; rate; which of Korza and Razorpay is "the operator who collects consideration" when a PA moves the money; PRD 6.3 already assumes 0.5% |
| TDS, 194-O (now Income-tax Act 2025 s.393) | Official TDS table: 0.1% of gross, threshold nil; individual or HUF participant exempt up to ₹5 lakh gross with PAN or Aadhaar; the memo says a payment made directly to the participant is deemed credited by the operator [V snippets] | When the deduction falls due: "at credit or payment, whichever is earlier". **Our ledger credit at delivery may be the trigger, not the release**; base including COD cash; whether the PA is excluded; no-PAN rate |
| Razorpay's role | Route docs say nothing about TCS or TDS, and no official text found says Razorpay deducts either on a transfer. A search summary says Razorpay's terms put 194-O on the marketplace; the page text could not be read [U] | Read the actual merchant terms for Route |
| GST on the Razorpay fee | 18% on fees, ITC with a GSTIN invoice (a vendor blog) [U] | ITC on gateway and transfer fees; `gst_input_on_fees` |
| GST on our commission | No official page found | 18% assumed in PRD 6.3 |

**What each answer changes in the build**
- *Who deducts TCS and TDS:* if Korza, the transfer amount is **net** of both, `tcs_payable` and `tds_payable` are credited at the time the CA names, and filing exports (GSTR-8, Form 26Q) come from those accounts. If Razorpay did it, we would only record. This changes `payments.transfer_plan`.
- *TDS timing:* if at credit, posting moves to `delivered:{shipment}` (already the credit moment) and the seller statement shows it before payout; if at payment, it posts at release.
- *Rates:* config rows `tax.tcs_bps`, `tax.tds_bps` (no values seeded; effective-dated) feed both the order-time transfer and the delivery posting. The parity check (B3) catches a change between the two.
- *GST on fees:* decides the `gst_input_on_fees` account and whether `gateway_fee_expense` is booked net or gross.
- *Segment C sellers* (no TCS, TDS above the exemption): transfer plan reads the seller's segment.
- *Rounding:* 0143 half-up per item stays; the CA's answer may change the rounding of the tax legs.

The existing placeholders (0 for GST on commission, TCS, TDS, tax on the delivery fee, the credit note) are **not removed**.

---

## I. Security and operations

**Keys.** Test and live key id and key secret, and the two webhook secrets, exist only in Supabase function secrets and the worker environment (never in the repo, a log or a chat; the owner creates and enters them; this plan never reads `.env`). Live keys require verified website details [V S-KEYS]. Key regeneration offers "deactivate the old key immediately or within 24 hours" [V], so rotation is a runbook: add the new key to the worker and functions, regenerate with a 24-hour overlap, deploy, confirm no 401, deactivate the old one. Only Owner or Admin roles can reach keys; regenerating needs an OTP [V]. **Restricted (scoped) API keys, sub-user roles, and a source-IP restriction for our calls are not confirmed [U]** (Q22); the page found only offers fixed destination addresses (`prod-api-static.razorpay.com`), which helps an outbound firewall, not Razorpay-side restriction.

**Environment guard.** Key prefix `rzp_test_` or `rzp_live_` must match `APP_ENV` (dev and test refuse live; prod refuses test). The worker and function refuse to start otherwise.

**PCI.** Standard Checkout keeps card entry on Razorpay's script; we never receive or store a card number or VPA (our payload redaction already strips instruments). The SAQ level and Razorpay's attestation are a question (Q23); our own scope claim waits for the answer.

**Webhook hardening.** Raw body; constant-time compare; 256 KB cap; per-IP rate limit at the edge; verify-then-enqueue only; no secret in logs; secret list for rotation; all payloads stored redacted (existing).

**Webhook endpoint.** `prepaid.disabled` only stops **new** intents; payments already in progress still capture through webhooks. No webhook processing is ever behind a kill switch (05 §10: payment webhooks are never shed).

**Circuit breaker (allowed here because a real fallback exists: COD).** Automatic trip of a soft `prepaid.disabled` after N consecutive Razorpay 5xx or timeouts in M minutes, reset **by a human**, with an alert. Thresholds are developer config, no values seeded.

**Audit.** Every money call writes a row (what, key, request id, result code, amount, actor) in a payments action table (the D1 pattern), never the card or account data; admin actions also write `audit`.

**Monitoring and alerts (thresholds are developer defaults, config keys, no business values):** webhook silent for N minutes; webhook queue and DLQ age; `signature_ok=false` count; refunds stuck in `initiated`/`pending` beyond the SLA timer; reconciliation drift above tolerance; held transfers older than `payments.hold_alert_days`; Korza balance under the float; disputes with `respond_by` approaching; linked accounts in `needs_clarification` for days; `payment.downtime.*` events.

**Outage behaviour.** `checkout.disabled` (stops every new order) and `cod.disabled` (stops COD) exist (0119, 0120). **There is no "prepaid off, COD on" switch.** It is added in S2 as `prepaid.disabled` (server-enforced in `place_order`, `checkout_preview` and the pay page, seeded off, same pattern as 0119). Razorpay unreachable: new prepaid orders refused with a plain message and the COD path offered; in-flight `pending_payment` orders expire by the sweeper; webhooks catch up on recovery (24-hour retry window), and the poller covers the rest.

**Runbooks to write (05 §37 lists gateway outage; these are added):**
1. *Stuck payment* (customer debited, order unpaid): fetch order payments; apply through the idempotent apply function; never refund blindly (RULES line 52, banks reverse by themselves).
2. *Double refund suspected:* read `payments.refund` and Razorpay `GET /payments/{id}/refunds`; a second refund needs a different `receipt`, so a real duplicate means our key differed: find why, recover from the customer only with the owner's decision.
3. *Missed webhook / webhook disabled:* re-enable in the Dashboard, run the day's poller, check the DLQ, replay by event id.
4. *Chargeback:* alert, gather delivery proof (OTP, GPS, photo, invoice), respond before `respond_by` (Razorpay's terms are said to allow as little as 3 days [U]), block release, post on result.
5. *Secret rotation* and *key leak* (revoke at once, rotate webhook secret, review the action table).
6. *Held transfer at risk of an unknown maximum* (once Razorpay answers).
7. *Reconciliation break* (existing 05 §31 flow).

---

## J. Build plan: the smallest safe slices

Every slice is behind `payments.pa_provider` and a flag, tested in Razorpay **TEST mode only** until S8, and rolls back by switching the provider row to `mock` (or `prepaid.disabled`). Reserved numbers (parallel-lanes): migrations **0170 to 0189**, `C-166` to `C-175`. Business values are never invented; every limit below is a config key with no seeded row. **S1 to S3 are useful if prepaid ever launches; under P3 (COD-first) they wait unused**, so they are built only when the owner chooses a prepaid path or wants test-mode proof early.

| # | Slice | Needs Razorpay's answer first? |
|---|---|---|
| S1 | Provider interface changes, Razorpay client, webhook receiver, action table | No |
| S2 | Orders and Standard Checkout on the platform account, no split, **model guard** | No (test keys only) |
| S3 | Real refunds, duplicate-payment refund, manual refund list | No |
| S4a | Decrypt service and KMS | No (security build) |
| S4 | Linked-account onboarding | **Yes: Route approved in writing** |
| S5a | Eligibility sweep (fail closed) and payout-mode enforcement | No (needed before S5; can be built early) |
| S5 | Held transfers, release, reversal, converse guard | **Yes** (Q9 to Q13, Q31 to Q33) |
| S6 | One poller job, reconciliation, fee posting, drift alerts | Partly (paths now read) |
| S7 | Disputes (row, block, alert; the desk waits), finance desk lists | Yes (Q30) |
| S8 | Production cutover | All of K1, counsel, CA |

**Changes to the existing interface and RPCs (listed so nobody discovers them mid-build).** `PaymentProvider.createOrder` gains `receipt`, `notes`, `transfers[]`, `attemptNo`; `createRefund` gains `speed`, `notes`, `receipt`, `attemptId`, `wireKey`; `ParsedWebhook` gains `notes`, `receipt`, `providerOrderId` for payments and refunds; `fetchPaymentStatus` returns the captured payment chosen among the order's payments. `api.apply_payment_captured` matches by `pa_provider` plus `pa_order_id` (0039) and keeps doing so, with the unknown-order fallback of D2; `api.apply_refund_processed/failed` get variants that match by wire key or receipt when the Razorpay refund id is not stored (closes the 0044 gap); `payments.refund` gains `attempt_id`, `provider_payment_id`, `wire_key`, `speed`, `awaiting_float`; `payments.payment_intent` gains `pa_attempt_no`.

### S1. Provider interface changes, client, webhook receiver
- **Status (2026-12-16): built in the repo, nothing deployed, no Razorpay call ever made with any key.** Differences from the text below, all logged in C-169: the enqueue goes through `api.enqueue_payment_webhook` (pgmq is not reachable over REST); `parseWebhook` takes the headers because the event id is a header; `verifyWebhookSignature` may be async; the shared client is two byte-identical copies guarded by a test; `payments.webhook.max_body_bytes` is enforced in the enqueue function (default and ceiling 256 KB) and the Edge Function additionally honours a lowering `PA_WEBHOOK_MAX_BODY_BYTES`; live keys are refused outright by `guardKeyId` until S2. Fixtures use the official payload pages; `[UNVERIFIED]` points (notes echo, duplicate-receipt error text, list order of an order's payments) are marked in `razorpay-provider.ts`.
- **Scope:** `RazorpayProvider` in `apps/worker/src/payments/adapters/` implementing the changed `PaymentProvider` (above); the shared tiny HTTP client (plain `fetch`, Basic auth, Web Crypto HMAC, no new dependency, same file used by the Edge Function and the worker, with a parity test); Edge Function `pa-webhook` (verify on the raw text, 256 KB cap, enqueue raw text and headers, 5xx on enqueue failure, 200 inside 5 seconds); env guard for key prefixes; fixtures from the docs' payload shapes.
- **Migrations:** `0170` drops the `pa_provider` default (provider always explicit) and adds `payments.provider_action` (key unique, kind, status intended/done/failed/unknown, wire key, request hash, Razorpay id, result code; insert-only except status). **Config:** `payments.pa_provider` (exists), `payments.webhook.max_body_bytes`.
- **Tests (money path):** signature on the raw body and on a re-serialised body (must fail); duplicate event id; out-of-order sequences (refund before pending, captured before failed); old and new secret during rotation; oversized body; enqueue failure returns 5xx; the wire-key unit test over every existing business-key shape (D1). pgTAP for the action table.
- **Test mode can verify:** signature and event shapes from real Dashboard test webhooks. **Live only:** webhook IP behaviour, retry and auto-disable.
- **Rollback:** provider row stays `mock`; the function can stay undeployed.

### S2. Orders and Standard Checkout, platform account, no split
- **Status (2026-12-17): built in the repo, nothing deployed, no Razorpay call ever made.** Migration is `0184` / C-184 (0171 was taken by hyperlocal, 0182 by hyperlocal screens, 0183 is S3). Edge Function `create-payment-order` has two actions, `create` and `confirm` (the success-callback fast path), one deployment with `verify_jwt` on. `prepaid.disabled` is enforced at `create_payment_intent` and the first provider order, not inside `place_order` / `checkout_preview` (deviation, C-184 (c)). The model guard is three DB locks on a key mode the function reports (C-184 (b)). Storefront: `/pay/{order}` shows Standard Checkout when the database provider is razorpay and the mock page only under `PAYMENTS_MOCK_ENABLED` with provider mock; checkout.js loads only on the pay page; Checkout's `timeout` = seconds left minus the margin; WebView / standalone PWA use `callback_url` + `redirect: true` through `/razorpay-callback/{order}` (a cross-site POST carries no session, so it only forwards the three fields to the signed-in pay page); the pay page has a REPORT-ONLY CSP whose Razorpay origins are `[UNVERIFIED]`. Owner steps: `docs/runbooks/razorpay-test-mode-checklist.md`. Spec `tests/e2e/razorpay-checkout.spec.ts` skips without `RAZORPAY_KEY_ID`; not run.
- **Scope:** EF `create-payment-order` (reuses the Razorpay order for retries, attempt counter, amount from the intent, `notes {korza_intent_id}`, action row, `GET /v1/orders?receipt=` recovery); storefront pay page on Checkout behind the provider (the mock page stays under the dev flag); success hint plus the fast path with its four checks; `timeout` from the reservation hold; WebView/PWA redirect mode; CSP; **`prepaid.disabled`** (new flag, same pattern as 0119, stops new intents only); capture through the **existing** `apply_payment_captured`.
- **Model guard (new, DB-enforced):** `api.create_payment_intent` refuses provider `razorpay` with a **live** key unless an approved config row `payments.model` names the model (`route`, enabled only after S5 is live, or `two_step` with a recorded counsel sign-off). S1 to S3 on a live key alone would be P2 (customer money in Korza's account with no hold), so the database, not a checklist, forbids it. Test: no row, no live payment.
- **Migrations:** `0171` (`create_payment_intent` provider branch and guard, `prepaid.disabled` row, `pa_attempt_no`, `api.get_payment_state(order)`). **Config:** `payments.checkout.methods` (no value until PHASES §15 #98), `payments.checkout.timeout_margin_seconds`, `payments.model`.
- **Tests:** the 05 §37 replay and duplicate-webhook set against captured, failed, late and mismatch; two payments on one order; client amount tampering; reservation expiry versus a late payment; each of the four fast-path checks; the model guard; browser spec against hosted dev with test cards and `success@razorpay` / `failure@razorpay` (run by hand).
- **Test mode can verify:** card, UPI, netbanking happy paths and failures; webhook-driven capture; late capture by delaying the webhook. **Only real devices and live money:** UPI intent apps, WebView, PWA, 3-D Secure variety, bank timeouts, saved cards and tokenisation. Test mode treats a cancelled payment as successful [V], so cancellation is never proved there.
- **Rollback:** `prepaid.disabled` on, or provider to `mock`.

### S3. Real refunds
- **Scope:** `createRefund` (wire key as header and receipt, notes, speed), `fetchRefundStatus`, refund webhook matching by receipt and `notes.korza_refund_id` (the 0044 gap), the **duplicate-payment refund** (G3, `attempt_id`, its own booking), the `manual` path for a failed refund or a payment over 6 months, a **finance-desk list and runbook for `manual` refunds**, speed config, removal of the dev mock refund cron from production paths; the `refund_with_reversal` helper exists here as a stub that only refunds (no transfers yet) so S5 can add reversals without touching callers.
- **Migrations:** `0172` (match-by-wire-key variants, refund columns above, duplicate booking). **Config:** `payments.refund.speed` (`normal` or `optimum`, no value until #96).
- **Tests:** duplicate refund call with the same header and body (one refund); crash between Razorpay's answer and our write; `refund.created` and `refund.processed` arriving before `mark_refund_pending`; refund above captured; refund after a partial refund; the cap under concurrency; a duplicate payment refunded without touching the original order's books; the 0132 to 0135 pgTAP suites rerun on the new path.
- **Test mode can verify:** normal refund and its webhooks, insufficient-balance error text if reproducible. **Not shown in test mode [U]:** instant refund and its fee, refund of a payment that has transfers, failure causes.
- **Rollback:** executor skips Razorpay and sets `manual`.
- **Built (2026-12-17, migration 0183, DBSCHEMA C-183; nothing deployed, no Razorpay call ever made):** `RazorpayProvider.createRefund` (wire key as header and receipt, `notes.korza_refund_id`, speed from the approved row `payments.refund.speed`, nothing sent when no row), `findRefund` (resolves an unknown outcome by FETCHING, never a blind retry), error mapping (insufficient balance to `awaiting_float`, old or non-refundable payment to `manual`), `provider_action` around every call, the executor picks the provider by the intent, the mock path and its dev cron untouched, `api.apply_refund_event` (the 0044 gap), duplicate-payment refund, the Finance > Refunds tab and `docs/runbooks/manual-refunds.md`, and the `refund_with_reversal` stub in the worker. **Corrections to this section:** the migration is 0183 (0172 went to hyperlocal); `awaiting_float` is a column, not a status; the stub lives in the worker executor, the one place every refund reaches the provider. **Not run:** pgTAP `payments/007` and the 0132 to 0135 suites (no local database), any Razorpay test-mode call. The refund-error text patterns are [UNVERIFIED] until test mode shows the real wording.

### S4a. Decrypt service and KMS (security build, no Razorpay call)
Section F2, including the key-policy restriction, the function-to-function secret, the decrypt cap and alert. Gate: threat note, owner approval, the audit and no-log tests. **Nothing real is entered into KYC before it ships.**
- **Built (2026-12-16, migration 0180, DBSCHEMA C-180; nothing deployed, no AWS call ever made):** `_shared/kms.ts` (KeyWrapper, local and AWS KMS wrappers), `aws-sigv4.ts`, `kyc-envelope.ts` (v2), `kyc-decrypt.ts` (`decryptKycField`), `internal-auth.ts`, `api.kyc_decrypt_grant` with audit row, per-minute cap and burst alert, `encrypt-kyc-field` on the wrapper (prod requires KMS and refuses a KEK in the environment), tests (no plain value in any logger, context binding, fake KMS), `docs/runbooks/kms-setup.md`, `docs/runbooks/kyc-decrypt-threat-note.md`. **Differences from the text above:** the migration is 0180 (0172 to 0174 were taken by hyperlocal); the RPC lives in the `api` schema because the Edge Function reaches the database over REST; KMS Encrypt/Decrypt of a local DEK with the seller and field in the encryption context (not GenerateDataKey); a refusal for the cap is an answer, not an error; **the gate is still open**: the owner must approve the threat note and do the AWS steps before any real PAN or bank number is entered. Not done here: the `razorpay-link-seller` function itself (S4), the worker signer call, an alert consumer for `payments.kyc_decrypt_burst`.

### S4. Linked-account onboarding (after Route approval)
- **Scope:** `payments.linked_account` with the extra states, worker job `link-approved-sellers`, EF `razorpay-link-seller`, product config `PATCH`, webhooks plus poll for state, seller and admin wording, `prepaid_available` per shop **enforced in `place_order` and `create_payment_intent`**, 24-hour cooling, bank-change `PATCH` after finance verification and the release block, payload edge cases (F2).
- **Migrations:** `0173`, `0174` (table, RPCs, `payments.linked_account.manage` key, `checkout_preview` field, `prepaid_unavailable_shop`). **Config:** `payments.linked_account.cooling_hours` (24 is documented [V]).
- **Tests:** pgTAP (service-only reads, audit row, state machine, one row per seller, server-side refusal after a suspension between preview and payment); unit tests for payload building with fake values; no value in logs; resubmission; email conflict; a seller in every F4 state.
- **Test mode can verify:** penny testing and linked-account use are said to work in both modes [V]; transfers, holds, reversals in test mode are **not stated [U]** (Q5, Q18).
- **Rollback:** stop the job; sellers stay `not_created`; prepaid unavailable for them.
- **Built (2026-12-17, migration 0197, DBSCHEMA C-197; in the repo, NOT applied, nothing deployed, no Razorpay call ever made; every provider field name is [UNVERIFIED]):** `payments.linked_account` and `linked_account_event`, the `la` action kind, the claim / begin / action / record / finish / apply-event / poll RPCs, the model guard `parties.route_in_force()` (nothing changes unless provider razorpay AND an approved `payments.model` = route), `prepaid_unavailable_shop` in `place_order`, `create_payment_intent` and `checkout_preview`, the key `payments.linked_account.manage`, Edge Function `razorpay-link-seller` (`supabase/functions/razorpay-link-seller/`: signed internal token plus service-role bearer, `decryptKycField` for PAN and bank, intent row before every call, `outcome_unknown` stops and asks a person), worker job `link-approved-sellers`, the `product.route.*` / `account.*` webhook branch in the payments consumer (kind `account`), poller handler `linked_accounts`, admin Finance tab Linked accounts and the seller Payments notice (en, hi). **Differences from the text above:** 0197 not 0173/0174; staff retry needs a confirmation after an unknown outcome; staff can attach an account found in the provider dashboard; only individual PANs (4th letter P) are linked automatically; the profile category, subcategory and business type are approved config rows with no default. **Not done:** the stakeholder PATCH step (reserved, unused), a consumer for the outbox event, the bank-change release block (S5), a storefront line naming the blocked shop (the database returns it in `switches.prepaid_blocked_sellers` and the error hint), any live or sandbox check. **Owner steps before a sandbox run:** keys, `INTERNAL_FUNCTION_HMAC_SECRET` on the worker and the function (same value), the KMS steps of S4a, then the approved config rows (two different people).

### S5a. Eligibility sweep and payout-mode enforcement (can be built before Route is answered)
- **Scope:** the sweep that sets `settlement_eligible_at` (C1, fails closed); `payments.payout_mode` per seller; refusal of prepaid money in `seller_request_settlement`, `admin_settlement_decide`, `admin_record_payout`, `admin_net_receivable` for a `route` seller; `finance_json.available_paise` excluding held amounts; the daily invariant check.
- **Migrations:** `0175`. **Config:** `payments.release.enabled` (no row = OFF), `returns.window_days` (exists as a decision, #61).
- **Tests:** no window row = never eligible; an open return blocks; the double-payout test (seller requests a manual payout of a shipment that has a held transfer: refused); the invariant on generated data. It also benefits the manual rail (a payout request before the window closes).
- **Rollback:** the sweep is read-only until `payments.release.enabled` is on.
- **Built (2026-12-16, migration 0175, DBSCHEMA C-170, PHASES §15 #104):** as written, with these deviations: B6 item 9's "refuse prepaid money" is implemented as "refuse held money" (`route_managed`) because the hold marker `payments.shipment_hold` is the only thing that tells held prepaid money from money that stays on the manual rail; the marker table is the minimal stand-in for `payments.transfer` and nothing writes it until S5; a `pickup_rejected` return does not block release; the sweep marks prepaid shipments only; the daily invariant is `held <= payable` and `held + open requests <= payable`. pgTAP `payments/005` written, not run (no local database).

### S5. Held transfers, release, reversal, converse guard
- **Scope:** `payments.transfer` with the state machine (C2), `payments.transfer_plan(order)` calling the shared net function, order creation with `transfers[]` and `on_hold: true` (one transfer per shipment, no transfer below the minimum or at zero), the release job, `refund_with_reversal` completed (reversal, confirmation, refund, compensation), poller handlers for `settlement_status` and `amount_reversed`, ledger entries `rel:{transfer id}` and `trfrev:{action id}`, parity check, dispute and return blocks, the converse guard (C3).
- **Migrations:** `0176` to `0178`. **Config:** `payments.hold_alert_days` (developer default 20), `payments.transfer.min_paise` (no value), `payments.max_transfers_per_order` (no value), `payments.release.max_hold_days` (no value until Razorpay answers).
- **Tests (money path):** parity between `transfer_plan` and `finance_on_delivered` over generated orders **with non-zero tax and commission rates** (property test, to the paisa, same style as the fee-engine parity test); sum of transfers never above the captured amount; a crash at each step of release and of reversal (no double reversal); multi-seller partial refund; reversal impossible; compensation after a failed refund; a changed tax rule between order and delivery; concurrent release workers; **release versus refund versus claim versus dispute interleavings under the locks**; release attempted with a bank change pending; the converse guard fires on a transfer that is `settled` at Razorpay.
- **Test mode can verify:** order with transfers and hold, `PATCH` release, reversal, only if Route works in test mode **[U]**. **Live only:** real settlement timing, UTR, bank credit to a linked account, behaviour at the unknown maximum.
- **Rollback:** `payments.release.enabled` off (transfers keep holding, nobody is paid early); new prepaid orders stop (`prepaid.disabled`); switching new orders to the platform-account path is P2 and the model guard forbids it.
- **Built (2026-12-17, migrations 0201 and 0202, DBSCHEMA C-201 and C-202; in the repo, NOT applied; nothing deployed, no Razorpay call ever made, pgTAP `payments/010` written and not run):** `payments.transfer` (11 states, guard trigger, one live order transfer per shipment), `transfer_event`, `transfer_reversal`; one net function `parties.shipment_net_parts` read by both the delivery posting and `parties.transfer_plan` (parity test in pgTAP and `tests/property/transfer-plan.parity.test.ts`); order payload with `transfers[]` and `on_hold:true` only when the approved `payments.model` row is `route` (Edge Function `create-payment-order`; all Route field names `[UNVERIFIED]`); release job (`api.transfer_release_*`, `PATCH on_hold=false`, entry `rel:{id}` pending then posted when the recipient settlement is settled); `refund_with_reversal` completed (reversal row sent only after the observed amount is checked, `trfrev:{reversal id}` recovery entry only after a release, refund after a refused reversal still goes from Korza's balance with a critical flag); converse guard (a held transfer shown as moved becomes `unknown` and is never reversed on a guess); poller handlers `transfers` and `transfer_release`; topup of the platform-funded coupon part as a direct transfer at release; admin finance "Held and disputes" lists transfers with retry, cancel and acknowledge (reason required, finance desk, AAL2); kill switch `payments.release.disabled` (seeded off). **Defaults chosen without the owner (flip by config, all `[TBD]`):** an open return blocks release; a rejected return that staff can still overrule blocks until it closes (optional `payments.release.rejected_return_max_days`); an open grievance does NOT block (`payments.release.block_on_grievance`, single rule `parties.release_block_policy()`); chargeback bearer stays platform. Config keys with developer defaults and no seeded row: `payments.transfer.min_paise` 100, `payments.max_transfers_per_order`, `payments.transfer.planned_cancel_days` 5, `payments.hold_alert_days` 20, `payments.release.stuck_days` 2. Depends on S4's linked account through the defensive `parties.seller_linked_account` (returns null until `payments.linked_account` exists, so no plan is possible and nothing is offered).

### S6. One poller job, reconciliation, fee posting, drift alerts
- **Scope:** the single poller (D4) and a daily and intraday reconciliation using the recon API [V S-RECON]; `recon_run` and `recon_break` (05 §31); fee entries from the recon rows; `bank_operating`, `gst_input_on_fees`; held-transfer aging; the payout-mode invariant.
- **Migrations:** `0179`. **Equation (corrected):** `pa_escrow_clearing` = Korza's Razorpay balance (estimated from the recon report; no PG balance API was found) **+ every non-reversed transfer, held or in flight** (released but not yet confirmed counts). Matched by payment id, refund id, transfer id and settlement id/UTR. A break opens a finance ticket with the amount and a suggested fix (a posted adjustment with maker-checker). Tolerance for money is zero.
- **Built (2026-12-17, migration `0193`, DBSCHEMA C-193; in the repo, NOT applied, pgTAP `payments/008` written but not run, no Razorpay call made):** the recon tables and evaluation, `pgfee:` and `pasettle:` posting, `recon_stale` alert, DB-held poller lease and schedule, worker handlers for the open-intent poll and the reconciliation, admin read RPCs. **Deviations:** the number is 0193 (not 0179); functions are in `parties` and `api`; the refund executor stays on its own loop; transfer matching, `trffee:`, held-transfer aging and the payout-mode invariant wait for S5 (the invariant already exists in 0175); no adjustment or break screen (S7 lists them). The `credit` net-of-fee formula and `skip` paging are [UNVERIFIED] until the first test-mode day.
- **Tests:** seeded breaks of each kind; a pending release; a day with no data; a duplicate payment.
- **Rollback:** disable the job; the money path depends on it only for "seller paid" confirmation, which is also read by the S5 poller handler.

### S7. Disputes and finance desk lists
- **Scope (reduced):** `payments.dispute` row from the webhooks, the release block, the alert with `respond_by`, ledger on `lost` (B3); finance-desk **lists** (transfers, held amounts and ages, disputes, breaks, manual refunds). **The dispute response desk and evidence pack wait until the first real chargeback.**
- **Migrations:** `0180`. **Config:** `payments.dispute.alert_hours`.
- **Test mode can verify:** only if disputes can be simulated **[U]**; otherwise live only, rarely.
- **Built (2026-12-17, migration 0192, DBSCHEMA C-192; nothing deployed, no Razorpay call ever made):** `payments.dispute`, `api.apply_dispute_event` (six events, any order, forward-only, final answers sticky with `needs_review` on a conflict), the `open_dispute` release blocker, the lost posting `dispute:{id}:lost`, the outbox alerts and the hourly near-deadline job (`payments.dispute.alert_hours`, developer default 72), the worker's dispute parsing, and in admin Finance an Alerts tab (refunds waiting for float or by hand, payout invariant breaks, KYC decrypt refusals, disputes needing action; the count is on the tab) and a Held and disputes tab. **Differences from the text above:** the migration is 0192 (0188 and 0189 went elsewhere, the plan said 0180); the lost posting is per order and platform-borne only (the seller-bears leg and the transfer reversal wait for S5 and PHASES §15 #95); transfers and reconciliation breaks are `{available:false}` extension points until S5 and S6; the webhook page for dispute payloads was not read, so the shape (`payload.dispute.entity` with `payload.payment.entity` beside it) is **[UNVERIFIED]**. **Built later (0204, C-204):** the dispute desk with an evidence pack and notes (nothing is sent to Razorpay; staff answer in the dashboard and record it). **Not built:** submitting evidence through the API. **Not run:** pgTAP `payments/008` (no local database), any Razorpay test-mode dispute.

### S8. Production cutover checklist
1. Razorpay live account activated (company documents, website policy pages, bank); live keys created by the owner; live webhook set with its secret; secrets entered by the owner in Supabase and the worker (never pasted in chat).
2. Written answers to **all** K1 questions stored under `docs/` and linked from LAUNCH-READINESS; counsel opinion on the chosen path; CA answers for H.
3. Route approved in writing (or P2 signed off by counsel, or P3 chosen). `payments.model` approved row created by two people.
4. GST/TCS/TDS rows filled and approved; `0` placeholders removed only by that decision (never silently).
5. A live **₹1 order** then a ₹1 refund by the owner with a real card and a real UPI app; a ₹1 order from a linked test seller released and settled (UTR seen); reconciliation clean for 7 days at small volume.
6. `payments.pa_provider` = `razorpay` as an approved row (two people in production); `PAYMENTS_MOCK_ENABLED` unset; the env guard confirmed.
7. Alerts live and a rehearsed runbook for each of I.1 to I.7; a chargeback drill is a paper drill.
8. Rollback rehearsal: `prepaid.disabled` on means COD-only; switching back to `mock` is impossible in production by design.


**Built for S8 (migration 0203, DBSCHEMA C-203; written, not run on any database, no Razorpay call):** the cutover runbook `docs/runbooks/razorpay-cutover.md` (steps C01 to C16, incident runbooks I.1 to I.7, rollback, day-1/7/30 watch list, Razorpay-is-down page), the read-only `api.admin_payments_go_live_checks()` and an admin Finance "Go-live" tab, a database latch that makes the mock provider impossible in production (it was not enforced before), the production-only live-key guard, pgTAP `payments/011_cutover_rehearsal` and the worker test `apps/worker/src/payments/rehearsal/cutover-rehearsal.test.ts`. Still the owner's: keys, the written K1 answers, the CA's tax rows, the two-person config rows, the live Rs 1 steps.

---

## Edge-case catalogue (what could go wrong, and where it is handled)

1. Payment captured, our webhook consumer down for hours → poller by order; Razorpay retries 24 hours; webhook auto-disabled after 24 hours of failures (alert, re-enable) (D2, D4).
2. Webhook arrives before the order row stores `pa_order_id` → match by the payment's `order_id`; if unknown, `GET /v1/orders/{id}` and match the order's `notes.korza_intent_id`; no match is recorded and flagged, never applied (D2). Payment `notes` are not relied on.
3. `payment.failed` after a later `payment.captured` for the same order (a retry) → state machine ignores a failure after a capture; attempts are separate rows.
4. Two payments on one order, both captured → `one_capture_per_intent`; the second is refunded **as its own payment** (attempt-level refund, own booking via `customer_refund_payable`, G3); the original order's books are untouched.
5. Late bank authorisation up to 3 days after the order expired → capture under auto-capture, then the existing late-capture refund (E, G3).
6. Customer pays after our reservation expired → late-capture re-reserve or refund (exists, 0039).
7. Crash between the refund API answer and our write → webhook matched by `notes.korza_refund_id`; retry of the call is safe by the header and receipt (D1, S3).
8. Refund `409` while the first request is processing → wait, fetch, never create a second one.
9. Any refund of a payment with transfers → `reverse_all` is not used; per-shipment reversal, confirmation, then refund (G2, B6 item 11).
10. Reversal retried blindly → would double-reverse; action row and `amount_reversed` check (D1).
11. Transfer sum above captured amount (platform-funded coupon) → direct transfer at release (B6.1).
12. Transfer to a linked account younger than 24 hours → fails; `prepaid_available` gate (F4).
13. Linked account `suspended` while transfers are held → release blocked, finance alert, orders still deliverable; decision for sellers is a finance process.
14. Seller changes bank during the hold → release blocked until verified at both ends (F3).
15. Seller account closed during the hold → money stays held; refund-to-deposit rules (PRD 5.1) decide; nothing is paid to a closed account.
16. Return opened during the hold → release blocked; return refund reverses the transfer first.
17. Return accepted after release, seller out of balance → `seller_payable` negative (G2).
18. Dispute opened during the hold → release blocked; `respond_by` alert (S7).
19. Razorpay holds Korza's own settlement for risk → cash low; refunds need float (B6.7).
20. Refund older than 6 months → `manual`.
21. Instant refund falls back to normal → customer message changes on `refund.speed_changed`.
22. Order receipt over 40 characters or hyphenated UUID → use compact hex (D1).
23. Duplicate order creation after a lost response → 400 duplicate; fetch by receipt or new attempt receipt; orphan Razorpay order is harmless.
24. Webhook secret rotated while retries are in flight → secret list.
25. Live key in dev or test key in prod → refuse to start (E).
26. Checkout script blocked by CSP or an ad blocker → clear error, COD offered, no state change.
27. Customer closes the modal after a UPI collect request was sent → payment can still succeed later; `ondismiss` is not a failure; the poller and webhook decide.
28. Test mode shows a cancelled payment as successful → never use test mode to prove cancellation handling.
29. A payment not created through our order (dashboard-made or foreign) → webhook has no matching intent: recorded and flagged, never applied.
30. Currency or amount tampering at the client → amount is read from our intent; mismatch result exists.
31. The webhook for a different mode (test event to a live endpoint) → separate secrets make the signature fail.
32. Clock skew: no timestamp is used, so none matters.
33. TCS or TDS rule changes between order time and delivery → parity check blocks release for finance to decide (B3).
34. Rounding mode (0143) differs between order time and delivery → same check.
35. A seller approved but never activated at Razorpay → can list, COD only (F4).
36. Fee changes in Razorpay's plan mid-month → fees are booked from settlement reports, not from a table.
37. A coupon changes seller net after order creation (not possible by design: commission and discount are snapshotted) → the parity check proves it.
38. COD receivable bigger than the held transfer → reverse only up to the transfer; the rest stays a receivable (B6.4).
39. Webhook flood or junk bodies → 256 KB cap, signature check before enqueue, rate limit, no DB write for a bad signature except a capped evidence counter.
40. Region note: the refund idempotency page lists India and Malaysia editions; confirm the India behaviour in test (Q14).

41. **Manual rail pays money that is also in a held transfer** → `route` sellers are refused prepaid money in the four finance RPCs; `available` excludes held amounts; daily invariant (B6 item 9, S5a).
42. **Release fires with no return-window setting** → never eligible; release flag OFF by default (C1).
43. **Razorpay releases or reverses a held transfer by itself** (unknown maximum, support action) → converse guard pages within a day (C3).
44. **Release meets a refund, claim or dispute in flight** → row and advisory locks; any non-terminal action blocks; amount recomputed at release (C2).
45. **Bank changed between release pick and `PATCH`** → release blocked from the change request until the penny test confirms; bank id recorded on the transfer (C2).
46. **Seller suspended at Razorpay between preview and payment** → server-side `prepaid_unavailable_shop`; order stays `pending_payment`; COD offered (F4).
47. **Seller share under the minimum, or zero** → no transfer, accrues in `seller_payable` (B6 item 10).
48. **Reversal succeeded, refund then failed** → restore by direct transfer with its own key (B6 item 13).
49. **Refund while the Razorpay balance is short** → `awaiting_float`, SLA timer paused, alert; reversal first so the balance recovers (B6 item 7).
50. **Duplicate payment refunded against the wrong payment** → refunds carry `attempt_id`; the cap is the duplicate's own amount (G3).
51. **Two seller emails equal** → Razorpay refuses the second linked account; the seller is asked for a distinct email (F2).
52. **Webhook enqueue fails** → function returns 5xx, Razorpay retries; never a 200 on failure (D2).
53. **Live key used by S1 to S3 alone** (that is P2) → the database refuses a live payment without the approved `payments.model` row (S2).
54. **Our idempotency keys longer than Razorpay's limits** → wire keys of 34 characters derived from the business key (D1).
55. **Success-callback endpoint abused to trigger captures** → four checks and rate limit (E).
56. **Customer data sent to Razorpay beyond need** → optional prefill only, ids in `notes`, no addresses or contents (E).

---

## K. What must be obtained

### K1. Written questions for Razorpay (each answerable by yes, no or a number)

Closed by the second research pass and no longer asked: orders can be fetched by receipt and `unique_receipt` is not a parameter [V]; refund fees (normal refunds are free, the fee and tax on a captured payment are not reversed, an instant refund has a fee returned on fallback) [V]; the recon API path and fields [V]; insufficient balance makes a refund fail with an error [V]. Still open, 40 questions:

| # | Question | Why it matters |
|---|---|---|
| Q1 | We are a pre-revenue marketplace with no GST-3B turnover. Does the first-year self-declaration qualify us for Route in Live mode, and what turnover figure may it declare? | Decides P1 |
| Q2 | Is a seller treated as the party that "directly interfaces with the customer" when Korza runs the storefront? What wording do you accept for the use-case confirmation? | Payer-Payee Transparency |
| Q3 | Can we apply and be approved before we have live customers? How many days after submission? | Timeline |
| Q4 | If Route is refused, may we reapply mid-year once turnover exceeds ₹40 lakh? | Plan B timing |
| Q5 | Is Route available in Test mode on our new account, including transfers, holds and reversals (linked accounts and penny testing are said to work in both modes)? | What slices can be tested |
| Q6 | Is the two-step flow (settlement to us, then payouts to sellers) permitted for a marketplace under your terms, and does Razorpay consider it compliant with the RBI PA directions? In writing. | P2 and counsel |
| Q7 | Does RazorpayX Payouts need extra approval for payments to many third-party sellers? | P2 |
| Q8 | Can COD and seller security deposits stay entirely outside Razorpay with no contractual limit? | PRD 6.4 |
| Q9 | What is the maximum number of days a transfer can stay on hold (`on_hold: true`, no `on_hold_until`)? | Release design |
| Q10 | What happens when that maximum is reached: auto-release to the seller, auto-reversal to us, or an error? | Safety |
| Q11 | For API-created linked accounts, after a hold is lifted, is settlement the next working day or the account's own cycle, and how many days is that cycle? Can we set it to the shortest allowed? | Seller wording |
| Q12 | Is Direct Transfers enabled on our account? Is there a time limit between capture and `POST /payments/{id}/transfers`? | Coupon top-ups, S5 |
| Q12b | Does a held transfer keep the seller share out of our own settlement (so the money never reaches our bank)? | The core Route safety claim |
| Q13 | Can a held transfer be partially reversed to the platform balance, repeatedly, before release? | Netting, reserve |
| Q14 | How long is an idempotency key remembered for refunds, direct transfers and payouts, does it work in Test mode, and what is the maximum length of the refund header and of the refund `receipt`? Does the India edition apply? | D1 |
| Q15 | Can a linked account be created through the API with nothing done by the seller on Razorpay? What is accepted for sole proprietors and sellers without GSTIN (PAN kinds, stakeholder)? What is the rejected state and how is it re-submitted? Does the penny test apply to API accounts, and how long does activation take? | F1, F2 |
| Q17 | Are `product.route.*`, `transfer.*` and `settlement.processed` sent to our platform webhook for linked accounts, or only to the linked account? Is there any event when a linked account's settlement is paid? | D3 |
| Q18 | Which are testable in Test mode: instant refunds, a refund of a payment that has transfers, disputes? | Verification plan |
| Q19 | Does `settlement.processed` mean the bank credit or only initiation? Does the settlement `fees` field really stay zero for Razorpay-settled amounts? | S6 |
| Q21 | When our balance is short, is the refund request rejected only, or queued? Is there an API for the payment-gateway balance (not RazorpayX)? | Float |
| Q22 | Do you offer restricted API keys, dashboard sub-user roles, and a source-IP restriction for API calls? | I |
| Q23 | What is the PCI-DSS SAQ level for Standard Checkout, and can you give the attestation? | I |
| Q24 | Saved cards and RBI tokenisation, UPI intent, UPI QR, EMI and wallets: on by default for our account? The exact CSP origin list for `checkout.js`? | E |
| Q25 | Is there a per-linked-account fee, a limit on the number of linked accounts, or a batch-onboarding limit? | Cost |
| Q26 | What happens to a linked account's data when we close a seller? Is there a suspend or close API? | Erasure |
| Q27 | The full rate card: MDR by method, platform fee, transfer fee percentage and minimum, instant refund fee, instant settlement fee, penny-test fee. | B4 |
| Q28 | Is the transfer fee returned when a transfer is reversed? | B4 |
| Q29 | May fee rates change, and with how much notice? | Contract |
| Q30 | Who bears a chargeback on a payment whose transfer was already settled to a linked account, what is the response deadline in days, and does a lost dispute debit our balance or the linked account? | S7 |
| Q31 | Does `reverse_all: true` on a partial refund of a single-account payment reverse the transfer pro rata or in full? | G2 |
| Q32 | How many transfers may one order or one payment carry? | B6 item 12 |
| Q33 | What is the minimum transfer amount, in paise or rupees? (The pages say 100, ₹100 and ₹1.) | B6 item 10 |
| Q34 | Does a Razorpay order expire, and can it be closed or cancelled by API? | E |
| Q35 | Does `refund.created` carry our `receipt` and `notes`? Does `payment.captured` carry the order's `notes`? | D2 |
| Q36 | Does a second successful payment on an already paid order get auto-refunded, and in what time? | G3 |
| Q37 | Is `reference_id` on `POST /v2/accounts` unique, and can an account be looked up by reference or email? | D1 |
| Q38 | Does the same email on two linked accounts always fail? Is there a supported way for one owner with two shops? | F2 |
| Q39 | What is the maximum page size for listing transfers and refunds, and is there a numeric API rate limit for our account? | D4 |
| Q40 | Does the `payment.captured` payload carry `fee` and `tax` for the payment? | B3 |

(Numbers Q16 and Q20 were closed; they stay unused so references in older text still point at nothing.)

### K2. Decisions for the client (PHASES §15 #93 to #103 and CLIENT-DECISIONS E; recommendation in italics)

| Row | Decision | Recommendation |
|---|---|---|
| #93 | Payment path after Razorpay answers: Route, two-step, or COD-first | *Send Q1 to Q8 (and the rest of K1) now; build S1 to S3 in the meantime; decide when the written answer exists. If Route is refused, COD-first (P3) unless counsel clears P2* |
| #94 | Who bears Razorpay's fee, the transfer fee and GST on both (platform or seller) | *Platform bears the gateway fee at launch; transfer fee passed on only if the fee engine and statements show it* |
| #95 | Who bears a chargeback (platform, seller, split by fault) | *Seller if proof of delivery is missing or the seller was at fault, platform otherwise; written in the seller agreement* |
| #96 | Refund speed (normal 5 to 7 working days or instant) and customer wording; who pays an instant fee | *Normal speed, with wording that separates "sent" from "in your account"; instant for failed deliveries only if the fee is small* |
| #97 | Release rule: delivered plus return window days (`returns.window_days` is still open, #61), and the day-40 forced release of PRD 5.7 item 3 | *Drop the forced release and keep "day 40" only as an alert: with an indefinite hold it would pay sellers while a return can still open, and it exists only because of a vendor limit Razorpay has not stated (Q9, Q10). Revive it with a reserve only if Razorpay names a maximum. The PRD changes only when the client decides* |
| #98 | Methods: UPI, cards, netbanking, wallets, EMI, saved cards; international cards off | *UPI, cards and netbanking; no EMI or wallets at launch; international off* |
| #99 | Prepaid for sellers without an active linked account | *COD only for that shop; mixed carts show which shop blocks prepaid* |
| #100 | Counsel opinion on holding funds (P2) and on COD plus deposits staying outside | *Commission it now; it is cheap relative to the build* |
| #101 | CA answers listed in H (TCS operator, rates, TDS timing, GST on fees and commission) | *One short written brief to the CA built from H* |
| #102 | KMS and decrypt service (S4a) and when real PAN and bank numbers may be entered | *Build S4a before any real KYC; keep the dev-key rule until then* |
| #103 | Float and alert thresholds (minimum Razorpay balance, hold-age alert days) | *Developer defaults first, owner confirms after week one of test traffic* |

### K3. Only the owner can do

1. Create the Razorpay account and complete its business KYC (company documents, website policy pages Terms, Privacy, Refund, Shipping, Contact; the exact list is not on an official page I read [U]).
2. Submit the Route application and the use-case confirmation, and send K1.
3. Create test keys now and live keys later; create the test webhook and later the live webhook in the Dashboard; set their secrets.
4. Enter all keys and secrets into Supabase function secrets and the worker environment. **Nothing secret goes into chat, the repo or a log.**
5. Decide K2 and commission counsel and the CA brief.
6. Real-device payments for S2 (UPI apps, WebView) and the live ₹1 order and refund for S8.

---

## L. Review round (2026-12-16): what changed after two independent reviews

Two fresh agents reviewed this plan: a red team against the repo (40 findings, 4 blockers) and a fact-check of open items against official pages. What changed:
- **Added:** the eligibility sweep and its fail-closed rule (slice S5a); exclusive payout rail per seller with a database-enforced invariant; the converse guard against Razorpay moving a held transfer on its own; the per-transfer state machine and locks; netting rule for Route sellers; attempt-level duplicate-payment refunds; compensation after a failed refund; DB-enforced model guard on live keys; wire keys within Razorpay's length limits; server-side prepaid enforcement; linked-account payload edge cases; a reduced S7 (the dispute desk waits for a real chargeback); one poller, one action table.
- **Corrected:** receipt handling (`unique_receipt` does not exist; `GET /v1/orders?receipt=` does); payment `notes` are not relied on for matching; `reverse_all` is not used; the minimum-transfer figure is ambiguous across Razorpay's pages and is a config plus a test-mode probe; refund fees (normal refunds free, fee not reversed); recon API paths now known; the reconciliation equation counts released-but-unconfirmed transfers; several [V] tags that rested on search summaries are now [U]; the "70%" is labelled my estimate; the "use S1 to S3 whatever happens" claim is softened; day-40 forced release is recommended for removal (client decision).
- **Reduced:** questions to Razorpay that the pages already answer were closed; the list is now 40 and sharper.
- **Still not verified:** whether a held transfer keeps money out of Korza's settlement (Q12b), the maximum hold (Q9), time limit after capture (Q12), Route in test mode (Q5), order expiry (Q34), CSP origins (Q24), the RBI paragraph text, and every tax rate.

## Source list (read 2026-12-16)

Route and linked accounts: S-ROUTE https://razorpay.com/docs/payments/route/ · S-FAQ https://razorpay.com/docs/payments/route/faqs/ · S-ACC https://razorpay.com/docs/api/payments/route/create-linked-account.md and `/create-stakeholder.md`, `/request-product-config.md`, `/update-product-config.md` · S-ACC-HOW https://razorpay.com/docs/payments/route/linked-account.md · S-XFER https://razorpay.com/docs/payments/route/transfer-funds-to-linked-accounts.md · S-TRF-PAY `.../route/create-transfers-payments.md` · S-TRF-ORD `.../route/create-transfers-orders.md` · S-HOLD https://razorpay.com/docs/api/payments/route/modify-settlement-hold/ · S-REV https://razorpay.com/docs/payments/route/reversal.md · S-REF-REV `.../route/refund-payments-and-reverse-transfer.md` · S-TRF-FETCH `.../route/fetch-settlement-details/` · S-FEE https://razorpay.com/docs/payments/route/transfer-fees-example · S-DIRECT https://razorpay.com/docs/api/payments/route/direct-transfers-idempotent-request.md
Payments: S-ORDERS https://razorpay.com/docs/api/orders/create.md and `/orders/entity.md`, https://razorpay.com/docs/payments/orders.md · S-CAP https://razorpay.com/docs/payments/payments/capture-settings.md · S-LATE `.../payments/late-authorisation.md` · S-CHK https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/build-integration.md · S-TEST `.../payments/test-upi-details.md`, `test-card-details.md`, https://razorpay.com/docs/api/sandbox-setup.md · S-ERR https://razorpay.com/docs/api/error-handling.md · S-NODE https://razorpay.com/docs/payments/server-integration/nodejs.md
Refunds, settlements, disputes: S-REFUND https://razorpay.com/docs/api/refunds/create-normal.md and `/create-instant.md`, https://razorpay.com/docs/payments/refunds.md · S-SETTLE https://razorpay.com/docs/payments/settlements.md · S-DISP https://razorpay.com/docs/payments/disputes.md
Webhooks and security: S-WH https://razorpay.com/docs/webhooks/ (validate-test, best-practices.md, faqs.md, all.md) · S-IP https://razorpay.com/docs/security/whitelists/ · S-KEYS https://razorpay.com/docs/payments/dashboard/account-settings/api-keys/
More pages read in the second pass: S-SCHED https://razorpay.com/docs/payments/route/schedule-settlement.md · S-REFUND-INST https://razorpay.com/docs/api/refunds/create-instant.md · S-REFUND-FAQ https://razorpay.com/docs/payments/refunds/faqs.md · S-RECON https://razorpay.com/docs/api/settlements/fetch-recon.md and `/api/settlements/fetch-all.md` · S-ORDERS-ALL https://razorpay.com/docs/api/orders/fetch-all.md · S-TRF-FETCH https://razorpay.com/docs/api/payments/route/fetch-a-transfer.md, `/fetch-transfers-payment.md`, `/fetch-transfers-for-a-settlement.md`
RazorpayX: S-XPAY https://razorpay.com/docs/x/payouts/ and https://razorpay.com/docs/api/x/payout-idempotency/make-request/ and https://razorpay.com/docs/webhooks/payouts
RBI: S-RBI https://www.rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=12896 (Master Direction on Regulation of Payment Aggregators, 15 Sept 2025; read through a summariser).
Tax (all partial, see H): CBIC s.52 page, Income Tax TDS rate table and the Finance Bill 2020 memo (search snippets), Razorpay Learn pages (vendor blogs, [U]).
