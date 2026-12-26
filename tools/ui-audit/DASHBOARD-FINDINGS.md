# Seller dashboard: audit findings for its owner (decision D8, owner decision 18)

The seller dashboard (`apps/seller/src/features/dashboard/**` and the `/` route) was redesigned by a teammate
(commit `3be3a95f`) and is left to that person. This file is the hand-over. **No code was changed for it.**
The numbers come from the audit notes in `tools/ui-audit/` and the owner-decisions plan; the "where to look" lines are
from reading the current code and have **not** been re-measured in a browser.

## 1. Layout shift on load (0.25 in the first capture, 0.29 after redesign)

- Measured by the audit capture at 360 px. A value above 0.1 is "poor" for Cumulative Layout Shift.
- Likely cause (a reading of the code, not a measurement): the loading placeholders are not the height of what replaces them.
  `trend/sales-overview-card.tsx` and `trend/orders-per-day-card.tsx` show a `h-64` skeleton while the query is pending,
  then a card whose chart sits in a `Suspense` with a `h-56` (sales) or `h-36` (orders) fallback. The KPI row and hero banner
  also mount after their own queries.
- Suggested fix: give every card a fixed minimum height equal to its loaded height (`min-h-*` on the card), so the skeleton,
  the Suspense fallback and the chart share one box. Re-measure with the audit capture (`tools/ui-audit/run.mjs`).

## 2. Chart text is too small (9 to 11 px)

- `trend/trend-chart.tsx`: axis ticks `fontSize: 11`; the tooltip bubble uses `fontSize={10}` and `fontSize={9}`.
- DESIGN asks for body text a seller can read outdoors on a phone. Suggested floor: 12 px for axis ticks, 12 px for the
  bubble; widen the bubble (`height={28}` today) to fit. Check the Hindi labels, which are wider.
- Each chart already has a data table twin (`ChartData`); keep it.

## 3. Repeated actions and numbers

- "Orders to confirm" appears as an action more than once on the same screen: `hero-banner.tsx` (link to `/orders` with
  `status=confirmed`), `dashboard-view.tsx` line 53 (same link) and line 109 (a full-width link to `/orders`).
- The same counts (orders waiting, products) can appear in the hero, the KPI row and the to-do list.
- Suggested fix: one primary action per job. Keep the hero link, make the to-do rows plain counts without a second button,
  and show each number once.

## 4. Test that is stale after the redesign

- "each dashboard chart has a data table" (shared seller specs) expects 3 charts; the design has 2.
  This is in `tools/ui-audit/BACKLOG-PLAN.md` and has not been fixed here.

## Not decided here

- Whether to cut the hero banner altogether, and the exact heights: the dashboard owner decides.
