# Korza — external accounts, vendors and approvals needed

**Purpose.** Every external account, registration, vendor contract or third-party approval Korza depends on to go from the current build to a real, money-moving launch. These are actions with lead times, not business decisions — see `CLIENT-QUESTIONS.md` for the numbers/decisions that go alongside some of these.

Grouped by what they unblock. "Lead time" and "start by" (W0 = week project starts) are from `docs/PHASES.md` §7.

---

## 1. Legal entity and registrations (block almost everything else)

| # | What to obtain | Lead time | Start by | Unblocks | Status |
|---|---|---|---|---|---|
| 1 | Company incorporation, PAN, TAN, bank account | 1–2 wk | W0 | Everything below | not started |
| 2 | GST registration as e-commerce operator + TCS registration | 1–3 wk | W1, after #1 | Any real transaction; operator GST can't use composition scheme | not started |
| 3 | Shops & Establishment, Udyam, Professional Tax, PF/ESI (state-specific) | 1–4 wk | W2 | Standard compliance | not started |
| 4 | Trademark filing (filing is enough to launch; full registration takes 8–18 months) | file now | W1 | Needs brand/legal entity name decided first | not started |
| 5 | Deposit bank account (holds seller security deposits) | 1–2 wk, after #1 | W4 | Seller deposit collection testing | not started |

## 2. Payments

| # | What to obtain | Lead time | Start by | Unblocks | Status |
|---|---|---|---|---|---|
| 6 | Payment aggregator onboarding — **Cashfree** (primary) and **Razorpay** (parallel) | 2–4+ wk | questions sent W0, onboarding W2 | Production payment testing end-to-end; on the critical path. Currently running on a dev-only mock provider | not started |

**The 8 written questions to send both (verbatim list in `CLIENT-QUESTIONS.md` Part 1):** marketplace split/escrow compliance under RBI PA Directions, the ₹40L turnover self-declaration, T+1 settlement timing from delivery, refund/chargeback handling after a split, COD reconciliation reporting, exact fee schedule, feature support (UPI AutoPay, tokenisation, EMI, webhooks), and onboarding/KYC/batch-onboarding requirements.

## 3. Communications (SMS, WhatsApp)

| # | What to obtain | Lead time | Start by | Unblocks | Status |
|---|---|---|---|---|---|
| 7 | **DLT registration** (entity, headers, SMS templates incl. OTP) | 1–2 wk + rejection rounds (expect ≥1) | W2 | Real SMS/OTP in production — currently sandbox provider only | not started |
| 8 | **MSG91** (or equivalent SMS provider) keys, rate card | 1–2 wk | after #7 | Real SMS delivery; `auth-send-sms` Edge Function is wired for sandbox only | not started |
| 9 | **WhatsApp Business verification + message templates** | 1–3 wk | W3 (needs GST + incorporation + website first) | Seller accept/reject notifications, order updates via WhatsApp | not started |
| 10 | **WhatsApp BSP** (Business Solution Provider) contract | 1–2 wk | with #9 | Sending WhatsApp messages at all | not started |

## 4. Logistics / delivery

| # | What to obtain | Lead time | Start by | Unblocks | Status |
|---|---|---|---|---|---|
| 11 | **Porter** account + rate card (hyperlocal delivery) | 1–2 wk | W0 | HYPERLOCAL dispatch — entirely unbuilt pending this; `hyperlocal-webhook` folder is empty | not started |
| 12 | **Shadowfax** account + rate card (hyperlocal delivery, alt/backup) | 1–2 wk | W0 | Same as above | not started |
| 13 | **Shiprocket** account + rate card (courier delivery) | 1–2 wk | W0 | COURIER dispatch — entirely unbuilt pending this; `courier-webhook` folder is empty | not started |
| 14 | **NimbusPost** account + rate card (courier, alt/backup) | 1–2 wk | W0 | Same as above | not started |

Also needs: migration 0015 (logistics tables) applied, and the webhook integrations actually built — both pending these accounts existing.

## 5. Identity / KYC

| # | What to obtain | Lead time | Start by | Unblocks | Status |
|---|---|---|---|---|---|
| 15 | **KYC verification vendor** contract (PAN/bank verification API) | 1–2 wk | W0 | Automated seller KYC checks — currently manual review only | not started |
| 16 | **GSP** (GST Suvidha Provider) contract | 1–2 wk | W0 | GST validation/filing integration | not started |

## 6. Apps / platforms

| # | What to obtain | Lead time | Start by | Unblocks | Status |
|---|---|---|---|---|---|
| 17 | Google Play developer org account (D-U-N-S, privacy policy) | 2–4 wk incl. review | W2 | Any native customer app | not started |
| 18 | Apple developer org account (D-U-N-S, privacy policy) | 2–4 wk incl. review | W2 | Same, iOS | not started |

## 7. Security / compliance infrastructure

| # | What to obtain | Lead time | Start by | Unblocks | Status |
|---|---|---|---|---|---|
| 19 | **KMS** (key management service) for production encryption keys | 1–2 wk | before any real PAN/bank data | Real KYC PAN/bank numbers — dev currently runs on a dev-only KEK, no real values allowed | **code built, not live (2026-12-16):** the KMS client, envelope v2, decrypt library, audit and cap (S4a, DBSCHEMA C-180) exist and are tested against a fake KMS; **waiting for the owner** to do the AWS and Supabase steps in `docs/runbooks/kms-setup.md` and approve the threat note |
| 20 | **NCH Convergence Programme** application (National Consumer Helpline) | unknown — ask Dept. of Consumer Affairs | W4 | Regulatory requirement before launch | not started |
| 21 | **CERT-In**: named contact, 180-day log retention plan, 6-hour breach runbook | before launch | W4 | Security/compliance launch gate | not started |
| 22 | **Pen test booking** (CERT-In empanelled firm) | book 4–6 wk ahead | book by W14 | Must pass before launch; needs a fix window before the deadline | not started |

## 8. People (named roles, not vendors, but have lead times)

| # | Role | Start by | Unblocks | Status |
|---|---|---|---|---|
| 23 | Grievance officer (real name + contact) | W12–W22 | Legally required public contact point — placeholder shown on storefront footer today | not started |
| 24 | Privacy lead | W12–W22 | DPDP compliance contact | not started |
| 25 | Finance compliance owner | W12–W22 | Settlement/payout sign-off | not started |
| 26 | Incident on-call owner | W12–W22 | Security incident response | not started |
| 27 | Lawyer / CA engagement | as early as possible | GST rounding, seller eligibility segments, DPDP dates, rider classification — see `CLIENT-QUESTIONS.md` Part 3 | not started |
| 28 | Field-team: 2–4 seller-success agents in launch city | — | Pre-launch seller cohort (target ≥50 sellers × ≥5 listings) | not started |

---

## What's already running (no action needed)

- **Supabase** (hosted dev project, Seoul region) — database, Edge Functions, Storage. Already set up and in active use.
- **SMS sandbox** — `auth-send-sms` Edge Function deployed, sandbox provider only, not real SMS.
- **Mock payment provider** — dev-only, used for prepaid checkout/refund testing (migrations 0041, 0044, 0045). Not a real gateway.

## Priority order (critical path)

1. Incorporation + PAN/TAN/bank (#1) — blocks everything
2. GST registration (#2) + Payment aggregator questions sent (#6) — both W0–W1, both slow
3. Brand/entity name decided (client decision, not a vendor — see `CLIENT-QUESTIONS.md` Part 4 item 5) — blocks trademark filing (#4), DLT (#7), WhatsApp (#9), app stores (#17/#18)
4. DLT (#7) + SMS provider (#8) — needed before leaving SMS sandbox
5. Porter/Shadowfax/Shiprocket/NimbusPost (#11–14) — needed before HYPERLOCAL/COURIER can be built at all
6. Pen test booking (#22) — book early, it has its own 4–6 week lead time and sits right before launch
