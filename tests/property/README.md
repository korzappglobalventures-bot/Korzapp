# Property tests (fast-check against a real Postgres)

M1 scope (docs/PHASES.md 5.3 "Tests"): **P1** every ledger entry nets to zero; **P2** concurrent stock reserves never go below zero.

| File | Checks |
|---|---|
| `ledger.property.test.ts` | random balanced entries (2-6 lines, status posted/pending, random kind) post via `ledger.post_entry`; per entry `sum(D) = sum(C)` (BigInt); per-account balance delta = signed line sums; replay with the same key returns the same entry and writes nothing; unbalanced / one-sided sets are rejected with `unbalanced_entry`; the deferred constraint trigger alone (rows inserted directly, `set constraints all immediate`) rejects exactly the unbalanced ones |
| `inventory.property.test.ts` | M (2-40) concurrent `inventory.reserve` calls on one stock row (`on_hand` 1-30): `reserved <= on_hand`, `on_hand - reserved >= 0`, `reserved = sum(held qty)`, successes sum to `reserved`, every failure is `out_of_stock` and genuinely did not fit; then a reserve + release mix keeps the same invariants |

## Run

The suite is **skipped** unless `PROPERTY_TESTS_DATABASE_URL` is set. It refuses to start (fails loudly, never prints the URL) unless `PROPERTY_TESTS_ALLOW=1` is also set, or when the URL contains `prod`. Use the hosted **dev** database, connected as the migrating role (`postgres`, the same user the pgTAP runner uses; it inherits the module roles, so it can call the internal functions).

```powershell
$env:PROPERTY_TESTS_DATABASE_URL = "<session-mode or direct postgres URL of the DEV project>"
$env:PROPERTY_TESTS_ALLOW = "1"
pnpm run test:property          # = vitest run tests/property
```

Optional: `PROPERTY_TESTS_DATABASE_SSL=disable|no-verify` (default `no-verify`, dev only), `PROPERTY_TESTS_POOL_MAX` (default 8; raise for more real concurrency, lower if the pooler says "max clients"), `PROPERTY_TESTS_SEED` (replay the seed fast-check prints on failure). Without the variables: `pnpm exec vitest run tests/property` reports the tests as skipped.

`pg` is resolved from `apps/worker` (no new dependency); `pnpm install` must have run.

## Residue left in the database

- Ledger: **none** from the properties (every case runs in a transaction that is rolled back; only sequence values are burned). `setup` commits up to 10 fixed accounts (4 platform accounts matching the 0014 seed, plus seller/customer accounts with fixed owner ids `f0a1c000-...`); `ledger.account` is append-only, so they stay, and re-runs add nothing.
- Inventory: per fixture one `inventory.stock` row, one `stock_movement` ('receive', immutable) and the `reservation` rows (status `released` after `afterAll`). About 15 fixtures per test per run. Stock rows can not be deleted (immutable movements reference them). Unreleased holds remain only if the process is killed before `afterAll`; they expire through the sweeper after 60 minutes.
