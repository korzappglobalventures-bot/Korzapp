# Razorpay production cutover: checklist, incident runbooks, rollback

Written 2026-12-17 for slice S8 (migration 0203, DBSCHEMA C-203, plan `docs/RAZORPAY-PLAN.md` J "S8"). **Nothing in this file has been run.** No Razorpay call has ever been made by any slice. Every statement about Razorpay's behaviour below is **[UNVERIFIED]** unless `RAZORPAY-PLAN.md` marks it verified; the first test-mode day and the live Rs 1 day are the real checks.

How to use it: copy this file to a dated cutover record (for example `docs/cutover/2026-MM-DD-razorpay-cutover.md`), and for every step write who did it, when, the evidence file name, and "go" or "stop". The screen **Admin > Finance > Go-live** (and `api.admin_payments_go_live_checks()`) shows what the database can say; its "copy as text" output goes into the record at step C16. A green screen is **not** a go: the steps marked "by hand" and the people in the right-hand column still decide.

## Ground rules

1. **Keys and secrets are typed by the owner only**, into the Supabase function secrets and the worker environment. Never in chat, a ticket, a commit, a log, a screenshot or this record. Evidence for a secret is its NAME (`supabase secrets list` prints names and digests, never values).
2. **Two people** for every money-model row: one creates, a different one approves (the database refuses the same person twice). Both names go in the record.
3. **A STOP condition means stop.** Do not skip ahead; do not "come back to it". Write the stop in the record, fix it, and restart from that step.
4. **No business value is invented here.** Anything numeric is a config row the client or the CA approves. Where this file says "approved row", the value comes from them.
5. `[VERIFY, CA]` and `[VERIFY, counsel]` items are decided by those people in writing, not by the developer.
6. Do this in a quiet window with the owner, a second approver and (for C11 and C12) a real card, a real UPI app and a linked test seller present.

## Who

| Role | Person (fill in) |
|---|---|
| Owner (keys, Dashboard, secrets) | |
| Approver 1 and Approver 2 (config rows) | |
| Finance maker / checker (refund, settlement checks) | |
| Counsel (path opinion, wording) | |
| CA (tax rows) | |
| Developer on call (the day of cutover and the first 7 days) | |

---

## Part 1: the ordered go / no-go list

The step ids (C01 to C16) are the ones the Go-live screen names next to each gate.

### C01 Paper first: written answers and opinions

- **Who:** owner collects; counsel and CA sign; developer files.
- **Evidence:** the written answers to **all** K1 questions of `RAZORPAY-PLAN.md` stored under `docs/` and linked from `docs/LAUNCH-READINESS.md`; counsel's opinion on the chosen path (A3); the Route approval in writing (or counsel's sign-off of the other path); the CA's answers for section H (TCS, TDS, GST on commission and on fees). [UNVERIFIED] whether a pre-revenue marketplace is eligible for Route (K1, A1).
- **How:** a file per answer; the owner confirms by message "all filed" with the file list.
- **STOP if:** any K1 question has no written answer, the Route approval is only verbal, counsel has not signed the path, or the CA has not answered H.
- **Go-live gate:** `paper_answers` (not checkable).

### C02 Live account and live keys

- **Who:** owner only.
- **Evidence:** Razorpay account activation email (company documents, website policy pages, bank), saved to the record; the NAMES of the secrets set (not values): `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRETS` in Supabase function secrets (functions `create-payment-order`, `pa-webhook`, `razorpay-link-seller`) and in the worker environment.
- **How:** Dashboard, Live mode, create keys (an OTP is needed [UNVERIFIED, plan I]). Enter them directly into the Supabase dashboard secrets and the worker environment file. Check names with `supabase secrets list`; the worker prints no key. Key prefix must be `rzp_live_` and `APP_ENV` / `NODE_ENV` must be `production`: the shared guard (`guardKeyId`, worker and Edge Functions) refuses a live key anywhere else and a test key in production, and never echoes the key. **The same code change that allows a live key in production ships with this slice; deploy it (worker and the three functions) BEFORE entering the live key**, otherwise the worker will refuse to start (that is the safe failure).
- **STOP if:** a key was pasted anywhere other than the two secret stores (regenerate it, treat as a leak: incident I.5); the worker or a function refuses to start with a key message.
- **Go-live gate:** `secrets_present` (not checkable).

### C03 Live webhook

- **Who:** owner.
- **Evidence:** Dashboard screenshot of the webhook list with the secret hidden; the function log line for the test event.
- **How:** Live mode webhook URL `https://<project-ref>.supabase.co/functions/v1/pa-webhook`, secret set (this is `RAZORPAY-WEBHOOK-SECRETS` current), events as in plan D3. Send the Dashboard test event: the function must answer 200 and a worker log line shows the message was read. A wrong secret must answer 401 (try once with a typo on a spare webhook, then delete it).
- **STOP if:** 200 is not seen, or a wrong-secret call is accepted.
- **Go-live gate:** `webhook_registered` (not checkable).

### C04 Environment, mock flag, KMS and decrypt alerts

- **Who:** owner and developer.
- **Evidence:** the environment listing by NAME showing `PAYMENTS_MOCK_ENABLED` and `MOCK_PA_WEBHOOK_SECRET` **absent** in production; a worker start log with no mock provider; KMS setup record per `docs/runbooks/kms-setup.md` and the approved threat note `docs/runbooks/kyc-decrypt-threat-note.md`.
- **How:** the storefront needs `PAYMENTS_MOCK_ENABLED` unset (it gates the mock pay page); the worker registers the mock provider in production only if `MOCK_PA_WEBHOOK_SECRET` is set, so leave it unset; the database refuses a mock payment intent once a payment model row exists and the dev marker is absent (migration 0203, see the rollback section, "Where it is enforced"). Real PAN and bank numbers stay forbidden until KMS is done.
- **STOP if:** either mock variable exists in production; KMS is not set up; the go-live gates `mock_closed` or `kyc_decrypt_bursts` fail.
- **Go-live gates:** `mock_flag_env`, `kms_ready` (not checkable), `mock_closed`, `kyc_decrypt_bursts`.

### C05 Tax rows

- **Who:** CA decides; two approvers create and approve the rows.
- **Evidence:** the CA's written answer and the three approved rows: `tax.gst_on_commission_bps`, `tax.tcs_bps`, `tax.tds_bps` (value from the CA; effective-dated). **These key names are proposed by slice S8 (nothing reads them yet); if the CA's decision needs different keys, change the keys and the readiness function together.** The `0` placeholders stay until then and are never removed silently.
- **STOP if:** the CA has not answered or the rows are missing. The Go-live gate `tax_rows` fails by design until they exist.

### C06 Other approved config rows

- **Who:** two approvers; values from the client (return window, refund speed) and the developer defaults confirmed by the owner.
- **Evidence:** approved rows `payments.release.enabled` = true, `returns.window_days.default`, `payments.refund.speed`; and when the Route model is used `payments.hold_alert_days` and `payments.transfer.min_paise` (each has a developer default; an approved row makes it a recorded decision).
- **STOP if:** a value is "just use the default" without the owner's written word.
- **Go-live gates:** `release_config`, `hold_transfer_config`.

### C07 The payment model row

- **Who:** two approvers.
- **Evidence:** approved row `payments.model` = `route` or `two_step` (counsel signs `two_step`); creator and approver are different people (the table check also forbids the same person).
- **Why it matters:** without it the database refuses every live provider order (`payment_model_not_approved`) and the mock-provider latch (C04) is not armed.
- **STOP if:** counsel's opinion (C01) does not name the model.
- **Go-live gate:** `model_row`.

### C08 Linked test seller

- **Who:** developer and finance maker; the seller is a test shop owned by the owner.
- **Evidence:** the test seller's linked account is `activated` (Admin > Finance > Linked accounts), bank verified, payout mode `route` set with a reason (`api.admin_set_payout_mode`).
- **STOP if:** the account is `needs_clarification`, `rejected` or `suspended`; do not work around it with a real seller.
- **Go-live gates:** `payout_modes`, `linked_accounts`.

### C09 Kill switches

- **Who:** developer, owner witnesses.
- **Evidence:** Admin > Flags shows `prepaid.disabled`, `checkout.disabled`, `cod.disabled`, `payments.release.disabled`, `coupons.disabled` all off (or each one that stays on has a written reason in the record).
- **STOP if:** a switch row is missing (the gate fails closed on a missing row).
- **Go-live gate:** `kill_switches`.

### C10 The provider row

- **Who:** two approvers, in this order only after C01 to C09 are green.
- **Evidence:** approved row `payments.pa_provider` = `razorpay`; creator and approver names.
- **Warning:** this is the switch that makes real payments possible. Do it with the storefront in view, and keep `prepaid.disabled` ON until C11 starts (turn it on before, off at C11).
- **STOP if:** one person tries to do both halves.
- **Go-live gate:** `provider_row`.

### C11 Live Rs 1 order and Rs 1 refund (real card, real UPI)

- **Who:** owner (pays), finance maker and checker (refund and check).
- **Evidence:** order numbers; the Dashboard payment id (kept in the record, it is not a secret but is not sent in chat); the refund recorded by the system; the bank/UPI statement line; the Go-live gates `live_payment` and `live_refund` turning `pass`.
- **How:** with `prepaid.disabled` off and a test product priced at Rs 1: (1) pay with a real card; (2) place a second order and pay with a real UPI app; (3) cancel one and refund it; check the refund appears as processed and the customer's statement shows it (UPI refunds may take days [UNVERIFIED]). Watch the success redirect page and the webhook agree. If the first test-mode day showed a CSP report for the pay page, confirm it is fixed (the pay-page CSP is report-only with unverified origins).
- **STOP if:** the order stays unpaid after the webhook window, a second charge appears, the refund does not appear in the Finance Refunds tab, or any amount differs by one paisa.
- **Go-live gates:** `live_payment`, `live_refund`, `card_upi_by_hand` (not checkable).

### C12 Rs 1 order from the linked test seller: release and settle (UTR seen)

- **Who:** owner, finance maker, finance checker.
- **Evidence:** the transfer on hold at order time, the delivery proof, the release after the eligibility time, the transfer `settled` with the settlement UTR visible in the Razorpay Dashboard and in Admin > Finance > Held and disputes; the seller statement and the books agree; the Go-live gate `live_transfer` turns `pass`.
- **How:** use a delivery that completes with the code, wait for `settlement_eligible_at` (the window is the approved return window; do not shorten it by editing data), watch the release pass. If you must test sooner, use an approved short test window row and remove it afterwards, written in the record.
- **STOP if:** money moves without the eligibility row, the transfer shows `attention`, or the settled amount differs from the planned net (parity break).
- **Go-live gate:** `live_transfer`.

### C13 Seven clean reconciliation days

- **Who:** finance maker reviews daily; developer fixes causes.
- **Evidence:** seven consecutive IST days each with a completed daily run that saw rows and no warning or critical break; no open dispute, unmatched or held item; no provider action in `unknown`; no payout invariant break. At small volume this means at least one real order per day (a no-data day is a finding in 0193, never a clean day).
- **STOP if:** a break is open, a day is missing, or a run fails. A break is fixed by the suggested adjustment with maker and checker; never edited away. The count restarts from the next clean day.
- **Go-live gates:** `recon_fresh`, `recon_breaks`, `recon_clean_days`, `disputes`, `held_unmatched`, `provider_actions`, `platform_invariant`.

### C14 Alerts live, incident runbooks rehearsed

- **Who:** developer and finance; owner witnesses.
- **Evidence:** the alert list below sending to a person who is awake (**no notification channel exists today for staff: finance looks at Admin > Finance > Alerts every working day; this is a gap the owner must accept in writing or close with a channel**); one rehearsal per runbook I.1 to I.7 (the chargeback drill is a paper drill, a Razorpay test dispute is [UNVERIFIED]); the date and the person.
- **Alerts to watch (thresholds are developer config, not business rules):** webhook silent; DLQ age (the Alerts tab warns when anything was set aside, migration 0205: a dispute notice that cannot be read is exactly what it is for); `signature_ok = false` count; refunds stuck beyond the SLA; reconciliation drift; held transfers older than `payments.hold_alert_days`; Korza balance under the float; dispute `respond_by` approaching; linked accounts in `needs_clarification` for days; `payment.downtime.*` events.
- **Go-live gate:** `alerts_and_runbooks` (not checkable).

### C15 Rollback rehearsal

- **Who:** developer and owner, on a copy of production data or a staging project.
- **Evidence:** the steps of the Rollback section below, done and timed; the SQL rehearsal `supabase/tests/payments/011_cutover_rehearsal.test.sql` passing in CI; the worker rehearsal `apps/worker/src/payments/rehearsal/cutover-rehearsal.test.ts` passing.
- **STOP if:** turning `prepaid.disabled` on does not leave COD working, or any step needs a code change.
- **Go-live gate:** `rollback_rehearsed` (not checkable).

### C16 Go / no-go

- **Who:** owner, both approvers, finance checker, counsel and CA present or having signed.
- **Evidence:** the "copy as text" output of Admin > Finance > Go-live pasted into the record with **fail 0**, and every "by hand" gate with a written confirmation and name; the signatures.
- **STOP if:** any gate fails, any by-hand step has no name, or anyone says stop. Then no real customer is told prepaid exists.

---

## Part 2: secret rotation and a leaked key

### Rotation (planned)

1. Add the **new** webhook secret to `RAZORPAY_WEBHOOK_SECRETS` as `new,old` in both secret stores (current first, previous second); deploy.
2. In the Dashboard change the webhook secret; send a test event; both old and new signatures verify during the overlap.
3. API keys: regenerate with the 24-hour overlap option [UNVERIFIED, plan I], enter the new pair in both stores, deploy, confirm no 401 in the worker and function logs, then deactivate the old key.
4. Remove the old webhook secret from the list. Evidence: dates, names of the secrets (never values), the log check.

### Leak (unplanned) is incident I.5.

---

## Part 3: incident runbooks I.1 to I.7

Each is a half page: detect, decide, act, who, evidence, afterwards. They are the seven items of `RAZORPAY-PLAN.md` section I "Runbooks to write". Where a screen is named it is Admin > Finance.

### I.1 Stuck payment (customer debited, order unpaid)

- **Detect:** a customer or a support ticket says "paid but order unpaid"; the open-intent poller lists intents with a debit and no webhook; the reconciliation shows `unknown_payment` or `not_at_provider`.
- **Decide:** is the payment captured at Razorpay (Dashboard payment status `captured`)? If only `authorized` and not captured, do nothing: banks reverse by themselves [UNVERIFIED, RULES]. Never refund blindly.
- **Act:** find the order by the receipt (`pi...`) and the payment by the order id; if captured, apply it through the idempotent apply path (replay the stored webhook event, or run the poller for that intent); the same function handles a late capture of an expired order (cancel and refund by the existing late-capture branch). If amount differs, the `amount_mismatch` break opens: do not force it.
- **Who:** support reads; finance maker decides; developer replays.
- **Evidence:** the payment id, the order number, the event id, the apply result, the customer message sent.
- **Afterwards:** if the webhook never came, run I.3; add a note to the weekly review.

### I.2 Double refund suspected

- **Detect:** two refund rows for one return, a customer reporting two credits, a recon `refund_mismatch` or `duplicate_payment` break.
- **Decide:** read `payments.refund` and Razorpay's refunds of that payment. A second refund needs a different receipt; a real duplicate therefore means our wire key differed. Find why before touching money.
- **Act:** stop further refunds on that payment: turn on the approved row `payments.refund.provider_disabled` = true if the cause is unclear (every real-provider refund goes to manual). Recovering from the customer is the owner's decision, not the developer's, and needs counsel's wording.
- **Who:** finance checker, developer, owner.
- **Evidence:** both refund ids, both receipts, the action table rows, the decision.
- **Afterwards:** a test that reproduces the cause; `docs/runbooks/manual-refunds.md` for the follow-through.

### I.3 Missed webhook or webhook disabled

- **Detect:** Admin > Finance > Alerts shows no recent events; the Dashboard shows the webhook disabled or failing; the poller finds captured payments the books do not know; DLQ grows.
- **Decide:** is it our endpoint (5xx, wrong secret) or Razorpay's delivery? A disabled webhook is re-enabled in the Dashboard.
- **Act:** fix the cause, re-enable, send a test event, run the day's poller and the reconciliation, check the DLQ and replay by event id. Razorpay retries for about 24 hours [UNVERIFIED]; the poller covers the rest. Webhook processing is never behind a kill switch.
- **Who:** developer; finance checks the outcome.
- **Evidence:** the time the webhook was dark, event ids replayed, breaks cleared.
- **Afterwards:** why the alert did not fire sooner.

### I.4 Chargeback (dispute)

- **Detect:** the dispute event creates a row in Held and disputes and an alert with `respond_by`; release of that order is blocked automatically.
- **Decide:** respond or accept. Razorpay's terms are said to allow as little as 3 days [UNVERIFIED]: act the same day.
- **Act:** gather delivery proof (delivery code and time, GPS evidence, photo, invoice), respond in the Razorpay Dashboard before `respond_by`; open the dispute in admin Finance > Disputes: the evidence pack lists what we hold (delivery code, photo, GPS verdict, invoice, refunds) and a checklist of what is missing; attach the documents in the Razorpay Dashboard yourself, then record the answer there as a note of kind "Answer given in the dashboard" (migration 0204). Nothing is sent to Razorpay from the desk. On `lost` the books post once (platform-borne only; the seller-bears leg waits for PHASES section 15 #95).
- **Who:** owner decides; finance prepares; counsel for any legal dispute.
- **Evidence:** the dispute id, what was sent, the outcome, the ledger entry.
- **Afterwards:** a **paper drill** before go-live: walk one imagined dispute through the screens and write the timings (a real test dispute is [UNVERIFIED]).

### I.5 Key leak, or rotation in a hurry

- **Detect:** a key or secret appears anywhere it should not (chat, repo, log, screenshot), a Razorpay security email, unexplained API calls or refunds.
- **Decide:** assume compromise; there is no safe middle.
- **Act:** in order: (1) turn on `prepaid.disabled` and `payments.refund.provider_disabled`; (2) in the Dashboard regenerate the keys and **deactivate the old key immediately** (not the 24-hour option); (3) change the webhook secret; (4) enter the new values in the two secret stores; (5) review the provider action table and the Dashboard activity for the exposure window; (6) turn the switches off; (7) tell counsel if any customer data could be involved.
- **Who:** owner (keys), developer, finance.
- **Evidence:** times, the old key's last four characters only, the actions found, the switches' times.
- **Afterwards:** how it leaked; a rotation rehearsal.

### I.6 A held transfer at risk of an unknown maximum hold

- **Detect:** a transfer older than `payments.hold_alert_days` (alert), or Razorpay's answer to the open question on how long a hold may last.
- **Decide:** release only if eligible; otherwise ask Razorpay in writing what happens at the limit [UNVERIFIED: the maximum is not known]. Do not release early to dodge a limit.
- **Act:** finance lists the held transfers (Held and disputes), contacts Razorpay with the transfer ids, and records the answer; if Razorpay says the money will be released or returned automatically, decide with the owner whether to pay the seller from the platform balance (a manual settlement with maker and checker).
- **Who:** finance, owner.
- **Evidence:** the list with ages, the written answer, the decision.
- **Afterwards:** a new alert threshold if the answer gives a number.

### I.7 Reconciliation break

- **Detect:** `recon_break` rows (critical, warning), the stale run alert, the Go-live gates.
- **Decide:** what kind (unknown payment, amount mismatch, refund mismatch, duplicate payment, missing settlement, not at provider, unmatched transfer, adjustment). Tolerance for money is zero.
- **Act:** read the suggested fix on the break; a fix is a posted adjustment with maker and checker, never an edit of an entry; a duplicate payment is refunded through its own refund; a missing settlement waits for the settlement day then goes to Razorpay with the payment ids.
- **Who:** finance maker and checker; developer if the cause is code.
- **Evidence:** the break id, the fix posted, the run that cleared it.
- **Afterwards:** a break that repeats gets a test and a code fix; the 7 clean days restart (C13).

---

## Part 4: rollback

### What each lever does

| Lever | Effect | Use when |
|---|---|---|
| `prepaid.disabled` on (Admin > Flags, one person plus a reason) | New prepaid intents and prepaid orders are refused with a plain message and the storefront offers **COD only**. Payments already in progress still capture through webhooks; refunds, releases and the poller keep running. | Razorpay is down or misbehaving; any doubt about money. First lever, always. |
| `checkout.disabled` on | Every new order refused (COD too). | A bug in order placement itself. |
| `payments.release.disabled` on | No new release of held money; money keeps holding; nothing is paid early. | Suspected wrong amounts, a dispute wave, a parity break. |
| `payments.refund.provider_disabled` = true (approved row) | Every new real-provider refund goes to manual finance handling. | Suspected double refunds or a key problem. |
| Seller payout mode back to `manual` (`api.admin_set_payout_mode`) | That seller is paid by the manual settlement rail again (refused while money is held). | A seller's linked account is suspended. |

### Rehearsal (C15): `prepaid.disabled` on means COD only

1. Turn `prepaid.disabled` on. Check Go-live gate `kill_switches` names it.
2. On the storefront: the online option is closed, the COD option works, a COD order is placed and confirmed, and no prepaid order can be placed (`prepaid_disabled`). The SQL rehearsal does this on the database.
3. A payment that was started before the switch still ends in `paid` through its webhook (check one).
4. Turn it off; prepaid works again.

### Switching back to the mock provider is impossible in production, by design: where it is enforced

The provider in force is the approved row `payments.pa_provider` (default `mock` when no row). Three layers stop a mock payment from being created or confirmed in production:

1. **Database (migration 0203, new):** the trigger `payments.payment_intent_mock_latch` refuses to insert a payment intent with provider `mock`, or to switch one to `mock`, with `mock_provider_dev_only`, once any approved `payments.model` row has ever existed (in force or superseded) on a database that does **not** carry the dev marker (`platform.config_value` `env.name` = `"dev"`). Before 0203 this was **not** enforced: if the provider row lapsed or was superseded, `payments.provider_in_force()` answered `mock` and a mock intent could be created (it could not have been paid, see layer 2, but orders would have sat unpaid). A removed provider row therefore now **fails closed** for prepaid: prepaid checkout errors until a provider row is approved again; COD is untouched. Turn on `prepaid.disabled` first so customers see a clean message instead of an error.
2. **Database:** `api.dev_simulate_payment` and the mock refund cron refuse (`dev_only`) on any database without the dev marker (migration 0041/0044).
3. **Code:** the storefront mock pay page needs `PAYMENTS_MOCK_ENABLED=1` (never set in production); the worker registers the mock provider in production only with `MOCK_PA_WEBHOOK_SECRET`, which must stay unset; the key guard refuses a test key in production.

The Go-live gate `mock_closed` reports this (fails on a database that carries the dev marker, because a production database must not).

**To pause prepaid after go-live: turn on `prepaid.disabled`. Do not remove the provider row.**

---

## Part 5: what to watch after go-live

### Day 1 (every hour for the first 6 hours, then at close)

- Admin > Finance > Alerts empty; Go-live screen: no new `fail`.
- Webhooks arriving (event count rising), DLQ empty, `signature_ok = false` count zero.
- Every prepaid order moves to paid within minutes; no order stuck in `pending_payment` beyond its expiry; no debit without an order.
- Refunds: every request has a Razorpay id; none in `awaiting_float` or `manual` unexplained.
- Held transfers match the delivered prepaid orders; none released early.
- The first reconciliation run completes and has no break.
- Razorpay balance above the float for refunds.

### Day 7

- Seven clean reconciliation days recorded (C13 repeated on live volume).
- Dispute list and the `respond_by` dates; any chargeback has a written response.
- First seller releases and settlements: UTRs seen, sellers confirm receipt, no seller complaint of a missing amount.
- Fees booked from the recon rows match the Dashboard.
- Linked accounts: none stuck in `needs_clarification` or `under_review`.
- Review of every alert that fired and every manual action taken.

### Day 30

- A full month's books: reconciliation breaks cleared, none repeating; payout invariant breaks none.
- The tax rows: the CA reviews TCS, TDS and GST on commission and fees against the real postings; any change goes through the approved rows (never silently).
- Review of dispute rate, refund time against the promise timer, hold times against `payments.hold_alert_days`, 5xx and timeout rate to Razorpay.
- Decide whether thresholds (developer defaults) need approved rows.
- Rotate the webhook secret once as a rehearsal.

---

## Part 6: what to do if Razorpay is down

**One page, for whoever is on call.** [UNVERIFIED]: Razorpay's status page and the `payment.downtime.*` events are the signals; their exact content is not verified.

1. **Confirm** it is Razorpay and not us: the Razorpay status page, a Dashboard login, our worker log for 5xx or timeouts, the Go-live and Alerts screens.
2. **Turn `prepaid.disabled` on** (Admin > Flags, with a reason). Customers see a plain message and can still pay by COD where the shop allows it. Do **not** turn on `checkout.disabled` unless COD itself is broken. Do **not** remove the provider row (see Part 4).
3. **Leave webhooks alone.** Payments started before the outage still arrive when Razorpay recovers (retry window about 24 hours [UNVERIFIED]); the poller covers the rest. Nothing is behind a kill switch for webhooks.
4. **In-flight orders:** orders in `pending_payment` expire by the sweeper as usual. A payment that captures after its order expired is cancelled and refunded by the late-capture branch; never refund by hand without checking the payment first (I.1).
5. **Refunds:** the executor retries; if it keeps failing, set `payments.refund.provider_disabled` = true (approved row) so refunds go to finance as manual items instead of piling up retries; tell customers refunds are slow.
6. **Releases:** leave them (they are safe: a failed release is retried and recorded `unknown` until fetched) or turn on `payments.release.disabled` if amounts look wrong.
7. **When Razorpay is back:** run the poller, check the DLQ and the open refunds, run the reconciliation for the days involved, confirm no `unknown` provider action remains, turn `prepaid.disabled` off, then watch the Go-live gates for a day.
8. **Tell people:** the owner posts the site notice (`banner.maintenance`) if the outage is long; support has the wording.
9. **Record:** start and end time, what was switched, orders affected, breaks opened and cleared.

---

## Open questions for the owner, counsel and the CA (not decided here)

1. Is a pre-revenue marketplace eligible for Route, and under which path (K1, `RAZORPAY-PLAN.md` A)? Counsel's opinion on `route` versus `two_step`.
2. The tax rows: TCS rate and who collects, TDS timing, GST on commission and on fees (`RAZORPAY-PLAN.md` H). Are the proposed keys `tax.gst_on_commission_bps`, `tax.tcs_bps`, `tax.tds_bps` the ones the CA's decision should use?
3. Values: return window, refund speed, the hold alert days and the minimum transfer; who approves them.
4. A staff notification channel for the alerts of C14 (none exists until DLT and a provider).
5. Whether an admin screen for two-person config rows is wanted (none exists today; rows are created by the owner's approved procedure).
6. The maximum hold on a held transfer and Razorpay's behaviour at the limit (I.6) and whether a Razorpay test dispute can be simulated (I.4).
7. Whether to keep the worker and function key guard as shipped in this slice (live key only in production).
