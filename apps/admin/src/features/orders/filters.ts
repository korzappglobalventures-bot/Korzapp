// Real oms.order statuses (migration 0011 CHECK). Filter state lives in the URL (DESIGN 2.4).
export const ORDER_STATUS_FILTERS = [
  "pending_payment",
  "payment_failed",
  "payment_expired",
  "confirmed",
  "cancelled",
  "cancelled_late_capture",
  "closed",
] as const;

export type OrderStatusFilter = (typeof ORDER_STATUS_FILTERS)[number];

export const PAGE_SIZE = 25;

export type OrdersSearch = { status?: OrderStatusFilter; seller?: string; page?: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseOrdersSearch(search: Record<string, unknown>): OrdersSearch {
  const status = ORDER_STATUS_FILTERS.find((s) => s === search.status);
  const page = Number(search.page);
  const seller =
    typeof search.seller === "string" && UUID.test(search.seller) ? search.seller : undefined;
  return {
    ...(status ? { status } : {}),
    ...(seller ? { seller } : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
  };
}

export const offsetForPage = (page: number | undefined) => ((page ?? 1) - 1) * PAGE_SIZE;
