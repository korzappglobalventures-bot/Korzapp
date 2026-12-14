import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "use-intl";
import { fetchAdminOrders } from "./api";
import type { OrderStatusFilter } from "./filters";

export function useAdminOrders(status: OrderStatusFilter | undefined, page: number | undefined) {
  return useQuery({
    queryKey: ["admin-orders", status ?? "all", page ?? 1],
    queryFn: () => fetchAdminOrders(status, page),
    placeholderData: keepPreviousData,
    retry: (count, err) => err.message !== "forbidden" && count < 1,
  });
}

/** Translated order status label; unknown statuses fall back to the raw code. */
export function useOrderStatusLabel() {
  const t = useTranslations("orders");
  return (status: string) => {
    const key = `status.order.${status}`;
    return t.has(key as never) ? t(key as never) : status;
  };
}

/** Translated shipment status label; unknown statuses fall back to the raw code, never a crash. */
export function useShipmentStatusLabel() {
  const t = useTranslations("orders");
  return (status: string) => {
    const key = `status.shipment.${status}`;
    return t.has(key as never) ? t(key as never) : status;
  };
}
