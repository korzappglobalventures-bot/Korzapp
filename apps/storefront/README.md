# apps/storefront

Next.js 16 customer site (Cache Components), PWA.

**Read:** ARCHITECTURE.md 2.1; 05 section 8 (route cache table, budgets, SEO); DESIGN.md.

Routes (05 8.1): `/`, `/c/[category]`, `/p/[slug]`, `/shop/[slug]`, `/s` (search), `/cart`, `/checkout` (dynamic, noindex), `/account`, `/orders/*`, legal/help. `/hi/` is Hindi. Server Components by default; client components only for variant picker, add-to-cart, gallery. Cache tags: `product:*`, `price:*`, `stock:*`, `shop:*`, `policy:*`. NEVER decide price, stock, COD eligibility or payment status from cache (D10).

**Rules:** import shared code only from `packages/*`; never import another app; never import `packages/adapters` from a browser app; strings via `packages/i18n` (en + hi); all UI per `docs/DESIGN.md`.
