import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import * as api from "./api";
import type { Audit, CodRefunds, LinkedAccounts, Queue } from "./schema";

const retry = (count: number, err: Error) =>
  /fetch|network|timeout/i.test(err.message) && count < 1;

export const useQueue = (status: string | null, enabled = true) =>
  useInfiniteQuery({
    queryKey: ["admin-finance", "queue", status],
    enabled,
    queryFn: ({ pageParam }) => api.fetchQueue(status, pageParam),
    initialPageParam: null as Queue["next"],
    getNextPageParam: (last) => last.next,
    retry,
  });
/** The shop picker's server search for finance roles (migration 0274). Needs at least 2 letters; a failure falls back to the shops already on the desk. */
export const useFinanceSellerSearch = (q: string) =>
  useQuery({
    queryKey: ["admin-finance", "seller-search", q.trim()],
    queryFn: () => api.searchFinanceSellers(q),
    enabled: q.trim().length >= 2,
    retry: false,
  });
export const useCodAccounts = (enabled = true) =>
  useQuery({ queryKey: ["admin-finance", "cod"], queryFn: api.fetchCod, retry, enabled });
export const useDepositQueue = (enabled = true) =>
  useQuery({
    queryKey: ["admin-finance", "deposits"],
    queryFn: api.fetchDeposits,
    retry,
    enabled,
  });
export const useCodRefunds = (status: string | null) =>
  useInfiniteQuery({
    queryKey: ["admin-finance", "cod-refunds", status],
    queryFn: ({ pageParam }) => api.fetchCodRefunds(status, pageParam),
    initialPageParam: null as CodRefunds["next"],
    getNextPageParam: (last) => last.next,
    retry,
  });
export const useManualRefunds = () =>
  useQuery({ queryKey: ["admin-finance", "refunds"], queryFn: api.fetchManualRefunds, retry });
export const usePaymentsAlerts = (enabled = true) =>
  useQuery({
    queryKey: ["admin-finance", "alerts"],
    enabled,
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

export const useSellerDeposit = (sellerId: string | null) =>
  useQuery({
    queryKey: ["admin-finance", "seller-deposit", sellerId],
    queryFn: () => api.fetchSellerDeposit(sellerId!),
    enabled: sellerId !== null,
    retry: false,
  });
export const useReconRuns = (enabled: boolean) =>
  useQuery({
    queryKey: ["admin-finance", "recon-runs"],
    queryFn: api.fetchReconRuns,
    enabled,
    retry: false,
  });

/** Test system only: shows the instant test payout button. */
export const useFlashEnabled = () =>
  useQuery({
    queryKey: ["admin-finance", "flash-enabled"],
    queryFn: api.fetchFlashEnabled,
    staleTime: Infinity,
    retry: false,
  });

/** Any finance write makes every finance read stale. */
export function useFinanceAction<A>(
  fn: (a: A) => Promise<unknown>,
  doneKey: string | ((vars: A) => string),
) {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation<unknown, Error, A>({
    mutationFn: fn,
    onSuccess: (_, vars) => {
      done(typeof doneKey === "function" ? doneKey(vars) : doneKey);
      return qc.invalidateQueries({ queryKey: ["admin-finance"] });
    },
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

export const useReconOverview = () =>
  useQuery({
    queryKey: ["admin-finance", "recon-overview"],
    queryFn: api.fetchReconOverview,
    retry,
  });
export const useReconBreaks = (status: string, severity: string | null) =>
  useInfiniteQuery({
    queryKey: ["admin-finance", "recon-breaks", status, severity],
    queryFn: ({ pageParam }) => api.fetchReconBreaks(status, severity, pageParam),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.next_after,
    retry,
  });
export const useReconBreak = (id: number | null) =>
  useQuery({
    queryKey: ["admin-finance", "recon-break", id],
    queryFn: () => api.fetchReconBreak(id!),
    enabled: id !== null,
    retry: false,
  });
export const useReconMarks = (ids: number[]) =>
  useQuery({
    queryKey: ["admin-finance", "recon-marks", ids],
    queryFn: () => api.fetchReconMarks(ids),
    enabled: ids.length > 0,
    retry,
  });
export const useDisputes = (status: string) =>
  useQuery({
    queryKey: ["admin-finance", "disputes", status],
    queryFn: () => api.fetchDisputes(status),
    retry,
  });
export const useDispute = (id: string | null) =>
  useQuery({
    queryKey: ["admin-finance", "dispute", id],
    queryFn: () => api.fetchDispute(id!),
    enabled: id !== null,
    retry: false,
  });

export const useDeadLetters = (enabled = true) =>
  useQuery({
    queryKey: ["admin-finance", "dead-letters"],
    enabled,
    queryFn: api.fetchDeadLetters,
    retry,
    refetchInterval: 60_000,
  });
