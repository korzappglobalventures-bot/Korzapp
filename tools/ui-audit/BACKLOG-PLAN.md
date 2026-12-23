# UI backlog for approval (baseline 2026-12-23)

Source: 1,180 captures (every storefront, seller and admin screen state, both languages, all widths), 16 automatic
rules, and 9 reviewers who read 599 representative screenshots plus the code. Full item list with evidence, cause, file
and fix: `tools/ui-audit/out/baseline/backlog.md` (210 items: 23 high, 119 medium, 68 low). Missing screens:
`MISSING.md` (class A 26, class B about 40). Roles: `ROLES.md`.

## Wave 1: shared themes (fix once, every app follows)

| # | Theme | What changes | Covers |
|---|---|---|---|
| T1 | Feedback where you tapped | Save and error messages next to the action; move focus to the first wrong field; a shared Toast (DESIGN 3.4) | seller onboarding, delivery, maker, products, payments, support; admin finance |
| T2 | Destructive actions | `destructive` style for stop, reject, remove, delete, freeze; confirm labels name the act ("Delete product"); confirmation for archive and remove; one footer order (primary right) | admin flags, KYC, maker, trust, roles, orders; seller products |
| T3 | One set of form controls | Shared Field, Input, Select, Checkbox, Radio, FileInput, MoneyInput everywhere; required and optional marked one way; specific error messages | admin finance and KYC reasons, seller support, file pickers (3 kinds), browser-blue checkboxes |
| T4 | Status and codes | StatusChip everywhere; a readable fallback for any unknown code; no raw codes, keys or ids on screen; no static spinner | settlements, reviews, support, documents, admin raw statuses |
| T5 | Formatting | Dates en-IN / hi-IN (no raw ISO, slot and payout dates), one time style, amounts in sentences in the page language, plurals, banner schedule typed in IST | seller orders, payments, bulk upload; admin CMS, dashboard |
| T6 | Page frames | One page shell per app (width, h1 with the record name, back link place, intro width); one Tabs and one filter-pill style | admin (4 frames, 2 tab styles), storefront account pages, seller |
| T7 | States | Shared Forbidden, NotFound, Error and Empty states (no "Try again" on forbidden, a way back, a next step, "clear filters"); skeletons as tall as the content (layout shift) | all three apps |
| T8 | Navigation | Back links consistent; seller bottom nav marks More for its children; distinct side-nav icons; detail sheets keep the list's filters and page | seller, admin |
| T9 | Lists | Same count, paging and "Load more" wording on every queue; a failed "Load more" keeps the loaded rows; page status with a total | admin queues, seller lists, storefront paging |
| T10 | Print | Print styles that hide app chrome; address lines in the right order (invoice, label) | seller invoice and label, storefront invoice |
| T11 | Copy hygiene | Remove internal and developer wording shown to users ([TBD] notes, roadmap notes, "placeholder" banners, a "second reviewer" that does not exist, "returns do not exist"); one name per screen across nav, heading and tile | all three apps |
| T12 | Storefront layout | Buy bar no longer covers the footer; one pincode box; search grid columns beside filters; broken-photo fallback; MRP label | storefront |

## Wave 2: per-area items

About 120 items, one worker per area in its own worktree: storefront discovery, storefront buy/account/help, seller
orders, seller products, seller home/money/support, seller onboarding/settings, admin operations, admin people and
catalogue, admin platform. Plus class A screens from `MISSING.md`, and class B (each with its migration and pgTAP
test, applied to hosted dev one area at a time).

## Decisions needed from the owner

| # | Question | Recommendation |
|---|---|---|
| D1 | Orders show "Confirmed" after delivery (the order record stays confirmed until closed). Show the delivery stage instead? | Yes: show the shipment's stage ("Delivered") in lists and headers |
| D2 | A bill of supply or simple invoice is headed "Tax invoice" | Ask the CA; until then keep as is |
| D3 | Every product page shows "this page is a placeholder" in the Returns card (return window is [TBD]) | Replace with neutral wording that states only what is decided |
| D4 | Earnings says payouts are "being finalised with the client's CA" while Payments takes payout requests | Say what a seller can do today; no internal wording |
| D5 | Seller onboarding on a phone shows about 1,000 px of status before the form | Form first, status collapsed |
| D6 | Invoice "Delivered to" has no street line | Show the full address (compliance with counsel if unsure) |
| D7 | Success and warning chips miss 4.5:1 contrast | Darker shades of the same hues |
| D8 | The seller dashboard was redesigned today by a teammate (commit 3be3a95f); reviewers found repeated actions and numbers | Leave the dashboard to its owner; send the findings to them |
| D9 | Admin order overrides are a mock that says "kept with the order" | Hide the panel until the class B RPCs exist, then build them |
| D10 | Filled cart and checkout captures need items in the test customer's cart on hosted dev | Add, capture, empty again |

## Second capture pass (before wave 2 starts)

Screens the baseline missed: filled cart and checkout, ticket and return detail, pay page (storefront); login, returns,
labels, coupons, delivery-agent variant, import running, Hindi and tablet (seller); login and 2FA, coupons, synonyms,
notifications, brands (admin); loading skeletons that the tests captured after their error (capture before release).
Stale test after the dashboard redesign: "each dashboard chart has a data table" expects 3 charts, the design has 2.

## How each fix is verified

Per item: re-capture the affected screens, `compare.mjs` against the baseline (the finding closed, no finding opened,
only the intended controls moved), typecheck, lint and unit tests of the touched packages. Per wave: the full signed-in
accessibility suite, the storefront first-load budget, Hindi overflow check, then merge into an integration branch.
