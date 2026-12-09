# Korza — instructions for every task

Korza is a local multi-vendor marketplace for India. All planning documents live in [docs/](docs/). Start with [docs/README.md](docs/README.md) for the index and reading order. The repo folders are scaffolded per [docs/STRUCTURE.md](docs/STRUCTURE.md) (apps, packages, supabase, tests, scripts, infra) but contain no code and no installed dependencies yet. Do not install packages or pin versions unless asked (P0-16 in `docs/PHASES.md`).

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
