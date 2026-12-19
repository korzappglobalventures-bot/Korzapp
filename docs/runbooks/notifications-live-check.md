# Notifications: manual check list (hosted dev only)

Purpose: check every kind of notification in Korza. There are four separate things, and only the first is visible to people today:
1. **In-app notifications for sellers** (the bell and `/notifications` in the seller app): real, shown on screen.
2. **Message preferences** (storefront `/account/notifications` for customers, seller app `/settings/messages`): choices are saved.
3. **The send pipeline** (order, delivery and legal messages by WhatsApp, SMS or email): built on a SANDBOX provider. **Nothing is sent by default.** Real SMS and WhatsApp wait for DLT registration and the MSG91 and WhatsApp accounts (blocked on the client).
4. **The admin Notifications desk** (`/notifications`): read only, counts and masked recipients, never a message text or a full phone.
Source: migrations `0070` (seller in-app), `0150` to `0153` (outbox, planner, jobs, dispatcher, templates, preferences, consent gate, export and erasure hooks), `apps/seller/src/features/notifications`, `apps/storefront/src/features/*` (message settings), `apps/admin/src/features/notifications`, `apps/worker` (the consumer), strings `packages/i18n/locales/{en,hi}/{notifications,notifyPrefs,adminNotifications}.json`. Written from the code; **not run in a browser by the author.**

How the pipeline decides (for parts D and E): an event (order placed, confirmed, cancelled, packed, out for delivery, delivered...) is planned into one job per recipient and channel (one only, per event); the person's preferences and consent are checked (order, delivery and legal messages always go; offers need a yes); the channel chain is tried in the person's order with fallback; retries with back-off, then "dead". Sending needs ALL of: the kill switch `notify.disabled` off, the approved config row `notify.send_enabled`, and an approved `notify.provider.<channel>` row. None of these rows is seeded, so everything is "suppressed" today. The delivery code is NEVER put in a message.

## Before you start

1. `pnpm run dev`: storefront `http://localhost:3100`, seller `http://localhost:5174`, admin `http://localhost:5175`. The **worker** runs the pipeline (`apps/worker`, needs `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`; it has not yet been run live, so part D may show jobs that stay queued).
2. People: customer `9999900002`, seller `9999900001`, admin `9999900003` (2FA; needs `notifications.view`, held by `super_admin` and `ops_admin` as a draft).
3. Make some events first: place a COD order, accept, pack, dispatch and deliver it; cancel another; submit a product for review and approve one; raise a review on a product.
4. For part E you also need SQL Editor access to hosted dev (read-only queries).

Write for each line: OK, DIFFERENT (copy the exact text), or FAIL (message and time).

## A. Seller in-app notifications (bell)

| # | Do | Expect | Result |
|---|---|---|---|
| A1 | Seller signed in, a customer places an order for the shop. | The bell shows a number; "New order {number}" is in the list. | |
| A2 | Open the bell or `/notifications`. | A list newest first with title, short body, time; "Mark all as read" and per item read; "Show older" for more. | |
| A3 | Open an item. | Goes to the thing it is about (the order, the product, the return). | |
| A4 | Mark all as read. | The count clears and stays cleared after reload. | |
| A5 | Make each of these happen and look for its notification: order updated, new return request, return updated, new review, product in review, product approved, product needs changes, shop approved, application not approved, more information needed, account alert, Verified Maker verified, rejected or withdrawn, commission rate changing, coupon decided. | Each appears once with the right title; a rejection shows the reviewer's reason or "Open the product to see what to fix." | |
| A6 | The same event twice (press a button twice). | One notification, not two (a review gives one `review_new` per review). | |
| A7 | Empty state for a new seller. | "Nothing here yet. New orders, product reviews and account news will show up here." | |
| A8 | Another seller's or customer's notification. | Never visible (try the same screen on another account). | |
| A9 | A delivery-agent-only account. | Gets nothing: the screen is refused for agents. | |
| A10 | Hindi (where offered) and 360 px. | Titles in Hindi (a draft wording); the list fits; unread items are easy to see; keyboard works. | |

## B. Customer message settings (`/account/notifications`)

| # | Do | Expect | Result |
|---|---|---|---|
| B1 | Open it signed in. | "Where should we message you?" with WhatsApp, Text message (SMS) and Email, each with a tick, the order of choice and "Move up / Move down". | |
| B2 | Untick every channel and Save. | "Tick at least one way for us to reach you." | |
| B3 | An account with no email. | Email is disabled with "There is no email on this account. You can add one on your profile." | |
| B4 | Tick and order the channels, Save. | "Saved."; reload keeps the choice and order. | |
| B5 | Read the notes. | Order, delivery and legal messages are always sent; offers are separate and off until the person says yes under Privacy; "Your choice is saved now and is used when these messages are switched on." | |
| B6 | Privacy centre, consent for offers (WhatsApp offers and so on). | A switch per purpose that saves and is remembered; the effect is on promotions only. | |
| B7 | Offline, Save. | "We could not save this. Check your connection and try again." | |

## C. Seller message settings (`/settings/messages`)

| # | Do | Expect | Result |
|---|---|---|---|
| C1 | Open More, Messages. | The same kind of choices for the seller's own number. | |
| C2 | Change and Save. | Saved and remembered. | |

## D. Admin Notifications desk (read only)

| # | Do | Expect | Result |
|---|---|---|---|
| D1 | Open `/notifications` as admin (needs `notifications.view`). | Title, a period switch (24 hours, 7 days, 30 days), the block "Is anything being sent?". | |
| D2 | Read that block today. | "Sending is OFF. Messages are recorded as suppressed and nothing leaves the platform." with the kill switch, "Sending switched on (approved config row)", "Promotions stopped" and each channel's provider ("none"). | |
| D3 | Waiting to be sent. | Queued, Being sent, Overdue (more than 5 minutes), Oldest wait. With the worker stopped, jobs stay queued and "Overdue" rises; start the worker and they clear. | |
| D4 | Jobs in this period. | Counts of Sent, Dead (gave up), Suppressed, Queued, Sending. With nothing switched on, Suppressed holds everything. | |
| D5 | Why messages were not sent. | Reasons in words: sending is off for that channel, no usable phone or email, the person was erased, too many messages to one person in an hour, no consent for promotions, promotions are stopped, the person chose other channels, no channel left. | |
| D6 | By message. | A table per message key with counts; about 15 keys (order placed, confirmed, cancelled, packed, dispatched, dispatched with a code note, delivered, new order for the seller and so on). | |
| D7 | Look for any phone, email or message text anywhere on the screen or in its network responses. | None: only counts and masked recipients. | |
| D8 | A person without `notifications.view`. | The sidebar hides it; the URL is refused. | |
| D9 | Block the network. | Each block shows an error, not a blank page. | |

## E. The pipeline, with read-only SQL (SQL Editor, hosted DEV)

| # | Do | Expect | Result |
|---|---|---|---|
| E1 | After placing and delivering a COD order: `select event_type, count(*) from notify.job group by 1 order by 1;` (table name per `0150`; if it differs use the schema browser). | Jobs exist for the events you caused (placed, confirmed, packed, out for delivery, delivered, a new order for the seller). | |
| E2 | `select status, count(*) from notify.job group by 1;` | `suppressed` for everything while sending is off; `queued` if the worker is stopped. | |
| E3 | The same event processed twice (replay or press twice). | One job per event, recipient and channel (idempotent). | |
| E4 | The notification log. | Rows hold a masked recipient and the template key, never a message text. | |
| E5 | The code of a delivery. | Search the job variables and log for the 6-digit delivery code of an order that is out for delivery. It must NOT be there (the message points to the order page instead). | |
| E6 | A cancelled order. | A cancelled-order job exists for the customer. | |
| E7 | Prepaid: a paid online order. | The "order placed" message goes only for a paid order, once. | |
| E8 | An erased customer's order events. | Suppressed with "The person was erased". | |
| E9 | One customer, many events within an hour. | After the limit: suppressed "Too many messages to one person in an hour". | |

## F. Switching sending on (sandbox only; needs an owner or a developer)

(Only on hosted dev; never on production. This sends to the SANDBOX provider, which delivers nothing to real phones.)

| # | Do | Expect | Result |
|---|---|---|---|
| F1 | Create and approve (two different people) the config rows `notify.send_enabled` = true and `notify.provider.sms` = the sandbox provider; keep the kill switch off. | The admin block reads "Sending is on." with the provider named for that channel. | |
| F2 | Cause one event. | The job goes to Sent through the sandbox; the log gets a row with a masked recipient; no real SMS is received. | |
| F3 | Turn the kill switch on (admin Flags, `notify.disabled`). | New jobs are suppressed again at once; turn it back off after. | |
| F4 | Make the provider fail (ask a developer to point it at a failing sandbox). | Retries with back-off, then another channel from the person's chain, then "Dead"; the Dead count rises and a staff alert is possible. | |
| F5 | A channel the person did not choose. | "The person chose other channels"; not sent there. | |
| F6 | An offer or promotion message (if any template exists). | Sent only to people who said yes under Privacy; otherwise "No consent for promotions". | |

## G. Privacy and export

| # | Do | Expect | Result |
|---|---|---|---|
| G1 | `/account/privacy`, export. | The export includes the person's message preferences and a note of messages sent (never other people's data). | |
| G2 | Erase an account (throwaway number). | Its pending jobs are suppressed and the log rows lose the recipient. | |

## What to report back

- Any message that would have been sent when it should not (offers without consent, to an erased person).
- Any job that sent the delivery code.
- A notification a seller did not get for an event that happened, or got twice.
- What the admin block said while the worker was stopped.
- The exact text of any message not in this list.

## Known limits (not bugs)

No real SMS, WhatsApp or email provider and no DLT template ids yet, so nothing real is sent; the starter wording of the 60 draft templates (15 keys, English and Hindi, SMS and WhatsApp) is not approved; no delivery receipts, no email channel provider, no quiet-hours value, no returns messages; the worker consumer has not been run live; the in-app bell is the only visible notification; there are no push notifications to phones; the complainant's copy of a grievance is not sent.

## Related lists

`seller-live-check.md` (part K), `admin-live-check.md` (part H), `customer-live-check.md` (part G), `orders-live-check.md`.
