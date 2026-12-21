# Korza documentation index

Korza is a local multi-vendor marketplace for India (launch city Kota). These files are the complete plan. No code exists yet.

| File | What it answers | Wins on |
|---|---|---|
| [03-PRD.md](03-PRD.md) | What are we building, for whom, in which release? Includes core table and event lists (Appendix A) | scope |
| [05-system-design.md](05-system-design.md) | How is it built? Design Rules D1–D18, HLD, LLD, flows, Definition of Done (§35), open items (§38–39) | design |
| [RULES.md](RULES.md) | Checkable ALWAYS/NEVER rules and the "done?" checklist | enforcement |
| [DBSCHEMA.md](DBSCHEMA.md) | Every schema, table, constraint, index, RLS policy, seed row, migration order, test plan, PII handling | exact DDL |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Surfaces, components, integrations, hosting, risks, platform gates G1–G5 | wiring |
| [DESIGN.md](DESIGN.md) | Tokens, layout, components, per-surface identity, UI compliance rules | UI |
| [STOREFRONT-BACKLOG.md](STOREFRONT-BACKLOG.md) | What is left on the customer site (PRD §4.1), extra ideas, suggested order, who does what | storefront planning |
| [STRUCTURE.md](STRUCTURE.md) | Repo folder map, dependency rules, where each kind of file goes | layout |
| [DEPENDENCIES.md](DEPENDENCIES.md) | Every package, tool and version to install, with PowerShell commands (proposed, versions read 2026-12-09) | tooling |
| [PHASES.md](PHASES.md) | Phase 0 → Launch MVP → Wave 1/2 → All-India; gates, rollback, approvals lead times, decision log | sequence |
| [SELLER-ONBOARDING.md](SELLER-ONBOARDING.md) | Seller onboarding and KYC: decisions, flows, 0046 schema, 0047 read RPC spec, screens, open questions | feature plan |
| [01-platform-requirements-baseline.md](01-platform-requirements-baseline.md) | Engineering baseline, module inventory, legal register | background |
| [02-tech-research.md](02-tech-research.md) | Vendors, costs, approvals, verification backlog | background |
| [04-local-maker-model-analysis.md](04-local-maker-model-analysis.md) | Local-maker business model, worked unit economics | background |
| [CLIENT-QUESTIONS.md](CLIENT-QUESTIONS.md) | Source list of everything only the client can decide or obtain | client decisions |
| [VENDOR-DEPENDENCIES.md](VENDOR-DEPENDENCIES.md) | Every external account/vendor/approval needed (payments, SMS, WhatsApp, logistics, KYC, pen test), grouped and prioritised | client/ops checklist |
| [CLIENT-DECISIONS-RECOMMENDED.md](CLIENT-DECISIONS-RECOMMENDED.md) | Every client decision question with a recommended answer and reason, for quick confirm-or-override | client decisions |
| [CLIENT-DECISIONS.md](CLIENT-DECISIONS.md) | Short list of the decisions the build is waiting on now (A needed now, B before launch, C before real money, D operations), in plain words | client decisions |
| [LAUNCH-READINESS.md](LAUNCH-READINESS.md) | `PHASES.md` §11 go/no-go checklist checked item by item against what is actually built today | status snapshot |

## Reading order for a new task

1. PRD section for the feature → 2. `05` Part B for the module → 3. `RULES.md` → 4. `DBSCHEMA.md` module section → 5. `PHASES.md` to confirm the feature is in the current phase.

## Conventions used in every file

- `[TBD]` = not decided, ask the client. `[VERIFY]` = a fact to confirm with a vendor, CA or lawyer. `[U]` = our assumption. `[V]` = verified in a cited source.
- Money is `bigint` paise, rates are `int` basis points. IDs are UUIDv7 generated in the app.
- Time in `PHASES.md` is relative (W0, W1…); there are no calendar dates.

## Maintenance rule

A change to a rule, flow, table or event updates `05-system-design.md` and `DBSCHEMA.md` in the same change (and the PRD if scope moves). `DBSCHEMA.md` §29.1 tracks known conflicts between documents.
