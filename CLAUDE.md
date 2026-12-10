# Korza — instructions for every task

Korza is a local multi-vendor marketplace for India. All planning documents live in [docs/](docs/). Start with [docs/README.md](docs/README.md) for the index and reading order. The repo follows [docs/STRUCTURE.md](docs/STRUCTURE.md). Dependencies are installed and pinned ([docs/DEPENDENCIES.md](docs/DEPENDENCIES.md)); do not add or bump packages unless asked. Current state: phase M0 (`docs/PHASES.md` §5.2), with the M1 sign-in slice started. Built: migrations `supabase/migrations/0001`–`0005` (applied to the hosted dev database, 123 pgTAP tests in `supabase/tests/`); the worker (health endpoint, outbox relay); the `auth-send-sms` Edge Function (Send SMS hook, sandbox provider, deployed to hosted dev; real SMS waits on DLT P0-5 and MSG91 keys); phone-OTP login in the storefront (Next.js, dev port 3100 because Windows reserves 3000 on the owner's machine), seller (5174) and admin (5175) apps; a role gate in seller and admin (`packages/shared/src/permissions/access.ts`: admin needs one platform permission via `api.has_permission`, seller needs a non-empty `api.current_seller_ids`; fails closed; UX guard only, RLS still authorises data); `packages/i18n` (en, hi) and the shared auth helpers. Not built: catalog, pricing, inventory, cart, checkout, ledger, tax, admin 2FA, the compliance module, the observability collector. Run with `pnpm install` then `pnpm run dev` (pnpm only, never npm).

## Source of truth (highest wins)

1. `docs/03-PRD.md` — what to build (scope, business rules).
2. `docs/05-system-design.md` — how to build (binding HLD/LLD, Design Rules D1–D18, Definition of Done §35).
3. `docs/RULES.md` — checkable ALWAYS/NEVER rules and the "done?" checklist.
4. `docs/DBSCHEMA.md` — exact DDL, RLS, seeds, migration order.
5. `docs/STRUCTURE.md`, `docs/ARCHITECTURE.md`, `docs/DESIGN.md`, `docs/PHASES.md` — wiring, UI, delivery sequence.
6. `docs/01`, `02`, `04` — background and detail.

If two documents disagree, the higher one wins and the lower one is fixed in the same change.

## Read before you work

| Task | Read first |
|---|---|
| Any task | PRD section for the feature, `05` Part B for the module, `RULES.md` |
| Edge Functions, money, permissions, caching, personal data | `RULES.md` plus `05` §15–§24 |
| Tables, RPCs, RLS, migrations | `DBSCHEMA.md` (module section, §4 patterns, §24 checklist, §26 order) |
| UI | `DESIGN.md` |
| Where a file goes, folder rules | `docs/STRUCTURE.md` and the `README.md` inside the folder |
| Planning, scoping, "what next" | `PHASES.md` (entry/exit gates, decision log) |
| Infrastructure, hosting, vendors | `ARCHITECTURE.md` (gates G1–G5, risks) |

## For every task

1. Identify the module(s) touched (05 §3) and follow their rules in 05 Part B.
2. Follow Design Rules **D1–D18** (05 §0). Any exception must be written in the PR description.
3. Meet the Definition of Done (05 §35).
4. If a task changes a rule, flow, table or event, update `docs/05-system-design.md`, `docs/DBSCHEMA.md` (and the PRD if scope changes) in the same change.
5. Items marked `[TBD]` or `[VERIFY]` are not decided: ask instead of assuming. The decision log is `docs/PHASES.md` §15.
6. Never invent business values (commission %, deposits, COD limits, caps, notice periods). They are `config_value` rows, `[TBD]` until the client confirms.
