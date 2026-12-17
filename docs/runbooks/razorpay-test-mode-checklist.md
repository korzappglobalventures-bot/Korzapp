# Razorpay test mode: what the owner sets up, and how a person checks it

Written 2026-12-17 for slices S1 to S3 (plan: `docs/RAZORPAY-PLAN.md`). **Test mode only.** The code refuses any `rzp_live_` key; the provider row stays `mock` until step 6. Nothing here is pasted into chat, a ticket or a commit: values go straight into the places named below.

## 1. Secrets (by name; the owner types the values)

| Where | Name | Meaning |
|---|---|---|
| Supabase Edge Function secrets | `RAZORPAY_KEY_ID` | test key id (`rzp_test_...`), also sent to the browser by the order function |
| Supabase Edge Function secrets | `RAZORPAY_KEY_SECRET` | test key secret (Basic auth to Razorpay and the Checkout signature check) |
| Supabase Edge Function secrets | `RAZORPAY_WEBHOOK_SECRETS` | `current,previous`: the secret of the Dashboard webhook, plus the old one while rotating |
| Supabase Edge Function secrets | `ALLOWED_ORIGINS` | exact storefront origins, no wildcard (the Vercel storefront and `http://localhost:3100`) |
| Supabase Edge Function secrets | `APP_ENV` | `dev` on hosted dev |
| worker environment file (gitignored) | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRETS` | the worker verifies webhooks again and makes refund and poll calls |

Check by NAME only: `supabase secrets list` shows names and digests, never values. Nobody reads or prints an env file.

## 2. Razorpay Dashboard (Test mode)

1. Webhook URL: `https://<project-ref>.supabase.co/functions/v1/pa-webhook`. Set a secret; that secret is `RAZORPAY_WEBHOOK_SECRETS`.
2. Events: `payment.captured`, `payment.failed`, `payment.authorized`, `order.paid`, and all `refund.*`.
3. Leave the account's own payment-method settings at their defaults. `payments.checkout.methods` has no value until the client answers PHASES §15 #98.

## 3. Deploy (needs the owner's approval; first deploy of any payment function)

- `supabase functions deploy create-payment-order` (JWT check ON).
- `supabase functions deploy pa-webhook --no-verify-jwt` (Razorpay sends no JWT; the HMAC is the check).
- The worker picks up the keys at start; it registers the Razorpay provider only when all three variables exist.

## 4. Database (already applied on hosted dev 2026-12-17: 0170, 0175, 0180, 0183, 0184)

Nothing to run. `prepaid.disabled` is seeded OFF. No `payments.model` row exists (do not create one in test mode).

## 5. First checks, in this order

1. Run the probe once: `RAZORPAY_KEY_ID=... RAZORPAY_KEY_SECRET=... node scripts/razorpay/probe-test-mode.mjs`. Copy its table into `docs/RAZORPAY-PLAN.md` (K1 Q5, Q14, Q34, Q35 and the D1 receipt rule) as [V] or as a corrected [U].
2. In the Dashboard, send a test webhook to the URL: the function answers 200 and the worker log shows an enqueued message. A wrong secret must answer 401.
3. Place a prepaid order with `provider = razorpay` (step 6), pay with a Razorpay test card, and see: the order moves to paid through the webhook, the success redirect agrees, the pay page shows the right states.
4. Pay with `failure@razorpay` (UPI): the intent fails, the order stays `pending_payment`, the customer can retry and the SAME Razorpay order is reused.
5. Refund the paid order from the seller reject or cancel path: the refund shows `pending`, then `processed` through `refund.processed`.
6. Run `pnpm exec playwright test tests/e2e/razorpay-checkout.spec.ts` through its config. It skips itself without a `rzp_test_` key. Read the browser console on `/pay/{id}` for CSP report-only messages and correct the origin list in `apps/storefront/src/features/checkout/razorpay-csp.ts` (those origins are marked unverified).

## 6. Turning the provider on (two people)

`payments.pa_provider` = `razorpay` is an approved config row: one person creates it, a different person approves it. Remove it (or set `mock`) to roll back. `prepaid.disabled` on stops new intents; the storefront hides the online option.

## Not provable in test mode (plan S2)

UPI intent apps, WebView and PWA redirect, 3-D Secure variety, bank timeouts, saved cards and tokenisation. Test mode also shows a cancelled payment as successful, so cancellation handling is never proved there.
