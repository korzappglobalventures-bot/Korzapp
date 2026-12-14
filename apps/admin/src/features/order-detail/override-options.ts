// Types and option lists for the admin order-detail "Overrides" panel. These actions are preview
// only (DBSCHEMA C-107): applying one updates just this screen's local state, never a real order.
// Wiring them to real RPCs (oms.transition, orders.override_status, delivery.mode_override) is a
// separately-scoped task. The order itself is read for real through api.admin_order_detail (0103).

export type DeliveryMode = "SELF" | "HYPERLOCAL" | "PICKUP" | "COURIER";

export const OVERRIDE_DELIVERY_MODES: readonly DeliveryMode[] = [
  "SELF",
  "HYPERLOCAL",
  "PICKUP",
  "COURIER",
];

// The real oms."order".status values (0011); "completed" is not one of them and is dropped here.
export const OVERRIDE_STATUSES = ["pending_payment", "confirmed", "cancelled", "closed"] as const;
export type OverrideStatus = (typeof OVERRIDE_STATUSES)[number];

export type OverrideAction =
  "force_cancel" | "fix_address" | "override_delivery_mode" | "override_status";

export interface OverrideHistoryEntry {
  id: string;
  action: OverrideAction;
  reason: string;
  at: string;
  detail: string;
}

export interface ShippingAddress {
  line1: string;
  line2: string;
  city: string;
  state: string;
  pincode: string;
}
