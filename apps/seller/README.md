# apps/seller

Vite + React seller panel (PWA) with delivery mode.

**Read:** ARCHITECTURE.md 2.1; PRD 4.2; DESIGN.md.

Routes (PRD 4.2): dashboard, orders, delivery, catalog, listing-assistant, inventory, pricing (profit calculator), returns, payments (statements, COD account, deposit), health, appeals, settings, academy, support. `src/delivery-mode` is its own route group with its own service-worker scope and Dexie offline outbox (every proof event carries a client UUIDv7 idempotency key).

**Rules:** import shared code only from `packages/*`; never import another app; never import `packages/adapters` from a browser app; strings via `packages/i18n` (en + hi); all UI per `docs/DESIGN.md`.
