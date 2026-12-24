// What a COD order tells the seller about cash (wave 1 T11): "Collect ₹499 in cash" only while the parcel still has
// to be handed over; after the hand-over it is just the order's payment method; a cancelled or returned order with
// a stored amount says nothing about cash, because nothing is collected.

const HANDED_OVER = new Set([
  "delivered",
  "picked_up_by_customer",
  "delivered_disputed",
  "settlement_eligible",
]);

const NO_CASH = new Set([
  "cancelled",
  "capacity_rejected",
  "payment_failed",
  "payment_expired",
  "returned_to_seller",
  "rto_initiated",
  "rto_in_transit",
  "rto_received",
  "rto_delivered",
  "lost_in_transit",
  "damaged_in_transit",
  "pickup_expired",
]);

export type CodLine = "collect" | "handedOver" | null;

export function codLine(paymentMethod: string, codAmountPaise: number, status: string): CodLine {
  if (paymentMethod !== "cod" || codAmountPaise <= 0 || NO_CASH.has(status)) return null;
  return HANDED_OVER.has(status) ? "handedOver" : "collect";
}
