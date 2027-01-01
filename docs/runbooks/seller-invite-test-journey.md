# Seller invite: browser test guide

For a tester with a browser. It covers the two ways an admin brings in a seller (migration 0304, screen `/sellers/new`, demo seed `supabase/seed/dev_demo_seller_invite.sql`). Everything runs against hosted dev. Nothing here sends a real SMS or WhatsApp message.

**Not tried in a browser by the author** (an admin session needs a 2FA code): this guide is the first run. Write down anything that differs.

## Before you start

| Need | Value |
|---|---|
| Admin app | http://localhost:5175 (or the Vercel admin URL) |
| Seller app | http://localhost:5174 (or the Vercel seller URL) |
| Admin login | test number **9999900003** (role `ops_admin`), code 123456, then the authenticator (2FA) code. First sign-in enrols the authenticator. |
| Second reviewer | a `super_admin` with an authenticator (only for step D3) |
| Invited seller (from the seed) | test number **9999900090**, code **123456** |

Settings:
1. Migrations 0303 and 0304 are applied on hosted dev (they are, since 2026-12-31).
2. Admin app `.env.local` has `VITE_SELLER_URL=http://localhost:5174` (the seller app's address). Restart the admin app after setting it. Without it, steps A1 to A3 show a notice instead of the link.
3. Seller app has `VITE_DEV_OTP=1` (only for the seed seller in part C).
4. Seed run once: `supabase/seed/dev_demo_seller_invite.sql` (run by hand against hosted dev; refuses without the dev marker). It makes "Invited Demo Store" for 9999900090.

## Part A. Invite a seller who does not exist yet (general link)

1. Sign in to the admin app as 9999900003 and open **Sellers and catalog > Add a seller** (`/sellers/new`).
2. **A1.** Above the form there is a card **Invitation link** with a message in Hindi, then English, that contains `<seller app>/onboarding`. Expected: the address has no double slash, and the message has no phone number and no password.
3. **A2.** Click **Copy message** and paste into any text box. Expected: the pasted text equals the box; the page says "Message copied."
4. **A3.** Click **Send on WhatsApp**. Expected: a new tab opens at `wa.me` with the message filled in and **no number**; you choose the person. Close it, nothing is sent by Korza.
5. **A4.** Open the copied link in a private window. Expected: the seller app sends you to its login page; after you sign in with a brand-new test number you land on **Create your store**. Create a store (name, tax registration, state Rajasthan). Expected: an application is made and you move to `/onboarding/status`.
6. **A5.** Without `VITE_SELLER_URL` (remove it, restart): the card is replaced by a notice that names `VITE_SELLER_URL`. Put it back.

## Part B. Create the seller for them, then send the message

1. On `/sellers/new` fill **Seller's mobile number** (a number no account uses, for example 9999900091), **Store name**, **Tax registration**, **State** (only Rajasthan works today: another state is refused), and click **Create account and application**.
2. **B1.** Expected: the card "Application created for {name}" with "Account created for +91 ******0091" (the phone is masked), three steps, and an **Invitation message** box with the shop name in it.
3. **B2.** The message contains the seller app address, the shop name, no phone number. Copy and WhatsApp work as in A2 and A3, and this time the WhatsApp link goes to that number.
4. **B3.** Click **Add another seller**: the form is empty and a new account can be made.
5. **B4 (errors).** Try the same number again: "This number already has a Korzapp account...". Try a wrong number (`12345`): the field says to enter a 10-digit number starting with 6 to 9. Leave every field empty: each one is flagged and the first wrong field has focus.

**Limit:** an account made in B is a real account. The sandbox SMS does not deliver a code, so the seller cannot sign in with it on dev. Use part C to test the seller's side.

## Part C. The invited seller's side (the seed)

1. Open the seller app in a private window and sign in with **9999900090**, code **123456**.
2. **C1.** Expected: opening `/onboarding` sends you on to **Your application** for "Invited Demo Store" (badge Draft, "Step 1 of 5", the Business details form). You are not shown "Create your store" and not "No seller account yet". (An automated version of part C is `tests/e2e/seller-invite-live.spec.ts`.)
3. **C2.** Go through the steps: business details, bank account, pickup address, documents, consent and submit. Use fake values only: **no real PAN, bank number or UPI id** (real values stay forbidden until the key service exists).
4. **C3.** After submit the status is **kyc_pending** and the forms are gone.

## Part D. The admin side

1. **D1.** Admin app, **Seller applications** (`/kyc`): "Invited Demo Store" is listed after C3.
2. **D2.** Open it as 9999900003 and try **Approve**. Expected: refused, because the person who invited a seller cannot approve it. (Asking for information and rejecting are also refused; they are the same rule.)
3. **D3.** Sign in as a different reviewer with `sellers.kyc.review` (a `super_admin`) and review it: ask for information, or approve. Expected: the status changes; the seller sees it at `/onboarding/status`.
4. **D4 (who can add).** Sign in as a staff member without the key (for example a catalog moderator): **Add a seller** is not in the menu, and opening `/sellers/new` says "You do not have access to this desk".

## Clean up

- Script: `supabase/seed/dev_demo_seller_invite_cleanup.sql` (run by hand against hosted dev; refuses without the dev marker) deletes every store of the test numbers 9999900090 to 9999900099, including stores you made in parts A and B with those numbers. A store that has history is listed and kept. It keeps the login accounts, so the seed can run again straight away. It does not remove uploaded KYC files from the private bucket.
- By hand: admin **Sellers > Invited Demo Store > Delete seller** works only while the store has no product, order or money, and not for the person who made it (the demo admin 9999900003 made the seed store: use another admin). Then run the seed again to start over.
- Stores made in A4 and B need the same Delete seller button. The test accounts stay (an account cannot be deleted from the admin).
- Never approve a demo store with real documents.

## What is not built (do not report these as bugs)

- Korza does not send the invitation by SMS or WhatsApp itself (waits on DLT and the provider): the admin copies or shares it.
- The link is the same for everybody and does not say who invited the seller.
- No list of pending invites, no Excel import of many sellers.
- The audit row of an invited store names the role `field_agent`, whoever created it.
- Hindi text is a draft for a native read (`docs/hindi-review/hindi-strings-admin-seller-invite.csv`).

## Report

For each step write pass or fail, and for a fail the page, what you did, what you saw and a screenshot. Do not paste OTP codes or authenticator codes.
