# Launch readiness — status against `PHASES.md` §11 go/no-go

Written 2026-12-14. This checks the go/no-go checklist in `docs/PHASES.md` §11 item by item against what is
actually built and decided today, so "how much is left before launch" has one answer instead of being
reconstructed from memory each time. Update the status column in the same change that closes an item. This is a
status snapshot, not a plan: scope and sequencing stay in `PHASES.md`, decisions stay in `PHASES.md` §15.

**Headline: engineering has built most of the Phase 1 (M1–M4) feature surface. What remains to actually launch is
mostly not code — it is Phase 0 approvals (payment partner, DLT, GST, trademark), legal/CA decisions, and the
operational hardening (load, chaos, pen test) that only makes sense once the feature set is stable.**

## Product and money

| Item | Status |
|---|---|
| Walking-skeleton path plus prepaid, COD, refund, return, cancellation, weekly settlement E2E in staging and production smoke | **Partly.** COD, prepaid, refund, cancellation all pass E2E — but all of them run on the dev-only mock payment provider (migrations 0041, 0044, 0045), never a real PA sandbox. Weekly settlement is not built; 0073/0074 added manual bank-transfer bookkeeping with maker-checker, not an automated run. Returns has no schema at all. |
| Ledger imbalance zero; reconciliation clean 2 weeks; payout statement equals calculator to the paisa | **Partly.** Ledger imbalance is verified zero in every test run so far (property tests, manual checks). "2 consecutive weeks of staging reconciliation" has not run, because there is no steady staging traffic yet. There is no automated payout/calculator to compare against — settlement is manual. |
| COD gate, deposit, COD limit, netting, COD pause tested E2E | **Partly.** COD gate and the COD confirm/cancel/refund path are tested. Security deposit (0074) is manual-entry only, with maker-checker, no automated netting against a real settlement run. COD pause — not verified built. |
| Trust-engine caps and monthly budget decided and configured | **Not done.** `[TBD]`, client decision (`PHASES.md` §15 item 7). The trust engine itself (returns/claims-linked compensation) is not built. |

## Approvals and legal

| Item | Status |
|---|---|
| Company, GST (e-commerce operator), TCS registration | **Not done.** Phase 0, founder-owned. |
| PA live with split settlement; refund and delayed-release flows tested | **Not done.** Razorpay was chosen (plan: `docs/RAZORPAY-PLAN.md`). Built in the repo, test mode only and never run against Razorpay: provider client and webhook receiver (S1), checkout (S2), refunds and the manual-refund desk (S3), KYC decrypt and KMS envelope (S4a), eligibility sweep and payout mode (S5a). Not built: linked accounts (S4), held transfers and release (S5), reconciliation (S6, in progress), disputes (S7, in progress), cutover (S8: runbook `docs/runbooks/razorpay-cutover.md` and a Go-live check built, not run). Blocked on: Route eligibility for a pre-revenue marketplace (Q1 to Q8, unanswered), the test keys, AWS KMS setup (`docs/runbooks/kms-setup.md`) and the client decisions PHASES §15 #93 to #104. Production approval was needed by ~W16 per `PHASES.md` §7. |
| DLT and WhatsApp templates approved | **Not done.** OTP is sandbox-only (test numbers, code `123456`). Blocked on P0-5/P0-6. |
| Terms, privacy notice, returns, shipping, seller policy, grievance page published and versioned | **Structure done, text not written.** `/terms`, `/privacy`, `/returns`, `/shipping` are live placeholder pages with a draft banner and no real legal text (migration 0066). Seller agreement does not exist as a document. |
| Categories with HSN, GST rates, return windows and fees configured | **Partly.** HSN codes exist on products. GST is a placeholder (`[VERIFY — CA]`, C-25/C-27). Return windows are `[TBD — client]`, `returns.window_days` has no approved row. Fees: only the 1%-default commission placeholder; no per-category rates. |
| Segment A/B/C invoicing, intra-state lock, Segment C GSTR-8, TDS tested with the CA | **Not done.** Seller segments A/B/C exist as a data model (`parties.seller.tax_segment`) but GST/TCS/TDS computation is not built and needs the CA's rounding-rule decision first (`PHASES.md` §15 item 18). |
| Seller agreement covers self-delivery duties, customer-data use, deposit terms, SLA ladder | **Not done.** No seller agreement document exists. |
| NCH Convergence filed; dark-pattern self-audit done and certificate displayed; prior-price service live | **Partly.** The admin Compliance desk (0116, C-120) now has an insert-only register where the yearly audit and its PDF report are recorded (private bucket, no public certificate, no report read-back); **no audit has been recorded yet and the 13-pattern list is `[VERIFY - counsel]`.** Policy versions, ranking versions and the prior-price log are not built (PHASES §15 #51 to #53). Earlier status: A real prior-price feature is live (product page, reads `pricing.price`, migration 0069/C-73). NCH filing and the dark-pattern audit are not started. |
| DPDP notices, consent ledger, erasure jobs, breach runbook ready; CERT-In contact named | **Partly.** Consent ledger, data export and erasure are built and tested (migration 0064, extended by every feature that touches personal data since — wishlist, reviews, recently-viewed). DPDP *notices* (the actual privacy-policy text) are not written. No breach runbook. No CERT-In contact named (Phase 0 item). |
| Named owners: grievance officer, privacy lead, finance compliance, incident on-call | **Not done.** All client/founder decisions (`PHASES.md` §15 item 11). The grievance officer's name/contact is a config value with no approved row yet. |

## Delivery

| Item | Status |
|---|---|
| Serviceable and COD pincodes configured; Porter/Shadowfax connected with fallback tested; seller delivery mode tested on low-end phones; store pickup tested | **Partly.** SELF and PICKUP delivery modes are fully built (settings, fulfilment, delivery proof with OTP/GPS — migrations 0061, 0062, 0071). HYPERLOCAL and COURIER are explicitly not built — they need Porter/Shadowfax/Shiprocket vendor accounts and the `logistics` schema (0015), neither of which exists; the webhook folders are empty. Pincode serviceability is unbuilt, blocked on the client's served-pincode list. **Checkout now reads them (migration 0109, C-114):** per shop, SELF is offered only inside the seller's active zones (a seller with no zone row serves every pincode), PICKUP when on, the customer can switch and book a slot, and the cut-off decides the earliest slot day. **Still a gap:** no per-zone fee or free-above threshold (Part B, money), no promise date from lead times, no auto-cancel at the cut-off. **A seller whose only delivery mode is HYPERLOCAL cannot receive orders until HYPERLOCAL is built** (0109 stopped `place_order` falling through to it). Low-end-phone testing not done. **Delivery fee (0118, C-122):** charged at checkout for SELF; open for the client: the cap value (`delivery.self_fee_cap_paise`, no row = no cap), whether the fee is refunded on a cancel before dispatch (built: yes), and the tax on the fee (0 placeholder, `[VERIFY - CA]`). A seller whose only mode is HYPERLOCAL still cannot receive orders. |

## Platform

| Item | Status |
|---|---|
| Gates G1–G5 closed with a recorded decision; hosting decision recorded | **Not done.** Only G5 (extensions present) is partly verified, and on the wrong project — the dev database is still in Seoul (`ap-northeast-2`), not the target Mumbai (`ap-south-1`) region (decision log #31, still open). G1–G4 (PITR restore timing, read replica, SMS/OTP load, the Pro-vs-Enterprise business decision) have not been run at all. Storefront hosting PoC (ECS Fargate vs. Vercel) has not been run. |
| Load test at 10× peak; chaos drills; pen test (no open critical/high) | **Not done.** None of M5's hardening work has started. |
| Monitoring, alerts, backups, PITR, restore test done; runbooks rehearsed | **Not done.** Observability is a known, logged gap (the worker's OpenTelemetry instrumentation isn't wired — noted directly in `PHASES.md` §5.2). No dashboards, no alerting, no restore test run. |
| Kill switches verified in production | **Infrastructure exists, not verified.** `platform.feature_flag` (migration 0021-area) is built and used for config/flag reads, but there's no evidence the specific launch kill switches (payments, each delivery mode, COD, checkout, coupons, search, outbound WhatsApp) have been individually wired and tested. |
| Admin Customers directory checked live by real staff (0127, C-131) | **Not run.** pgTAP and unit tests only. Needs a real signed-in `super_admin`, `ops_admin` and `support_agent` with 2FA to open the list, run one number search and open one customer; and the owner's answers on who holds `customers.view` (CLIENT-DECISIONS A 29). |

## People and supply

| Item | Status |
|---|---|
| Pre-launch cohort live (≥50 sellers × ≥5 listings); demand campaign running | **Not done.** This is Phase 1a, which needs a hired/contracted field team (Phase 0 item P0-12) and only starts once seller onboarding is usable on staging — which it is, technically, but no real sellers have been recruited. |
| Seller onboarding guide and Academy basics; support team, SLAs, escalation ready | **Partly.** The product-side seller onboarding flow (KYC, listings, delivery settings) is fully built and tested. A written onboarding *guide* for humans, an Academy, and a trained support team do not exist — support tickets (migration 0076) give the *tooling*, not the staffed process. |
| Staff takedown for seller-written store profile text (shop description and maker story) | **Open owner decision.** Store profile text is public the moment an approved seller saves it (0100); nothing reviews it. Today the only control is the "Report this shop" link into the grievance form. Options: a staff takedown RPC, or review before publishing like products. Needs a decision before launch. |
| Verified Maker: live run | **Open, before launch.** The Edge Function `maker-evidence-url` and the admin approve, reject and revoke flow have NOT been run live with a real `field_agent` and two-factor sign-in: only pgTAP and unit tests have covered them (hosted dev has no staff member who holds `sellers.verify_maker`). The signed link (works, expires, opens only that request's file) and a second seller's refusal must be checked by hand before launch. |
| Verified Maker: someone must be able to review | **Open, before launch.** No staff member holds `sellers.verify_maker` today: only `super_admin` and `field_agent` have it, and `ops_admin` (the only staff role in use on hosted dev) does not. Someone must be given `super_admin` or `field_agent`, with two-factor sign-in, or no request can ever be approved (0105, C-109). Whether `ops_admin` should hold it is an owner RBAC decision. |
| Verified Maker: badge length config | **Open, before launch.** Approving fails with `config_missing` until `maker.badge_validity_months` (12, decided 2026-12-14) is created by one real staff member and approved by a different one. A migration cannot create it; the dev seed `supabase/seed/dev_maker_config.sql` is dev only. |
| Verified Maker: erasing the workshop location | **Open, before launch (privacy).** `erase_user` refuses a seller owner, so the workshop point, video link and note a maker recorded cannot be erased today (C-112, PHASES §15 #36). Needs a rule for erasing a seller owner or a seller-level removal. |
| Admin access: the first two super_admins | **Open, before launch (not built).** The first `super_admin` is a manual seed, and the two-person rules mean a sole super_admin can never add a second (and can never be suspended or removed as the last one). The owner must name **two real people, each with an email** (PHASES §15 #32: the TOTP enrolment needs it), and they are inserted by hand into `identity.staff_membership` as `active` with the `super_admin` role (a runbook step, never a screen). Until both have enrolled a factor, the "last usable super_admin" guard counts none of them (0112, C-116). |
| Admin access: real SMS | **Blocked by DLT (P0-5) and MSG91.** Staff sign in with a phone OTP like everyone, and `auth-send-sms` is the sandbox provider, so no real staff login can work in production, and an invited person cannot be told about the invitation. |
| Admin access: live run | **Open.** 0112 is covered by pgTAP (173 checks in `identity/003`, plus `identity/004` and `compliance/003` from 0115) and component tests only, all in rolled-back transactions. No staff, user or factor was created on hosted dev, and the invite, TOTP and activate path has not been run live with a real second person. **Do it with [`docs/runbooks/staff-access-live-check.md`](runbooks/staff-access-live-check.md).** |
| Admin access: the draft role matrix | **Open, owner and client.** The role-to-permission mapping (0005) is a draft; nobody should be granted a real role until the client confirms it (PHASES §15 #45). Also open: one person holding both finance roles (#44) and the 7 / 3 day defaults (#43). |

| Dev-only switches removed | **Open, developers.** Mock payments, any-number OTP, instant test payouts, test numbers, demo seeds and dev keys are on in hosted dev; the checklist is `docs/runbooks/dev-only-removal.md`. Nobody has signed it off. |

## What this means, plainly

Of the ~30 checklist lines above, **zero are fully closed out**, a handful are "partly" because the engineering side is genuinely done and only the business/legal counterpart is missing (prior-price, consent/export/erasure, SELF/PICKUP delivery, seller onboarding tooling), and the rest haven't started because they're not engineering's to start — they're Phase 0 approvals, CA/lawyer decisions, or operational hardening that depends on having a stable feature set first (which now exists).

**The single biggest lever:** real PA (payment partner) approval. It gates the real payment adapter, real refunds, real settlement, and the fee engine — and per `PHASES.md`'s own critical-path diagram, if it lands later than week 16, the whole launch date slips week-for-week with it. Nothing on the engineering side can substitute for it; the mock provider exists specifically so money-path logic can be built and tested *while waiting* for that approval, not to replace it.

## Wave 1 and Wave 2 — not started

**Wave 1 (`PHASES.md` Phase 2, launch to month 3):** wallet/rewards, Q&A, AI/NL search, native apps, packaged food.
Cannot start before public launch. Zero work done; not worth estimating until Phase 1 closes.

**Wave 2 (`PHASES.md` Phase 3, months 3–6):** visual search, personalisation, ads v1, price-history badges.
Entry criteria: Wave 1's own exit gate passed, plus enough order volume for ranking signals (`[TBD]` volume,
`PHASES.md` §10.2). Re-planned with real data at that point — deliberately not detailed in advance.

- **Real product recommendations** (PRD §4.1 "Personalised home in Wave 2") belongs here. Needs: (1) real
  order/view volume to compute signals from — none exists pre-launch; (2) a choice of approach (collaborative
  filtering vs. content-based similarity vs. a personalization model) — not decided, not needed yet; (3) the
  `growth.recently_viewed_item` table (built 2026-12-14, migration 0078) becomes a cheap first input signal once
  this work starts. Not buildable now — there is no real traffic to learn from, and building one on synthetic
  data would be worse than not having one.
