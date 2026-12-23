# Missing UI (storefront, seller, admin, shared)

From two read-only research passes on 2026-12-23: the specs and backlogs against the code, and every role against
the screens it sees (`ROLES.md`). Classes: **A** = pure UI, the backend exists or none is needed; **B** = needs a small
RPC or migration, no outside decision; **C** = blocked by a `[TBD]` / `[VERIFY]` decision or an outside vendor.
Only A and B can be finished in the UI work; C is listed so nothing is forgotten.

## Fix before anything else (built, but broken in a browser today)

- The CORS fix for the Edge Functions `encrypt-kyc-field`, `kyc-document-url`, `maker-evidence-url` and
  `create-seller-auth-user` is in the code but NOT redeployed. Until it is, onboarding PAN and bank save, the admin
  KYC document preview, the seller bank change and the maker evidence viewer fail with a CORS error.

## A. Buildable now (pure UI)

Storefront
1. Seller GSTIN or Udyam and city on the product page (`api.get_product` already returns them; `SellerBlock` gets `details={[]}`). Compliance item.
2. A public return and refund policy page (the content desk key `returns` exists); the product page "Read return policy" link goes to the signed-in returns list today. Same for a public grievance policy page.
3. "Buy now" in the mobile sticky buy bar (DESIGN 2.1).
4. Collection pages and "See all" from the home rails (`get_home_content` returns the items).
5. Coupon discount line on the printable invoice (the order already carries `discountPaise`).
6. Site notice on the login page.
7. Low-data mode (`Save-Data`): lower image quality, no carousels (DESIGN 1.8, marked [U]).

Seller
8. Delivery mode for delivery agents: today's drops in order, big code keypad, sync strip, the outdoor theme (`.theme-outdoor` exists, nothing uses it), 56 px actions. RPCs exist; an offline queue needs care.
9. Coupon category and product picker (the RPC takes both).
10. Bulk upload: pickup-address check before import; re-importing the same sheet duplicates products; long description not checked in the preview.
11. Statement download (CSV) and "Question this line" (opens a prefilled ticket).
12. Seller agreement read view (content key `seller_agreement` exists).
13. A `type="number"` money input in the return handover panel (DESIGN 3.6 forbids it).
14. Role states: owner-only actions labelled for staff; the delivery agent's More page links to returns, support and notifications; typed hidden URLs show the agent note, not a generic error.

Admin
15. Assisted onboarding `/sellers/new` for field agents (Edge Function and RPCs exist, no screen).
16. Payout mode switch (`api.admin_set_payout_mode`, no screen) and per-seller deposit view (`api.admin_seller_deposit`, no screen); full reconciliation runs list.
17. Light/dark theme switch (DESIGN 1.4: follows the system, user can switch).
18. Role-aware dashboard: the Operations grid, queue cards and badge queries follow the role (a grievance officer sees Finance and Admin users today); a useful home per role.
19. Landing tabs per role: ops on Finance and finance staff on Catalog governance land on a tab they cannot open.
20. One shared "no access" state, used by every desk (Finance, payments desks, linked accounts and go-live have none; the wording differs).
21. Order override panel: hide it from roles that cannot override (it is a mock; see B).
22. Accessibility leftovers: 14 dialog focus-return fixmes; missing h1 on order, customer, return, trust and catalog detail; `<p>` inside `<p>` on trust; 19 px seller-directory links; first invalid field not focused in store forms.

Shared (`packages/ui`)
23. `MoneyInput` (paise), named in DESIGN 3.6 and 8, does not exist.
24. Toast (auto-dismiss, `aria-live`, undo), DESIGN 3.4, does not exist.
25. Code keypad and sync strip for delivery mode (DESIGN 2.3, 3.8).
26. Storefront header aware of sign-in state (sign-out, Orders reachable on phones).

## B. Needs a small backend piece

Storefront: customer in-app notification inbox; credit note view; rider and courier modes and the fee on the product
page delivery card; pickup hours on the shop page; seller rating on the shop page, review photos, helpful votes; size
and colour filters on search; cart warning for a switched-off category and a note when a shop's home delivery is paused;
return pickup slot; ticket attachments; devices list and email verification; "ready by" date for made to order.

Seller: made-to-order capacity, low-stock alerts, auto-pause at zero; performance page; store holiday mode and return
policy; customisation image and date fields; brand rename and delete; pricing helper and estimated profit; return
pickup by a delivery agent; out for delivery with an ETA.

Admin: real order overrides (force cancel, address fix, delivery mode, status); a platform config desk
(`api.set_config` with maker and checker; dozens of switch-on rows need hand SQL today); return disputes and staff
refunds with L1/L2 approval (keys `refunds.approve.l1/l2` have no screen); wallet adjust and COD limit desks (keys with
no screen); delivery-proof photo viewer; KYC pre-check ticks; field-visit log and cohorts; banned keywords, takedown,
duplicate merge, licence checklist, Hindi category names; brand rename, merge, delete; synonym restore; served and COD
pincodes, holiday calendar, fee bands; incident page and status page; reading back a compliance audit PDF.

## C. Blocked by a decision or a vendor (not part of the UI work)

Storefront: promise date; COD badge with reason; COD and platform fee lines; map pin and DIGIPIN; masked call and ETA;
COD return refund destination; "not received" claim; human chat; grievance attachments; saved payment tokens; maker
video, craft tags, "Shops near you", "New makers"; legal text; "other sellers" by value.

Seller: staff management (PRD 4.2, PHASES #48); appeals centre; photo and voice to listing; deposit payment by UPI; GST
and TDS reports; accept timer and cut-off auto-cancel; onboarding e-sign, map pin, documents per segment; courier
manifest; choosing which shop to act as (`seller_selection_required`); Seller Academy; native Hindi review.

Admin: seller warn, hold, suspend, reinstate; customer block, fraud flag, full phone reveal; staff actions on erasure
and export; policy and ranking versions, dark-pattern certificate; IP allow-list; template editing; grievance copy and
NCH intake; ticket SLA timers; weekly settlement run; dispute evidence by API; full bank number; COD refund queue;
KYC reject templates; seller tiers, commission override, GST threshold alert; profile-text takedown; trust signals;
maker video and yearly re-verification; a role builder; Trust & Safety and Seller Success role templates.

Shared: success and warning chip contrast (4.27 to 4.31:1 and about 3.2:1), a brand colour decision.

## Built but never run in a browser (the audit covers these first)

Seller onboarding five steps and the self-serve gate; admin KYC review; every returns screen (R1 to R3); coupon box,
seller coupons and the abuse panel; Trust and Content desks; courier screens and labels; banner variants; Verified
Maker approve/reject/revoke; admin Customers, Compliance and Staff access; notifications; Razorpay pay page.
