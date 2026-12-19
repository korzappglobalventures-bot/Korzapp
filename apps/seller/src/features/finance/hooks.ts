import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  cancelSettlement,
  changeBankAccount,
  fetchActivity,
  fetchCod,
  fetchDeposit,
  fetchFlashEnabled,
  flashPayout,
  fetchLinkedNotice,
  fetchRequests,
  fetchStatement,
  fetchSummary,
  requestDepositRefund,
  requestSettlement,
} from "./api";
import type { Activity, Requests, Statement } from "./schema";

const retry = (count: number, err: Error) =>
  /fetch|network|timeout/i.test(err.message) && count < 1;

export const useSummary = () =>
  useQuery({ queryKey: ["finance", "summary"], queryFn: fetchSummary, retry });

export const useStatement = () =>
  useInfiniteQuery({
    queryKey: ["finance", "statement"],
    queryFn: ({ pageParam }) => fetchStatement(pageParam),
    initialPageParam: null as Statement["next"],
    getNextPageParam: (last) => last.next,
    retry,
  });

export const useRequests = () =>
  useInfiniteQuery({
    queryKey: ["finance", "requests"],
    queryFn: ({ pageParam }) => fetchRequests(pageParam),
    initialPageParam: null as Requests["next"],
    getNextPageParam: (last) => last.next,
    retry,
  });

export const useCod = () => useQuery({ queryKey: ["finance", "cod"], queryFn: fetchCod, retry });
export const useDeposit = () =>
  useQuery({ queryKey: ["finance", "deposit"], queryFn: fetchDeposit, retry });

/** Money moved or a request changed: every finance read is stale. */
function useRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["finance"] });
}

export function useRequestSettlement() {
  const refresh = useRefresh();
  return useMutation<void, Error, { amountPaise: number; key: string }>({
    mutationFn: ({ amountPaise, key }) => requestSettlement(amountPaise, key),
    onSuccess: refresh,
  });
}
export const useFlashEnabled = () =>
  useQuery({
    queryKey: ["finance", "flash-enabled"],
    queryFn: fetchFlashEnabled,
    staleTime: Infinity,
    retry: false,
  });
export function useFlashPayout() {
  const refresh = useRefresh();
  return useMutation<void, Error, { amountPaise: number; key: string }>({
    mutationFn: ({ amountPaise, key }) => flashPayout(amountPaise, key),
    onSuccess: refresh,
  });
}
export function useCancelSettlement() {
  const refresh = useRefresh();
  return useMutation<void, Error, string>({
    mutationFn: cancelSettlement,
    onSuccess: refresh,
  });
}
export function useRequestDepositRefund() {
  const refresh = useRefresh();
  return useMutation<unknown, Error, { amountPaise: number; reason: string; key: string }>({
    mutationFn: ({ amountPaise, reason, key }) => requestDepositRefund(amountPaise, reason, key),
    onSuccess: refresh,
  });
}

export const useActivity = () =>
  useInfiniteQuery({
    queryKey: ["finance", "activity"],
    queryFn: ({ pageParam }) => fetchActivity(pageParam),
    initialPageParam: null as Activity["next"],
    getNextPageParam: (last) => last.next,
    retry,
  });

export function useChangeBank() {
  const refresh = useRefresh();
  return useMutation<
    void,
    Error,
    { sellerId: string; holder: string; ifsc: string; accountNumber: string; key: string }
  >({
    mutationFn: changeBankAccount,
    onSuccess: refresh,
  });
}

/** The linked-account notice never blocks the page: no retry, and a failed read simply shows nothing. */
export const useLinkedNotice = () =>
  useQuery({ queryKey: ["finance", "linked-notice"], queryFn: fetchLinkedNotice, retry: false });
