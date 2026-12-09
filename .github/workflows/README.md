# CI workflows

`ci.yml` runs on every push/PR to `main`. Required gates (05 section 36): typecheck, lint, dependency-cruiser,
pgTAP, unit, property tests, bundle budgets, Semgrep/Trivy/gitleaks; migrations applied to a fresh database.

Real today: lint, typecheck, dependency-cruiser, Prettier, gitleaks, Trivy, Semgrep (soft-fail until a
`SEMGREP_APP_TOKEN` secret exists), and the full `supabase/migrations/*` set applied to a fresh local stack
with `supabase test db` running every pgTAP file under `supabase/tests/`.

Placeholders (`continue-on-error`, echo only) until there is real app code to exercise: bundle budgets
(size-limit, Lighthouse CI) and Playwright/property tests. Wire these at the M1 walking-skeleton milestone
(`docs/PHASES.md`).
