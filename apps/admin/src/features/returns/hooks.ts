import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  decideClaim,
  decideReturn,
  fetchReturnDetail,
  fetchReturns,
  markPickedUp,
  retryRefund,
} from "./api";
import type { ReturnsSearch } from "./filters";
import type { RetryRefundResult, ReturnsCursor } from "./schema";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_found", "invalid_input", "not_authenticated"].includes(err.message) &&
  count < 1;

export function useReturns(search: ReturnsSearch) {
  return useInfiniteQuery({
    queryKey: ["admin-returns", search],
    queryFn: ({ pageParam }) => fetchReturns(search, pageParam),
    initialPageParam: null as ReturnsCursor | null,
    getNextPageParam: (last) => last.next,
    retry: noRetry,
  });
}

const detailKey = (id: string) => ["admin-return-detail", id] as const;

export function useReturnDetail(id: string) {
  return useQuery({
    queryKey: detailKey(id),
    queryFn: () => fetchReturnDetail(id),
    retry: noRetry,
  });
}

/** A write refreshes the request and the queue; a return that moved on meanwhile reloads itself. */
export function useDecideReturn(id: string) {
  const qc = useQueryClient();
  return useMutation<unknown, Error, Parameters<typeof decideReturn>[0]>({
    mutationFn: decideReturn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: detailKey(id) });
      void qc.invalidateQueries({ queryKey: ["admin-returns"] });
    },
  });
}

function useRefreshAfter(id: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: detailKey(id) });
    void qc.invalidateQueries({ queryKey: ["admin-returns"] });
  };
}

export function useMarkPickedUp(id: string) {
  const refresh = useRefreshAfter(id);
  return useMutation<unknown, Error, Parameters<typeof markPickedUp>[0]>({
    mutationFn: markPickedUp,
    onSettled: refresh,
  });
}

export function useRetryRefund(id: string) {
  const refresh = useRefreshAfter(id);
  return useMutation<RetryRefundResult, Error, string>({
    mutationFn: retryRefund,
    onSettled: refresh,
  });
}

export function useDecideClaim(id: string) {
  const refresh = useRefreshAfter(id);
  return useMutation<unknown, Error, Parameters<typeof decideClaim>[0]>({
    mutationFn: decideClaim,
    onSettled: refresh,
  });
}
