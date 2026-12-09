## What and why

## Modules touched (05 section 3)

## Design Rules D1-D18
- [ ] Respected, or exceptions written here:

## Definition of Done (05 section 35)
- [ ] Migration in `supabase/migrations/`, types regenerated, RLS policies + pgTAP tests
- [ ] Money paths: idempotency key, balanced ledger entry, property tests
- [ ] New events documented (name, version, payload); consumers idempotent
- [ ] Metrics/traces; alert if user- or money-critical
- [ ] Kill switch if it can hurt the platform under load
- [ ] Hindi and English strings; mobile-first; performance budget passes
- [ ] `docs/05-system-design.md`, `docs/DBSCHEMA.md` (and PRD if scope) updated if a rule, flow, table or event changed
- [ ] No `[TBD]`/`[VERIFY]` resolved by guessing

## Evidence
(log line, query result or test output from where the symptom appeared)
