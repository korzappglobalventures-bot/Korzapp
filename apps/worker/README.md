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

## Running locally

```
pnpm --filter @korza/worker dev      # tsx watch; loads ./.env in non-production
pnpm --filter @korza/worker test     # unit tests (no database needed)
```

Copy `.env.example` to `.env` and fill `DATABASE_URL`. Health: `http://localhost:8080/health/live` and `/health/ready` (ready runs `select 1`).

**TLS.** Set by `DATABASE_SSL`, never by `?sslmode=` in the URL (the worker strips it, because `pg` treats `sslmode=require` as strict `verify-full`, which fails against Supabase unless its CA is supplied).

| `DATABASE_SSL` | Meaning | Allowed in production |
|---|---|---|
| `verify-full` (default) | verify the server certificate; give the CA with `DATABASE_SSL_CA_FILE` | yes, the only one |
| `no-verify` | encrypted, certificate NOT verified. Local dev against a hosted DB | no, the worker refuses to start |
| `disable` | no TLS. Local Docker Postgres | no |

**What the worker does today (M0):** health endpoint and the outbox relay (`platform.outbox_event` to a pgmq lane). Consumers, sagas, timers and settlement arrive module by module.
