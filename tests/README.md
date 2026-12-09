# tests (cross-cutting)

Per-module pgTAP tests live in `supabase/tests/`. Unit tests live next to code (Vitest). This folder holds the rest of the pyramid (05 section 36):

```
e2e/         Playwright: checkout per payment method and delivery mode, return, delivery-mode offline sync, admin maker-checker
load/        k6: 10x spike on checkout/search, webhook burst
property/    fast-check vs real Postgres (Testcontainers): ledger entries net to zero, fee engine SQL = TS to the paisa, concurrent reserves never below 0
chaos/       staging drill scripts: PA down, Porter down, WhatsApp down, worker killed mid-settlement (no double pay)
recon/       seeded mismatches that must produce recon_break rows
ai/          Promptfoo + native-speaker Hinglish golden set; PII must never reach the model
```
