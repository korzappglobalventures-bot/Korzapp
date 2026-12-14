# Korza — repository structure

Derived from PRD Appendix A.3, `05-system-design.md` §3 and §34, `ARCHITECTURE.md` §2.2 and §3.2, `DESIGN.md`, `RULES.md` and `PHASES.md` M0. This file is the map; each folder has its own `README.md` with the local rules. **Status: folders and config exist, no code, no dependencies installed.** Turborepo + pnpm per P0-16 in `PHASES.md`, which starts at W2 after platform gates G1–G5.

## Tree

```
Korzapp/
├─ CLAUDE.md                      instructions loaded on every task
├─ docs/                          the plan (read-only for feature work; update with the change)
│  ├─ README.md  STRUCTURE.md  03-PRD  05-system-design  RULES  DBSCHEMA  ARCHITECTURE  DESIGN  PHASES  01  02  04
│  └─ runbooks/                   launch runbooks (05 §37), written before launch
├─ apps/
│  ├─ storefront/                 Next.js 16 customer site (Cache Components)         Launch
│  ├─ seller/                     Vite + React seller panel (PWA) + delivery mode     Launch
│  ├─ admin/                      Vite + React admin panel                            Launch
│  ├─ worker/                     Node worker (ECS Fargate)                           Launch
│  │   └─ src/core/ + src/<module>/{consumers,jobs,adapters}/index.ts  (mirrors DB schemas)
│  └─ customer-app/               Expo apps                                           Wave 1
├─ packages/
│  ├─ ui/                         shadcn + Tailwind v4 tokens, statusMap, product components
│  ├─ i18n/                       ICU catalogues: en, hi
│  ├─ shared/                     permission map, machines, constants, events, errors, zod validation,
│  │                              money, tax, fee-engine (TS mirror of SQL), RPC wrappers
│  ├─ adapters/                   provider adapter library (server only) + fixtures + contract tests
│  └─ db-types/                   GENERATED, never hand-edited
├─ supabase/
│  ├─ migrations/                 schema truth (order: DBSCHEMA §26)
│  ├─ functions/                  Edge Functions (PRD A.4 names) + _shared/
│  ├─ tests/<module>/             pgTAP per module + rls/
│  └─ seed/                       roles, permissions, chart of accounts, transitions, config keys
├─ tests/                         e2e (Playwright), load (k6), property (fast-check), chaos, recon, ai
├─ scripts/                       codegen/ (generate from packages/shared), checks/ (migration-numbers.mjs), db/ (migration-status.mjs, drift.mjs: read-only migration history tools, README inside)
├─ infra/                         ECS, CloudFront, Valkey, Cloudflare, secrets (IaC tool [TBD])
├─ .github/                       PR template (D1–D18 + Definition of Done), workflows/ (none yet)
└─ package.json  pnpm-workspace.yaml  turbo.json  tsconfig.base.json  .dependency-cruiser.cjs  .env.example
```

## Why it is shaped this way

| Decision | Reason | Source |
|---|---|---|
| Monorepo (Turborepo + pnpm) | One permission map, fee engine and validation shared by panels, RPCs and Edge Functions; removes the drift class of bug | ARCH 2.2, RULES §3 |
| `apps/worker/src/<module>/` mirrors DB schemas | Module = bounded context. Imports only through `index.ts` (dependency-cruiser) so extraction later is a move, not a rewrite | 05 §3, §34 |
| `packages/adapters` is server-only and separate from apps | All outbound calls share timeout, backoff, idempotency and breaker (D12); browser apps must never import it | 05 D12 |
| `packages/shared` is the only source for keys, machines, constants, errors, events | Generated into SQL seeds and Edge `_shared`; CI fails on a dirty diff | RULES §3, §13 |
| `supabase/` stays the schema home even if G1–G5 move us to RDS | Money tables avoid Supabase-only features so a move is a `pg_dump` | PRD A.2 rule 7 |
| `tests/` separate from `supabase/tests/` | DB-level pgTAP lives with migrations; cross-system tests need the whole stack | 05 §36 |
| No folders for Wave 1+ features, only `customer-app` | YAGNI: do not create tables or code for later phases ahead of need | PHASES §8 |

## Dependency rules (enforced by `.dependency-cruiser.cjs`, not yet run)

1. `apps/*` never import another app. Shared code goes through `packages/*`.
2. `packages/*` never import `apps/*`.
3. Browser apps (`storefront`, `seller`, `admin`, `customer-app`) never import `packages/adapters`.
4. A worker module is imported only through its `index.ts` (or `core/`).
5. No circular imports.

## Where to put a new thing

| Adding | Goes in |
|---|---|
| Table, column, index, RLS policy | `supabase/migrations/NNNN_<module>_<change>.sql` + `supabase/tests/<module>/` + update `docs/DBSCHEMA.md` |
| RPC | migration (in `api` schema, `security definer`, `search_path=''`) + pgTAP + `packages/shared/src/api` wrapper |
| Permission key, status, constant, error code, event name | `packages/shared`, then run codegen |
| Event consumer or timer | `apps/worker/src/<module>/{consumers,jobs}` |
| Job that deletes files from Storage | `apps/worker/src/<module>/jobs` plus an entry in the `platform.storage_sweep_*` allowlist (0097): a new bucket needs its own reference rule and test, never automatic |
| Provider (payment, delivery, SMS…) | `packages/adapters/src/<kind>/<provider>` + webhook function + contract tests |
| Storefront page | `apps/storefront/src/app/...` + row in the route cache table (05 §8.1) |
| Seller or admin screen | `apps/<seller|admin>/src/routes` |
| Shared UI component or status chip | `packages/ui` (chips only via `statusMap`) |
| String | `packages/i18n/locales/{en,hi}` |
| Webhook | `supabase/functions/<name>` (verify raw-body signature, persist, 200, then process) |
| Runbook | `docs/runbooks/` |

## Not decided yet (do not guess)

- Pinned versions of Node, pnpm and every dependency (set at P0-16). Starter configs carry no versions.
- Infrastructure-as-code tool (`infra/`), CI workflow files, Storybook and test-runner setup.
- Whether we stay on Supabase (gates G1–G5); the `supabase/` folder name is kept either way.
- Provider folders under `packages/adapters` are placeholders until contracts close (Cashfree vs fallback, Porter, Shadowfax, GSP, KYC).
- `trust` has no tables yet (DBSCHEMA C8).
