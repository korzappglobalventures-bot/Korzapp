import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import {
  confirmDelivery,
  fetchActions,
  fetchInvoice,
  reportDeliveryFailed,
  retryDelivery,
  runStep,
  uploadPackProof,
  type DeliveryFailedKind,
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

const STEP_DONE: Record<Step, string> = {
  start_production: "fulfilment.productionStarted",
  mark_ready: "fulfilment.markedReady",
  mark_packed: "fulfilment.markedPacked",
  dispatch: "fulfilment.dispatched",
};

export function useStep(shipmentId: string) {
  const after = useAfter(shipmentId);
  const done = useDoneToast();
  return useMutation<ShipmentActions, Error, Step>({
    mutationFn: (step) => runStep(shipmentId, step),
    onSuccess: (shipment, step) => {
      done(STEP_DONE[step]);
      after(shipment);
    },
  });
}

/** A confirmation answers ok:true with the new shipment, or ok:false with attempts left: either way the screen re-reads the server. */
export function useConfirmDelivery(shipmentId: string) {
  const after = useAfter(shipmentId);
  const qc = useQueryClient();
  const done = useDoneToast();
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
      if (r.ok && r.shipment) {
        done("fulfilment.delivered");
        after(r.shipment);
      } else void qc.invalidateQueries({ queryKey: key(shipmentId) });
    },
  });
}

export function useReportFailed(shipmentId: string) {
  const after = useAfter(shipmentId);
  const done = useDoneToast();
  return useMutation<ShipmentActions, Error, { reason: string; kind: DeliveryFailedKind }>({
    mutationFn: ({ reason, kind }) => reportDeliveryFailed(shipmentId, reason, kind),
    onSuccess: (shipment) => {
      done("fulfilment.failedReported");
      after(shipment);
    },
  });
}

export function useRetryDelivery(shipmentId: string) {
  const after = useAfter(shipmentId);
  const done = useDoneToast();
  return useMutation<ShipmentActions, Error, void>({
    mutationFn: () => retryDelivery(shipmentId),
    onSuccess: (shipment) => {
      done("fulfilment.retryStarted");
      after(shipment);
    },
  });
}

export function usePackProof(shipmentId: string) {
  const after = useAfter(shipmentId);
  const done = useDoneToast();
  return useMutation<ShipmentActions, Error, { sellerId: string; file: File }>({
    mutationFn: ({ sellerId, file }) => uploadPackProof({ sellerId, shipmentId, file }),
    onSuccess: (shipment) => {
      done("fulfilment.packProofAdded");
      after(shipment);
    },
  });
}

export const useInvoice = (shipmentId: string) =>
  useQuery({
    queryKey: ["invoice", shipmentId],
    queryFn: () => fetchInvoice(shipmentId),
    retry: (count, err) => err.message !== "not_found" && count < 1,
  });
