import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "./api";
import type { Audit, LinkedAccounts, Queue } from "./schema";

const retry = (count: number, err: Error) =>
  /fetch|network|timeout/i.test(err.message) && count < 1;

export const useQueue = (status: string | null) =>
  useInfiniteQuery({
    queryKey: ["admin-finance", "queue", status],
    queryFn: ({ pageParam }) => api.fetchQueue(status, pageParam),
    initialPageParam: null as Queue["next"],
    getNextPageParam: (last) => last.next,
    retry,
  });
export const useCodAccounts = () =>
  useQuery({ queryKey: ["admin-finance", "cod"], queryFn: api.fetchCod, retry });
export const useDepositQueue = () =>
  useQuery({ queryKey: ["admin-finance", "deposits"], queryFn: api.fetchDeposits, retry });
export const useManualRefunds = () =>
  useQuery({ queryKey: ["admin-finance", "refunds"], queryFn: api.fetchManualRefunds, retry });
export const usePaymentsAlerts = () =>
  useQuery({
    queryKey: ["admin-finance", "alerts"],
    queryFn: api.fetchPaymentsAlerts,
    retry,
    refetchInterval: 60_000,
  });
export const usePaymentsOverview = () =>
  useQuery({ queryKey: ["admin-finance", "overview"], queryFn: api.fetchPaymentsOverview, retry });
export const useSellerFinance = (sellerId: string | null) =>
  useQuery({
    queryKey: ["admin-finance", "seller", sellerId],
    queryFn: () => api.fetchSellerFinance(sellerId!),
    enabled: sellerId !== null,
    retry: false,
  });

/** Any finance write makes every finance read stale. */
export function useFinanceAction<A>(fn: (a: A) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation<unknown, Error, A>({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-finance"] }),
  });
}

export const useAudit = (f: {
  sellerId: string | null;
  from: string | null;
  to: string | null;
  action: string | null;
}) =>
  useInfiniteQuery({
    queryKey: ["admin-finance", "audit", f],
    queryFn: ({ pageParam }) => api.fetchAudit(f, pageParam),
    initialPageParam: null as Audit["next"],
    getNextPageParam: (last) => last.next,
    retry,
  });

export const useLinkedAccounts = (state: string | null) =>
  useInfiniteQuery({
    queryKey: ["admin-finance", "linked", state],
    queryFn: ({ pageParam }) => api.fetchLinkedAccounts(state, pageParam),
    initialPageParam: null as LinkedAccounts["next"],
    getNextPageParam: (last) => last.next,
    retry,
  });

export const useGoLive = () =>
  useQuery({ queryKey: ["admin-finance", "golive"], queryFn: api.fetchGoLive, retry });
