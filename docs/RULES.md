# Korza — Rules

Companion to `CLAUDE.md` (orientation), `03-PRD.md` (product), `ARCHITECTURE.md` (how it is wired), `05-system-design.md` (binding design, rules D1–D18) and `DESIGN.md` (visual system).

This file is **not** a description of the product. It is a set of checkable **ALWAYS / NEVER** rules. They come from two sources: failure modes that real Supabase, payments and Next.js projects have hit, and the lessons from the reference project this file was modelled on. **Korza has no code yet**, so none of these rules records a Korza bug; they exist to stop the known ones before the first migration. Skim it before touching Edge Functions, money, permissions, schema, caching or anything that handles personal data.

**How rules are written:** each rule gives the rule, why it exists, and how to check it. `(= D#)` means it repeats a Design Rule in `05-system-design.md` §0; follow that section for detail. **[V]** confirmed in a source (Sources at the end). **[U]** standard practice or judgement. **[VERIFY]** open decision, do not guess.

---

## 1. Deployment and environments

- **A change under `supabase/functions/` or the worker is incomplete until it is deployed and the deployed version is confirmed.** Git being green is not confirmation. Request the new code path and see the new log line. Treat "UI is right, API still does the old thing" as a **stale deploy first** [U].
- **Deploy the function you changed by name** (`supabase functions deploy <name>`), then confirm in Dashboard → Edge Functions (version and logs). Secrets are set with `supabase secrets set` and apply without a redeploy [V https://supabase.com/docs/guides/functions/secrets].
- **ALWAYS apply the migration before shipping code that needs it.** Regenerating types does **not** apply schema. If a table "isn't there" in an environment, check whether the migration ran there first.
- **ALWAYS keep staging and production separate Supabase projects, both created in `ap-south-1`.** The general "South Asia" region can deploy elsewhere [V https://supabase.com/docs/guides/platform/regions].
- **NEVER point local or staging at production data or keys.** Dev/MCP database roles are read-only on production [U].

---

## 2. Secrets and keys

- **NEVER commit an API key, secret, `.env*`, dump or credential file.** Check: gitleaks pre-commit and in CI [U].
- **NEVER prefix a secret with `VITE_` or `NEXT_PUBLIC_`.** Those are inlined into client JavaScript, and the value stays in the bundle even if the name is later removed [V https://nextjs.org/docs/app/guides/data-security]. Allowed public values: the Supabase URL and the **publishable/anon** key, and a payment **public** key id returned by an order function. Check: CI greps env names and runs gitleaks on built bundles.
- **NEVER use the `service_role` / secret key outside the worker and Edge Functions, and never in any client bundle.** It bypasses RLS, so a leak makes every policy moot; if leaked, rotate first, fix second [V https://supabase.com/docs/guides/functions/auth].
- **ALWAYS name the secret a new integration expects** in the PR description or in a comment next to `Deno.env.get(...)` / `process.env`. Secrets live in Supabase Edge Function secrets, AWS Secrets Manager (worker) and KMS (PII keys) [U].
- **NEVER add a hardcoded fallback email, password or key** "for bootstrap". Create the first super admin through a one-off, secret-driven script that is removed afterwards.
- **ALWAYS rotate webhook secrets with an overlap window** (old and new accepted) so retried events still verify [V https://cheatsheetseries.owasp.org/cheatsheets/Webhook_Security_Cheat_Sheet.html].

---

## 3. One source of truth (no dual-maintained files)

The reference project shipped real bugs because the same list lived in two places (client and Edge Function) and drifted. Korza avoids the class by **generating**, not hand-syncing.

- **Permission keys, status machines, rate and fee constants, error codes and event names have one source in `packages/shared`**, generated into the panels, RPC checks (SQL seeds) and Edge Functions. **NEVER hand-maintain a second copy.** Check: CI regenerates and fails if the output differs from what is committed [U].
- **Adding a permission key needs, in one change:** the shared map, the RPC/RLS check, the `permission` seed, the admin or staff UI gate, and a pgTAP test that a user without it is denied.
- **Regex and limits shared by client and server** (IFSC, UPI id, GSTIN, PAN, pincode, phone, HSN) live in `packages/shared` and are imported by both the form and the RPC validator.
- **The fee engine is one SQL function mirrored by one TypeScript module** with shared golden fixtures and a 10k-cart parity test (= D4, `05` §24). **NEVER add a third implementation** (spreadsheets, report SQL, UI helpers).
- **MCP/AI tools** (if added) are defined once and generated for each runtime; do not copy tool lists by hand.
- If you discover another duplicated pair, **record it in `ARCHITECTURE.md` §7 in the same change**.

---

## 4. Money, tax and fees

- **NEVER use floats or JS `number` for money; use `bigint` paise and `int` basis points; no floats in SQL, TypeScript or JSON** (= D4).
- **NEVER update or delete a posted ledger line, invoice or credit-note number; correct with a reversing entry or credit note** (= D5, `05` §22).
- **ALWAYS derive idempotency keys from business identity** (`rf_{return_id}`, `rel_{run}_{split}`, `order_item:{id}:delivered`), never a fresh random value on retry (= D3).
- **NEVER assume the payment vendor de-duplicates money calls.** Razorpay documents a key only for refunds (`X-Refund-Idempotency` plus a unique `receipt`), direct transfers and payouts, and for orders only a unique `receipt`; **none for transfers from a payment, transfer reversals or linked-account creation, and no retention period for any key**. Write an action row before every non-idempotent call, resolve an unknown outcome by fetching the object, and let our unique `journal_entry.idempotency_key` and business keys be the final guard [V `RAZORPAY-PLAN.md` D1].
- **NEVER trust a client success screen, redirect or query string for payment state; the verified webhook (plus poller) is the source** (= D8).
- **NEVER refund an unmatched debit blindly; query the gateway status first** (banks auto-reverse) (PRD 5.2, `05` §29).
- **ALWAYS check seller reserve before promising a refund after a split was released.** A refund is funded from the platform's main Razorpay balance, and a transfer reversal after the seller was settled fails when the linked account is short [V `RAZORPAY-PLAN.md` G2]. The platform pays first and recovers from the seller; keep a balance float.
- **NEVER hardcode a rate, fee, window, cap, TCS/TDS rate or threshold in code** (= D11). Read the effective-dated row at the order time and snapshot **the value and the row id**.
- **Commission rule:** the rate comes only from the lookup product → category (band) → platform default; **a seller can never set their own rate**; increases need the notice period; an order's rate never changes later (PRD 6.2).
- **ALWAYS store UTC and compute the financial year in IST from the effective date.** Test the 31 March / 1 April boundary (`2027-03-31T18:29:59Z` vs `…T18:30:00Z`) for invoice counters, TCS/TDS and reports [U].
- **GST rounding is undecided `[VERIFY — CA]`.** D4 rounds half-up per order item, but sources disagree on whether the GST portal and e-invoice expect per-line rounding or rate-wise totals rounded once [V https://gstzen.in/a/issues-in-calculating-tax-amounts-in-gst-returns.html, https://cleartax.in/s/rounding-off-tax-section-170-gst]. **ALWAYS follow one documented calculation sequence everywhere, post any residual to an explicit round-off field, and NEVER hand-edit CGST/SGST/IGST or taxable value to force a match.** Do not build invoice totals until the CA decides.
- **Do not promise payout as "2–3 days".** Wording is "paid in the weekly run after the return window closes" (PRD 5.7).

---

## 5. Numeric and form input

- **NEVER use `<input type="number">` for money, phone, OTP, pincode, age or quantity.** It accepts `e`, `E`, `+`, `-`. Use `DigitsInput` (`type="text"`, `inputMode="numeric"`, strips `\D` on type, paste and autofill) and `MoneyInput` (paise integer, ₹ with `en-IN` grouping, single decimal point) from `packages/ui`.
- **NEVER write a one-off `onKeyDown` allowlist**; paste and autofill bypass it.
- **ALWAYS validate on both sides** with the same zod schema from `packages/shared`; the RPC re-checks.
- **NEVER parse money out of a formatted string.** Format only at the edge; carry paise internally.

---

## 6. Postgres, RLS and authorization

- **Clients never write money, stock, status, ledger, config or audit tables; they call RPCs** (= D2).
- **ALWAYS set `search_path = ''` on every `security definer` function and schema-qualify names inside it.** A user-created object earlier in the path can hijack calls [V https://supabase.com/docs/guides/observability/advisors.md]. Check: a CI query lists `prosecdef` functions without a fixed `search_path`.
- **ALWAYS `revoke execute … from public, anon` on every RPC, then grant to the roles that need it.** `security definer` functions inherit execute to PUBLIC by default, the shared root cause in reported incidents [V https://dev.to/michelfaure/3-supabase-security-incidents-one-shared-root-cause-security-definer-inherits-execute-to-public-coa]. Check: query `information_schema.routine_privileges` for `anon`/`PUBLIC`.
- **ALWAYS create views with `security_invoker = on`; NEVER put materialized views in an exposed schema.** Views run as their owner and bypass RLS by default [V https://supabase.github.io/splinter/0010_security_definer_view]. Check: the Supabase linter in CI.
- **ALWAYS enable RLS in the same migration that creates a table.** SQL-created tables do not get RLS automatically [V https://supabase.com/blog/supabase-security-2025-retro]. Check: pgTAP asserts `relrowsecurity` for every table reachable from `api`.
- **Policies** use `(select auth.uid())` / `(select auth.jwt())`, index every filtered column, and avoid joins (= D13).
- **NEVER expose a schema to PostgREST except `api`.** Check: the exposed-schema setting in CI [U].
- **Platform (admin) permissions need an AAL2 token.** `api.has_permission` denies any permission held through a `platform`-scope role unless `auth.jwt() ->> 'aal' = 'aal2'` (DBSCHEMA C-33). Never write an RLS policy or RPC that authorises an admin action any other way. `api.holds_permission` ignores the assurance level and exists only for the admin app's role gate; NEVER use it in RLS or an RPC. A pgTAP test that acts as an admin sends `"aal":"aal2"` in its claims.
- **Authorization checks tables, not only the JWT.** A revoked permission stays in a token until it expires, so money and admin actions re-check in the database (= `ARCHITECTURE.md` §2.4).
- **Maker ≠ checker is enforced in the RPC** for every `*.approve` action (PRD 3.5).
- **ALWAYS authorize inside every function with `verify_jwt = false`** (webhooks, auth hooks) and verify the signature before acting. With the newer publishable/secret keys the platform check is not enough [V https://supabase.com/docs/guides/functions/auth]. Check: each such function in `config.toml` has a documented auth path and a negative test.
- **Storage:** buckets are **private by default**; only derivative images are public. KYC, bank proofs, invoices, proof photos stay private behind short-lived signed URLs (a signed URL stays valid for its lifetime even if the policy changes). Write `storage.objects` policies in SQL migrations, not the dashboard [V https://supabase.com/docs/guides/storage/access-control]. Check: pgTAP on `storage.objects`.
- **Pooling:** transaction pooler `:6543` with **prepared statements off** for Next.js and Edge Functions; session mode or direct for the worker; direct for migrations (`05` §27) [V].
- **Migrations:** `lock_timeout` 5 s; `CREATE INDEX CONCURRENTLY` in its own non-transactional migration; add columns with constant defaults, then **backfill in batches**; expand → migrate → contract for breaking changes. Check: a migration linter (squawk or equivalent) in CI and no `indisvalid = false` indexes after deploy [V https://www.github.com/doctolib/safe-pg-migrations].
- **pg_cron:** jobs are idempotent and safe to overlap (guard with an advisory lock), purge `cron.job_run_details` daily (it is never cleaned) [V https://docs.pgedge.com/pg-cron/v1-6-7/viewing-job-run-details/]; cron only triggers, heavy work runs in the worker.
- **pgmq:** `archive` (not `pop`), `vt` above worst-case handler time, DLQ on `read_ct`; enqueue in the same transaction as the write (= D7).
- **Hot rows:** reserve stock with one conditional UPDATE and a CHECK; lock multi-SKU carts in sorted order (= D9). Never read-then-write.
- **New table that grows with orders or events:** partition from day one with a retention policy (= D16).
- **A client insert that RLS rejects looks like "the job never ran".** Privileged writes (notifications, timers, status) belong in `security definer` RPCs or service-role code, never in a client insert path.

---

## 7. Webhooks and third-party integrations

- **Verify the signature on the raw bytes, constant-time compare, reject stale timestamps (±5 min), dedupe on the provider event id, persist, return 200, then process asynchronously** (= D8) [V https://cheatsheetseries.owasp.org/cheatsheets/Webhook_Security_Cheat_Sheet.html, https://builder.aws.com/content/3LoZdV4AKL7DjnEBMBQ08pa6BsJ/hmac-webhook-verification-a-valid-signature-can-still-be-a-replay]. A valid signature can still be a replay, and parse-then-stringify breaks the HMAC. Tests: valid, tampered body, wrong secret, missing header, stale timestamp, duplicate, rotation.
- **ALWAYS give every outbound call a timeout, full-jitter backoff and a retry budget; breakers only where a real fallback exists** (= D12).
- **ALWAYS store raw request/response payloads (redacted)** for replay and reconciliation; map to canonical statuses with a rank; lower rank never moves state except explicit back-edges (Porter `Reopened` is a reassignment, not a cancel) [V https://porter.in/api-integrations].
- **ALWAYS pin the vendor API version** (Razorpay Route accounts use `/v2/accounts`, everything else `/v1`; the version of each call is written in the adapter).
- **NEVER assume a vendor capability that is not in writing:** the Razorpay maximum hold period, Razorpay Route availability for a new pre-revenue account, idempotency-key retention, Porter COD/OTP/auth/weight limits and the Shadowfax API are all **[VERIFY — vendor]** (`ARCHITECTURE.md` §4).
- **WhatsApp:** treat `read` as delivered; fall back to SMS only on `failed` or when neither `delivered` nor `read` arrives within T; `delivered` and `failed` can both arrive for one message [V https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status].
- **OTP/SMS:** +91 allowlist, per-number/device/IP/ASN limits, captcha, a growing resend cooldown, and an alert on the **per-country** verified/sent ratio (SMS pumping) [V https://clerk.com/glossary/sms-pumping]. **Raise Supabase's default 30 SMS/hour/project limit before launch and load-test it** [V https://supabase.com/docs/guides/auth/rate-limits].
- **Razorpay sends no webhook timestamp, so the stale-time rule above cannot apply to it; the unique `x-razorpay-event-id`, the raw-body HMAC and idempotent state transitions replace it** (DBSCHEMA C-167). **A Razorpay webhook is disabled after 24 hours of failures: alert on silence and run the poller.**
- **Provider calls and webhooks must not log PII or full payment payloads.**

---

## 8. AI and LLM calls

- **ALWAYS give every AI call a hard `max_tokens`, an input-size cap, a timeout, a per-seller quota and a per-key budget; NEVER run an unbounded agent loop** [V https://genai.owasp.org/llmrisk/llm102025-unbounded-consumption/].
- **NEVER send PII to a model; redact first** (phone, Aadhaar, PAN, UPI, address) (= D15), and **treat model output as untrusted:** schema-validate, banned-claim check ("handloom", "GI" without a certificate), HSN against the master.
- **AI never publishes, prices or assigns HSN;** the seller approves every draft and confirms the HSN.
- **A request must end in a result or a visible error.** No infinite spinner: client `AbortController` with a timeout plus a server-side deadline; retry only transient 429/5xx, a small number of times.
- **Call the AI gateway server-side only,** with the user's session checked and plan/quota gated in the database, not in the client.
- **Record prompt version, model, tokens and cost on every job.** An India-region model is **[VERIFY — vendor]**; PII to a non-India model needs a DPA.

---

## 9. Next.js, caching and the storefront

- **NEVER put user-specific data inside a `'use cache'` function without a user-specific key.** Arguments and closed-over values become the key; use `'use cache: private'` for per-user bits [V https://nextjs.org/docs/app/api-reference/directives/use-cache-private, https://cheatsheetseries.owasp.org/cheatsheets/Nextjs_Security_Cheat_Sheet.html] (= D10).
- **ALWAYS read `cookies()`, `headers()` and `searchParams` inside a Suspense-wrapped component.** Outside Suspense the whole route blocks [V https://nextjs.org/docs/app/getting-started/cache-components]. Check: a build that fails on blocking routes.
- **NEVER cache price, tax, fees, stock, payment status, COD eligibility or wallet balance for a decision.** Display may be cached; cart and checkout recompute (= D10).
- **ALWAYS treat every Server Action as a public HTTP endpoint:** authenticate, authorize and zod-validate inside the action; page-level auth does not extend to it [V https://nextjs.org/docs/app/guides/data-security]. Check: a lint rule requires an auth + schema call at the top of each action.
- **ALWAYS invalidate with `revalidateTag(tag, 'max')` plus an explicit CDN purge in the same step;** `updateTag` only inside Server Actions. `revalidateTag` clears only the Next.js server cache [V https://nextjs.org/docs/app/guides/cdn-caching].
- **ALWAYS give every instance the same build, the same `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` and a `deploymentId`,** and a shared cache handler; mismatched keys break Server Actions across instances and during rolling deploys [V https://nextjs.org/docs/app/guides/self-hosting].
- **ALWAYS keep the `proxy.ts` matcher limited to paths that need a session** (`/account`, `/checkout`, `/orders`, `/cart`) **plus the catalogue checks on `/c/{slug}`, `/shop/{slug}` and `/p/{slug}`** (a real 404 for an unknown category, shop or product, DBSCHEMA C-220, C-221), and never do heavy work in it: no session work on a catalogue path; the category list is held in memory (at most one read a minute per server, plus at most one every 10 seconds on a miss); a shop or product answer is remembered per slug (known 10 minutes, unknown 1 minute, failed 10 seconds, at most 5000 per kind, 1 s timeout), so the database is read only on the first visit to a slug in that time; any failure lets the request through.
- **NEVER ship a page whose first-load JS exceeds the budget** (170 KB gzip on PDP and category; CSS + fonts ≤ 100 KB) (`DESIGN.md`, `05` §8.2).
- **NEVER let panel themes leak `dark` onto the storefront;** the theme hook removes the class on unmount.

---

## 10. Offline PWA and delivery proof

- **NEVER trust the device clock, EXIF time or EXIF GPS.** Store the server `received_at` beside the client `captured_at` and reject events whose skew exceeds the threshold [V https://arxiv.org/pdf/2308.09146].
- **ALWAYS make proof events replay-safe:** unique client UUIDv7 key, monotonic sequence, insert-only table, server state wins; proof cannot be edited after submission (= D3, PRD 9.11).
- **ALWAYS hash each proof photo (SHA-256, server-side) and reject a hash already used on another shipment** [U].
- **ALWAYS cross-check GPS with accuracy, dwell time, device integrity (Play Integrity at shift start) and the customer delivery code; NEVER rely on GPS alone** [V https://radar.com/blog/5-most-common-types-of-courier-fraud]. Mock location is the cheapest spoof.
- **The delivery code is revealed to the delivery person only after a geo-fenced "arrived"** (PRD 5, baseline §5), and is called a **delivery code**, never "OTP".
- **Background Sync is not available on iOS Safari;** the queue must also drain on open, `online`, `visibilitychange` and a timer, with a visible pending count [V https://caniuse.com/background-sync].
- **A queued item that the server rejects shows its reason to the user;** it is never silently dropped.

---

## 11. Compliance and customer-facing UI

(Detail in `DESIGN.md` §6; all rows `[VERIFY — lawyer]`.)

- **NEVER ship a dark pattern from the 13 in the CCPA 2023 list:** no fake urgency, no pre-ticked add-ons, no confirm-shaming, no forced account or consent, no drip pricing, no disguised ads.
- **ALWAYS show the full price break-up on the first checkout screen,** with delivery fee per shop, COD fee, platform fee and taxes.
- **ALWAYS show the prior price (lowest in the last 30 days) with any discount,** and never a struck-through price that is not a real MRP or prior price.
- **ALWAYS show seller identity (name, address, email, GSTIN or Udyam number) on every listing and the seller name on the invoice at the same prominence as Korza.**
- **ALWAYS label paid placements "Sponsored"** and keep the "How we rank" page current.
- **NEVER make marketing consent a condition of purchase;** consent is unticked, per purpose, with a withdrawal link as easy as giving it.
- **NEVER show a delivery-promise confidence percentage** until per-lane history exists (baseline §5).
- **Make "non-returnable" and "ready by" terms visible before payment** for custom, perishable and made-to-order items.
- **ALWAYS run and file the dark-pattern audit** before launch and yearly, and after any checkout redesign; the certificate placeholder is on the compliance page.
- **ALWAYS keep a grievance timer:** 48 h acknowledge, one month resolve, copy of the recorded complaint to the complainant.
- **Do not claim "Handmade", "Made locally", GI or handloom without the matching Verified Maker badge or certificate.**

---

## 12. Testing: a bug is not fixed until the symptom is gone

- **A bug is not "fixed" on code review.** Reproduce → logs (browser console, Network, Edge/worker logs) → fix → confirm the **same symptom** is gone in the same place [U].
- **Do not claim an Edge Function fix without a log line from the deployed function** (§1).
- **ALWAYS check for a query error before treating an empty list as "no data".** Swallowed errors turning into empty states is a known failure pattern [U].
- **After a plan, role or permission change, reload the session** rather than assuming a refetch updated the claims.
- **Test layers (D18):** pgTAP for every RPC and RLS policy (cross-seller reads fail; direct writes to protected tables fail); property tests for money (entries net to zero, SQL = TS to the paisa, concurrent reserves never below 0); provider contract tests with recorded raw fixtures, duplicates and out-of-order replay; k6 spike tests; chaos drills (PA down, Porter down, WhatsApp down, worker killed mid-settlement).
- **Radix primitives in tests:** focus the trigger before `click()` for tabs, and use the same testing-library queries as production accessibility names [U].
- **Accessibility is tested on signed-in screens too (seller and admin).** New seller or admin screens get a case in `tests/e2e/a11y-*.spec.ts` (mocked backend, `pnpm run test:e2e:signed-in`): axe, one `h1`, 48 px (seller) or 44 px (admin) targets, a visible focus ring. Never change a brand colour to silence a contrast finding: record it in the case's `known` list with the measured ratio and tell the owner (docs/STOREFRONT-BACKLOG.md section 17).
- **Do not assume a client cache exists.** If TanStack Query is mounted, use it consistently; stale data is otherwise a missing refetch.

---

## 13. Process (AI-assisted repo)

- **NEVER say "done" or "fixed" without evidence from the same place the symptom appeared** (log line, query result, test output).
- **When a rule, flow, table or event changes, update `05-system-design.md` and `ARCHITECTURE.md` in the same change** (CLAUDE.md rule 4).
- **NEVER resolve a `[TBD]` or `[VERIFY]` by guessing; ask** (CLAUDE.md rule 5).
- **Generated files are never hand-edited** (`packages/db-types`, generated permission map, `supabase/functions/_shared/*` generated from `packages/shared`).
- **Stage files by name, review `git status` after a broad add, never skip hooks, never commit unless asked,** and never force-push shared branches.
- **ALWAYS keep a decision recorded:** platform and hosting choices are recorded in `05` §39 when made.
- **Keep the build honest about scope:** the P0 core in baseline §7 comes first; do not start Wave 1 features before the launch checklist items they depend on.

---

## Quick "done?" checks

- [ ] Money path: `bigint` paise, idempotency key from business identity, balanced entry, reversal not edit, property test (D3–D5)
- [ ] Rates, fees, windows read from effective-dated rows; value **and** row id snapshotted
- [ ] New RPC: `search_path = ''`, execute revoked from `public`/`anon`, authz + ownership + permission checked against tables
- [ ] New table: RLS in the same migration, policy columns indexed, `(select auth.uid())`, pgTAP cross-tenant test; partitioned if it grows with orders
- [ ] New view: `security_invoker = on`; no materialized view in an exposed schema
- [ ] Migration: `lock_timeout`, concurrent index in its own migration, batched backfill, applied before the dependent code
- [ ] Permission key / status / constant: changed only in `packages/shared`, regenerated, CI diff clean
- [ ] Webhook: raw-body HMAC, stale-timestamp reject, unique event id, rotation test, 200 only after persist
- [ ] Edge Function or worker changed: deployed by name, new log line seen; `verify_jwt = false` has in-code authz
- [ ] Secrets: none in git, `VITE_`, `NEXT_PUBLIC_` or bundles; service key only in worker/Edge
- [ ] Server Action: authenticated, authorized and zod-validated inside the action
- [ ] `use cache`: no user data without a user-specific key; dynamic reads inside Suspense; tag + CDN purge wired
- [ ] Digit/money input uses `DigitsInput` / `MoneyInput`, never `type="number"`
- [ ] Proof/offline: server `received_at`, replay-safe key, photo hash checked, GPS cross-checked
- [ ] AI call: `max_tokens`, budget, timeout, redacted input, validated output, visible error
- [ ] OTP/SMS: limits, allowlist, per-country verified-ratio alert
- [ ] Storage: bucket private unless a derivative; policies in SQL
- [ ] UI: semantic tokens only, status from `statusMap`, table + card pattern for lists, Hindi strings as ICU messages, targets and contrast meet `DESIGN.md`
- [ ] Compliance: no dark pattern, full price break-up, prior price, seller identity, consent unticked
- [ ] GST/invoice: calculation sequence per the CA decision; FY boundary test
- [ ] Symptom confirmed gone in the same logs/UI; `05` and `ARCHITECTURE.md` updated

---

## Sources

Supabase: [advisors](https://supabase.com/docs/guides/observability/advisors.md) · [functions auth](https://supabase.com/docs/guides/functions/auth) · [function secrets](https://supabase.com/docs/guides/functions/secrets) · [storage access control](https://supabase.com/docs/guides/storage/access-control) · [auth rate limits](https://supabase.com/docs/guides/auth/rate-limits) · [regions](https://supabase.com/docs/guides/platform/regions) · [security 2025 retro](https://supabase.com/blog/supabase-security-2025-retro) · [security_definer_view linter](https://supabase.github.io/splinter/0010_security_definer_view) · [security-definer incidents](https://dev.to/michelfaure/3-supabase-security-incidents-one-shared-root-cause-security-definer-inherits-execute-to-public-coa) · [pg_cron job details](https://docs.pgedge.com/pg-cron/v1-6-7/viewing-job-run-details/) · [safe-pg-migrations](https://www.github.com/doctolib/safe-pg-migrations)

Next.js and web: [data security](https://nextjs.org/docs/app/guides/data-security) · [Cache Components](https://nextjs.org/docs/app/getting-started/cache-components) · [use cache: private](https://nextjs.org/docs/app/api-reference/directives/use-cache-private) · [CDN caching](https://nextjs.org/docs/app/guides/cdn-caching) · [self-hosting](https://nextjs.org/docs/app/guides/self-hosting) · [OWASP Next.js cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/Nextjs_Security_Cheat_Sheet.html) · [Background Sync support](https://caniuse.com/background-sync)

Integrations and payments: [OWASP webhook cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/Webhook_Security_Cheat_Sheet.html) · [valid signature can still be a replay](https://builder.aws.com/content/3LoZdV4AKL7DjnEBMBQ08pa6BsJ/hmac-webhook-verification-a-valid-signature-can-still-be-a-replay) · [Cashfree split refunds](https://www.cashfree.com/docs/payments/split/refund/scenarios) · [Cashfree Easy Split overview](https://docs.cashfree.com/reference/easy-split-overview) · [Porter API](https://porter.in/api-integrations) · [WhatsApp status webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status) · [SMS pumping](https://clerk.com/glossary/sms-pumping) · [OWASP LLM unbounded consumption](https://genai.owasp.org/llmrisk/llm102025-unbounded-consumption/)

Tax and fraud: [GST rounding issues](https://gstzen.in/a/issues-in-calculating-tax-amounts-in-gst-returns.html) · [Section 170 rounding](https://cleartax.in/s/rounding-off-tax-section-170-gst) · [EXIF/geotag swap](https://arxiv.org/pdf/2308.09146) · [courier fraud types](https://radar.com/blog/5-most-common-types-of-courier-fraud)

Compliance sources for §11 are listed in `DESIGN.md`.
