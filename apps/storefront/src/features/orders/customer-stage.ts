// The status a customer sees on an order (decision D1, 2026-12-23): the order record stays "confirmed" until it is
// closed, so after confirmation the delivery (shipment) stage says more ("Delivered", "On the way"). Display only:
// the order status itself is untouched. Payment and cancellation states of the order still win.

/** Shipment stages, earliest first. An order with several shipments shows the one furthest behind. */
const STAGE_ORDER = [
  "pending_payment",
  "confirmed",
  "seller_accepted",
  "in_production",
  "ready",
  "packed",
  "partner_unavailable",
  "mode_changed",
  "partner_booked",
  "partner_assigned",
  "ready_for_pickup",
  "ready_to_ship",
  "picked_up",
  "in_transit",
  "out_for_delivery",
  "delivery_failed",
  "delivered_disputed",
] as const;

const DELIVERED = new Set(["delivered", "picked_up_by_customer", "settlement_eligible"]);

export type CustomerStage =
  | { kind: "order"; status: string }
  | { kind: "shipment"; status: string }
  | { kind: "partly_delivered" };

export function customerStage(
  orderStatus: string,
  shipmentStatuses: readonly string[],
): CustomerStage {
  if (orderStatus !== "confirmed" || shipmentStatuses.length === 0) {
    return { kind: "order", status: orderStatus };
  }
  const delivered = shipmentStatuses.filter((s) => DELIVERED.has(s));
  if (delivered.length === shipmentStatuses.length)
    return { kind: "shipment", status: "delivered" };
  // Cancelled or returned shipments do not count as waiting.
  const open = shipmentStatuses.filter((s) => (STAGE_ORDER as readonly string[]).includes(s));
  if (delivered.length > 0) return { kind: "partly_delivered" };
  if (open.length === 0) {
    const distinct = [...new Set(shipmentStatuses)];
    return distinct.length === 1
      ? { kind: "shipment", status: distinct[0]! }
      : { kind: "order", status: orderStatus };
  }
  const rank = (s: string) => (STAGE_ORDER as readonly string[]).indexOf(s);
  const behind = open.reduce((a, b) => (rank(b) < rank(a) ? b : a));
  return { kind: "shipment", status: behind };
}

/** The chip to draw for a stage: which status map to colour it by, which code, and its translated words. */
export function stageChip(
  stage: CustomerStage,
  label: (group: "status" | "shipmentStatus", code: string) => string,
  partlyDelivered: string,
): { machine: "order" | "shipment"; status: string; label: string } {
  if (stage.kind === "partly_delivered") {
    return { machine: "shipment", status: "in_transit", label: partlyDelivered };
  }
  if (stage.kind === "shipment") {
    return {
      machine: "shipment",
      status: stage.status,
      label: label("shipmentStatus", stage.status),
    };
  }
  return { machine: "order", status: stage.status, label: label("status", stage.status) };
}
