import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  confirmDelivery,
  fetchActions,
  fetchInvoice,
  reportDeliveryFailed,
  retryDelivery,
  runStep,
  uploadPackProof,
  type GpsFix,
  type Step,
} from "./api";
import type { ConfirmResult, ShipmentActions } from "./schema";

const key = (id: string) => ["fulfilment", id] as const;

export function useActions(shipmentId: string) {
  return useQuery({
    queryKey: key(shipmentId),
    queryFn: () => fetchActions(shipmentId),
    retry: (count, err) => err.message !== "not_found" && count < 1,
  });
}

/** After a step the order detail and the order list are stale too (status chip, filters). */
function useAfter(shipmentId: string) {
  const qc = useQueryClient();
  return (actions: ShipmentActions) => {
    qc.setQueryData(key(shipmentId), actions);
    void qc.invalidateQueries({ queryKey: ["seller-order", shipmentId] });
    void qc.invalidateQueries({ queryKey: ["seller-orders"] });
  };
}

export function useStep(shipmentId: string) {
  const after = useAfter(shipmentId);
  return useMutation<ShipmentActions, Error, Step>({
    mutationFn: (step) => runStep(shipmentId, step),
    onSuccess: after,
  });
}

/** A confirmation answers ok:true with the new shipment, or ok:false with attempts left: either way the screen re-reads the server. */
export function useConfirmDelivery(shipmentId: string) {
  const after = useAfter(shipmentId);
  const qc = useQueryClient();
  return useMutation<
    ConfirmResult,
    Error,
    {
      code: string;
      gps: GpsFix | null;
      handedTo: string | null;
      capturedAt: string;
      photoPath?: string | null;
    }
  >({
    mutationFn: (a) => confirmDelivery({ shipmentId, ...a }),
    onSuccess: (r) => {
      if (r.ok && r.shipment) after(r.shipment);
      else void qc.invalidateQueries({ queryKey: key(shipmentId) });
    },
  });
}

export function useReportFailed(shipmentId: string) {
  const after = useAfter(shipmentId);
  return useMutation<ShipmentActions, Error, string>({
    mutationFn: (reason) => reportDeliveryFailed(shipmentId, reason),
    onSuccess: after,
  });
}

export function useRetryDelivery(shipmentId: string) {
  const after = useAfter(shipmentId);
  return useMutation<ShipmentActions, Error, void>({
    mutationFn: () => retryDelivery(shipmentId),
    onSuccess: after,
  });
}

export function usePackProof(shipmentId: string) {
  const after = useAfter(shipmentId);
  return useMutation<ShipmentActions, Error, { sellerId: string; file: File }>({
    mutationFn: ({ sellerId, file }) => uploadPackProof({ sellerId, shipmentId, file }),
    onSuccess: after,
  });
}

export const useInvoice = (shipmentId: string) =>
  useQuery({
    queryKey: ["invoice", shipmentId],
    queryFn: () => fetchInvoice(shipmentId),
    retry: (count, err) => err.message !== "not_found" && count < 1,
  });
