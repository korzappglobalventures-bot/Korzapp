# Login and OTP: manual check list (hosted dev only)

Purpose: sign in once in each of the three apps in a real browser and try the ways it can go wrong.
Source: `packages/shared/src/constants/auth.ts`, `packages/shared/src/validation/safe-next.ts`, `apps/storefront/src/features/auth`, `apps/seller/src/features/auth`, `apps/admin/src/features/auth` (including `mfa`), Edge Function `supabase/functions/auth-send-sms`, strings in `packages/i18n/locales/{en,hi}/auth.json`, `mfa.json`, `account.json`, `supabase/seed/README.md`. Written from the code; **not run in a browser by the author.**

What it does:
- Phone OTP sign-in in all three apps: a 10-digit Indian mobile number (starts with 6, 7, 8 or 9), a 6-digit code, a 60-second wait before asking for a new code. New numbers get an account created.
- **The SMS provider is a sandbox.** No real SMS is sent until DLT registration and the MSG91 keys exist (blocked on the client). Only the test numbers listed in the project's Supabase Auth settings (Authentication, Providers, Phone, Test Phone Numbers) work, all with code `123456`. A real phone number will not receive a message.
- Storefront: after sign in the person goes to the page they came from (`?next=`) or home. A guest cart is merged and the merge notice shows.
- Seller app: needs a seller link; a number with no seller can only reach "Create your store".
- Admin app: needs a platform role, then TWO steps: phone OTP, then an authenticator (TOTP) code. First sign in enrols the authenticator (QR code). The account needs an email on the auth user for the QR code to work.

## Test numbers (OTP `123456`)

| Number | Use |
|---|---|
| 9999900001 | seller owner (Rangoli); also usable in the admin app once linked |
| 9999900002 | seller owner (Annapurna); also the demo customer |
| 9999900003 | admin, platform role `ops_admin`, enrols its own authenticator on first sign in |
| 9999900004 | a number with no seller yet (self-serve onboarding) |

A login is linked to its role only if its auth user already exists: sign in once, then re-run `dev_demo.sql` if a role is missing.

## Before you start

1. Run `pnpm run dev`: storefront `http://localhost:3100/login`, seller `http://localhost:5174`, admin `http://localhost:5175`.
2. An authenticator app on your phone (Google Authenticator, Authy or Microsoft Authenticator) for part D. For part D you can also use `node scripts/totp.mjs <secret>` with the manual key shown on the enrol screen.
3. Use a private window per app so sessions do not mix.

Write for each line: OK, DIFFERENT (copy the exact text), or FAIL (message and time).

## A. Storefront: the phone step

| # | Do | Expect | Result |
|---|---|---|---|
| A1 | Open `/login`. | Title "Sign in with your mobile number", a number box, "Send code". | |
| A2 | Submit empty. | A clear message about the 10-digit number; nothing is sent. | |
| A3 | Enter `12345`, `0123456789`, `5123456789`, `99999 0000A`. | Each refused: "Enter a 10-digit Indian mobile number that starts with 6, 7, 8 or 9." | |
| A4 | Enter `+91 99999 00002` or `99999-00002` (with spaces, dash or +91). | Accepted as the same number, or a clear message; note which. | |
| A5 | Enter `9999900002` and press "Send code". | The button says "Sending code…", then the code step. | |

## B. Storefront: the code step

| # | Do | Expect | Result |
|---|---|---|---|
| B1 | Look at the screen. | "Enter the code", "We sent a 6-digit code to <number>", a 6-digit box, "Change number". | |
| B2 | Press "Verify and continue" with 3 digits. | "Enter all 6 digits of the code." | |
| B3 | Enter a wrong code `000000`. | "That code is wrong or has expired..." and you can try again. | |
| B4 | Look at the resend button. | "Send a new code in {seconds}s" counting down from 60; disabled until 0. | |
| B5 | After the countdown press "Send a new code". | "A new code is on its way." and the countdown restarts. | |
| B6 | Press "Change number". | Back to the phone step. | |
| B7 | Enter `123456`. | "Signed in. Taking you to your account…", then home (or the page you came from). | |
| B8 | Paste the code from the clipboard / use the phone keyboard suggestion. | The 6 digits fill the box in one go. | |
| B9 | Reload the page. | Still signed in. | |
| B10 | Sign out (account menu or `/account`). | Signed out; the header offers sign in again. | |

## C. Storefront: where you land, and the cart

| # | Do | Expect | Result |
|---|---|---|---|
| C1 | Signed out, add an item to the cart, open `/cart`, press "Sign in to checkout". | Goes to login and, after sign in, back to checkout. | |
| C2 | After that sign in. | The guest cart is merged into your cart and a short notice says so. | |
| C3 | Open `/login?next=/account/orders`, sign in. | Lands on the orders page. | |
| C4 | Open `/login?next=https://evil.example` and `/login?next=//evil.example`, sign in. | Lands on the normal home page, never on the other site. | |
| C5 | While signed in, open `/login`. | Sent on to your account or home (no login form). | |
| C6 | Switch to Hindi and walk A and B again. | All login words are in Hindi (a draft wording). | |

## D. Admin app: OTP plus authenticator

| # | Do | Expect | Result |
|---|---|---|---|
| D1 | Open `http://localhost:5175`, sign in with `9999900003` and `123456`. | After the OTP you are sent to the two-factor step, not to the dashboard. | |
| D2 | First time: the setup screen. | "Set up two-factor authentication", a QR code and a manual key. | |
| D3 | Scan with your authenticator and enter a wrong code. | "That code is not correct..."; you stay on the screen. | |
| D4 | Enter the right current code. | The admin dashboard opens; the header shows "2FA Verified" and the number masked to its last digits. | |
| D5 | Sign out, sign in again. | After the OTP you get "Enter your authentication code" (no QR this time). | |
| D6 | Enter the same code twice quickly / an old code. | Refused with the "expired" or "not correct" message; a current code works. | |
| D7 | Try many wrong codes. | After a few: "Too many attempts. Wait a few minutes and try again." | |
| D8 | Open an admin URL directly while signed out (`/orders`). | Sent to login, and back to `/orders` after the two steps. | |
| D9 | Sign in with a number that has NO platform role (for example `9999900004`). | After the OTP: "No access to this app" with a sign-out button; no admin screen. | |
| D10 | An admin account without an email. | The setup screen says it has no email address and asks a Korza owner to add one (no QR code). | |

## E. Seller app

| # | Do | Expect | Result |
|---|---|---|---|
| E1 | Open `http://localhost:5174`, sign in with `9999900001` and `123456`. | The seller dashboard (or Create your store if there is no seller). | |
| E2 | Sign in with `9999900004` (no seller). | Only "Create your store" is reachable; other screens say there is no seller account. | |
| E3 | Sign out and in with a wrong code, then a right one. | Same messages and resend wait as the storefront. | |
| E4 | Open a seller URL directly while signed out. | Sent to login, and back after sign in. | |

## F. Limits and failures

| # | Do | Expect | Result |
|---|---|---|---|
| F1 | Ask for codes repeatedly before the 60 s wait ends (reload and resubmit). | "Too many attempts. Please wait a few minutes and try again." or the countdown; no crash. | |
| F2 | DevTools, go Offline, press "Send code". | "We couldn't reach the server. Check your internet connection and try again." | |
| F3 | (If you can) block the SMS function or use a number not on the test list. | "We couldn't send a code just now. Please try again in a minute." Remember real numbers cannot receive SMS yet. | |
| F4 | Wait a long time on the code step, then submit `123456`. | If the code expired: "wrong or has expired" and a way to ask for a new one. | |
| F5 | Open two tabs, sign in in one, then use the other. | The other tab picks up the session or asks to sign in; no broken state. | |

## G. Accessibility and phone

| # | Do | Expect | Result |
|---|---|---|---|
| G1 | Keyboard only through the phone and code steps. | Everything reachable; the focus ring visible; Enter submits. | |
| G2 | Phone size (360 px). | No sideways overflow; the number box opens the numeric keypad; the code box asks for the one-time code. | |
| G3 | Screen reader or read the messages. | Errors are announced and tied to the field. | |

## What to report back

- Any number format that was accepted although it should not be, or refused although fine.
- The exact wording of any message that is not in the list above.
- Whether the resend countdown and the success message felt right on a phone.
- Anything that landed you on a wrong page after sign in (especially `next=` cases).

## Known limits (not bugs)

No real SMS (sandbox until DLT and the MSG91 keys); only test numbers work; no email or password sign in; no "remember this device"; admin and seller sign-in share the same OTP step but only admin asks for the second step; session length and the 60 s resend wait come from Supabase Auth settings.
