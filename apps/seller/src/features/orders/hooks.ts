import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale } from "../../i18n/locale-provider";
import { useTranslations } from "use-intl";
import { acceptShipment, fetchSellerOrder, fetchSellerOrders, rejectShipment } from "./api";
import type { SellerStatusFilter } from "./filters";

export function useSellerOrders(status: SellerStatusFilter | undefined, page: number | undefined) {
  return useQuery({
    queryKey: ["seller-orders", status ?? "all", page ?? 1],
    queryFn: () => fetchSellerOrders(status, page),
    placeholderData: keepPreviousData,
    retry: 1,
  });
}

export function useSellerOrder(shipmentId: string) {
  return useQuery({
    queryKey: ["seller-order", shipmentId],
    queryFn: () => fetchSellerOrder(shipmentId),
    retry: (count, err) => err.message !== "not_found" && count < 1,
  });
}

/** Translated shipment status label; unknown statuses fall back to the raw code, never a crash. */
export function useShipmentStatusLabel() {
  const t = useTranslations("orders");
  return (status: string) => {
    const key = `status.shipment.${status}`;
    return t.has(key as never) ? t(key as never) : status;
  };
}

export function useOrdersLocale() {
  return useLocale().locale;
}

/** Accept / reject a shipment, then refresh the detail and every list page (statuses and filters change). */
function useShipmentAction<V>(shipmentId: string, run: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    // a refused call (e.g. invalid_state: someone else already acted) means the screen is stale
    onError: () => qc.invalidateQueries({ queryKey: ["seller-order", shipmentId] }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["seller-order", shipmentId] }),
        qc.invalidateQueries({ queryKey: ["seller-orders"] }),
      ]);
    },
  });
}

export function useAcceptShipment(shipmentId: string) {
  return useShipmentAction<void>(shipmentId, () => acceptShipment(shipmentId));
}

export function useRejectShipment(shipmentId: string) {
  return useShipmentAction<string>(shipmentId, (reason) => rejectShipment(shipmentId, reason));
}
