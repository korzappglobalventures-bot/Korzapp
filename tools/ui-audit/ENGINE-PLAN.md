# UI audit engine: plan

Two engines, one loop. The audit engine finds problems. The fix-and-verify engine changes code and proves nothing
else broke. Both live in `tools/ui-audit/` and are plain Node scripts on top of Playwright, which is already
installed and already used for the signed-in accessibility suite.

Inventory of what is checked: `INVENTORY.md`.

## Browser choice

Playwright with Chromium. It renders real pages (needed for layout, overflow, spacing, sticky bars), gives
screenshots and exact element measurements, and runs axe. A light scraping browser such as Obscura does not render
layouts reliably enough for this. It is not installed here, and nothing in the plan needs it.

## Engine 1: audit

```
routes + states  ->  capture  ->  measure  ->  rules  ->  findings  ->  review  ->  backlog
(manifest)         (shots)     (DOM facts)  (checks)    (json)       (Claude)    (ranked list)
```

1. **Manifest** (`manifest/*.json`). One entry per screen state: app, route, state name, language, viewport, how to
   reach it. Seller and admin screens reuse the mocked backend and fixtures already in `tests/e2e/helpers`
   (no database, no secrets, no live data). Storefront public pages read hosted dev read-only; storefront
   signed-in pages use the test customer with read-only actions only (no order is placed).
   Generated from the route files, then extended by hand with the states in the inventory.
2. **Capture** (`capture.mjs`). Opens each entry, waits until the page is settled, takes a full-page screenshot and
   records DOM facts: element boxes, computed font sizes and spacing, scroll width vs client width, text content,
   heading list, buttons with their positions and order, targets under the minimum, images without size,
   layout shift. Results go to `out/<run>/<app>/<screen>/<state>.<lang>.<width>.{png,json}`.
3. **Rules** (`rules/*.mjs`). Each rule reads the facts and returns findings with a severity. Examples:
   horizontal scroll; text cut off without an ellipsis or a way to read it; raw key, `undefined`, `[object` or a
   status code on screen; money without ₹ or Indian grouping; a US-order or ICU-long date; raw paise;
   primary button not in the standard place or more than one primary per view; dialog footer order; label/hint/error
   order in forms; list without count or paging text; paging at the boundary (one page, empty page); table number
   alignment; heading levels; inconsistent card sizes inside one grid; sticky bar covering content; Hindi text overflow;
   missing empty/loading/error state.
4. **Review** (Claude workers). Checks that need eyes: spacing rhythm, hierarchy, button placement, content order,
   copy, Hindi quality of layout. Each worker gets one app area, reads the screenshots plus the rule findings, and
   writes findings in the same JSON shape (with a screenshot reference and a proposed fix). Reviewers never edit code.
5. **Backlog** (`out/<run>/backlog.md` and `.json`). Deduplicated by cause, grouped by shared component first
   (one fix in `packages/ui` clears many screens), then by screen. Each item: id, severity, screens affected,
   evidence (screenshot, measured numbers), proposed fix, who owns the files. **This is the list you approve.**
6. **Gallery** (`out/<run>/index.html`). Contact sheet of every capture with its findings, for a human look.

## Engine 2: fix and verify

```
approved backlog -> split by area -> worktree workers -> verify gates -> merge queue -> after-capture -> report
```

1. **Split.** Items are grouped so each group touches different files: `shared-ui`, `storefront-discovery`,
   `storefront-buy-and-account`, `storefront-help-and-legal`, `seller-orders-and-products`,
   `seller-money-and-settings`, `admin-queues`, `admin-desks`. Shared components go first (wave 1), then app
   areas in parallel (wave 2), so workers do not fix the same component twice.
2. **Workers.** One Claude worker per group, each in its own git worktree and branch with its own test ports. A
   worker changes only its files, fixes items one at a time, and after each item re-captures the affected screens.
3. **Gates, per item (worker) and per wave (me).**
   - the finding is gone on the re-capture and no new finding appears on any screen of that component;
   - metrics diff: only the intended elements moved (pixel diff outside the fixed area stays near zero);
   - typecheck, lint, unit tests of the touched packages;
   - signed-in accessibility core set, plus the full suite for the wave;
   - storefront first-load JS budget (`scripts/checks/first-load-js.mjs`, ceilings from `perf-budgets.json`);
   - Hindi: no overflow, no layout break, strings changed go to the review CSV, never silently reworded;
   - no business rule, value or `[TBD]` changed (copy that changes meaning is flagged for the owner).
4. **Merge queue.** I merge branches one by one into an integration branch, rerun the gates after each merge, and
   resolve overlap. A branch that fails a gate goes back to its worker.
5. **After-capture and report.** Full re-capture, before/after gallery, findings closed vs opened, and a list of
   anything left that needs a decision (copy, design, business). Then one commit per area on a branch, merged to `main`
   only when you say so.

## Orchestrator (`orchestrate.mjs`)

Shards the manifest across N capture processes (separate port pairs and result folders, so runs never collide),
merges their output, runs the rules, builds the backlog and the gallery, and prints a progress line per shard. Also
runs the gates for a branch: `node tools/ui-audit/verify.mjs --branch <name> --area <area>`.

## Order of work

0. Inventory (done, `INVENTORY.md`).
1. Build the engine and capture one screen per app end to end; show you the output.
2. Baseline capture of everything (about 2,000 captures; roughly 30 to 60 minutes sharded).
3. Review workers (8, in parallel) and the backlog for you to approve. **Nothing is changed before this.**
4. Wave 1: shared UI fixes. Wave 2: app areas in parallel worktrees. Verify and merge after each wave.
5. Final capture, gallery, report.

## Rules for the workers

- Business values, scope and `[TBD]` / `[VERIFY]` items are not touched; they are reported.
- Hindi copy changes go to `docs/hindi-review/*.csv` as drafts; English and layout changes need no permission.
- Nothing is pushed or merged to `main` by a worker. No hosted-database write; storefront signed-in captures are read-only.
- Findings need evidence (a screenshot and a measured number or a rule), not taste alone; taste items are marked as such.
