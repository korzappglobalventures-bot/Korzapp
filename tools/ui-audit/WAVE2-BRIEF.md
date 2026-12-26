# Wave 2 brief: per-area fixes and missing screens (class A) in one area

You finish the UI of ONE area of the Korzapp monorepo (pnpm workspace, Windows, Git Bash; pnpm only, never npm).
Your area, its item lists, your ports and your files are in your task message. Wave 1 (the shared foundation and its
adoption in every app) is merged into `main`; you build on it.

## Setup

1. Your worktree starts at `main` (commit `b420d58d` or later). Create branch `ui/wave2-<area>` from it, then
   `pnpm install --frozen-lockfile`.
2. Commit on that branch in small, reviewable commits (one item or one screen per commit is ideal). Every message ends
   with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
3. Do NOT push, do NOT touch main, do NOT write to any hosted database, do NOT add or apply migrations, do NOT deploy.
   Class B items (need a new RPC or migration) are NOT yours: if an item turns out to need one, skip it and list it.

## Read first

- `CLAUDE.md`; `docs/DESIGN.md` (section 3.11 lists every shared block and the rule it enforces); `docs/BRAND.md` is
  gitignored: read it in the MAIN checkout at `C:/Users/user/Desktop/Korzapp/docs/BRAND.md`.
- `C:/Users/user/Desktop/Korzapp/tools/ui-audit/BACKLOG-PLAN.md`: themes T1 to T12 and decisions D1 to D10 (all approved
  with the recommendation in the table).
- Your items, with evidence, cause (file and line) and the proposed fix:
  - `C:/Users/user/Desktop/Korzapp/tools/ui-audit/out/baseline/backlog.md`, section "Wave 2: per-area fixes": the items whose
    id starts with your reviewer areas (task message).
  - The second-pass findings for your app: `C:/Users/user/Desktop/Korzapp/tools/ui-audit/out/baseline2/findings.json` and
    `.../baseline2-sf/findings.json` (storefront).
  - The class A items named in your task message, from `C:/Users/user/Desktop/Korzapp/tools/ui-audit/MISSING.md`.
  Line numbers in the backlog are from before wave 1; wave 1 and the seller redesign moved code and already fixed some
  items. Check every item against the CURRENT code first; an item already fixed is reported as "already fixed", not redone.
- `C:/Users/user/Desktop/Korzapp/tools/ui-audit/ROLES.md`: which roles see which screens and permission keys.
- The shared API lives in `packages/ui/src` (exported from `@korza/ui`): `ConfirmDialog`, `Field`, `Checkbox`,
  `RadioGroup`, `Select`, `FileInput`, `MoneyInput`, `ToastProvider` / `useToast`, `FormMessage`, `focusFirstInvalid`,
  `ErrorState`, `ForbiddenState`, `NotFoundState`, `EmptyState`, `PageHeader`, `BackLink`, `Tabs`, `FilterPills`,
  `StatusChip`, `formatDate`, `formatTimeRange`, `formatSlot`, `formatMoney`, `toIstInputValue` / `fromIstInputValue`,
  `addressLines`, `data-print="hide"`. App frames: seller `features/shell/seller-page.tsx` (`SellerPage`, `wide`, `LoadMore`,
  `useSellerToast`), admin `features/shell/admin-page.tsx` (`AdminPage`, `DeskForbidden`, `usePermissions`, `useCanOpen`),
  storefront `features/layout/page-frame.tsx` and `features/account/account-frame.tsx`. Read each doc comment before use.

## Rules

- Change only the files your task message gives you (your app, its tests, its e2e specs). Change `packages/ui` only for
  a real bug in a shared block or a NEW shared component your task message names, with a test, and say so in your report
  (other workers depend on it). Never change another app or another worker's area.
- The seller dashboard (`apps/seller/src/features/dashboard/**` and the `/` route) is OFF LIMITS (decision D8): it belongs
  to a teammate. List any dashboard finding in your report instead.
- **Words:** every new or changed user-facing string goes in `packages/i18n/locales/en/*.json` AND `.../hi/*.json`, keys
  without dots inside a segment. Hindi is a draft: add each new or changed Hindi string to
  `docs/hindi-review/hindi-strings-wave2-<area>.csv` (columns `key,en,hi_draft,note`; new file, so `git add -f`). Keep
  meaning; plain words (`docs/HINDI-GLOSSARY.md`).
- **No business changes:** no business rule, value, `[TBD]` or `[VERIFY]` item changes; never invent a limit, fee, window
  or wording for a legal text. Removing internal or developer wording shown to users is in scope (T11): say only what is
  decided. When an item needs a decision, skip it and list it with your recommendation.
- Do not weaken a test or an accessibility check to make it pass. A stale test (the UI changed on purpose) may be updated,
  with the reason in the commit message.
- Keep pages fast: no heavy client code on storefront first loads (budget `scripts/checks/perf-budgets.json`, 170 KB).

## Verify (all must pass before you report)

1. Your app: `pnpm --filter <pkg> exec tsc --noEmit -p .`, `pnpm --filter <pkg> exec vitest run`, eslint and prettier on
   changed files; `pnpm --filter @korza/i18n exec vitest run`. If you touched packages/ui: its tests and all three apps'
   typechecks.
2. Seller or admin: every full-suite case for the screens you changed, then the WHOLE project for your app once at the
   end (about 55 minutes with 2 workers):
   `E2E_SIGNED_IN_FULL=1 E2E_ONLY=<seller|admin> E2E_SELLER_PORT=<p1> E2E_ADMIN_PORT=<p2> AUDIT_RUN=wave2-<area>
   pnpm exec playwright test -c playwright.signed-in.config.ts --project=<seller|admin>-signed-in --workers=2 [-g "<regex>"]`.
   New screens get cases in the matching `tests/e2e/a11y-<app>-*.spec.ts` (axe, en and hi, phone and wide, loading, error,
   empty, forbidden where it applies), on the mock backend.
3. Storefront: build (`pnpm --filter @korza/storefront exec next build`), then capture with
   `AUDIT_STOREFRONT_PORT=<port> node tools/ui-audit/run.mjs --apps storefront --run wave2-<area> --workers 3`. Captures only
   read hosted dev and sign the test customer in; they never submit anything. Then the first-load check: `next start -p <port>`
   and `node scripts/checks/first-load-js.mjs --base http://localhost:<port>`.
4. Rules and compare: `node tools/ui-audit/rules.mjs --run wave2-<area>` then
   `node tools/ui-audit/compare.mjs --before C:/Users/user/Desktop/Korzapp/tools/ui-audit/out/wave1-final --after wave2-<area>
   --only <app>` (storefront: `--before .../out/wave1-light`). Every OPENED finding must be explained or fixed.
5. Look at the screenshots of the screens you changed (Read the png) at phone and wide width, in English and Hindi.

## Report (final message)

Branch and commit list; per item id: done / already fixed / skipped (why); per class A item: what was built and where;
new strings count and the Hindi CSV path; test, suite and compare results (closed, opened, moved); first-load numbers
(storefront); class B or decision items found; dashboard findings (seller); anything a person must decide.
