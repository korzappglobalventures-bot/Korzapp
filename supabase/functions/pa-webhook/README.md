# pa-webhook

Razorpay webhook receiver (docs/RAZORPAY-PLAN.md D2, slice S1). Status: built and unit-tested, **not deployed**, no Razorpay webhook points at it.

```
Razorpay --POST raw body, X-Razorpay-Signature--> verify HMAC on the RAW text (secret list) --> api.enqueue_payment_webhook (service role)
         <-- 200 | 401 bad signature | 413 too large | 503 enqueue failed (Razorpay retries for 24 hours)
```

The worker consumer (`apps/worker/src/payments/consumers/webhooks.ts`) reads the `payments` queue, verifies again, dedupes on `x-razorpay-event-id` and applies. This function never parses, re-serialises or logs the body.

Deployed with `verify_jwt = false` (Razorpay has no JWT). Secrets (Edge Function secrets, entered by the owner, never in git or chat):

| Name | Meaning |
|---|---|
| `RAZORPAY_WEBHOOK_SECRETS` | `current,previous`: the webhook secret of the Dashboard webhook, plus the old one during a rotation. Test and live use different webhooks and secrets. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | supplied by the platform |
| `PA_WEBHOOK_MAX_BODY_BYTES` | optional; can only lower the 256 KB ceiling. The database also enforces the approved config row `payments.webhook.max_body_bytes` (default 262144). |

`../_shared/razorpay-http.ts` is a byte-identical copy of `apps/worker/src/payments/adapters/razorpay-http.ts` (a test fails if they differ).
