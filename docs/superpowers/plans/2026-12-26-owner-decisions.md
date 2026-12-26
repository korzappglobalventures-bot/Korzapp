# Owner decisions and remaining UI work: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Take the recommended answer to every open owner decision from UI audit waves 2 and 3, and build what those answers need.

**Architecture:** Three lanes in separate git worktrees. Only lane DB has migrations (reserved 0270 to 0279, C-270 to C-279), so numbers cannot collide. Lanes S (storefront) and U (seller, admin, shared UI) change no schema.

**Tech Stack:** Next.js 16 (storefront), Vite and TanStack Router (seller, admin), Supabase Postgres with pgTAP, vitest, pnpm only.

## Global Constraints

- pnpm only. No new or bumped packages.
- A replaced SQL function starts from its LATEST text (compliance.erase_user and build_export: `0260`; checkout_preview: `0220`-series; get_shop and delivery_offer: `0230`-series). Read `git grep` for the newest file before copying.
- Business values are config rows, never invented. Legal and tax wording stays as is until the CA or counsel answers.
- Every new user string has en and hi; Hindi goes into a CSV under `docs/hindi-review/` (`git add -f`).
- `docs/` is gitignored but tracked: `git add -u` for edits, `git add -f` for new files.
- New migration: pgTAP file, run rolled back on hosted dev with `node apps/worker/_q.mjs <file>`, then `--commit`, then record version AND name in `supabase_migrations.schema_migrations`. Never `supabase db push`.
- A new `| C-nn |` row in `docs/DBSCHEMA.md` per migration. Do not run Playwright suites (owner instruction); run `tsc --noEmit`, lint and vitest for touched packages only.

## Decisions taken (recommendation adopted)

| # | Decision | Taken | Work |
|---|---|---|---|
| 1 | Ticket pictures: first message, and visible to seller and admin | Yes to both | Lane DB task 1 |
| 2 | Cart wording when a shop paused home delivery | Plain words: "{shop} has paused home delivery for now. Remove its items or choose pickup." | Lane S task 1 |
| 3 | field_agent cannot reach the field-visit log (lacks `sellers.view`) | Do NOT grant `sellers.view` (it opens the seller directory). Give field agents their own list of sellers they may visit | Lane DB task 2 |
| 4 | Who holds `platform.lists.manage` | `super_admin` and `ops_admin`, as drafted | none |
| 5 | Licence verified by one person | Yes, one person, audit row, as built | none |
| 6 | Takedown pauses the product; seller appeals by ticket; duplicate marking as built | Confirmed | none |
| 7 | Buy now adds to the existing cart | Keep, and say so on the checkout page | Lane S task 2 |
| 8 | 8-card home rails | Keep | none |
| 9 | Order detail restructure | Do not restructure now (no failing finding, regression risk) | none |
| 10 | Invoice discount note and "Tax invoice" heading for a bill of supply | Wait for the CA (D2); keep as is. Listed in the CA question list | none |
| 11 | Re-import rule (match by product name) and pickup-address note as a note | Keep as built | none |
| 12 | Payments card order on a phone | Move the payout request card above the statement on phones | Lane U task 3 |
| 13 | Sticky save bar on delivery settings | Yes, shown only when the form has changes | Lane U task 4 |
| 14 | "Awaiting confirmation" tone | Warning tone in the shared status map | Lane U task 1 |
| 15 | Field agents entering documents, PAN, bank in admin | No. Sellers enter their own sensitive data (PAN and bank stay encrypted at the source) | none |
| 16 | "Bank accounts" tab name (it also holds payout mode) | Rename to "Bank and payouts" (en) and the matching hi | Lane U task 2 |
| 17 | Collection page real 404, `/search?q=a` cold-cache timeout | Investigate and fix if cheap; else document | Lane S task 3 |
| 18 | Seller dashboard findings (D8) | Leave to the teammate who owns it; write the findings file | Lane U task 6 |
| 19 | Commission page agent note differs from shared note | Use the shared note | Lane U task 5 |
| 20 | Class B: answers on seller questions; `is_owner` on `my_seller_access`; admin finance shop picker | Build all three | Lane DB tasks 3, 4, 5 |
| 21 | Class B: delivery proof endpoint for offline mode | Defer (needs a real offline outbox design); record in the backlog | none |

Hindi native review stays with the owner (cannot be decided by Claude).

---

## Lane DB (migrations 0270 to 0279, C-270 to C-279)

### Task 1: Ticket pictures on the first message, shown to seller and admin

**Files:** Create `supabase/migrations/0270_ticket_pictures_first_message.sql`, `supabase/tests/support/<next>_ticket_pictures_first.test.sql`. Modify storefront `/help/new` form, seller `/support`, admin `/support` detail, en and hi `support` strings.
**Interfaces:** Produces `api.create_ticket(..., p_attachments text[])` accepting paths in the `ticket-attachments` bucket (start from the 0220-series text of the ticket RPCs); seller and admin ticket reads return `attachments` as short-lived signed-URL paths, never raw storage rows.
- [ ] Read the latest ticket RPC and attachment code (`git grep -n "ticket-attachments"`).
- [ ] pgTAP first: first message with 2 pictures stores both; a 6th picture is refused (cap = existing wave 3 cap); seller of the ticket sees them; another seller gets nothing; erasure strips them.
- [ ] Implement migration; keep `erase_user` and `build_export` hooks intact (do not replace them unless the file path needs it).
- [ ] UI: picture picker on `/help/new`, thumbnails in seller and admin thread; component tests.
- [ ] Commit.

### Task 2: Field agents get their own visit list

**Files:** `0271_field_agent_seller_list.sql` + pgTAP; admin field-visit panel entry.
**Interfaces:** Produces `api.field_agent_sellers(p_limit, p_after)` gated on `sellers.field_visit`; returns seller id, display name, city, status only (no tax identifier, no phone).
- [ ] pgTAP: field_agent (AAL2) gets rows; a user without the key gets `forbidden`; no tax field in the key set.
- [ ] Migration, then an admin route `/field-visits` listing sellers with a link to the existing field-visit panel for that seller (panel RPCs already gated on `sellers.field_visit`; check they do not also require `sellers.view`, fix if so with a new C row).
- [ ] Commit.

### Task 3: Answers returned on seller questions

**Files:** `0272_seller_questions_answers.sql` + pgTAP; seller `/reviews` Q&A tab.
- [ ] Start from the latest `api.seller_questions` text. Add `answers` (text, answered_at, answered_by_name first name only) per question.
- [ ] pgTAP: answered question shows answer; other seller's question not visible; delivery-agent-only user still refused.
- [ ] UI shows the answer under the question; edit stays out of scope.
- [ ] Commit.

### Task 4: `is_owner` on `api.my_seller_access`

**Files:** `0273_my_seller_access_is_owner.sql` + pgTAP; seller shell reads it instead of the `can_edit` hint.
- [ ] Start from the latest text. Add `is_owner boolean` per seller membership.
- [ ] pgTAP: owner true, staff false, agent false.
- [ ] Replace the hint in the seller app; update tests.
- [ ] Commit.

### Task 5: Admin finance shop picker

**Files:** `0274_admin_finance_seller_picker.sql` + pgTAP; admin `/finance` shop picker.
**Interfaces:** `api.admin_finance_sellers(p_query text, p_limit int)` gated on the existing finance read keys; id, display name, city only.
- [ ] pgTAP: result limited and filtered; no tax or bank fields; forbidden without a finance key.
- [ ] Implement, replace the free-typed id field with a picker.
- [ ] Commit.

### Task 6: Apply and record

- [ ] Dry run each file with `_q.mjs`, then `--commit` in number order, record each in `schema_migrations`, run `node scripts/db/migration-status.mjs` (must agree), add C-270..C-274 rows and the CLAUDE.md paragraph.
- [ ] Commit.

## Lane S (storefront, no schema)

### Task 1: Paused-delivery cart wording
**Files:** `packages/i18n/locales/{en,hi}/*cart*.json`, storefront cart component and test.
- [ ] Failing test for the sentence in en and hi; implement; commit.

### Task 2: Buy now note
- [ ] Checkout page line: "Buy now keeps the other items in your cart." Test, en/hi, commit.

### Task 3: Collection 404 and `/search?q=a`
- [ ] Reproduce each with `curl` against a local build. Collection: if an unknown id gives 200, try `notFound()` before any cached read; if it cannot be made a real 404 under Cache Components, record why in the backlog. Search: a one-letter query returns the empty state quickly (minimum length rule already used by suggest); test.
- [ ] Run first-load JS check (`scripts/checks/first-load-js.mjs --base`), must stay inside ceilings. Commit.

## Lane U (seller, admin, `packages/ui`, no schema)

### Task 1: Warning tone for "Awaiting confirmation"
- [ ] Failing test in `packages/ui` status map; change the tone; check seller and admin snapshots; commit.

### Task 2: Rename the admin "Bank accounts" tab
- [ ] en and hi string, test, commit.

### Task 3: Payments card order on phones
- [ ] Seller `/payments`: payout request card first below the balance at phone width; component test; commit.

### Task 4: Sticky save bar on delivery settings
- [ ] Bar appears only when dirty; keyboard reachable; does not cover the last field; test; commit.

### Task 5: Commission page agent note
- [ ] Replace the page's own wording with the shared agent note; test; commit.

### Task 6: Dashboard findings file
- [ ] Write `tools/ui-audit/DASHBOARD-FINDINGS.md` (layout shift 0.25 to 0.29, chart text 9 to 11 px, repeated actions) for the teammate. No code change. Commit.

## Merge and finish (me)

- [ ] Merge lanes into `ui/owner-decisions`, resolve conflicts, `tsc`, lint, vitest for touched packages (no Playwright).
- [ ] Apply migrations (lane DB task 6), update CLAUDE.md, merge to `main`.
- [ ] Do not push until the owner says so. Clean worktrees and branches.

## Self-review

Every decision row names its task or says "none" with the reason. Items needing a person stay out: CA wording (10), Hindi native review, offline delivery proof (21).
