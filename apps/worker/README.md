# apps/worker

Node + TypeScript service on ECS Fargate (Mumbai). Connects to Postgres directly or in session mode with its own role and a fixed pool of 10-20 (NOT the transaction pooler).

**Read:** `docs/ARCHITECTURE.md` 3.2, `docs/05-system-design.md` sections 17-20 (idempotency, outbox, state machines, sagas), `docs/RULES.md`.

Layout mirrors the database modules (05 section 34):

```
src/
  core/        outbox relay, pgmq lane runner, inbox helper, saga runner, db pool, config, otel, health endpoint
  <module>/    consumers/ (idempotent: effect + inbox row in one transaction; DLQ after read_ct > 5)
               jobs/      (cron/timers: seller accept, dispatch cut-off, pickup expiry, COD ageing, settlement, recon)
               adapters/  (thin glue to packages/adapters for this module)
               index.ts   (the ONLY import surface of the module; dependency-cruiser enforces)
```

Lanes: `payments` (highest), `orders`, `delivery`, `notify`, `index`, `ai` (budget-capped), `settlement` and `recon` (singletons via advisory lock).
