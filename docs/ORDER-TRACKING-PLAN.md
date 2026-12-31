
## Address change in production (client decision 2026-12-31)

Decided: a made-to-order order may change its delivery address while a shipment is `in_production`; blocked once `ready` or later. The new address should be within 1 km of the old one; farther is possible but costs extra delivery charge.
Charge rule chosen: the shop's own delivery fee for the NEW address (`parties.delivery_fee`, zone or flat), only the difference over the fee already charged; collected on delivery for COD, paid online before the change for prepaid.

Slice A (built, `0292`, C-292): states widened, 1 km check with both pins, farther is refused. Config `orders.address_change_free_radius_m`.
Slice B (built for COD only, `0293`, C-293): the fee difference is added to the cash on delivery and shown first. NOT built from the list below: the order total, invoice, books and earnings, a prepaid top-up payment, and hyperlocal and courier. What slice B would still have to touch (each replaced from its LATEST text):
- the farther case: compute `new_fee = parties.delivery_fee(seller, new_pincode, mode, subtotal)`, `extra = max(new_fee - old shipment fee, 0)`; if `extra = 0`, allow;
- `oms.shipment.delivery_fee_paise` and `cod_amount_paise`, `oms."order".delivery_fee_paise` and `grand_total_paise` (the `order_total_identity` check), the 'Delivery charge' invoice line trigger (0118), delivery posting and earnings that read the fee;
- COD: raise `cod_amount_paise` by `extra`; prepaid: a second payment intent for `extra` (mock provider only today, real gateway not built), the change applies only after it succeeds;
- the customer must see the amount and agree before it applies; refunds on cancel must include the extra;
- hyperlocal and courier shipments are priced by quote or band, not by zone: decide separately (probably refuse).
Open: whether `extra` is zero when the new fee is lower (no refund of a difference, recommended), and the refund rule for the extra on cancel.
