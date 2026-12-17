# Switching rider (HYPERLOCAL) delivery on, on the mock provider

Nothing is on by default. This is the order to turn it on in the **development** project, and to turn it off again. The admin screen
`/delivery-exceptions` (section "Rider delivery", card "Switch-on checklist") shows which steps are still open. It reads the same helpers checkout uses.

Plan: `docs/HYPERLOCAL-PLAN.md`. Every value below is an approved `platform.config_value` row; two different staff create and approve a row in production.

## Before you start (owner)

1. Set the Edge Function secret `HYPERLOCAL_MOCK_WEBHOOK_SECRETS` (`current,previous`, development project only) in the Supabase dashboard.
   The checklist cannot see it; it is listed as "check by hand". Until it is set, the mock webhook answers 500 on purpose (fails closed).
2. The worker needs `DATABASE_URL` and `MOCK_HYPERLOCAL_WEBHOOK_SECRET`
   (same value as `current`) and, if the simulator should post through the Edge Function, `MOCK_HYPERLOCAL_WEBHOOK_URL`.

## Steps, in order

| # | What | How | Checklist line |
|---|---|---|---|
| 1 | A provider account | one `logistics.provider_account` row, provider `mock`, status `sandbox`, `credentials_ref` = the secret NAME `MOCK_HYPERLOCAL_SECRET` (never a value) | A provider account exists |
| 2 | Fee model | approved row `hyperlocal.fee_model` = `"fare_plus_buffer"` | The approved fee model |
| 3 | Fee settings (recommended) | approved rows `hyperlocal.fee_buffer_paise` or `_bps`, `hyperlocal.fee_cap_paise` (no row = no buffer, no cap) | buffer / cap |
| 4 | Retention (recommended) | approved row `hyperlocal.raw_event_retention_days` (number, 7 to 3650; recommended 90, client to confirm, PHASES §15 #112); add `hyperlocal.raw_event_purge_mode` = `"blank"` only after a dry-run count looks right | retention |
| 5 | A shop | the shop has HYPERLOCAL in its delivery modes and an active pickup point | shop with mode, shop ready |
| 6 | Online payment | `prepaid.disabled` stays off (COD is refused for a rider delivery) | online payment is open |
| 7 | **Last: the switch** | approved row `hyperlocal.enabled` = `true`. The kill switch `hyperlocal.disabled` must be off | enabled row, kill switch |

When every required line is "Done", a shopper whose address has a fresh serviceable quote is offered a rider. The mock partner decides by the last digit of the
drop pincode (see the adapter); the simulator then walks a booking through assigned, picked up and delivered.

## Turning it off

* Fast: apply the kill switch `hyperlocal.disabled` (admin Flags). New offers and new bookings stop; bookings already in flight keep being tracked.
* Slow: end the `hyperlocal.enabled` row.

## What you can see

* The checklist (above), provider health, quotes in the last hour, bookings in the last 24 hours, shipments with no rider found, a Book again action.
* Raw partner events and quote answers older than the retention are blanked by the worker job `purge-raw-events` once step 4 exists.

## Return pickups by a rider (optional, after the steps above)

A rider can collect a return only when the approved config row `hyperlocal.return_pickup_enabled` = true exists as well. Leave it out and returns stay as they are. The seller still ends the return with the customer's pickup code; a rider event never closes it. Who bears the cost is `[TBD, client]`: it is only recorded.

## Not covered here

A real partner (Porter, Shadowfax): accounts, contracts, signature scheme and every `[U]` fact in the plan. Tax on the fee, the buffer and the partner charge
is `[VERIFY - CA]`. Who bears a cancel after a rider is assigned is `[TBD, client]`.
