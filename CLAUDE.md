# Korza — instructions for every task

Korza is a local multi-vendor marketplace for India. All planning documents live in [docs/](docs/). Start with [docs/README.md](docs/README.md) for the index and reading order. The repo follows [docs/STRUCTURE.md](docs/STRUCTURE.md). Dependencies are installed and pinned ([docs/DEPENDENCIES.md](docs/DEPENDENCIES.md)); do not add or bump packages unless asked. Current state: phase M0 (`docs/PHASES.md` §5.2), with the M1 sign-in slice started. Built: migrations `supabase/migrations/0001`–`0005` (applied to the hosted dev database, 123 pgTAP tests in `supabase/tests/`); the worker (health endpoint, outbox relay); the `auth-send-sms` Edge Function (Send SMS hook, sandbox provider, deployed to hosted dev; real SMS waits on DLT P0-5 and MSG91 keys); phone-OTP login in the storefront (Next.js, dev port 3100 because Windows reserves 3000 on the owner's machine), seller (5174) and admin (5175) apps; a role gate in seller and admin (`packages/shared/src/permissions/access.ts`: admin needs one platform permission via `api.has_permission`, seller needs a non-empty `api.current_seller_ids`; fails closed; UX guard only, RLS still authorises data); `packages/i18n` (en, hi) and the shared auth helpers. Also built (tables, RLS, pgTAP only; no RPCs yet): migrations `0006`–`0010` (parties, catalog, pricing, inventory, ledger; applied and passing) and `0011`–`0014` (oms core, cart and payments, tax, seeds; all applied to hosted dev and passing). Not built: owner RPCs for all of these, checkout, GST rounding, the `order` state machine rows, admin 2FA, the compliance module, the observability collector. Run with `pnpm install` then `pnpm run dev` (pnpm only, never npm).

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

## The docs are living documents

The owner wrote `docs/` themself. They may contain mistakes, gaps or things that can be done better. When you find one (a wrong DDL detail, a rule that cannot work on the hosted database, a missing permission key, a simpler or faster design), **fix the doc in the same change** instead of working around it silently:

1. Fix the highest-ranked document that is wrong; fix lower ones to match (see "Source of truth").
2. Log every deviation from the spec in `docs/DBSCHEMA.md` §29.1 as the next `C-n` row (what the spec said, why it fails or is worse, what was decided), and tell the owner in your summary.
3. Do not change a business rule, scope item or `[TBD]`/`[VERIFY]` value on your own: those are the client's decisions, so ask. Technical corrections and optimisations need no permission; business changes do.

## Review policy

Do not run a database-reviewer agent on every migration. Write the migration and its pgTAP tests, give the owner the apply/test commands, and fix failures from the real output. Spawn a reviewer only when a migration or test fails and the cause is not obvious after reading the error, or for a security-sensitive change the owner asks to have reviewed.
