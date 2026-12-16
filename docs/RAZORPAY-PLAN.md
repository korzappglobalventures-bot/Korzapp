# Razorpay plan (plan only, no code)

Status: first pass, written 2026-12-16. **Nothing in this file is built.** No code, migration, Edge Function, key or Razorpay call exists for it. The client chose Razorpay as the payment partner. This file says what that choice needs, what is unknown, the smallest safe build slices, and what must be obtained in writing before any money moves.

Reading rule used throughout: **[V]** = read on an official Razorpay or RBI page (URL in the source list at the end, read 2026-12-16). **[U]** = not found on an official page, or seen only in a search summary or blog; it needs a written answer from Razorpay (list in K1). **[VERIFY, counsel]** and **[VERIFY, CA]** = legal or tax, not ours to decide. A number that is not in an official page is not in this file. Several pages were read through a summariser, so a quote may be slightly shortened; the RBI paragraph numbers must be checked against the PDF before anyone cites them.

Related: `ARCHITECTURE.md` §4.1 (rewritten by this change), `05-system-design.md` §16, §17, §28, §29, §31, §38, `RULES.md` §4 and §7, `DBSCHEMA.md` C-166 to C-168, `PHASES.md` §15 #93 to #103, `CLIENT-DECISIONS.md` section E, `RETURNS-PLAN.md` R5, `RETURNS-COD-PLAN.md`.

---

## 0. The ten findings, the biggest risk, and the verdict

1. **Route is gated, and a pre-revenue marketplace probably fails the gate.** Route needs domestic turnover above ₹40 lakh (proof: GST-3B returns) or export turnover above ₹5 lakh (proof: bank FIRC), in FY26 or FY25, **and** Payer-Payee Transparency (the linked account must directly interface with the customer) confirmed in writing. A first-year business with no GST returns "may submit a self-declaration confirming your turnover", which is recorded for audit; the page does not say a declaration of zero passes. Razorpay says "no business category has been exempted" and, for early-stage businesses, points to a two-step flow instead [V S-ROUTE, S-FAQ]. Our internal text said "withdrawn from 1 Jan 2026"; the real wording is: the compliance deadline was 31 Dec 2025, and services were discontinued effective 1 Jan 2026 for accounts that did not qualify [V S-FAQ]. Same event, but it is a criteria gate, not a blanket withdrawal.
2. **The "two-step flow" Razorpay offers an early-stage business means Korza holds customer money.** Customer payments "settle to your account" and "you then initiate transfers to vendors … manually" (RazorpayX Payouts) [V S-FAQ]. That contradicts PRD 6.4 item 1 ("funds sit in the aggregator's escrow, never in Korza's own account") and the PRD legal row "do not hold customer funds". Whether it is lawful for a marketplace that is not a licensed aggregator is **[VERIFY, counsel]**. No RBI sentence found says it is banned; none says it is allowed (RBI MD para 10(b) bars a PA from running a marketplace, which is the other direction) [V S-RBI, summariser]. We do not build it without counsel.
3. **The seller-money hold is documented as unlimited, not as a fixed maximum.** `PATCH /v1/transfers/{id}` with `on_hold` and an optional `on_hold_until`; "if no value is passed, the settlement is put on hold indefinitely" [V S-HOLD]. No maximum hold period appears on any page read, and no page says what happens at a maximum [U]. The "45 days" in our docs was a Cashfree assumption that was never confirmed and has no Razorpay basis. We keep our own day-40 rule as a config, and ask Razorpay in writing (Q9).
4. **Hold has to be a held transfer, not a late transfer, if Korza must not touch the money.** If we only create the transfer at release, the whole captured amount settles to Korza's bank at T+2 (domestic standard cycle) [V S-SETTLE]. The held transfer is what keeps the seller share out of Korza's settlement. So the transfer is made at order creation (or at capture) with `on_hold: true`, and the release is the `PATCH`.
5. **Idempotency is better than Cashfree's, and still incomplete.** Refunds: header `X-Refund-Idempotency` and a `receipt` that is unique per payment. Direct transfers: `X-Transfer-Idempotency`. Payouts: `X-Payout-Idempotency`. Orders: only the unique `receipt` (max 40 chars). **Transfers from a payment, transfer reversals, hold edits and linked-account creation have no documented key.** Nothing says how long any key is remembered [V S-REFUND, S-DIRECT, S-XPAY, S-ORDERS; gaps U]. RULES line 50 and ARCHITECTURE §4.1 said "no key"; both were written for Cashfree and are corrected (C-166). Our rule stands: business-identity keys, unique journal key as the last guard, intent row written before every non-idempotent call.
6. **There is no webhook for "the seller's settlement was paid".** The event list has `transfer.processed`, `transfer.failed`, `settlement.processed`, no `transfer.settled` [V S-WH all.md]. Confirmation that a seller was paid must come from polling `GET /v1/transfers?expand[]=recipient_settlement` (fields `status`, `utr`) [V S-TRF-FETCH]. The reconciliation poller is therefore a required part of the money path, not an extra.
7. **Webhook delivery has no timestamp header documented, so RULES §7's "reject stale timestamps" cannot be applied to Razorpay.** The guards are: HMAC over the raw body (`X-Razorpay-Signature`), the unique `x-razorpay-event-id`, and state-machine idempotency. Delivery is at-least-once, unordered, retried with exponential backoff for 24 hours, and the webhook is **disabled** after 24 hours of failures until someone re-enables it in the Dashboard [V S-WH]. A disabled webhook is a silent outage; the poller and an alert on "no webhook in N minutes" are mandatory (C-167).
8. **Refunds of a split payment are not symmetric.** `reverse_all: true` reverses transfers before refunding, but "for partial refunds on a multi-account payment" it cannot be used; the transfer reversal API must be called per transfer first [V S-REF-REV]. Our carts are multi-seller, and returns are partial, so this is the normal case. Reversal after the seller was settled needs sufficient balance in the linked account, otherwise it errors [V S-REV]; that case becomes a negative `seller_payable`, which 0132 already allows.
9. **Linked accounts need the plain PAN and bank account number, which we deliberately do not have.** Our KYC stores ciphertext and the last four digits; revealing a full value needs KMS and an Edge Function that are not built (CLAUDE.md, 0073). So Route onboarding is blocked on a decrypt service that is itself a security build (F2). A new linked account also has a 24-hour cooling period before it can receive transfers [V S-XFER], so "approved" does not mean "can sell prepaid" the same minute.
10. **Tax placeholders cannot be filled by this research.** Razorpay Route docs say nothing about TCS or TDS; no official text found says whether a payment aggregator is the "operator" for GST s.52 or 194-O; the TCS rate is 0.5% on a Razorpay blog and capped at 1% by the statute, the notification was not read; 194-O is 0.1% in the official table. All stay `[VERIFY, CA]` and the existing 0 placeholders stay (H).

**Single biggest risk.** We build the whole payment stack around Route and Razorpay then declines Route for a pre-revenue account (or approves it with a hold ceiling shorter than our return window). The plan removes that risk by cutting the work so that **slices 1 to 3 are useful under every outcome** (provider interface, checkout, refunds on the platform account, all in Razorpay TEST mode) and **slices 4 to 6 start only after Razorpay's written answer**. Under no path does money move before the K1 answers and the counsel opinion exist.

**Is Route achievable for us, and how sure am I?** Probably **not at launch**, roughly 70% sure. Reason: the published criteria are turnover- and proof-based, a pre-revenue company has no GST-3B turnover, and the only relief on the page is a first-year self-declaration whose acceptance for a zero-revenue marketplace is not stated. Razorpay's own early-stage answer is the two-step flow, not an exemption. It could still be approved case by case (the FAQ routes the review to a person, 5 to 7 business days), which is why the written questions go out now, and why they are cheap to ask. If Route is refused, the lawful options are: (a) counsel signs off on the two-step structure; (b) launch COD-first with the manual finance desk already built, and add prepaid when turnover qualifies (re-application is allowed in a later financial year [V S-FAQ]); (c) another aggregator, which faces the same RBI criteria, so it is not an escape. Option (b) is the only one with no legal question, and the product already works that way.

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
3. The questions in K1 (Q1 to Q30).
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
| Razorpay fee on the payment (from the settlement report, never estimated) | `pgfee:{payment_id}` | D `gateway_fee_expense` (fee) · D `gst_input_on_fees` (tax) / C `pa_escrow_clearing` | S6 |
| Transfer fee per linked account | `trffee:{transfer_id}` | same shape as above | S6 |
| Delivery (exists, 0073/0118) | `delivered:{shipment}` | D `customer_order_liability` / C `seller_payable` (sales − commission) · C `commission_revenue` (+ later `gst_output_on_fees`, `tcs_payable`, `tds_payable`) | built |
| Release requested (`PATCH on_hold=false`) | `rel:{shipment}` **pending** | D `seller_payable` / C `pa_escrow_clearing` | S5 |
| Release confirmed (poller sees the transfer's recipient settlement `processed`, UTR recorded) | resolves `rel:{shipment}` to posted. Failed or reversed: void | — | S5 |
| Korza settlement from Razorpay (`settlement.processed`, matched to the settlement report) | `pasettle:{settlement_id}` | D `bank_operating` / C `pa_escrow_clearing` (commission and tax shares that were never held) | S6 |
| Return refund before release | `return_reversal:{id}` (exists, 0132) + `refund:{refund_id}` (exists, 0044); the transfer reversal is a custody move inside Razorpay | no extra line: custody stays in `pa_escrow_clearing` | S3, S5 |
| Return refund after release, reversal succeeded | as above, plus `trfrev:{reversal_id}` | D `pa_escrow_clearing` / C `seller_payable` (recovery: the seller's `seller_payable` that 0132 debited goes back to zero) | S5 |
| Return refund after release, reversal impossible (seller balance too low) | as above, no recovery entry | `seller_payable` stays negative; recovery by netting, reserve or deposit forfeit (maker-checker, existing) | S5 |
| Seller-bears-cost claim (0134) | claim entry | seller leg through `seller_payable`; platform-bears leg through `promise_payout_expense` (existing) | built |
| Chargeback lost, before delivery | `dispute:{id}:lost` | D `customer_order_liability` / C `pa_escrow_clearing`; reverse the held transfer | S7 |
| Chargeback lost, after delivery | `dispute:{id}:lost` | D `chargeback_expense` / C `pa_escrow_clearing`; if the seller bears it: D `seller_payable` / C `chargeback_expense` and a transfer reversal | S7 |
| COD, deposits, remittances | unchanged (0035, 0073, 0074) | outside Razorpay | built |

**Parity rule (new):** the transfer amount sent to Razorpay is computed by one SQL function (`payments.transfer_plan(order)`) that uses the same commission lookup, rounding mode, delivery-fee ownership and tax legs as `parties.finance_on_delivered`. At release, a check compares the transfer amount with what `delivered:{shipment}` credited to `seller_payable`; a mismatch blocks the release and opens a finance ticket. This catches a changed tax rule, a rounding change (0143) or a coupon change between order time and delivery.

### B4. Fees and who pays

Published figures were read through a summariser and one page result looked unreliable (flat 2% for all methods, "Route: 0.25% + Platform Fees", UPI "zero MDR, 2% platform fee"); **none of it goes into the plan as a number [U]**. Our rate card comes from Razorpay in writing (Q27 to Q29). Whether the platform or the seller bears the gateway fee, the transfer fee and the GST on both is a client decision (PHASES §15 #94). Whether a refund returns the fee is **not stated** on any page read (Q20); the books must not assume either way, so `gateway_fee_expense` is posted only from the settlement report.

### B5. Our promises, and how each is kept

| Promise | Mechanism |
|---|---|
| Seller money is released only when delivered and the return window rules say so | Held transfer, indefinite hold, explicit release by our worker after `settlement_eligible` (the existing eligibility sweep); dispute or open return blocks release |
| Refund within the stated time | `payments.refund` timer exists (0132 `returns.refund_sla_hours`); the timer measures Razorpay `processed`, which is not the bank credit; speed choice in PHASES §15 #96 |
| Never pay before the customer is safe | Hold is never time-limited by us (`on_hold_until` is not set), so a forgotten release leaves the seller unpaid, not the customer exposed |
| Customer funds never in Korza's account | Only on P1. On P2 it is not true and PRD 6.4 changes |

### B6. Edge cases that change the money model

1. **Platform-funded discounts (coupons 0160).** The customer pays less than the item value, but the seller's net is computed on the full price. Then the sum of seller transfers exceeds the captured amount, which Razorpay refuses. Resolution: transfer only what the customer paid for at order time; pay the platform-funded part by a **direct transfer** at release (`POST /v1/transfers`, an on-demand feature that support must enable, needs balance [V S-XFER]; key `X-Transfer-Idempotency`). Slice 0161/0162 of coupons must wait for this answer (Q12).
2. **Multi-seller order, one payment.** One payment, several transfers (array); one refund can touch several sellers.
3. **SELF delivery fee** belongs to the seller (0118): it is inside that seller's transfer. HYPERLOCAL and COURIER fees (not built) belong to the platform.
4. **COD receivable netting at release.** Release is `PATCH` on a transfer whose amount was fixed at order time. To net a COD receivable against a prepaid payout, reverse the receivable amount from the held transfer first (partial reversal, back to the platform balance), then release the rest. If that is too fragile, keep netting in the ledger only and collect the receivable by remittance (the manual flow already built).
5. **Seller reserve** (PRD 5.7 day-40 rule): same trick, partial reversal of the held transfer. Because no hold ceiling is documented, this is rarely needed; it stays a config-driven later step.
6. **TCS and TDS** are not transferred to the seller: the transfer is net of them, and the amounts stay in Korza's balance and settle to Korza's bank. Both are 0 today.
7. **The platform's refund float.** Refunds are funded from "your main account balance" [V S-REF-REV]. A refund requested while Korza's Razorpay balance is short may fail or wait; **what happens is not documented** (Q21). Korza's commission settles to its bank at T+2, so the balance can be low. Keep a configured minimum float, alert below it, and release held-transfer reversals first so the balance comes back before the refund goes out.
8. **A razorpay-held settlement for risk** can delay Korza's cash; monitor.

---

## C. Hold and release

| Question | Answer |
|---|---|
| How is "release after delivery and the return window" expressed? | Create each seller transfer with `on_hold: true` and **no** `on_hold_until`. Release = `PATCH /v1/transfers/{id}` with `{"on_hold": false}`. "If the hold is disabled on T+15 day, the amount will be settled to the Linked Account by the next working day" [V S-HOLD] |
| Why not set `on_hold_until`? | A date makes money flow by itself when the date passes. A bug or an outage on our side would then pay sellers before the return window. Indefinite hold fails safe |
| Real maximum hold? | **Not stated in any official page read [U].** The only numeric bound is the Unix range for `on_hold_until` (946684800 to 4765046400), which is not a duration. Q9 asks for a number in writing |
| What happens at a maximum? | **Unknown [U]** (Q10). Until answered, config `payments.release.max_hold_days` has no value; the day-40 rule of PRD 5.7 stays as a Korza rule, not a vendor rule |
| Linked-account settlement timing | One dashboard page says "2 working days regardless of your primary schedule"; another says the account's own schedule "takes precedence over `on_hold`" and that a held transfer is not settled even after that schedule's days. So release becomes a seller settlement on the next working day or after the account's cycle **[U]** (Q11). Seller-facing wording ("paid in the weekly run after the return window closes", PRD 5.7) must not promise a day count |
| Who triggers release | Our worker job `release-eligible-transfers`, daily, singleton, advisory lock; picks shipments that are `settlement_eligible`, have no open return, claim or dispute, whose linked account is active and whose bank is not in change-pending (0080) |
| Idempotency | Intent row `payments.transfer_action(key='rel_{shipment}', kind='release', status)` inserted first (unique key); then `PATCH`; then mark done. The `PATCH` is naturally idempotent (setting the same value). A crash after the call and before the mark is recovered by `GET /v1/transfers/{id}` (`on_hold` false means done). The ledger entry `rel:{shipment}` is the final guard |
| Recovery | Release failing for 3 attempts goes to the finance queue (existing saga rule: `deadline_at`, then `manual`); never skip the check that the dispute and return state is clean |
| Alerts | Held transfer older than `payments.hold_alert_days`; release attempts failing; any transfer in `settlement_status = on_hold` whose shipment is already eligible and not released |

---

## D. Idempotency and consistency

### D1. Per call

| Call | Idempotency available [V] | What we do |
|---|---|---|
| `POST /v1/orders` | `receipt` unique, max 40 chars; a duplicate returns 400 "Duplicate request" (the error-handling page also mentions `unique_receipt: true`; the order pages do not; **test it, do not rely on it**) | `receipt` = `pi_` + intent id as 32 hex without hyphens (35 chars; **`pi:{order_id}` with hyphens is 39 chars and a `rf_return_{uuid}` is 46, so receipts use compact hex**). Store `pa_order_id` at once. If we crash between Razorpay's answer and our write, the retry gets a 400; then fetch orders by receipt (`GET /v1/orders?receipt=` **[U]**, Q16) or create a new order with attempt suffix; an orphan unpaid Razorpay order is harmless |
| Create payment | none; docs say fetch the order's payments before retrying | We never create payments server side: the customer pays in Checkout |
| `POST /v1/payments/{id}/refund` | header `X-Refund-Idempotency` (at least 10 chars, same body or `BAD_REQUEST`, 409 while the first is processing) and `receipt` (reuse on the same payment gives 400) | header = our `payments.refund.idempotency_key` (e.g. `rf_return_{id}`), `receipt` = compact form; on 409 wait and fetch; webhook matching uses `notes.korza_refund_id` as well as the Razorpay refund id (E-case 7) |
| Transfers inside an order | the order's unique receipt makes order creation idempotent, so the transfers are created once with it | primary design |
| `POST /v1/payments/{id}/transfers` | **none** | intent row first; before any retry `GET` the payment's transfers (`notes.korza_key`) |
| `POST /v1/transfers` (direct) | `X-Transfer-Idempotency` (4 to 36 chars, different body = `BAD_REQUEST`, 409 on concurrent duplicate); "supported only on the Direct Transfers API" | use it for coupon top-ups |
| `PATCH /v1/transfers/{id}` (hold) | none needed (set-value) | as C |
| `POST /v1/transfers/{id}/reversals` | **none** | intent row; before retry `GET` the transfer and compare `amount_reversed`; `notes.korza_key`; partial reversals allowed and repeatable, so a blind retry **would double-reverse** |
| `POST /v2/accounts` | **none found [U]** (Q15: is there a unique `reference_id`) | one row per seller written first with a unique constraint; on an unknown outcome look the account up before creating again |
| RazorpayX `POST /v1/payouts` | `X-Payout-Idempotency` (4 to 36 chars), same key until processed or failed, new key after a failure; keys are mandatory | only on P2 |
| Retention of any key | **not stated [U]** (Q14) | never rely on it for longer than minutes; our unique keys are permanent |

**Pattern for every non-idempotent call:** (1) insert an action row with a unique business key and status `intended`, in the same transaction as the decision; (2) call; (3) record the result and ids; (4) a sweeper re-reads rows stuck in `intended` older than N minutes and resolves them by fetching the Razorpay object, never by repeating the call blindly. This is the existing saga `idempotency_key` pattern (05 §17, §20), extended.

### D2. Webhooks

- **Source of truth (D8):** the verified webhook, plus the poller. The Checkout success callback is never state.
- **Signature:** HMAC-SHA256 over the **raw** body with the webhook secret, header `X-Razorpay-Signature`; "do not parse or cast the body" [V S-WH]. The Edge Function reads `await req.text()` and verifies with Web Crypto.
- **Dedupe:** `x-razorpay-event-id` is unique per event [V]; our `payments.webhook_event_key (provider, event_id)` already does this.
- **Timing:** answer within 5 seconds with a 2xx; any non-2xx is a failure and is retried with exponential backoff for 24 hours; after 24 hours of failure the webhook is disabled and an email goes to the alert address [V]. Our function only verifies, size-checks, enqueues to `pgmq` `payments` and returns 200; everything else is the worker.
- **Order:** not guaranteed; `payment.authorized` is expected before `payment.captured` but not always [V]. Consumers must tolerate any order: `refund.processed` before our `mark_refund_pending`, `payment.captured` before the Edge Function stored `pa_order_id`, `payment.failed` after a later success on the same order.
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

Existing job `poll-open-intents` asks the provider for debited-no-webhook cases at T+5/15/60 minutes (05 §29); implement `fetchPaymentStatus` as `GET /v1/orders/{id}/payments`. New pollers: open refunds (`GET /v1/refunds/{id}`), held transfers' `settlement_status` and recipient settlement (the only source of "seller paid"), linked-account activation, and a daily `GET` of payments, refunds, transfers and settlements for the day for reconciliation (S6).

---

## E. Checkout and payment methods

**Recommendation: Standard Checkout (`checkout.js`) with server-created orders.** It keeps card data off our pages [PCI scope claim is a question, Q23], supports UPI intent and QR, cards, netbanking, wallets, EMI and Razorpay-handled saved cards under the RBI tokenisation rules (these specifics were not confirmed on an official page I read **[U]**, Q24), and is the documented path [V S-CHK]. A hosted page or payment links are not needed.

| Topic | Plan |
|---|---|
| Order creation | Edge Function `create-payment-order`: reads our `payment_intent` (amount from our database, never from the client), `POST /v1/orders` with amount, `INR`, compact receipt, `notes {korza_order_id, korza_intent_id}`, and `transfers[]` from `split_details` once Route is live. Returns the Razorpay order id and public key id only |
| Amount and currency lock | INR only; amount from the intent; the webhook amount is compared with the intent (existing `amount_mismatch` result); minimum ₹1 [V] |
| Success callback | Signature is `HMAC_SHA256(order_id + "|" + razorpay_payment_id, key_secret)`; use **our stored** order id, not the one Checkout returns [V S-CHK]. The check is a **hint** that moves the page to "confirming". State changes only by webhook or by a server-side fetch of the payment from Razorpay's API through the same idempotent apply function (never from client fields). That fast path removes most of the wait without breaking D8 |
| Modal vs redirect | Handler mode in a normal browser; `callback_url` with `redirect: true` (POST of the three fields to a route handler) for WebView and standalone PWA, because "the handler function is not supported" in a WebView [V S-CHK]. Verify on real devices in S2; this cannot be proved in a desktop browser or in CI |
| UPI | Intent on mobile web works with common apps; in an Android WebView it needs `webview_intent: true` and deep-link handling [V, search summary]. Test VPAs `success@razorpay`, `failure@razorpay`; in test mode "payment cancellation will result in a successful payment" [V S-TEST], so cancellation paths cannot be proved in test mode |
| Retry and dismiss | `retry.enabled` default true; `ondismiss` runs on close and after a failure when retry is off; `timeout` in seconds. **Set `timeout` from the remaining reservation hold** (15 minutes by default, 0041) minus a margin, so the customer cannot pay after stock is released; a payment that still lands late goes through the late-capture path (0039) |
| Abandoned orders | Existing sweeper `expire_unpaid_prepaid_orders`; a Razorpay order cannot be cancelled by us [U: no cancel endpoint found], so a late authorisation is possible for up to 3 days; with auto-capture it is captured and then refunded by the late-capture rule (no stock) |
| Methods | Set in the Dashboard and by `checkout_config_id`; **international cards off**, EMI and wallets per client (PHASES §15 #98). Card restriction by network or BIN is available [V] |
| CSP | The storefront's Content-Security-Policy must allow the Checkout script and frame origins; exact origins to be read from the Checkout docs at S2 time **[U]** |
| Test mode | Same base URL, test keys; test cards accept any CVV and future expiry; mock bank OTP 4 to 10 digits succeeds, fewer fails; error-scenario cards exist for `BAD_REQUEST_ERROR` and `GATEWAY_ERROR` [V S-TEST]. Route, transfers, instant refunds, disputes in test mode: **not confirmed [U]** (Q18) |
| Replace the mock | One interface `PaymentProvider` (exists: `createOrder`, `verifyWebhookSignature`, `parseWebhook`, `fetchPaymentStatus`, `createRefund`, `fetchRefundStatus`). `RazorpayProvider` implements it in the worker; the Edge Function uses the same tiny HTTP client. `mock` stays for dev and tests, selected by the approved config row `payments.pa_provider` (exists). **The mock and the storefront `/pay` test page are never reachable in production**: `PAYMENTS_MOCK_ENABLED` plus the database dev marker already enforce it, and a new guard refuses an `rzp_test_` key outside dev and an `rzp_live_` key in dev |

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
1. **Key store:** AWS KMS (the ARCHITECTURE choice) holds the key-encryption key; the Edge Function holds no KEK in an environment variable in production. New envelope version tag in the ciphertext; old dev-key rows are re-encrypted or re-collected (**no real PAN or bank number is entered before this is done**, existing rule).
2. **Edge Function `razorpay-link-seller`** (service role, `verify_jwt=false` for the worker call with a signed internal token, or invoked only by the worker, never by a browser): reads ciphertext through a definer RPC that only the service role can run, decrypts in memory, calls Razorpay, discards the plain values, stores only Razorpay ids and status.
3. **Who can trigger:** the worker job on a seller reaching `approved` (system actor), or an admin with a new key `payments.linked_account.manage` (AAL2, maker plus second person for re-linking). Never a seller.
4. **Audit:** every decrypt writes an `audit` row (actor, seller, field name, reason, request id; **never the value**). The row key is in the audit masked-key list.
5. **No logging:** the function never logs bodies; Razorpay error bodies are stored with the account number masked to last four.
6. **Erasure and retention:** KYC ciphertext follows the existing KYC retention (`[VERIFY]`); the seller owner cannot be erased while the shop exists (existing `erase_user` rule). On shop closure, ask Razorpay what removal exists (Q26); nothing is deleted from Razorpay by us today.
7. **Tests:** a unit test that no plain value reaches a logger; a pgTAP test that the decrypt RPC is service-role only and writes the audit row.

### F3. How it plugs into KYC (0046 to 0053, 0080)

- Approval in the admin KYC desk (0053) stays the human decision. **A linked account is created after approval**, by the worker, not at submission (Razorpay verifies independently; our KYC is the first filter).
- `payments.linked_account (seller_id unique, provider, account_id, product_id, status, requirements jsonb, last_event_at, created_at)` replaces `parties.seller_bank_account.vendor_beneficiary_id` (a Cashfree leftover; C-167). States on our side: `not_created`, `creating`, `under_review`, `needs_clarification`, `active`, `suspended`, `failed`.
- `needs_clarification` shows the seller a plain list built from `requirements[]` (never raw Razorpay text) on the onboarding status page, and the admin KYC desk shows the same list. A resubmission is a `PATCH` through the same Edge Function.
- **Bank change after approval (0080):** a new bank account stays pending until a finance maker verifies it; it must also be sent as a `PATCH` of the product settlements and re-verified by Razorpay's penny test. While `bank_change_pending`, **no release for that seller** (held transfers just keep holding).
- **Account-number mismatch:** our verified bank must equal the one at Razorpay (last four and IFSC compared nightly; reconciliation break otherwise).

### F4. Approved sellers without an active linked account

| State | Can list? | Can sell prepaid? | Can sell COD? |
|---|---|---|---|
| `not_created`, `creating`, `under_review`, `needs_clarification`, `failed`, `suspended` | Yes | **No** (RBI 13(f): a PA must ensure the marketplace does not accept payments for a seller who is not onboarded) | Yes, under the existing COD gate (deposit, limit) |
| `active` but younger than 24 hours | Yes | **No** until cooling ends (a transfer to it would fail) | Yes |
| `active` and cooled | Yes | Yes | Yes |

`checkout_preview` returns per shop `prepaid_available`; a cart is prepaid only if **every** shop in it is. A mixed cart shows which shop blocks prepaid and offers the COD path for that cart. New listing text, seller screen notice and Hindi strings are needed (drafts). Config switch per shop already exists as a pattern (`platform.seller_switch`, 0119).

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
| Seller **settlement request** (0073 `seller_request_settlement`, approve, processing, record payout) | **Keep as the manual rail** for sellers without an active linked account, for adjustments, and as the fallback if Route is refused. For a linked seller on Route, payouts are automatic after eligibility, so the request button is hidden (config `payments.payout_mode`: `manual` or `route`, per seller) |
| Weekly settlement runs (PRD 5.7) | Become a **daily release job**; the schedule is a config; maker-checker applies to manual overrides (release of a blocked transfer, reversal), not to the routine release |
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
| Single-seller payment, full or partial refund before release | `reverse_all: true` |
| Multi-seller payment or a partial refund | per-seller `POST /v1/transfers/{id}/reversals` first (action row), then refund without `reverse_all` |
| After release, seller balance sufficient | reversal succeeds, platform balance restored, then refund |
| After release, seller balance insufficient | reversal errors ("linked account does not have sufficient balance" [V]); refund still goes out from Korza's balance; `seller_payable` negative (0132 already allows); recovery through netting, reserve or deposit |
| `refund.processed` | `apply_refund_processed`; refund timer stops |
| `refund.failed` | `apply_refund_failed` → state `manual`; finance decides: retry, other method, or a bank transfer recorded by hand |
| Claim decision (0134): seller or platform bears the cost | ledger legs as today; the Razorpay side is only whether a reversal was possible |
| Refund timer (`returns.refund_sla_hours`, refund trigger) | measures to Razorpay `processed`; normal speed is 5 to 7 working days [V], so a short SLA needs `speed: optimum` (instant, fee [U]) or customer wording that separates "refund sent" from "in your account" (PHASES §15 #96) |
| COD returns | untouched (`manual_required`, RETURNS-COD-PLAN) |
| Payment older than 6 months | Razorpay refuses; goes to `manual` |

### G3. Orphans and the `late_capture`, `duplicate_capture` paths

Existing finance-only handling of a duplicate capture becomes an automatic refund with key `rf_dup_{payment_id}` after the amount check, because Razorpay says a payment on an already paid order is auto-refunded [V, search summary] and a second concurrently captured payment is not guaranteed to be.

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

Every slice is behind `payments.pa_provider` and a flag, tested in Razorpay **TEST mode only** until S8, and rolls back by switching the provider row to `mock` (or `prepaid.disabled`). Migration numbers come from a new reserved range (parallel-lanes): 0170 to 0179, `C-166` to `C-175`. Business values are never invented; every limit below is a config key with no seeded row.

| # | Slice | Needs Razorpay's answer first? |
|---|---|---|
| S1 | Provider interface, Razorpay client, webhook receiver | No |
| S2 | Orders and Standard Checkout on the platform account, no split | No (test keys only) |
| S3 | Real refunds on that path | No |
| S4a | Decrypt service and KMS | No (security build; can start in parallel) |
| S4 | Linked-account onboarding | **Yes: Route approved in writing** |
| S5 | Held transfers, release, reversal | **Yes** (Q9 to Q13) |
| S6 | Reconciliation, fee posting, drift alerts | Partly (settlement report paths) |
| S7 | Settlements, disputes, finance desk additions | Yes (Q19 to Q21) |
| S8 | Production cutover | All of K1, counsel, CA |

### S1. Provider interface, client and webhook receiver (replaces nothing)
- **Scope:** `RazorpayProvider` in `apps/worker/src/payments/adapters/` implementing the existing `PaymentProvider` (verify signature over raw body with a secret list, `parseWebhook` for the D3 events into the existing `ParsedWebhook`); the shared tiny HTTP client; Edge Function `pa-webhook` (verify, 256 KB cap, enqueue, 200 inside 5 seconds); env guard for key prefixes; recorded fixtures of real payload shapes taken from the docs.
- **Migrations:** `0170` drops the `pa_provider` default (provider always explicit), adds `payments.provider_call` (action/intent table, D1 pattern, insert-only except status). **Functions:** `pa-webhook`. **Jobs:** none new. **Config:** `payments.pa_provider` (exists), `payments.webhook.max_body_bytes`.
- **Tests (money path):** signature on the raw body and on a re-serialised body (must fail), duplicate event id, out-of-order sequences (refund before pending, captured before failed), old and new secret during rotation, oversized body. pgTAP for the new table. No parity test yet.
- **Test mode can verify:** signature with a real webhook from the Dashboard test mode, event shapes. **Live only:** webhook IP list behaviour, retry and auto-disable.
- **Rollback:** provider row stays `mock`; function can be left undeployed.

### S2. Orders and Standard Checkout, platform account, no split
- **Scope:** EF `create-payment-order` (idempotent receipt, notes, amount from the intent); storefront pay page replaced by Checkout behind the provider (the mock page remains under the dev flag); success hint plus server fetch fast path; `timeout` from reservation hold; CSP; `prepaid.disabled` switch; capture through the **existing** `apply_payment_captured`. Customer `/orders/{id}` unchanged except wording. WebView/PWA redirect mode.
- **Migrations:** `0171` (`api.create_payment_intent` provider branch; `prepaid.disabled` flag row; `api.get_payment_state(order)` read for the confirming screen). **Config:** `payments.checkout.methods` (no value until PHASES §15 #98), `payments.checkout.timeout_margin_seconds` (developer value).
- **Tests:** replay and duplicate-webhook (the 05 §37 set) against captured, failed, late and mismatch; two payments on one order; amount tampering in the client; reservation expiry versus a late payment; storefront unit tests for the success hint; browser spec against hosted dev with test cards and `success@razorpay` / `failure@razorpay` (run by hand, like the other e2e).
- **Test mode can verify:** card, UPI, netbanking happy paths and failures, webhook-driven capture, late capture (by delaying the webhook). **Only real devices and live money:** UPI intent apps, WebView, PWA, 3-D Secure variety, bank timeouts, saved cards and tokenisation.
- **Rollback:** `prepaid.disabled` on, or provider to `mock`.

### S3. Real refunds
- **Scope:** `createRefund` (header, compact receipt, notes), `fetchRefundStatus`, refund webhook matching by `notes.korza_refund_id` and receipt (closes the 0044 gap "a refund that never got a provider id"), `manual` path for a failed refund and for a payment over 6 months old, speed config, remove the dev mock refund cron from production paths, returns code unchanged.
- **Migrations:** `0172` (match-by-notes variants of the apply functions; refund `speed` column; duplicate-capture auto-refund key). **Config:** `payments.refund.speed` (`normal` or `optimum`, no value until #96).
- **Tests:** duplicate refund call with the same header and body (one refund); crash between Razorpay's answer and our write; `refund.processed` arriving before `mark_refund_pending`; refund above captured; refund after a partial refund; the cap under concurrency; the 0132 to 0135 pgTAP suites rerun on the new provider path.
- **Test mode can verify:** normal refund and the webhooks; **instant refund and its fee, refund of a payment with a transfer, and refund failure causes cannot be shown in test mode [U]**.
- **Rollback:** executor skips Razorpay and falls back to `manual`.

### S4a. Decrypt service and KMS (security build, no Razorpay call)
Section F2. Gate: threat note, owner approval, the audit and no-log tests. **Nothing real is entered into KYC before it ships.**

### S4. Linked-account onboarding (after Route approval)
- **Scope:** `payments.linked_account`, worker job `link-approved-sellers`, EF `razorpay-link-seller`, product config `PATCH`, webhook and poller for state, seller and admin states and wording, `prepaid_available` per shop, 24-hour cooling, bank-change `PATCH` and release block.
- **Migrations:** `0173`, `0174` (table, RPCs, `payments.linked_account.manage` key, `checkout_preview` field). **Config:** `payments.linked_account.cooling_hours` (24 is documented [V]; still a config).
- **Tests:** pgTAP (service-only reads, audit row, state machine, one row per seller); unit tests for payload building with fake values; no value in logs; resubmission; failure mapping; a seller in every F4 state.
- **Test mode can verify:** only if Route is enabled in test mode [U]; otherwise **only live**, which is why S4 follows the approval and the cutover plan.
- **Rollback:** stop the job; sellers stay `not_created`; prepaid unavailable for them.

### S5. Held transfers, release, reversal
- **Scope:** `payments.transfer`, `payments.transfer_plan(order)` (one SQL function, same rounding and tax legs), order creation with `transfers[]` and `on_hold: true`, release job (C), reversal on refund (G2), poller for recipient settlement, ledger entries `rel:{shipment}` and `trfrev:{id}`, parity check, dispute and return blocks.
- **Migrations:** `0175` to `0177`. **Config:** `payments.release.enabled`, `payments.hold_alert_days`, `payments.release.max_hold_days` (**no value until Razorpay answers**).
- **Tests (money path):** parity between `transfer_plan` and `finance_on_delivered` over generated orders (property test, to the paisa, same style as the fee-engine parity test); sum of transfers never above the captured amount; a crash at each step of release and of reversal (no double reversal); multi-seller partial refund; reversal impossible; a changed tax rule between order and delivery; concurrent release workers; a release attempted with an open dispute.
- **Test mode can verify:** order with transfers and hold, `PATCH` release, reversal, only if Route works in test mode **[U]**. **Live only:** real settlement timing, T+n, UTR, bank credit to a linked account, behaviour at the unknown maximum.
- **Rollback:** `payments.release.enabled` off (transfers keep holding, nobody is paid early); new orders created without `transfers[]` fall back to the platform-account path only if the owner accepts P2 (**not** by default).

### S6. Reconciliation, fee posting, drift alerts
- **Scope:** daily and intraday job comparing Razorpay payments, refunds, transfers, settlements (and the settlement reports) with `payment_attempt`, `refund`, `transfer`, ledger `pa_escrow_clearing` movements; `recon_run` and `recon_break` (05 §31); fee entries from the settlement data; `bank_operating`, `gst_input_on_fees` accounts; held-transfer aging.
- **Migrations:** `0178`. **Proof:** Σ(captured) − Σ(refunds) − Σ(transfers held) − Σ(Korza settled) − fees = Korza's Razorpay balance, per day, matched by payment id, refund id, transfer id and settlement id/UTR; a break opens a finance ticket with the amount and a suggested fix (a posted adjustment with maker-checker).
- **The exact settlement and recon report paths and fields were not read [U]** and must be read from the API reference before S6 starts.
- **Tests:** seeded breaks of each kind; a day with no data; tolerance zero for money (no rounding tolerance on paise).
- **Rollback:** disable the job; nothing in the money path depends on it except the "seller paid" confirmation, which has its own poller in S5.

### S7. Settlements, fees, disputes
- **Scope:** `payments.dispute`, dispute webhooks and desk (admin), evidence pack from delivery proof, release block, ledger on lost; seller statement lines for Razorpay fees if the client passes them on (#94); finance desk read lists; instant-settlement option only if the client wants it.
- **Migrations:** `0179`. **Config:** `payments.dispute.alert_hours`.
- **Test mode can verify:** dispute events only if the Dashboard can simulate them **[U]**; otherwise live only, rarely.

### S8. Production cutover checklist
1. Razorpay live account activated (company documents, website policy pages, bank); live keys created by the owner; live webhook set with its secret; secrets entered by the owner in Supabase and the worker (never pasted in chat).
2. Written answers to **all** K1 questions stored under `docs/` and linked from LAUNCH-READINESS; counsel opinion on the chosen path; CA answers for H.
3. Route approved in writing (or P2 signed off by counsel, or P3 chosen).
4. GST/TCS/TDS rows filled and approved; `0` placeholders removed only by that decision (never silently).
5. A live **₹1 order** then a ₹1 refund by the owner with a real card and a real UPI app; a ₹1 order from a linked test seller released and settled (UTR seen); reconciliation run clean for 7 days at small volume.
6. `payments.pa_provider` = `razorpay` as an approved row (two people in production); `PAYMENTS_MOCK_ENABLED` unset; the env guard confirmed.
7. Alerts live and a rehearsed runbook for each of I.1 to I.7; a chargeback drill is a paper drill.
8. Rollback rehearsal: `prepaid.disabled` on, provider back to `mock` impossible in production by design, so rollback means COD-only.

---

## Edge-case catalogue (what could go wrong, and where it is handled)

1. Payment captured, our webhook consumer down for hours → poller by order; Razorpay retries 24 hours; webhook auto-disabled after 24 hours of failures (alert, re-enable) (D2, D4).
2. Webhook arrives before the order row stores `pa_order_id` → consumer matches on `notes.korza_order_id`, retries until the row exists, then DLQ with an alert.
3. `payment.failed` after a later `payment.captured` for the same order (a retry) → state machine ignores a failure after a capture; attempts are separate rows.
4. Two payments on one order, both captured → `one_capture_per_intent`; second is auto-refunded by key `rf_dup_{payment_id}` (G3).
5. Late bank authorisation up to 3 days after the order expired → capture under auto-capture, then the existing late-capture refund (E, G3).
6. Customer pays after our reservation expired → late-capture re-reserve or refund (exists, 0039).
7. Crash between the refund API answer and our write → webhook matched by `notes.korza_refund_id`; retry of the call is safe by the header and receipt (D1, S3).
8. Refund `409` while the first request is processing → wait, fetch, never create a second one.
9. Refund on a multi-seller payment with `reverse_all` → forbidden; per-transfer reversals (G2).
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

---

## K. What must be obtained

### K1. Written questions for Razorpay (each answerable by yes, no or a number)

| # | Question | Why it matters |
|---|---|---|
| Q1 | We are a pre-revenue marketplace with no GST-3B turnover. Does the first-year self-declaration qualify us for Route in Live mode, and what turnover figure may it declare? | Decides P1 |
| Q2 | Is a seller treated as the party that "directly interfaces with the customer" when Korza runs the storefront? What wording do you accept for the use-case confirmation? | Payer-Payee Transparency |
| Q3 | Can we apply and be approved before we have live customers? How long (days) do we wait after submission? | Timeline |
| Q4 | If Route is refused, may we reapply mid-year if turnover later exceeds ₹40 lakh? | Plan B timing |
| Q5 | Is Route available in Test mode on our new account, including linked accounts, transfers, reversals and holds? | What slices can be tested |
| Q6 | Is the two-step flow (settlement to us, then payouts to sellers) permitted for a marketplace under your terms, and does Razorpay consider it compliant with the RBI PA directions? Please answer in writing. | P2 and counsel |
| Q7 | Does RazorpayX Payouts need extra approval for payments to many third-party sellers? | P2 |
| Q8 | Can COD and seller security deposits stay entirely outside Razorpay with no contractual limit? | PRD 6.4 |
| Q9 | What is the maximum number of days a transfer can stay on hold (`on_hold: true` with no `on_hold_until`)? | Day-40 rule |
| Q10 | What happens when that maximum is reached: auto-release to the seller, auto-reversal to us, or an error? | Safety |
| Q11 | For API-created linked accounts, after a hold is lifted, is settlement the next working day or the account's own schedule, and what is the cycle in days? | Seller wording |
| Q12 | Is the Direct Transfers API enabled on our account, and may a transfer be created after capture without a time limit? Is there a time limit between capture and `POST /payments/{id}/transfers`? | Coupon top-ups, S5 |
| Q13 | Can a held transfer be partially reversed to the platform balance, repeatedly, before release? | Netting and reserve |
| Q14 | How many minutes, hours or days is an idempotency key remembered for refunds, direct transfers and payouts, and does it work in Test mode? Does the refund idempotency header apply to the India edition? | D1 |
| Q15 | Is there a unique `reference_id` (or other key) on `POST /v2/accounts`? Can a linked account be created through the API without the seller doing anything on Razorpay? What is the rejected state and how is it re-submitted? Does the penny test apply to API accounts, and how long does activation take? | F1 |
| Q16 | Can orders be fetched by `receipt`? Is `unique_receipt` a real parameter, and does the receipt uniqueness hold per account? | D1 |
| Q17 | Are `product.route.*`, `transfer.*` and `settlement.processed` events sent to our platform webhook for linked accounts, or only to the linked account? | D3 |
| Q18 | Which of these are testable in Test mode: instant refunds, refund of a payment that has transfers, disputes, settlements? | Verification plan |
| Q19 | What are the exact settlement and reconciliation report endpoints and fields (including per-payment fee and tax, per-transfer fee, and the linked-account settlement UTR)? Is there a webhook when a linked account's settlement is paid? | S6 |
| Q20 | When we refund, do we get the gateway fee and its GST back? Is the transfer fee returned when a transfer is reversed? | B4 |
| Q21 | What happens to a refund when our balance is short: failure, delay, or a negative balance? Is there an API for our current balance? | Float |
| Q22 | Do you offer restricted API keys, dashboard sub-user roles, and a source-IP restriction for API calls? | I |
| Q23 | What is the PCI-DSS SAQ level for Standard Checkout, and can you give the attestation? | I |
| Q24 | Saved cards and RBI tokenisation, UPI intent, UPI QR, EMI and wallets: are they all on by default for our account, and what is the exact CSP origin list for `checkout.js`? | E |
| Q25 | Is there a per-linked-account fee, a limit on the number of linked accounts, or a batch-onboarding limit? | Cost |
| Q26 | What happens to a linked account when we close a seller: can we delete the stored KYC data? | Erasure |
| Q27 | The full rate card: MDR by method (UPI, cards, netbanking, wallets, EMI), the platform fee, the transfer fee as a percentage and any minimum, instant refund fee, instant settlement fee, penny-test fee. | B4 |
| Q28 | Who bears fee and GST on a refunded or reversed payment? | B4 |
| Q29 | Are fee rates changeable by you with notice, and how much? | Contract |
| Q30 | Who bears a chargeback on a payment whose transfer was already settled to a linked account, and what is the response deadline in days? Does a lost dispute debit our balance or the linked account? | S7 |

### K2. Decisions for the client (PHASES §15 #93 to #103 and CLIENT-DECISIONS E; recommendation in italics)

| Row | Decision | Recommendation |
|---|---|---|
| #93 | Payment path after Razorpay answers: Route, two-step, or COD-first | *Send Q1 to Q8 now; build S1 to S3 in the meantime; decide when the written answer exists. If Route is refused, COD-first (P3) unless counsel clears P2* |
| #94 | Who bears Razorpay's fee, the transfer fee and GST on both (platform or seller) | *Platform bears the gateway fee at launch; transfer fee passed on only if the fee engine and statements show it* |
| #95 | Who bears a chargeback (platform, seller, split by fault) | *Seller if proof of delivery is missing or the seller was at fault, platform otherwise; written in the seller agreement* |
| #96 | Refund speed (normal 5 to 7 working days or instant) and customer wording; who pays an instant fee | *Normal speed, with wording that separates "sent" from "in your account"; instant for failed deliveries only if the fee is small* |
| #97 | Hold rule: release after delivery plus return window days (`returns.window_days` is still open, #61) and the day-40 fallback | *Keep PRD 5.7 as written; the day-40 rule becomes a Korza rule until Q9 is answered* |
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

## Source list (read 2026-12-16)

Route and linked accounts: S-ROUTE https://razorpay.com/docs/payments/route/ · S-FAQ https://razorpay.com/docs/payments/route/faqs/ · S-ACC https://razorpay.com/docs/api/payments/route/create-linked-account.md and `/create-stakeholder.md`, `/request-product-config.md`, `/update-product-config.md` · S-ACC-HOW https://razorpay.com/docs/payments/route/linked-account.md · S-XFER https://razorpay.com/docs/payments/route/transfer-funds-to-linked-accounts.md · S-TRF-PAY `.../route/create-transfers-payments.md` · S-TRF-ORD `.../route/create-transfers-orders.md` · S-HOLD https://razorpay.com/docs/api/payments/route/modify-settlement-hold/ · S-REV https://razorpay.com/docs/payments/route/reversal.md · S-REF-REV `.../route/refund-payments-and-reverse-transfer.md` · S-TRF-FETCH `.../route/fetch-settlement-details/` · S-FEE https://razorpay.com/docs/payments/route/transfer-fees-example · S-DIRECT https://razorpay.com/docs/api/payments/route/direct-transfers-idempotent-request.md
Payments: S-ORDERS https://razorpay.com/docs/api/orders/create.md and `/orders/entity.md`, https://razorpay.com/docs/payments/orders.md · S-CAP https://razorpay.com/docs/payments/payments/capture-settings.md · S-LATE `.../payments/late-authorisation.md` · S-CHK https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/build-integration.md · S-TEST `.../payments/test-upi-details.md`, `test-card-details.md`, https://razorpay.com/docs/api/sandbox-setup.md · S-ERR https://razorpay.com/docs/api/error-handling.md · S-NODE https://razorpay.com/docs/payments/server-integration/nodejs.md
Refunds, settlements, disputes: S-REFUND https://razorpay.com/docs/api/refunds/create-normal.md and `/create-instant.md`, https://razorpay.com/docs/payments/refunds.md · S-SETTLE https://razorpay.com/docs/payments/settlements.md · S-DISP https://razorpay.com/docs/payments/disputes.md
Webhooks and security: S-WH https://razorpay.com/docs/webhooks/ (validate-test, best-practices.md, faqs.md, all.md) · S-IP https://razorpay.com/docs/security/whitelists/ · S-KEYS https://razorpay.com/docs/payments/dashboard/account-settings/api-keys/
RazorpayX: S-XPAY https://razorpay.com/docs/x/payouts/ and https://razorpay.com/docs/api/x/payout-idempotency/make-request/ and https://razorpay.com/docs/webhooks/payouts
RBI: S-RBI https://www.rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=12896 (Master Direction on Regulation of Payment Aggregators, 15 Sept 2025; read through a summariser).
Tax (all partial, see H): CBIC s.52 page, Income Tax TDS rate table and the Finance Bill 2020 memo (search snippets), Razorpay Learn pages (vendor blogs, [U]).
