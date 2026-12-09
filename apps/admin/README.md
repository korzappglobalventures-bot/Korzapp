# apps/admin

Vite + React admin panel.

**Read:** ARCHITECTURE.md 2.1; PRD 4.3; DESIGN.md.

Routes (PRD 4.3): dashboard, customers, sellers (KYC, Verified Maker, field visits), catalog, orders, delivery-exceptions, returns-disputes, fees, finance (settlement runs with maker-checker, receivables, deposits, reconciliation), promotions, logistics-config, category-waves, seller-success, cms, support-grievance, trust-safety, compliance, flags, incidents, reports, admins-roles, audit-log.

**Rules:** import shared code only from `packages/*`; never import another app; never import `packages/adapters` from a browser app; strings via `packages/i18n` (en + hi); all UI per `docs/DESIGN.md`.
