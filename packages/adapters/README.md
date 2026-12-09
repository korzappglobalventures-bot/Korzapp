# packages/adapters

provider adapter library (server only).

EVERY outbound call goes through here (D12): timeout from measured p99, full-jitter backoff, retry budget, idempotency key, circuit breaker only where a real fallback exists. Canonical statuses mapped from each provider, raw payloads stored, dedupe. Webhooks verify the signature on the RAW body. Contract tests use sandboxes plus recorded `fixtures/`. Providers are [TBD] until contracts close (PHASES.md).
