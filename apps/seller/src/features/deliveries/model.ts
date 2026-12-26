import type { SellerOrderSummary } from "../orders/schema";

/**
 * Delivery mode (DESIGN 2.3, MISSING.md item 8): the shop's own drops, in the order a delivery person works them.
 * Only SELF shipments are drops (a rider or courier partner carries HYPERLOCAL and COURIER; a PICKUP is handed over at
 * the shop). The groups follow the shipment status the server keeps.
 */
export const DROP_GROUPS = ["out_for_delivery", "delivery_failed", "packed"] as const;
export type DropGroup = (typeof DROP_GROUPS)[number];

/** A summary row is a drop when it is the shop's own delivery (no mode on an older row counts as SELF). */
export function isOwnDrop(o: SellerOrderSummary): boolean {
  return o.delivery_mode == null || o.delivery_mode === "SELF";
}

/** Oldest order first inside a group: the one that has waited longest goes out first. */
export function orderDrops(rows: SellerOrderSummary[]): SellerOrderSummary[] {
  return rows
    .filter(isOwnDrop)
    .slice()
    .sort((a, b) =>
      a.placed_at === b.placed_at
        ? a.order_no.localeCompare(b.order_no)
        : a.placed_at < b.placed_at
          ? -1
          : 1,
    );
}

/** Characters the server accepts for a failed-delivery reason (migration 0071). */
export const REASON_MIN = 3;
export const REASON_MAX = 500;
export const CODE_DIGITS = 6;
