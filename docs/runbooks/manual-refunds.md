# Manual refunds: what finance does when a refund cannot be sent to Razorpay

Written 2026-12-17 for slice S3 (migration 0183, DBSCHEMA C-183). The finance desk is admin `/finance`, tab **Refunds**. Two states need a person.

## States

| State | Why | What the desk shows |
|---|---|---|
| `manual` | Razorpay refused the refund for good (payment older than 6 months, not refundable), Razorpay reported the refund failed, or `payments.refund.provider_disabled` is on | the refund, amount, reason, the customer's order, how long it has waited |
| `awaiting_float` | Razorpay answered "insufficient balance": a refund of a payment needs balance in Korza's Razorpay account | same list, marked as waiting for funds. The return's promise timer is paused while it waits |

## Manual refund: maker and checker (different people)

1. **Maker** (needs `settlement.prepare`): refund the customer yourself (Razorpay Dashboard refund, or a bank transfer for an old payment), then record the refund reference in the desk (`api.admin_manual_refund_record`). The reference must be unique; a repeated one is refused (`duplicate_reference`).
2. **Checker** (needs `settlement.approve`, a different person: otherwise `maker_checker`): look at the reference against the Dashboard or bank statement and confirm (`api.admin_manual_refund_confirm`). Confirming marks the refund processed and posts the books entry that every refund posts.
3. Never refund the same order twice: once a reference is recorded on a refund, a different one is refused (`invalid_state`), and the same reference cannot be used on two refunds.

## Awaiting float

1. Add funds to the Razorpay account (finance's bank process).
2. A maker presses **Release** with a reason (`api.admin_refund_release_float`). The executor tries again with a NEW key and receipt (the refused call created nothing at Razorpay), and the return's promise timer gets its days back.
3. If funds are still short it returns to `awaiting_float`.

## Alerts

Nothing sends a message to a person yet (no notification provider). Finance checks the Refunds tab (and the Alerts tab once S7 ships) **every working day**. A refund is overdue against the return promise (`returns.refund_sla_hours`) except while it waits for float.

## Kill switch

The approved config row `payments.refund.provider_disabled` = true sends every new real-provider refund to `manual` instead of calling Razorpay. Use it during a Razorpay outage or a suspected key problem. The mock provider is not affected.

## What this does not do

No refund is ever sent by this page: it only records what finance did by hand. No COD refund (answered `manual_required` by returns, see `docs/RETURNS-COD-PLAN.md`). A refund of a payment that has transfers waits for S5 (reversal first).
