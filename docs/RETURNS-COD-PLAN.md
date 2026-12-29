# Returns for cash-on-delivery orders: plan (slice R4)

Status: **slice 1 (0286, C-286: the customer's refund destination) is built and applied to hosted dev (2026-12-28, recorded as `0286`), and the Edge Function `encrypt-refund-field` is deployed there (version 1).** **Slice 2 (0288, C-288: the staff queue, maker-checker, the reference record, the customer stages) is built, in the repo, see its row.** Postings, the credit note and the recovery from the seller (sections 2 last bullets and 3) are still a plan. Written 2026-12-16, to be read before anything is built. Nothing here decides an amount, a window or who bears a cost: every such value is a config row with no default, and the open questions are in section 6 (PHASES section 15 #76 to #81, CLIENT-DECISIONS A 43 to A 48).

## 0. Where we stand today

- A COD return goes through the same request, seller answer, pickup code and quality check as a prepaid one (0121, 0132). At the money step `returns.issue_refund` answers `{manual_required: true}` and nothing is posted. `api.admin_return_decide_claim` refuses a COD refund with `invalid_state`.
- What the books hold for a delivered COD shipment (0118 `parties.finance_on_delivered`): the customer paid the seller in cash, so the sale itself is NOT on our books. We post only the commission: D `seller_receivable` / C `commission_revenue`, plus a row in `ledger.seller_receivable` (what the seller still owes us). A prepaid sale is different: D `customer_order_liability` / C `seller_payable` and `commission_revenue`.
- So for COD the money to give back is cash that sits with the seller. That is why this slice needs a refund destination, a manual payout record and a way to recover from the seller.
- Existing pieces to reuse, not to copy: the maker-checker payout record for sellers (0073: `api.admin_settlement_decide`, `api.admin_record_payout` with a UTR, the person who records is never the reviewer), netting (`api.admin_net_receivable`, `ledger.apply_to_receivables`), the ledger accounts `customer_refund_payable`, `seller_receivable`, `seller_payable`, the Edge Function `encrypt-kyc-field` (dev key only), `payments.refund`.

## 1. The customer's refund destination

- A new table `returns.refund_destination` (one row per return, never reused across returns): `kind` (`upi` or `bank`), the value as ciphertext (the same envelope as the seller PAN and bank number: `KYC_KEK_BASE64`, `KYC_KEK_ID`), the last four characters in clear for display, `created_at`, `confirmed_at`, `erased_at`. No client grant; RLS on; insert-only apart from the erasure blanking of the ciphertext.
- Entry: on the return page, after the quality check passes (or earlier, when the config row `returns.cod_destination_when` says so) the customer sees "Where should we send your refund?". The value is typed twice (UPI id pattern check; bank account number + IFSC) and sent to an Edge Function modelled on `encrypt-kyc-field` (new function `encrypt-refund-field`: session required, rate limit, the plain value is never logged or stored, returns ciphertext and last four). The RPC `api.set_return_refund_destination` takes only ciphertext and last four, as `0053` does for the bank account.
- Display: only masked (for example `ra••••@upi`), to the customer and to finance staff. A full value is NEVER shown in any screen; finance reads it through a second Edge Function (`refund-destination-reveal`, like the planned bank-number reveal, needs KMS and an audit row per reveal). **Until KMS exists only the dev key is used and no real UPI id or bank number may be entered** (same rule as 0053).
- Changes: the customer may replace it until finance starts the payout; every replace is an event; after the payout starts it is locked.
- Erasure and export: the ciphertext is blanked on an erasure request (`erase_user` step, like the maker workshop strip) once the return is closed; an open COD refund is an erasure blocker (`open_return` already exists). The export lists kind, last four and dates, never the value.
- Retention of the value after payout is `[TBD, client]` (PHASES #69 already asks it for return photos and refund UPI ids; this plan adds the question for bank numbers).

## 2. Staff record a manual refund (maker-checker)

Same pattern as the seller payout, so staff learn one thing.
- New states of the refund (a table `returns.cod_refund`, one per return): `awaiting_destination` > `to_pay` (queue for finance) > `approved` (checker) > `processing` (maker started the transfer) > `paid` (UTR recorded) or `failed` (reason).
- Rights: a new key `refunds.cod.prepare` for the maker and the existing finance checker key for approval (keys are drafts until the client names the roles; CLIENT-DECISIONS A 40 already asks who approves and above what amount). The person who approves is never the person who records the transfer, and neither is the person who decided the claim (`claims.decide`) for the same return; the database refuses it (`maker_checker`).
- RPCs (all AAL2, all with an audit row): `api.admin_cod_refund_queue`, `admin_cod_refund_approve` (reason required to reject), `admin_cod_refund_start`, `admin_cod_refund_record` (method `upi`/`imps`/`neft`, UTR 6 to 30 letters and digits, transfer date not in the future, optional proof file in a new private bucket `refund-proof`, kept out of the orphan sweep until its retention is decided), `admin_cod_refund_fail`.
- What the books post when the transfer is recorded: one balanced entry, idempotency key `cod_refund:{return_id}`. Because the sale was never on our books, the prepaid reversal does not apply. Two effects, both to be confirmed with the CA before the postings slice is written (`[VERIFY - CA]`): (a) the commission on the returned lines is given back: D `commission_revenue` / C `seller_receivable` for `returns.return_line.commission_reversed_paise` (the same per-line floor as prepaid), and the `ledger.seller_receivable` row is reduced; (b) the cash we paid the customer is a claim on the seller: D `seller_receivable` / C a clearing account for the money that left our bank. Which clearing account (an existing one or one new account in the chart) is chosen when the migration is written, and logged as a C-n row. If the answer to question 1 is that the seller pays the customer directly, (b) disappears and only (a) remains.
- A credit note (`CN` series, zero tax today) is issued at the same moment as for prepaid.

## 3. Recovering the money when the seller bears the cost

Depends on the answer to question 1 below (who pays the customer). Written for the case "we pay the customer, then recover":
- The cash the seller keeps is already the seller's liability to nobody on our books, so recovery is a receivable. When the cost bearer is `seller` (the claim decision or the reason kind decides it, `[TBD]`, A 38), the amount paid out is added to `ledger.seller_receivable` as a new row with `since` = the payout date (kind `return_cash`).
- Recovery order, using only what exists: first `api.admin_net_receivable` against the seller's `seller_payable` (the seller's prepaid takings), then the COD remittance flow (`api.admin_record_cod_remittance`, reconcile), then the security deposit rules of 0074 (a forfeit needs its own two-person proposal; not automatic).
- When the cost bearer is `platform`, no receivable is created: the amount is an expense posted like `return_claim_absorb` (D `promise_payout_expense`) and the commission reversal still applies.
- The seller sees the receivable on Payments (read only, plain words, with the return code), and an in-app notification `return_update` when it is created. A seller who disputes it uses the ticket flow (no new object).
- If the seller case is the one where the seller itself already refunded the customer in cash, a "seller refunded directly" record could end the return without any platform payout. Whether that path exists at all is question 1.

## 4. States, timers, what the customer sees

- Return states stay as they are (`return_picked_up`, `qc_passed`, `refunded`, `qc_failed_claim`, `refund_denied`). COD adds a refund sub-state on the return page: `needs_destination` ("Tell us where to send your money"), `with_us` ("We are preparing your refund"), `sent` (amount, method, date, the last four of where it went, the UTR), `could_not_pay` ("We could not send it: check your details", with a button to change them).
- Timers (all config rows, no seeded values): `returns.cod_destination_days` (how long the customer has to give a destination before the return closes without a refund `[TBD]`), `returns.cod_refund_sla_hours` (finance's promise, reuses the sweeper `returns.sweep_refund_sla` and `returns.refund_breach` as they are; the same overdue flag appears in the staff queue), and a reminder before the destination deadline (needs the notification platform, another lane; without it the customer sees the deadline on the return page only).
- The seller sees the state without the amount, as for prepaid. Staff see everything except the full destination.
- Customer notifications (SMS, WhatsApp, email) wait on DLT and MSG91; nothing is promised by message in this slice.

## 5. Abuse limits (config keys, NO seeded row; no row = no limit unless stated)

- `returns.cod_max_per_customer_per_30_days` (count of COD returns refunded to one customer; a request above it needs staff to accept it).
- `returns.cod_max_refund_paise_without_second_review` (above it a second approver is required even if the first checker approved; see A 40).
- `returns.cod_destination_change_max` (changes allowed per return).
- `returns.cod_same_destination_max_customers` (one UPI id used by many different customers is a flag, not a block; flag only, staff decide). The comparison uses a keyed hash of the value (HMAC with a separate key, never the ciphertext), so staff can see "this destination was used on N other accounts" without seeing the value.
- `returns.cod_request_rate_per_hour` (technical value, same pattern as `returns.request_rate_per_hour`).
- A flag never blocks a customer by itself: it routes the refund to a second reviewer. No automatic ban.

## 6. Questions for the client (all `[TBD, client]`, added to PHASES section 15 and CLIENT-DECISIONS)

1. **Who pays the customer for a COD return: we pay and then recover from the seller, or the seller pays the customer directly and we only track it?** (Everything in sections 1 to 3 assumes "we pay"; the other answer removes most of the work.)
2. **Where can the customer receive the money:** a UPI id, a bank account, or both; is cash handed back by the pickup person an option; may the customer choose store credit instead (A 39)?
3. **Who bears the cost on a COD return** (the reasons, the damaged-item claim, the pickup)? The same rule as prepaid (A 38) or a different one?
4. **Times:** how long the customer has to give a destination, how long finance has to pay after the check, what happens if the customer never gives one.
5. **Recovery from the seller:** the order of recovery (payable, remittance, deposit), a due date for what the seller owes, and what happens when it stays unpaid.
6. **Limits:** the abuse limits in section 5 (counts, amounts, who reviews a flag), and the amount above which a second approver is needed.
7. **Retention** of a refund destination after the payout, and whether the proof of the transfer is kept and for how long.
8. Confirm the accounting treatment of the commission reversal and the credit note on a COD return **[VERIFY - CA]**.

## 7. Build order once the answers exist

0286 destination table, the encrypt Edge Function, the customer screen (BUILT 2026-12-28, see C-286; it numbers the table `returns.refund_destination` and keeps the "typed twice" check in the storefront Server Action, not in the function); 0288 (BUILT 2026-12-29, without the ledger postings and the credit note, which wait for the CA) the cod refund queue, maker-checker RPCs, the ledger postings and the credit note; 0288 (planned number) the ledger postings, credit note and recovery from the seller (receivable row, netting hook, Payments display); then limits and the overdue flag for COD. Each slice with pgTAP, no migration applied without the owner's yes. A live check needs the dev key only.
