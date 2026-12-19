# Sign up (creating an account): manual check list (hosted dev only)

Purpose: check the three ways a new person gets in, in a real browser.
There is no separate "sign up" form and there are no passwords in Korza. The three ways are:
1. **Customer:** a new mobile number signs in with the 6-digit code and the account is created at that moment.
2. **Seller:** a signed-in person presses "Become a Seller" and fills "Create your store" (then KYC, see `docs/SELLER-ONBOARDING.md`).
3. **Staff (admin):** an existing admin asks for a role for an exact phone number, a different admin approves, and the invited person activates it after sign in and the authenticator step (see `docs/runbooks/staff-access-live-check.md`; this list covers only the first sign-in view).

Source: `apps/storefront/src/features/auth`, `apps/seller/src/routes` (`/onboarding`, `_session`), `apps/admin/src/features/auth`, migrations `0004`, `0046`, `0053`, `0112`, strings in `packages/i18n/locales/{en,hi}/auth.json`, `onboarding.json`, `privacy.json`. Written from the code; **not run in a browser by the author.**
Real SMS does not exist yet (sandbox until DLT and the MSG91 keys): only the test numbers in the project's Supabase Auth settings receive `123456`. A brand-new real number cannot sign up today. To test "a new number" you need a test number that has never signed in. Ask the owner to add one under Authentication, Providers, Phone, Test Phone Numbers (for example 9999900005 and 9999900006 with code 123456), or use 9999900004 if it has not signed in yet.

## Before you start

1. `pnpm run dev`: storefront `http://localhost:3100`, seller `http://localhost:5174`, admin `http://localhost:5175`.
2. A fresh (never used) test number for each of parts A and B. Note which numbers you used: an account cannot be un-created by the app (erasing is a separate flow, see D).
3. Private window per app.

Write for each line: OK, DIFFERENT (copy the exact text), or FAIL (message and time).

## A. Customer account on first sign in

| # | Do | Expect | Result |
|---|---|---|---|
| A1 | Storefront `/login`: read the hint under the number box. | "We'll send a 6-digit code by SMS. New here? We'll create your account." | |
| A2 | Sign in with the new number and `123456`. | Signed in at once; no extra form; you land on home (or the page you came from). | |
| A3 | Open `/account`. | Your mobile number is shown ("This is how you sign in. It cannot be changed here."); name and email are empty. | |
| A4 | Enter a name (try 81 characters, then 40) and Save details. | 81 is refused ("Up to 80 characters"); 40 saves with "Your details are saved." | |
| A5 | Enter an email and save. | Saved, shown as "Not verified"; the hint says nothing is sent to it and you cannot sign in with it. | |
| A6 | Enter an invalid email (`abc`). | Refused with a clear message. | |
| A7 | Reload and sign out and in again. | The name and email are still there. | |
| A8 | Sign out, sign in with the same number again. | The SAME account (same name, orders, wishlist); no second account. | |
| A9 | Add an address in `/account/addresses`. | Saved; a customer profile now exists (the admin Customers directory can find this number). | |
| A10 | Place a small order as the new customer (COD or the dev online option). | Works exactly as for any customer; nothing is missing because the account is new. | |

## B. Seller: Become a Seller and Create your store

| # | Do | Expect | Result |
|---|---|---|---|
| B1 | Signed in as a customer on the storefront, press "Become a Seller" (header or footer). | Opens the seller app's start screen (`/onboarding`). | |
| B2 | Signed in there with a number that has no seller. | "Create your store" form, not a "No seller account" dead end. | |
| B3 | Submit it empty. | Messages: store name 3 to 60 characters, choose tax registration, choose state. | |
| B4 | Fill: name `Test Store 1`, tax registration (Regular GST / Composition / Not registered), a state. Continue. | "Creating…", then the application's status page. | |
| B5 | Press back / open `/onboarding` again. | Sent to "Your application" (no second create form). | |
| B6 | Try to create a second store with the same number. | "You already have a store application." | |
| B7 | Go on through the five steps (business details, bank, pickup, documents, consent and submit) with FAKE values only. | Each step saves; refresh lands on the first unfinished step; submit gives status "KYC pending". Never use real PAN, bank or documents. | |
| B8 | Try a seller-only screen (for example `/products`) before approval. | Refused or "not approved yet", not a crash. | |
| B9 | Look at the admin KYC queue as an admin. | The new application is listed (reviewing and approving is in the KYC check, not here). | |

## C. Staff: the invited person's first sign in

(Needs two admins with `admins.manage`; the full flow is in `docs/runbooks/staff-access-live-check.md`. This part is only the new person's view.)

| # | Do | Expect | Result |
|---|---|---|---|
| C1 | The invited person opens the admin app and signs in with the OTP. | They are sent to the authenticator step (setup QR the first time), not to the dashboard. | |
| C2 | Finish the authenticator. | The invitation is activated and the screens their role allows appear in the sidebar. | |
| C3 | The invitation was not approved yet, or expired. | "No access to this app" with sign out; no admin screen. | |
| C4 | A person with no invitation signs in. | Same "No access" screen. | |

## D. Edges

| # | Do | Expect | Result |
|---|---|---|---|
| D1 | Two tabs: sign in as the new number in both at the same time. | One account, no error about a duplicate. | |
| D2 | Sign in as a new number but abandon before entering the code, then come back and sign in. | Works; no half-made account is left (check the Customers directory: not listed until a first address). | |
| D3 | `/account/privacy`: delete the account for a THROWAWAY number (after reading the warning). | Cooling-off message; the account is removed after the days set; signing in again later makes a NEW empty account. | |
| D4 | Switch to Hindi and repeat A1 to A4 and B3. | Hindi words (a draft wording). | |
| D5 | Phone size (360 px), keyboard only. | Nothing overflows; fields reachable; errors tied to fields. | |

## What to report back

- Whether a new number really needs no extra step before the account works (A2, A10).
- Any place where a brand-new account behaved differently from an old one.
- The exact text of any message not in this list.
- Anything that made it unclear that "Become a Seller" moves you to a different app.

## Known limits (not bugs)

No password, no email sign in, no "sign up" page, no social login; the number cannot be changed; no terms or marketing consent step at sign in (consent choices live in `/account/privacy`); a real new number cannot sign up until real SMS exists (DLT and MSG91); sellers are created through the owner's self-serve path or, for staff, assisted onboarding (not built as a screen); staff accounts only come from the two-person invitation.
