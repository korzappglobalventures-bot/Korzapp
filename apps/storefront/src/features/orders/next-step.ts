// "What happens next" for an order: one plain sentence, chosen from the order-tracking timeline (migration 0059)
// so it can never disagree with the steps shown below it. The sentence is keyed by the LAST step that is done
// (`orders.next.<stepKey>`, same keys as `orders.timeline.steps`), because the timeline marks the first pending
// step as current and "shipped" stays pending for self-delivered orders.

export type StepLike = { key: string; state: "done" | "current" | "pending" };
export type ShipmentLike = { terminal: "cancelled" | null; steps: readonly StepLike[] };

/** Keys of `orders.next`. */
export const NEXT_KEYS = [
  "placed",
  "confirmed",
  "seller_accepted",
  "packed",
  "ready_for_pickup",
  "shipped",
  "out_for_delivery",
  "delivered",
  "awaitingPayment",
  "paymentFailed",
  "cancelled",
  "refundOpen",
  "refunded",
  "unknown",
] as const;
export type NextKey = (typeof NEXT_KEYS)[number];

const isNextKey = (k: string): k is NextKey => (NEXT_KEYS as readonly string[]).includes(k);

/** The sentence for one shipment: by its last done step; null when it was cancelled (the order-level line speaks). */
export function shipmentNextKey(s: ShipmentLike): NextKey | null {
  if (s.terminal) return null;
  const done = s.steps.filter((x) => x.state === "done");
  const last = done[done.length - 1];
  if (!last) return "placed";
  return isNextKey(last.key) ? last.key : "unknown";
}

/**
 * The order-level sentence. Payment problems and cancellation come first; otherwise the shipment that is
 * furthest behind decides (the customer's wait ends when the slowest part arrives).
 */
export function orderNextKey(input: {
  orderStatus: string;
  paymentMethod: string;
  refundOpen: boolean;
  refunded: boolean;
  shipments: readonly ShipmentLike[];
}): NextKey {
  const { orderStatus: st } = input;
  if (st === "pending_payment" && input.paymentMethod === "prepaid") return "awaitingPayment";
  if (st === "payment_failed" || st === "payment_expired") return "paymentFailed";
  const live = input.shipments.filter((s) => !s.terminal);
  if (
    st === "cancelled" ||
    st === "cancelled_late_capture" ||
    (live.length === 0 && input.shipments.length > 0)
  ) {
    if (input.refundOpen) return "refundOpen";
    return input.refunded ? "refunded" : "cancelled";
  }
  if (live.length === 0) return "placed";
  let worst = live[0]!;
  for (const s of live) {
    if (
      s.steps.filter((x) => x.state === "done").length <
      worst.steps.filter((x) => x.state === "done").length
    ) {
      worst = s;
    }
  }
  return shipmentNextKey(worst) ?? "unknown";
}
