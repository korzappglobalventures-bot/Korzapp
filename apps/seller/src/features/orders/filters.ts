// Status filter chips. Values are real oms.shipment statuses (migration 0011 CHECK); the seller
// works the early part of the machine, so only those are offered. "confirmed" is the state the
// seller must act on (labelled "Awaiting confirmation"); "ready_for_pickup" and "delivery_failed"
// also wait on the seller (hand over at the shop, try the delivery again).
export const SELLER_STATUS_FILTERS = [
  "confirmed",
  "seller_accepted",
  "in_production",
  "ready",
  "packed",
  "ready_for_pickup",
  "out_for_delivery",
  "delivery_failed",
  "delivered",
  "cancelled",
] as const;

export type SellerStatusFilter = (typeof SELLER_STATUS_FILTERS)[number];

export const PAGE_SIZE = 20;

export type OrdersSearch = { status?: SellerStatusFilter; page?: number };

export function parseOrdersSearch(search: Record<string, unknown>): OrdersSearch {
  const status = SELLER_STATUS_FILTERS.find((s) => s === search.status);
  const page = Number(search.page);
  return {
    ...(status ? { status } : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
  };
}

export const offsetForPage = (page: number | undefined) => ((page ?? 1) - 1) * PAGE_SIZE;
