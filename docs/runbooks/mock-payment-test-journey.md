# Test journey: online payment on the mock provider (no real money)

Status 2026-12-19: switched on for the hosted dev storefront (`korzapp.vercel.app`) by setting the Vercel variable
`PAYMENTS_MOCK_ENABLED=1` (production target, project `korzapp`) and redeploying. **Remove it before any real launch**
(`docs/runbooks/razorpay-cutover.md`, mock-off check). The database refuses the mock pay call on any database without
the dev marker, and refuses a mock intent in production once a `payments.model` row exists (0203).

## What is on
- Checkout offers "Pay online (test mode)". Pressing it creates the order as `pending_payment` and opens `/pay/{orderId}`.
- `/pay/{orderId}` has two buttons: **Captured** (order confirmed, same path a real gateway callback uses) and **Failed**
  (order stays `pending_payment`; pay again until the stock hold runs out).
- Customised items (prepaid only) can now be bought.

## Customer
1. Add items, go to checkout, choose "Pay online (test mode)", place order, press Captured. Expect the order page with `?paid=1`.
2. Repeat, press Failed, then pay again. Expect the order to stay awaiting payment, then confirm.
3. Buy a customised item (name plate). Expect it to be accepted only through the online choice.
4. Cancel a paid order before dispatch. The refund needs the **worker running** (refund executor; mock provider). Without
   it the refund stays pending.
5. After delivery, ask for a return; the refund follows the returns rules (returns must be switched on by approved config rows).

## Seller (phone 9999900001 or 9999900002 for the demo shops)
1. The paid order shows in Orders (a `pending_payment` order does not).
2. Accept, start production if needed, pack with a photo, dispatch (SELF or PICKUP), confirm delivery with the customer's code.
3. Payments: a delivered prepaid order adds to the balance payable. Ask for a payout, or press **Pay me now (test)** to
   have it completed at once with a `FLASH...` reference (needs migration 0214 applied and a verified bank account).
4. Notifications bell shows the new order.

## Admin (needs 2FA; cannot be automated)
1. Orders: the order shows payment captured.
2. Finance: settlement queue (**Pay now (test)** completes any open request at once; the real approve then record-with-UTR
   path still needs two different people), refunds tab (record by one person, confirm by another),
   reconciliation and disputes tabs are empty on the mock provider.
3. Returns queue for return decisions and claims.

## Known limits
- No real gateway call, no webhook. Reconciliation, disputes and held transfers need real Razorpay test keys.
- The seller payout is a manual bank-transfer record, not money movement.
