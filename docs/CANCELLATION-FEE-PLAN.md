# Repeat-cancellation fee (plan, client decision 2026-12-31) — NOT BUILT

## Decision (client, in chat)
A customer who has cancelled 2 orders in the last 30 days pays a fee on the next cancel. Applies everywhere (inside the city, inside 1 km, no distance exception).
- Counting window: last 30 days (recommended default, confirmed).
- Fee: the delivery fee of the cancelled order. The fee goes to the platform.
- Prepaid: taken out of the refund. COD: nothing was paid, so the fee is written as a debt on the customer and added at the checkout of the next order.
- When the fee applies: only to a cancel AFTER the seller has accepted. A cancel before the seller accepts stays free (that is all a customer can cancel today, 0042, PRD 5.4 "free").

## What this means for the code (nothing below exists yet)
1. **Wider cancel window.** Today `api.cancel_my_order` (0042) works only until the seller accepts. The fee only exists after acceptance, so the customer must be allowed to cancel a `seller_accepted` and maybe an `in_production` shipment. That needs: stock release for committed reservations, voiding the pending COD ledger entry or refunding prepaid, made-to-order work already started (PRD 5.4 wider window, seller notice, `[TBD]` for a made-to-order cancel after work began).
2. **Count.** A table or view of cancels by this customer in 30 days (`oms.cancellation` has `cancelled_by = 'customer'`, `reason_code = 'customer_cancelled'`), the window and the threshold as approved config rows (`orders.cancel_fee_window_days` 30, `orders.cancel_fee_free_cancels` 2).
3. **Fee.** Amount = the shipment's `delivery_fee_paise`. A fee of 0 (free delivery) means no fee. Book it as platform revenue (new ledger account, GST on it `[VERIFY - CA]`).
4. **Prepaid:** subtract from the refund amount (refund engine 0045, S3 real refunds); the customer sees the amount before confirming the cancel.
5. **COD:** a customer debt table, added as a line at the next `checkout_preview` and `place_order` (both replaced from their latest text; the order total identity and invoice line need a rule), and a way to forgive or clear it.
6. **Screens:** confirm dialog on the order page with the amount; seller and admin order views show it; en and hi text.
7. **Privacy:** export and erasure hooks (debt rows).

## Open questions for the client (not decided)
- Does a made-to-order cancel after work began cost more than the delivery fee (the shop lost material)? Who bears that?
- Is a cancel by the seller, a payment failure or an expired order counted? (Recommended: only customer cancels after acceptance.)
- A customer with unpaid COD debt who never orders again: write it off after how long?
- GST and invoice for the fee (`[VERIFY - CA]`).
- This differs from PRD 5.4 ("free before ready_to_ship"); PRD and `05` must change in the same step.

Recommended first slice: items 2 and 3 plus 1 for ready-stock COD orders only (smallest), then prepaid deduction, then COD debt.

## Status
Slice 1 built (`0294`): COD ready-stock, cancel after accept, count and fee row, storefront form. Not built: slice 2 (prepaid refund deduction), slice 3 (COD debt at checkout), made-to-order, privacy hooks, seller and admin views, ledger and GST.
Slice 2 built (`0295`): prepaid, fee kept out of the refund, ledger entry to `cancellation_fee_revenue`. Remaining: slice 3 (COD debt at checkout), made-to-order, privacy hooks, seller and admin views, GST.
Slice 3 built (`0297`, in the repo, not applied until the owner says): the owed COD fee is added to the cash of the next COD order by a trigger, collected on delivery, returned to owed if that order dies; checkout shows a line. Remaining: forgive/write-off, remittance of the fee from the shop to the platform, seller and admin views, privacy hooks, made-to-order, GST.
Seller and admin views built (`0298`, in the repo): the shop's order page and the delivery-agent screen say how much of the cash is an earlier order's fee (belongs to Korza), the shop sees the fee its own cancelled shipment caused, and the admin order sheet lists charged and carried fees. Remaining: an admin list or summary of owed fees, forgive/write-off, remittance, privacy hooks, made-to-order, GST.
Admin list and summary built (`0299`, in the repo): admin `/cancellation-fees`. Remaining: forgive/write-off, remittance, privacy hooks, made-to-order, GST.
Forgive path built (`0300`, in the repo): staff with `orders.override` waive an owed fee with a reason. Remaining: remittance of collected fees, privacy hooks, made-to-order, GST.
Privacy hooks built (`0301`, in the repo): export key `cancellation_fees`, erasure blanks the waiver text. Open: whether an owed fee should block erasure. Remaining: remittance of collected fees, made-to-order, GST.
Remittance built (`0302`, in the repo): the collected COD fee becomes part of what the shop owes Korza (receivable `cancel_fee_paise`, entry D shop receivable / C `cancellation_fee_revenue`), collected by the normal COD remittance and netting. Remaining: made-to-order, GST, a separate fee line on the shop's COD account, an erasure blocker for an owed fee (owner).
Made-to-order cancel decided and built (`0303`, client answers 2026-12-31): allowed after accept and before production starts, same fee rule, same refund, no separate charge; customised items stay refused. The open question about a cancel after work began is answered by 'no cancel once production starts'. Remaining: GST, a separate fee line on the shop's COD account, an erasure blocker for an owed fee (owner).
