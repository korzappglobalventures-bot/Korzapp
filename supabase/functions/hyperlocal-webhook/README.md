# hyperlocal-webhook

Receiver for hyperlocal delivery partner webhooks (docs/HYPERLOCAL-PLAN.md). `POST /hyperlocal-webhook?provider=mock`.

- Verifies the raw body (`x-mock-signature`, hex HMAC-SHA256) and queues it unchanged on the pgmq `delivery` lane through `api.enqueue_delivery_webhook`. The worker verifies again and applies it.
- Only `mock` has a verifier. `porter` and `shadowfax` answer 501 until their contract names the signature scheme.
- Secrets (Edge Function secrets, set by the owner): `HYPERLOCAL_MOCK_WEBHOOK_SECRETS` (`current,previous`, development project only).
- Deployed with `verify_jwt = false`. **Not deployed yet.**
