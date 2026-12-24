# Wave 1b brief: adopt the shared UI foundation in one app

You adopt the wave 1 shared themes (T1 to T12) and the approved decisions in ONE app of the Korzapp monorepo
(pnpm workspace, Windows, Git Bash; pnpm only, never npm). Your app and ports are in your task message.

## Setup

1. Your worktree may start at main: run `git reset --keep f8e8c1f8` (local branch `ui/wave1`: audit engine plus the
   shared foundation), create branch `ui/wave1b-<app>`, then `pnpm install --frozen-lockfile`.
2. Commit on that branch in small, reviewable commits (one theme or decision per commit is ideal). Every message ends
   with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
3. Do NOT push, do NOT touch main, do NOT write to any hosted database, do NOT apply migrations.

## Read first

- `CLAUDE.md`; `docs/DESIGN.md` (new section 3.11 lists every shared block and the rule it enforces);
  `docs/BRAND.md` is gitignored: read it in the MAIN checkout at `C:/Users/user/Desktop/Korzapp/docs/BRAND.md`.
- `C:/Users/user/Desktop/Korzapp/tools/ui-audit/BACKLOG-PLAN.md`: the approved plan, themes T1 to T12 and decisions D1 to D10
  (all approved with the recommendation in the table).
- `C:/Users/user/Desktop/Korzapp/tools/ui-audit/out/baseline/backlog.md`: every finding with evidence, cause (file and line)
  and the proposed fix. Work through the items for YOUR app that are marked shared, plus the items your task message names.
- The shared API lives in `packages/ui/src` (exported from `@korza/ui`). Summary:
  - `ConfirmDialog` (title, description?, confirmLabel naming the act, cancelLabel, tone "destructive"|"default", onConfirm
    returning a promise keeps it busy and closes on success, error?, children for a reason box); Button `variant="destructive"`.
  - `Field` (label, hint, error, required ` *`, `optionalLabel`), `Checkbox`, `RadioGroup`, `Select`, `FileInput`
    (buttonLabel, noFileLabel, onFilesChange; spread Field props), `MoneyInput` (valuePaise, onValuePaiseChange).
  - `ToastProvider` (regionLabel, dismissLabel) plus `useToast().toast({message, tone, action})`; `FormMessage` (success or
    error next to the submit button; keep it rendered empty); `focusFirstInvalid(form)`.
  - `ErrorState` (title, hint, retryLabel, onRetry), `ForbiddenState` (title, hint, back: never a retry), `NotFoundState`
    (title, hint, back, links), `EmptyState` (now with `secondaryAction`, `headingLevel`).
  - `PageHeader` (title, back, description, meta, actions), `BackLink` (`asChild` with the router Link), `Tabs`
    (label, tabs, value, onValueChange, one panel as children), `FilterPills` (single or multi).
  - `StatusChip` (label optional, `fallbackLabel`: never shows a raw code), `statusChipText`, `isRawCode`, `humaniseCode`.
  - Formatting: `formatDate(value, locale, style)`, `formatTimeRange`, `formatSlot(day, from, to, locale)`, `formatMoney(paise,
    locale)`, `toIstInputValue` / `fromIstInputValue` for datetime-local, `addressLines(snapshot, opts)`.
  - Print: mark anything that must not print with `data-print="hide"` (the shared header and navs already are).
  Read each component's doc comment before using it.

## Rules

- Change your app (and its tests). Change `packages/ui` only for a real bug in a shared block, with a test, and say so
  in your report (other workers depend on it). Never change another app.
- **Words:** every new or changed user-facing string goes in `packages/i18n/locales/en/*.json` AND `.../hi/*.json`.
  Hindi is a draft: add each new or changed Hindi string to `docs/hindi-review/hindi-strings-wave1-<app>.csv`
  (columns `key,en,hi_draft,note`; new file, so `git add -f`). Keep meaning; plain words (`docs/HINDI-GLOSSARY.md`).
- **No business changes:** no business rule, value, `[TBD]` or `[VERIFY]` item changes. Removing internal or developer
  wording shown to users is in scope (T11); say only what is decided.
- Do not weaken a test or an accessibility check to make it pass. A stale test (the UI changed on purpose) may be updated,
  with the reason in the commit message.
- Keep pages fast: do not add heavy client code to storefront first loads (budget `scripts/checks/perf-budgets.json`).

## Verify (all must pass before you report)

1. Your app: `pnpm --filter <pkg> exec tsc --noEmit -p .`, `pnpm --filter <pkg> exec vitest run`, eslint and prettier on
   changed files. If you touched packages/ui: its tests and the other two apps' typechecks.
2. Seller or admin: the signed-in core set and every full-suite case for the screens you changed:
   `E2E_SIGNED_IN_FULL=1 E2E_ONLY=<seller|admin> E2E_SELLER_PORT=<p1> E2E_ADMIN_PORT=<p2> pnpm exec playwright test
   -c playwright.signed-in.config.ts --project=<seller|admin>-signed-in --workers=2 -g "<regex>"` with `AUDIT_RUN=wave1b-<app>`
   set, so your captures land in `tools/ui-audit/out/wave1b-<app>`. Run the WHOLE project for your app once at the end
   (about 35 to 40 minutes with 2 workers).
3. Storefront: build (`pnpm --filter @korza/storefront exec next build`) then capture with
   `node tools/ui-audit/run.mjs --apps storefront --run wave1b-storefront --workers 3` (set AUDIT_STOREFRONT_PORT to your
   port). Captures only read hosted dev and sign the test customer in; they never submit anything. Also run the first-load
   check: start `next start -p <port>` and `node scripts/checks/first-load-js.mjs --base http://localhost:<port>`.
4. Rules and compare: `node tools/ui-audit/rules.mjs --run wave1b-<app>` then
   `node tools/ui-audit/compare.mjs --before C:/Users/user/Desktop/Korzapp/tools/ui-audit/out/baseline --after wave1b-<app>
   --only <app>`. Every OPENED finding must be explained (a fix that moved something on purpose) or fixed.
5. Look at the screenshots of the screens you changed (Read the png) at phone and wide width, in English and Hindi.

## Report (final message)

Branch and commit list; per theme and decision: what changed and where; new strings count and the Hindi CSV path;
test, suite and compare results (closed, opened, moved); first-load numbers (storefront); anything not done and why;
anything a person must decide.
