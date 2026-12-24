import { humaniseCode } from "@korza/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "use-intl";
import { fetchAdminOrders, fetchOrderSellerOptions } from "./api";
import type { OrderStatusFilter } from "./filters";

export function useAdminOrders(
  status: OrderStatusFilter | undefined,
  page: number | undefined,
  sellerId?: string,
) {
  return useQuery({
    queryKey: ["admin-orders", status ?? "all", sellerId ?? "all", page ?? 1],
    queryFn: () => fetchAdminOrders(status, page, sellerId),
    placeholderData: keepPreviousData,
    retry: (count, err) => err.message !== "forbidden" && count < 1,
  });
}

/** The shops with orders. A failure only hides the dropdown's choices; the list still works. */
export function useOrderSellerOptions() {
  return useQuery({
    queryKey: ["admin-order-seller-options"],
    queryFn: fetchOrderSellerOptions,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** Translated order status label; an unknown status falls back to readable words, never the raw code. */
export function useOrderStatusLabel() {
  const t = useTranslations("orders");
  return (status: string) => {
    const key = `status.order.${status}`;
    return t.has(key as never) ? t(key as never) : humaniseCode(status);
  };
}

/**
 * Translated shipment status label in STAFF wording: `orders.status.shipment` is written for the seller ("Awaiting
 * your confirmation", "Returned to you"), so the admin's own words under `orders.admin.shipmentStatus` win where they
 * differ. An unknown status falls back to readable words, never the raw code.
 */
export function useShipmentStatusLabel() {
  const t = useTranslations("orders");
  return (status: string) => {
    const admin = `admin.shipmentStatus.${status}`;
    if (t.has(admin as never)) return t(admin as never);
    const key = `status.shipment.${status}`;
    return t.has(key as never) ? t(key as never) : humaniseCode(status);
  };
}
