# Admin app: manual check list (hosted dev only)

Purpose: walk the admin app once in a real browser: getting in, the sidebar that follows permissions, and every desk in short. It is the overview; deeper flows have their own lists (see the end).
Source: `apps/admin/src/routes/_authed/*`, `features/shell/nav-config.ts` (the permission key behind every sidebar item), `features/*`, migrations behind each desk (see the table), strings `packages/i18n/locales/{en,hi}/admin*.json`. Written from the code; **not run in a browser by the author.**

How the admin app protects itself:
- Sign in = phone OTP, then an authenticator code (2FA, "AAL2"). Without 2FA no data call works (platform permissions need an AAL2 token).
- A person needs a platform role (or an activated staff invitation). Every desk is gated by a permission key; the sidebar shows an item only if the person holds one of its keys, hides an empty group, and the server still refuses what they may not do. The bottom bar on a phone follows the same rule.
- Two-person rules (maker and checker) exist where money, staff access, legal pages and coupons are involved.
- Every write needs a reason where the screen says so, and writes an audit row.

## Before you start

1. `pnpm run dev`: admin `http://localhost:5175` (plus seller 5174 and storefront 3100 to see the effect of actions).
2. Staff accounts (OTP `123456` for the test numbers; each enrols its own authenticator on first sign in, needs an email on the auth user): `9999900003` is `ops_admin` (holds `orders.view`, `sellers.kyc.review`, `sellers.suspend`, `delivery.exceptions`, `fraud.review`, `reports.view`, `flags.manage`, `customers.view`, `search.synonyms.manage`, `notifications.view` and more; NOT `cms.edit`, NOT `sellers.verify_maker`, NOT `catalog.govern`). For the other desks you need a second account holding the right role (`super_admin`, `catalog_moderator`, `finance` roles, `compliance_officer`, `field_agent`, `support_agent`), made through `/admin-users` by two people. Ask the owner which accounts exist.
3. Different roles will see different sidebars: that is the test, not a bug. Record which role you used for each line.
4. Hosted dev may not yet have the newest migrations (check with `node scripts/db/migration-status.mjs`): the Trust and safety and Pages and FAQs desks need `0206` and `0207`.

Write for each line: OK, DIFFERENT (copy the exact text), or FAIL (message and time).

## A. Getting in and the shell

| # | Do | Expect | Result |
|---|---|---|---|
| A1 | Sign in with `9999900003` (OTP, then the authenticator). | The dashboard; the header shows "2FA Verified" and the number masked. | |
| A2 | Sign out and try `/orders` directly. | Login, then back to `/orders` after both steps. | |
| A3 | A number with no platform role. | "No access to this app" with sign out (see the login check). | |
| A4 | Read the sidebar for `ops_admin`. | Only groups with at least one allowed item; items such as Staff access or Catalog governance are absent. | |
| A5 | Sign in with a `super_admin`. | Every group and item. | |
| A6 | Type the URL of a desk you do not hold (for example `/admin-users` as `ops_admin`). | A refusal or "no permission" answer, not data. | |
| A7 | 360 px window. | A bottom bar (Dashboard, Orders, Support, KYC where allowed, Menu); the Menu opens the same grouped list; nothing overflows. | |
| A8 | Keyboard only through the sidebar. | Groups open with Enter, the focus ring visible, the current page marked. | |

## B. Dashboard and reports

| # | Do | Expect | Result |
|---|---|---|---|
| B1 | Dashboard. | Queue counts (KYC, moderation, support, breached grievances where you hold the key), an operations trend chart with a period switch, and links into the desks. | |
| B2 | Reports (`reports.view`). | Three read-only report windows (orders, supply, service), IST, financial year from 1 April; "no data yet" instead of zeros; CSV export. | |
| B3 | Block the network. | Each panel shows its own error, not a blank page. | |

## C. Orders, returns, delivery exceptions

| # | Do | Expect | Result |
|---|---|---|---|
| C1 | Orders (`orders.view`). | A table with filters (status, seller), paging "Showing X of Y"; open an order (see `orders-live-check.md` part K). | |
| C2 | Order detail overrides (Force cancel, Fix address, Override delivery mode, Override status). | A PREVIEW: they change only the screen, not the order. The real order must not change. | |
| C3 | Returns (`returns.view` / `returns.manage`). | Tabs Needs an answer, In progress, Rejected by seller, Closed, All, Refund overdue; search by order number or return code; accept, overrule, mark picked up, retry refund, claim decision (`claims.decide`). See `returns-live-check.md`. | |
| C4 | Delivery exceptions (`delivery.exceptions`). | Queue of failed deliveries and locked codes; retry and unlock actions with a reason; a Rider delivery section (provider health, bookings) when the rider mock is on. | |

## D. Sellers, KYC, catalog

| # | Do | Expect | Result |
|---|---|---|---|
| D1 | Sellers (`sellers.view`: super_admin and ops_admin). | Directory with search, filters, funnel panel; opening a seller writes an audit row; PAN and bank show only the last four. | |
| D2 | Close seller and Delete seller on a throwaway seller (`sellers.suspend`). | Reason plus confirm; delete only works for a seller with no products, orders, money, reviews, tickets or grievances. (Needs migration `0176`.) | |
| D3 | KYC queue (`sellers.kyc.review`). | Applications in KYC; the review page shows details, bank (last four), pickup address, documents with an in-page preview (a link that lives about a minute); approve, reject and ask for information each ask for confirmation. | |
| D4 | Verified Maker (`sellers.verify_maker`: super_admin, field_agent). | Queue; evidence through a short-lived link; approve, reject, revoke with maker-checker (not the requester); approving needs the approved config row for the badge validity. | |
| D5 | Moderation (`listings.moderate`). | Products waiting for review with a count; open one, approve or reject with a reason; the seller sees the result; an approved product appears on the storefront. | |
| D6 | Catalog governance (`catalog.govern`, `hsn.edit`, `hsn.approve`). | Categories (a category with live products cannot be deactivated or moved), attributes with a seller-form preview, HSN rates with a DIFFERENT person approving. | |
| D7 | Catalog waves, Brands. | Waves: read-only counts and history. Brands: waiting-for-check, verified, platform lists; verify or remove verification with a reason. | |

## E. Money

| # | Do | Expect | Result |
|---|---|---|---|
| E1 | Finance (`settlement.prepare` / `settlement.approve`). | Tabs include settlements queue, COD remittance and reconcile, netting, deposits, bank-account check, refunds, reconciliation, disputes, alerts, linked accounts, go-live. | |
| E2 | A settlement request from a seller. | Approve, reject, processing, record payout with a bank reference; the maker and the checker must be different people. | |
| E3 | Payout proof upload and a seller's bank change verification. | Work as the screen says; the audit history tab lists them. | |
| E4 | Nothing moves money. | Every transfer is recorded by hand with its reference (no payout engine); the Razorpay tabs are not live (no real calls). | |
| E5 | Fees (`fees.edit` / `fees.approve`). | The 1% default rate in force; staging a change needs approval by another person; seller requests and bulk changes tabs; guardrails (none set). | |
| E6 | Coupons (`coupons.manage` / `coupons.approve`). | Create a draft, a second person approves, start, pause, resume, end; "From the shop" coupons can be approved or paused (a staff pause is a hold the shop cannot lift); abuse signals panel. | |

## F. Trust, compliance, flags

| # | Do | Expect | Result |
|---|---|---|---|
| F1 | Trust and safety (`fraud.review`; needs `0206`). | Staff-opened cases by exact phone; flag, freeze COD, suspend reviews, lift, dismiss; every action needs a note and is audited; COD of a frozen customer is refused at checkout. | |
| F2 | Grievances (`grievance.manage`). | Queue with scopes (mine, unassigned, breached), acknowledge, investigate, resolve, reject, escalate; overdue clocks named; opening shows the complainant's contact and writes an audit row; the complainant's copy is NOT sent. | |
| F3 | Compliance (`compliance.view`, `compliance.audit_manage`). | Overview counts, erasure requests (masked phone), export requests, consent counts, the dark-pattern audit register (record answers all 13 patterns). | |
| F4 | Audit log (`audit.view`). | Search of who did what; your own earlier actions are listed. | |
| F5 | Flags and switches (`flags.manage`). | List of defined switches (`checkout.disabled`, `cod.disabled`, `prepaid.disabled`, per-shop COD and self delivery, site notice); changing one needs a reason and is audited; the effect shows on the storefront within about a minute. Turn each back off. | |

## G. People and access

| # | Do | Expect | Result |
|---|---|---|---|
| G1 | Customers (`customers.view`). | Directory by name prefix and exact numbers (lookups are audited and rate limited); phone masked to the last two digits; no address, payment or review text. | |
| G2 | Staff access (`admins.manage`). | Staff list, roles matrix (read only, a draft), requests; asking for a role by exact phone needs a second person to approve; the invited person activates at 2FA; suspend, restore, remove; the last super admin cannot be removed. Full list in `staff-access-live-check.md`. | |

## H. Support, reviews, content

| # | Do | Expect | Result |
|---|---|---|---|
| H1 | Support tickets (`tickets.manage`). | Queue, thread with internal notes, assign to me or a colleague, status and priority. | |
| H2 | Reviews (`listings.moderate`). | Pending (publish or reject with a reason), Published (remove), Reported (keep or remove; never shows who reported). | |
| H3 | Home page CMS (`cms.edit`: super_admin, catalog_moderator). | Banners and collections; see `home-cms-live-check.md`. | |
| H4 | Pages and FAQs (`cms.edit`; needs `0207`). | Six legal pages in English and Hindi with draft and publish (the publisher must differ from the editor), and FAQs; the storefront shows published text on terms, privacy, shipping and FAQs on /help. | |
| H5 | Search synonyms (`search.synonyms.manage`). | List, add, edit, delete with a reason, tick as checked, preview match counts, try-a-search box, CSV download and a reviewed-sheet import with a plan shown before saving. | |
| H6 | Notifications (`notifications.view`). | Read-only: jobs, dead letters, templates, send log (masked recipient, no message text); nothing is sent by default. | |

## I. Cross-cutting

| # | Do | Expect | Result |
|---|---|---|---|
| I1 | Every write that asks for a reason. | A short reason is required; the audit log shows who, what, when. | |
| I2 | Two people on the same record (two browsers, two staff accounts). | The second save gets "changed, reloaded" (version check), not a silent overwrite. | |
| I3 | A person who loses their role (suspended in Staff access). | Their next action is refused at once; the sidebar empties after a reload. | |
| I4 | Slow 4G and offline. | Clear loading states and a clear offline message; no blank page. | |
| I5 | Hindi. | The admin app is English only today (the language switch is not offered); note whether any screen shows Hindi words by mistake. | |
| I6 | 360 px and keyboard. | All desks usable; tables scroll inside themselves; dialogs trap focus and close with Escape. | |

## What to report back

- Any sidebar item shown to a role that does not hold its key, or hidden from one that does.
- Any desk that gave data to someone without its permission (typed URL).
- Any write that did not ask for a reason, did not appear in the audit log, or let one person do a two-person step alone.
- The exact text of any message not in this list.

## Known limits (not bugs)

Order override buttons are a preview. No real payment partner and no payout engine (hand-entered bank references); GST, TCS and TDS are placeholders; real KYC numbers are forbidden until KMS exists; no push alerts to staff; seller warn, hold and suspend actions are not built (only close and delete); the real legal text is not written; the Hindi for the admin app is not offered. The role matrix is a draft until the client confirms it. Some desks have never been run live with a real person holding the right role.

## Related lists

`login-otp-live-check.md`, `staff-access-live-check.md`, `orders-live-check.md`, `returns-live-check.md`, `home-cms-live-check.md`, `seller-live-check.md`, `delivery-test-journey.md`, `mock-payment-test-journey.md`, `manual-refunds.md`, `razorpay-cutover.md`.
