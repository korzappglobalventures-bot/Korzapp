# Korza: decisions needed from the client

_Compiled 2026-12-15 from `docs/PHASES.md` §15 and the recent build chats. Written for the client (the business owner), who needs to make business decisions without reading technical documents. Nothing here is decided. The longer source lists are [CLIENT-QUESTIONS.md](CLIENT-QUESTIONS.md) and [CLIENT-DECISIONS-RECOMMENDED.md](CLIENT-DECISIONS-RECOMMENDED.md); this file is the short list of what the build is waiting on now._


## A. Needed now: the build is waiting on these

| # | Decision | Why it matters | Our suggestion |
|---|---|---|---|
| 1 | **Delivery fee at checkout.** Is the fee refunded if an order is cancelled before dispatch? Does cash-on-delivery collect it at the door? | Money moves, so we won't build it without your answer. | Refund on cancel before dispatch; collect at the door. |
| 2 | **Delivery fee cap.** The maximum a seller may charge. | The seller screen says "to be decided". | You set the number; no default is built in. |
| 3 | **Seller with no delivery zones.** Does the seller serve every pincode, or none? Today: every pincode. A seller whose zones are all switched off serves none. | An order can be blocked for a pincode. | Keep as built. |
| 4 | **Seller lifecycle.** Which statuses exist (warned, on hold, suspended, closed), who can set them, and does a second person approve? Does a seller's shop and products disappear when set to those? | Today these screens are "not available yet". Adding a status would hide the seller's listings. | A suspension needs a reason and a second approver, and hides listings. |
| 5 | **Who can see the seller directory.** Today only the two top admin roles. | Support or finance may need it. | Add support and compliance as read-only if needed. |
| 6 | **Admin role matrix.** Who holds which admin permission. The current list is a draft we wrote so the system could be tested. | No real staff should be given roles until you confirm it. | Review the draft. Keep "Verified Maker" approval to a small group. |
| 7 | **First two real top admins.** Names and email addresses. | Two are needed so that every sensitive change has a second approver. Each needs an email for the login code. | Two people you trust, from different teams. |
| 8 | **Review rules.** How many days after delivery can a customer edit a review? Wording of the six "report this review" reasons (English and Hindi). | Today there is no time limit. | A fixed number of days after delivery (you choose). |
| 9 | **Support.** Ticket categories and response hours. | No promise of a response time can be shown or measured without them. | You set the hours. |
| 10 | **Grievance officer.** Name and contact. The legal 48-hour and one-month clocks. | It must appear on the site and in the footer. A lawyer should confirm the clocks. | Name a person; ask counsel to confirm the clocks. |
| 27 | **One person, both finance roles?** May the same person hold both `finance_maker` (prepares a payout) and `finance_checker` (approves it)? Today nothing stops it, and the system already refuses a person approving their own payout, so the question is only whether the two roles should also never sit with one person. | A small team may need one person to do both jobs on different days; a rule that forbids it could block payouts. | Allow it; the system already stops self-approval. Forbid it only if you want a stricter rule. |
| 28 | **Who sees the compliance desk, and who records the yearly dark-pattern audit.** Today only the compliance officer and the top admin see the desk (erasure and export requests as counts and dates, consent counts, the audit register) and only they can record an audit. The audit is saved once and can never be edited; a mistake is fixed by a new row. Nobody else has to approve it. | The audit is a legal duty and the record is evidence. A second signer would be a rule we did not want to invent. Support or the grievance officer may also need to look at the desk. | Keep it to those two roles for now; add a second signer only if your lawyer asks. |
| 29 | **Who can see the customer directory.** The admin Customers screen shows each customer's masked phone number, city, orders, open tickets and complaints, and their consent record. Today three roles can open it: the top admin, the operations admin and the support agent. | Customer data is personal data. Every open and every number search is logged, but who should be allowed to look is your decision. | Keep it to those three for now. Add the grievance officer if they need the order history. Show the full phone number only through a two-person rule, which is not built. |
| 30 | **Delivery fee, the rest of the rules (built 0118, C-122, on our suggestions).** Is the fee part of the seller's commission base? Is GST charged on the fee, and at what rate `[VERIFY - CA]`? What happens to the fee when part of an order is returned? Is the Hindi label "डिलीवरी शुल्क" right (draft)? Questions 1 and 2 above (refund on cancel, cash at the door, the cap) are already built the suggested way and stay open. | The fee is real money on the invoice and in the seller's balance. Until answered: no commission on the fee, no tax on the fee, returns do not touch it. | No commission on the fee; the CA decides tax; the fee is not refunded on a partial return until the returns rules exist. |
| 31 | **Admin reports: who sees them, and how GMV is defined (built 0125, C-129, on our suggestions).** (a) Today only `super_admin` and `ops_admin` can open Reports. Should finance or support see them? (b) **GMV** is not shown, because it depends on the GST and fee rules. The screen shows "item value placed" (items minus discount, before delivery fee, COD fee and tax) instead. Tell us what GMV must include. (c) Delivery time is shown as a **median** (the middle order), not an average. (d) An order counts as "placed" once it is confirmed (cash-on-delivery accepted or payment received), and stays counted if it is cancelled later. (e) On-time delivery needs a promised delivery date, which does not exist yet; returns and RTO need the returns module. | Reports show numbers the team will act on, so every number needs one agreed meaning. | Keep (a) as built; give us the GMV rule when the GST rules are final; keep (b) to (d) as built. |
| 32 | **Catalog rules: categories, attributes and GST rates (built 0128, 0129, C-132, C-133, on our suggestions).** (a) A category that still has live products cannot be switched off or moved today. Should shop owners' live products ever be hidden with their category, or always kept? (b) If you mark a category restricted or add a licence, products already live stay live, but a seller who edits one cannot send it for review again. Is that what you want, or should they be allowed to carry on until a licence check exists? (c) Is this list of licences right: BIS, cosmetics, drug licence, FSSAI, legal metrology, toys? (d) The waves 1 to 3 are only labels for now. Should a wave ever decide which categories sellers may list in? (e) Who should be able to change categories and attributes, and who proposes and who approves a GST rate? Today it is the super admin and catalog moderator for categories, and finance maker and finance checker for rates. (f) Which categories and which extra details (colour, size, fabric and so on) do you want? Nothing is preloaded. (g) GST rates can only start on a future date today, and the chartered accountant should confirm the rates and the start rule. | Our suggestion for all of these is what is built. |
| 33 | **Kill switches: who may flip them, and who approves (built 0119 and 0120, C-123, C-124, on our suggestions).** (a) Today `super_admin` and `ops_admin` hold the new key `flags.manage` and can stop checkout, stop cash on delivery for every shop, switch cash on delivery or a shop's own delivery off for one shop, and show a site notice. Who else, and should finance or support be able to? (b) One person does it, with a required reason and a history: no second approver, because a switch must work at once in an incident. Do you want a second person for turning cash on delivery or checkout back ON? (c) The customer and notice wording (English and Hindi) is a draft. (d) Should a shop be told when a switch is applied to it? Not built. | A switch can stop all sales or all cash orders. Until answered: two roles, one person, no notification to the shop. | Keep (a) and (b) as built; send us the final wording; tell us if shops must be notified. |
| 34 | **Return window and what cannot be returned.** How many days after delivery can a customer return, per kind of product? Which things can never be returned for a change of mind? | Returns stay switched off until you answer; the product page still says "to be confirmed". | 7 days for most things; none for perishable, made-to-order and customised; a faulty or wrong item can always come back. |
| 35 | **The list of return reasons and who pays the pickup.** | The form has nothing to show without reasons; money for the pickup is a real cost. | We draft the reasons in English and Hindi for you to approve. Nobody is charged at first. |
| 36 | **When does the money go back: when our person has the item, or after the seller has checked it?** And the wording of the "refund within 24 hours" promise. | Money goes out before the item is checked, or customers wait. The promise is public. | Refund when the item is picked up; the seller's check only decides who bears a loss. Counsel confirms the wording. |
| 37 | **Seller time limits.** How long does a seller have to answer a return, and to claim a damaged return? | Without limits a return can wait forever. | 48 hours to answer, 3 days to claim; staff step in after that, never an automatic yes. |
| 38 | **Bad returns and repeat returners.** Who pays when a returned item is damaged or used? What counts as too many returns by one customer? | Real money; the cost split table the PRD mentions is not in the documents. | Korza pays the customer first; the seller bears faults; customers are flagged for review, never blocked automatically. |
| 39 | **Refunds for cash-on-delivery orders, and wallet credit.** | Cash has no card to refund to. | UPI id at the time of the return; finance records the transfer. Wallet credit later, after a legal check. |
| 40 | **Who approves refunds, and above what amount.** | Two people for money, as for payouts. | The customer's own return needs no staff; a refund a staff member starts needs two people until you give amounts. |

## B. Needed before launch: privacy and law

| # | Decision | Why it matters |
|---|---|---|
| 11 | **How long we keep** customer browsing history, the delivery location pin (and the distance for a dispute, about 200 m is only a suggestion), and a seller's workshop location. | The privacy notice must state it. |
| 12 | **Account deletion for a seller owner.** Today they are refused. | A seller who asks to be erased is blocked. |
| 13 | **Cooling-off days** before an account is deleted (dev default 7). | Affects the privacy notice. |
| 14 | **Move the database to India (Mumbai).** | It is in Seoul today. It must move before any real customer data exists (DPDP). |
| 15 | **Registered business name, brand and domain.** | Blocks real emails, SMS registration and the legal pages. |
| 16 | **Real text for Terms, Privacy, Returns, Shipping.** | These pages are placeholders. |

## C. Needed before real money flows

| # | Decision | Why it matters |
|---|---|---|
| 17 | **Payment partner** (after written answers from them). | Without it, only a test payment provider exists. Real prepaid orders, refunds and customised items cannot go live. |
| 18 | **Commission rates, COD limits, security deposits, return windows, who pays return delivery.** | All built as placeholders. |
| 19 | **GST rules** (rounding, tax on delivery fee, tax on commission, TCS/TDS). | Your accountant must confirm; all stay at zero until then. |
| 20 | **Verified Maker badge validity** (12 months is proposed). | Two staff must create and approve the setting in production, or approvals fail. |

## D. Operations and look

| # | Decision | Why it matters |
|---|---|---|
| 21 | **Real SMS** (DLT registration and the SMS provider keys). | Real logins, order messages and seller alerts cannot start without it. |
| 22 | **Seller site address** (seller.korza.in) and the real website address. | The storefront link to the seller app breaks without it. |
| 23 | **Launch city and first 3–4 categories.** | Drives zones, delivery partners and listings. |
| 24 | **Seller badge colour.** The "In stock" label fails the accessibility minimum by a small margin. | A slightly darker green fixes it. Your call. |
| 25 | **Hindi text review** by a native speaker. | Every Hindi string is a draft. |
| 26 | **Delivery partners** (Porter, Shadowfax, Shiprocket accounts). | A seller who only uses a delivery partner cannot receive orders yet. |

**What we need from you:** answers to **A** within the next week, because the build is paused on them. **B** before any real user signs up, and **C** and **D** before launch.
