# Real gold, silver and diamond jewellery: plan only (nothing built)

Status: **plan, not built.** Owner decision 2026-12-26: Korza lists **artificial jewellery only** for now (the category is "Artificial jewellery", the material list has no gold or silver, the hallmark field was removed). This page records what real jewellery would need, so the decision can be taken with open eyes when the client asks. Every legal and tax statement below is `[VERIFY - counsel]` or `[VERIFY - CA]`: it is the developer's reading, not advice.

## Why it is a different business from artificial jewellery

| Artificial jewellery (today) | Real gold, silver, diamond |
|---|---|
| Fixed price set by the seller | Price follows the metal rate of the day, plus making charges |
| A photo and a description are enough | A hallmark (BIS mark and a per-piece HUID) is expected for gold `[VERIFY - counsel]` |
| Low value, ordinary courier | High value, needs insured and tamper-evident delivery |
| Returns like any product | Returns are costly: resale value moves with the rate; fraud and swapped items are real risks |
| GST as for imitation jewellery (`[VERIFY - CA]`) | Different GST on the metal and on making charges (`[VERIFY - CA]`) |

## What already exists and can be reused

- Seller licence checklist (0254) and the seller-entered, staff-verified number pattern (0279 for FSSAI): a licence kind such as `bis` (already one of the six words) for the jeweller's BIS registration.
- Category attributes, with Hindi labels and choices (0277, 0278, 0282): metal, purity, stone type, certificate number.
- Barcode per variant (0279): a model for a per-piece id.
- Verified Maker badge and staff verification screens; the takedown and banned-words desk (0019) for wrong claims.
- Prior-price line, price history (`pricing.price`), and the 30-day lowest price rule.

## What is missing

1. **Pricing by weight.** A platform metal-rate table (gold and silver, per gram, by purity), who updates it and how often, and a rule for the gap between "added to cart" and "paid" (price lock window). Price = net weight x rate + making charge (percent or per gram) + stone value, then GST. Needs a pricing engine change, a fee-engine parity test and a CA review of rounding and tax lines.
2. **Hallmark data per piece.** HUID (one per piece), purity in karat, hallmark photo, net and gross weight, stone weight, certificate number and issuer for diamonds and coloured stones. A HUID is unique per piece, so one-of-a-kind stock with a unique id per SKU.
3. **Seller eligibility.** BIS jeweller registration and GSTIN verified by staff before any real-jewellery category opens to that shop (the licence checklist, but with a blocking rule: today the checklist blocks nothing except FSSAI, see C-279).
4. **Delivery.** Insured, tamper-evident courier; a minimum delivery proof (OTP and photo, the SELF proof already exists); no COD above a limit (a config row, `[TBD, client]`); open-box or unboxing video as evidence for disputes.
5. **Returns and refunds.** A separate return window and rules (e.g. only for a wrong or damaged piece, not for change of mind), inspection by the seller before refund, and how a rate change affects the refund (refund what was paid, not today's rate).
6. **Fraud and trust.** Higher scrutiny of new sellers in these categories, holds on payouts until the delivery window ends (the payout hold from Razorpay slice S5 helps), staff review of every first listing.
7. **Legal pages and notices.** Terms for hallmarked goods, making-charge disclosure, and a seller agreement clause; a customer-facing price breakup on the product page.

## Suggested order, if the client says yes

- **Phase 0, decisions (no code):** which metals and which cities; who sets the rate; the price lock window; COD limit; return rules; whether only jewellers with a BIS registration may sell. Counsel and CA answers on hallmark and GST.
- **Phase 1, listing without a live rate:** a separate category "Gold and silver jewellery", the hallmark attributes above, HUID per piece, BIS licence required (blocking) and verified, fixed seller price. No weight-based pricing yet, so no rate risk.
- **Phase 2, rate-driven price:** the rate table, the price breakup, the price lock, tax lines.
- **Phase 3, delivery and returns for high value:** insured shipping, the return rules, payout hold.

## Not decided, so not built

Everything above. No migration, screen or seed exists for real jewellery. This page is the only trace.
