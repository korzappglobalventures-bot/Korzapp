import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import * as api from "./api";
import type { ExceptionKind, QueueCursor } from "./schema";

const retry = (count: number, err: Error) =>
  /fetch|network|timeout/i.test(err.message) && count < 1;

export const useDeliveryExceptionsQueue = (kind: ExceptionKind | null) =>
  useInfiniteQuery({
    queryKey: ["admin-delivery-exceptions", "queue", kind],
    queryFn: ({ pageParam }) => api.fetchQueue(kind, pageParam),
    initialPageParam: null as QueueCursor | null,
    getNextPageParam: (last) => last.next,
    retry,
  });

export const useDeliveryExceptionDetail = (shipmentId: string) =>
  useQuery({
    queryKey: ["admin-delivery-exceptions", "detail", shipmentId],
    queryFn: () => api.fetchDetail(shipmentId),
    retry: (count, err) => !["forbidden", "not_found"].includes(err.message) && retry(count, err),
  });

function useExceptionMutation(
  fn: (shipmentId: string, reason: string) => Promise<unknown>,
  doneKey: string,
) {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation<unknown, Error, { shipmentId: string; reason: string }>({
    mutationFn: ({ shipmentId, reason }) => fn(shipmentId, reason),
    onSuccess: () => {
      done(doneKey);
      return qc.invalidateQueries({ queryKey: ["admin-delivery-exceptions"] });
    },
  });
}

export const useRetryDelivery = () => useExceptionMutation(api.retryDelivery, "delivery.retried");
export const useUnlockDeliveryCode = () =>
  useExceptionMutation(api.unlockDeliveryCode, "delivery.codeUnlocked");
