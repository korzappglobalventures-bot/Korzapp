# Admin: Trust and safety, and Content (Pages and FAQs): manual check list (hosted dev only)

Purpose: click through the two admin desks `/trust` and `/content` once in a real browser, with real staff accounts.
Source: migrations `0206` (trust cases, DBSCHEMA C-206) and `0207` (pages and FAQs, C-207), admin `apps/admin/src/features/trust` and `features/content`, storefront `features/content` and `features/legal/published-policy.tsx`, strings `packages/i18n/locales/{en,hi}/adminTrust.json` and `adminContent.json`. Both migrations are applied on hosted dev (checked 2026-12-21) and a rolled-back database test passed (permissions, COD freeze, review suspension, dismiss, maker-checker publish, public reads). **The screens themselves have not been run in a browser by the author.**

## What the two desks do

**Trust and safety (`/trust`, key `fraud.review`: `ops_admin` and `super_admin`, 2FA):**
- Cases are opened BY STAFF only, after finding a customer by their exact mobile number (each lookup is recorded). Nothing is flagged automatically (the thresholds are a client decision) and there are no device, IP or linked-account signals.
- Types: COD abuse, return abuse, fake reviews, other. Risk: low, medium, high. Status: open, flagged, dismissed.
- Actions, each with a required note (3 to 500 characters) and an audit row: Flag (blocks nothing), Freeze cash on delivery (the customer can only pay online; orders already placed are not changed; enforced by the database), Suspend reviews (cannot write or change a review; enforced by the database), the two matching "lift" actions, and Dismiss (ends every freeze; final: open a new case for a new problem).
- The case page shows plain counts from real records (orders, COD orders, COD shipments that failed at the door, return requests, reviews), not a score.
- One person is enough (no second approver). You cannot open a case about your own account.

**Content (`/content`, key `cms.edit`: `super_admin` and `catalog_moderator`; NOT `ops_admin`, 2FA):**
- Legal and static pages: Terms of use, Privacy notice, Return and refund policy, Shipping policy, Seller agreement, Grievance page, each in English and Hindi, plain text up to 60,000 characters.
- A page needs TWO people: one saves a draft, a DIFFERENT person publishes it. The old version is kept in the history. Shoppers see published text on `/terms`, `/privacy` and `/shipping`; the other three pages have no public page yet. Until something is published shoppers see the "draft notice" page.
- FAQs: English required, Hindi optional (both Hindi fields or neither), reorder, publish and unpublish (one person may do all of it), delete, at most 100. Published FAQs show on the storefront Help page.
- Notification templates are NOT here (they are in Notifications).
- The real legal wording is the client's and counsel's. This check uses obvious TEST text; unpublish or replace it afterwards.

## Before you start

1. `pnpm run dev`: admin `http://localhost:5175`, storefront `http://localhost:3100` (to see the effect), seller `http://localhost:5174` optional.
2. Staff accounts with 2FA. `9999900003` is `ops_admin` (holds `fraud.review`, does NOT hold `cms.edit`: its sidebar must show Trust and safety and NOT Pages and FAQs). For Content you need two DIFFERENT staff accounts that hold `cms.edit` (for example a `super_admin` and a `catalog_moderator`), made through `/admin-users` by two people. Ask the owner which accounts exist.
3. Customers to work on: `9999900002` (the demo customer) and a second test customer; one with a delivered COD order and a published review is ideal. Place a COD order and write a review first if needed (see the checkout and customer lists).
4. Use a private window per staff account.

Write for each line: OK, DIFFERENT (copy the exact text), or FAIL (message and time).

## A. Getting in

| # | Do | Expect | Result |
|---|---|---|---|
| A1 | Sign in as the `ops_admin`. | The sidebar group "Trust & compliance" lists "Trust and safety"; "Pages and FAQs" (Content & communication) is absent. | |
| A2 | Type `/content` in the address bar as the same person. | Refused or "not allowed", no data. | |
| A3 | Sign in as the `cms.edit` person. | "Pages and FAQs" shows; "Trust and safety" is absent unless they are `super_admin`. | |
| A4 | Type `/trust` as a person without `fraud.review` (for example a `catalog_moderator`). | Refused, no data. | |
| A5 | A person who signed in but skipped the authenticator step. | Sent to the 2FA step; no desk opens. | |

## B. Trust and safety: opening a case

| # | Do | Expect | Result |
|---|---|---|---|
| B1 | Open `/trust`. | Title, the intro "Nothing is flagged automatically", an "Open a case" box, status tabs (All, Open, Flagged, Dismissed), a type filter, and "No cases" with a hint on a fresh database. | |
| B2 | Find a customer by a wrong number (`9999999999`). | "No customer has this number." (still recorded as a lookup). | |
| B3 | A malformed number (`123`). | A clear "check the values" style message. | |
| B4 | Find `9999900002`. | The customer's name and the phone masked to the last two digits; how many cases are already open for them. | |
| B5 | Choose a type and a risk, leave the note empty, press "Open case". | "Write a note of at least 3 characters." | |
| B6 | Write a note (3 to 500 characters) and open. | The case appears in the list (case number like `TC-2026-0001`, status Open, the type and the risk). | |
| B7 | Open a second case of the SAME type for the same customer. | "This customer already has an open case of this type." (a different type is allowed). | |
| B8 | Try to open a case about your own account (find your own staff number only if it is also a customer). | "You cannot open a case about your own account." | |
| B9 | Tabs and type filter. | Each tab and the filter narrow the list; "Show more" loads the next page without repeats. | |

## C. Trust and safety: the case page and the actions

| # | Do | Expect | Result |
|---|---|---|---|
| C1 | Open the case. | Customer name and masked phone, "What is switched on" (both Off), "What the records show" with five plain counts and the note that they are not a score, the actions, and a History with "Case opened". | |
| C2 | Check the counts against the customer's real data. | Orders placed, COD orders, failed COD shipments, returns and reviews match what the customer, seller and admin screens show. | |
| C3 | Press Flag, write a note, confirm. | Status Flagged; the page says nothing is blocked; history gains "Flagged". | |
| C4 | Press a confirm dialog and then Cancel. | Nothing changes. | |
| C5 | Press Freeze cash on delivery without a note. | The note is required; nothing happens. | |
| C6 | Freeze cash on delivery with a note. | "Cash on delivery frozen: On"; the case shows "COD frozen"; history gains the entry. | |
| C7 | As the customer, try to buy with cash on delivery. | COD is refused at checkout ("Cash on delivery is not available for your account right now. Please choose online payment, or contact support."); online payment still works; an order placed BEFORE the freeze is unchanged. | |
| C8 | Press Freeze again. | "This is already the case, or the case is dismissed." | |
| C9 | Suspend reviews. | "Reviews suspended: On". | |
| C10 | As the customer, try to write a new review, and to edit an old one. | Both are refused ("Your reviews are paused..." style message); a published review stays visible; staff can still moderate it. | |
| C11 | Unfreeze cash on delivery; allow reviews again. | Each switch goes Off; the customer can use COD and write reviews again. | |
| C12 | Dismiss the case (note). | Status Dismissed; every switch ends at once; the page says it is closed; the action buttons are gone. | |
| C13 | Try to act on the dismissed case (a second tab with an old page). | "This is already the case, or the case is dismissed." | |
| C14 | Open a NEW case for the same customer. | Allowed (dismissed cases do not block). | |
| C15 | Two staff on the same case at once (two browsers): both press an action. | The second gets "The case changed. We reloaded it; check and try again." | |
| C16 | The history. | Every action is listed with the note and who did it, newest last; dismissing a case with both switches on lists the lifts too. | |

## D. Trust and safety: privacy and audit

| # | Do | Expect | Result |
|---|---|---|---|
| D1 | Admin Audit log. | Entries for each lookup, the case opening, each action and each time a case page was opened (who, when; no full phone). | |
| D2 | Look for the full mobile number anywhere on the screens or in their network responses. | None: only the last two digits. | |
| D3 | Erase a throwaway test customer account (storefront privacy centre) who has a case. | Their free-text notes in the case history are blanked ("removed"); ids, statuses and times stay. (Needs a throwaway account.) | |
| D4 | The customer's data export. | Known gap: trust cases are NOT in the export yet. Note it. | |

## E. Content: legal pages

| # | Do | Expect | Result |
|---|---|---|---|
| E1 | Open `/content` as person P1 (holds `cms.edit`). | Title, intro "A page needs two people", section tabs "Legal and static pages" and "FAQs", the note that notification templates are in Notifications, and six pages each with English and Hindi rows ("Not published" on a fresh database). | |
| E2 | Open Terms of use, English. | The editor: Title, Text (up to 60,000 characters), "Plain text only. Leave a blank line between paragraphs.", "Nothing is published for this language yet." | |
| E3 | Save a draft with an empty title or text. | "This is required." | |
| E4 | Save a draft: title "Terms of use", text "TEST TEXT only, do not publish for real." | "Draft saved."; the row shows "draft 1 by P1". | |
| E5 | As P1 press Publish. | Refused: "You cannot publish a draft you edited last." (the button is disabled or the message appears). | |
| E6 | As a different person P2 open the same page. | "Draft 1, last edited by P1. You can publish it after reading it." | |
| E7 | P2 presses Publish and confirms. | The dialog says it replaces the published version and the old one stays in the history; then "Published. Shoppers see it within about a minute."; the row shows "Published version 1". | |
| E8 | Storefront `/terms` (and in Hindi `/hi/terms` if the locale prefix is used). | After about a minute the test text shows as plain paragraphs under the page title; the Hindi page shows the placeholder or English text until a Hindi text is published. Note which. | |
| E9 | P1 opens the page again and types a new text. | "The fields hold the published text. Saving starts a new draft."; saving makes draft 2. | |
| E10 | Edit the draft twice (P1, then P2) and look at who may publish. | Whoever edited LAST cannot publish it; the other person can. | |
| E11 | Discard a draft. | A confirm dialog; "Draft discarded."; the published text is unchanged. | |
| E12 | Publish draft 2. | The old version is marked "replaced" in the Versions list; the storefront shows the new text. | |
| E13 | Repeat E4 to E8 for Privacy notice and Shipping policy. | Same; `/privacy` and `/shipping` show the published text. | |
| E14 | Save a draft for Return and refund policy, Seller agreement and Grievance page and publish them. | They save and publish; there is NO public page for them yet (`/returns` goes to Account, Your returns). Note it. | |
| E15 | Paste text containing HTML (`<script>alert(1)</script>`, `<b>bold</b>`) and a link. | The storefront shows it as plain text, never as markup; the link is not clickable. | |
| E16 | A very long text (about 60,000 characters) and then 60,001. | The first saves; the second is refused with a clear message. | |
| E17 | Two people save a draft at the same time. | The second gets "This changed in the meantime. We reloaded it; check and try again." | |
| E18 | A person without `cms.edit` opens `/content`. | Refused. | |
| E19 | Clean up: publish neutral text or tell the owner the test text is live; the legal wording is not final. | The test text must not stay on a real site. | |

## F. Content: FAQs

| # | Do | Expect | Result |
|---|---|---|---|
| F1 | FAQs tab on a fresh database. | "No FAQs yet" with the hint. | |
| F2 | Add a FAQ with only a question in English. | "Write the question and the answer in English." | |
| F3 | Add a FAQ with English only. | Saved as a draft; marked "No Hindi text". | |
| F4 | Add a FAQ with only one Hindi field. | "Fill both Hindi fields, or leave both empty." | |
| F5 | Add a FAQ with both Hindi fields. | Saved. | |
| F6 | Publish two FAQs. | Status Published; storefront `/help` shows a FAQ list (the section is hidden when none is published). | |
| F7 | Open `/help` in Hindi. | The Hindi question where filled, English where Hindi is empty. | |
| F8 | Move one up and down. | The order on `/help` follows after the cache time. | |
| F9 | Edit a published FAQ. | Saved; `/help` shows the new text; the status stays published. | |
| F10 | Unpublish one. | It leaves `/help`; the other stays. | |
| F11 | Delete one (confirm dialog). | Gone from the list and from `/help`. | |
| F12 | One person does the whole FAQ flow alone. | Allowed (FAQs have no second-person rule, unlike pages). | |
| F13 | Try to add more than 100 FAQs (optional, use a script or accept the cap from the unit tests). | "You can have at most 100 FAQs." | |
| F14 | HTML in a FAQ answer. | Plain text on the storefront. | |

## G. Both desks: general

| # | Do | Expect | Result |
|---|---|---|---|
| G1 | Block the network on each desk. | A clear "Could not load this" with "Try again", not a blank page. | |
| G2 | 360 px window. | Tables become readable cards or scroll inside themselves; the editors fit; dialogs fit. | |
| G3 | Keyboard only. | Tabs, filters, actions and dialogs are reachable; focus is visible; dialogs close with Escape and trap focus. | |
| G4 | Screen reader text. | Status and the result of an action ("Draft saved.", "Published...") are announced; buttons say what they do. | |
| G5 | The admin app is English only. | Note any Hindi that appears by mistake. | |
| G6 | Storefront words for the customer when frozen or suspended, in English and Hindi. | Messages appear in both languages (a draft wording). | |

## What to report back

- Any action that worked without a note, or without the right permission.
- A frozen customer who could still place a COD order, or a suspended customer who could still write a review.
- A person who could publish a page they edited last.
- Any published text that showed as markup on the storefront.
- The exact text of any message not in this list.
- Which pages still show the placeholder after publishing (cache time is about a minute).

## Known limits (not bugs)

No automatic cases, scores, device or IP signals, and no linked accounts (the thresholds are a client decision). Trust cases are not in the customer's data export yet. No second approver on trust actions. The legal wording is not written and not approved: publishing real terms needs the client and counsel. Three pages (Return and refund, Seller agreement, Grievance) have no public page yet. The admin app is English only; the storefront Hindi is a draft.

## Related lists

`admin-live-check.md` (parts F1 and H4), `staff-access-live-check.md` (to make the second `cms.edit` account), `checkout-live-check.md`, `customer-live-check.md`.
