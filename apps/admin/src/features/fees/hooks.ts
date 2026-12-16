import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  decideProposal,
  fetchFeeCategories,
  fetchProposals,
  fetchQuote,
  fetchRates,
  findProducts,
  holdsPermission,
  previewChange,
  proposeChange,
  withdrawProposal,
} from "./api";
import type { RateCursor } from "./schema";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_found", "invalid_input", "not_authenticated"].includes(err.message) &&
  count < 1;

export const usePermission = (key: string) =>
  useQuery({
    queryKey: ["fees-perm", key],
    queryFn: () => holdsPermission(key),
    staleTime: 60_000,
  });

export const useRates = (status: string, scope: string | null) =>
  useInfiniteQuery({
    queryKey: ["fees-rates", status, scope],
    queryFn: ({ pageParam }) => fetchRates(status, scope, pageParam),
    initialPageParam: null as RateCursor | null,
    getNextPageParam: (last) => last.next,
    retry: noRetry,
  });

export const useProposals = (status: string) =>
  useQuery({
    queryKey: ["fees-proposals", status],
    queryFn: () => fetchProposals(status),
    retry: noRetry,
  });

export const useFeeCategories = () =>
  useQuery({ queryKey: ["fees-categories"], queryFn: fetchFeeCategories, retry: noRetry });

export const useProductSearch = (q: string) =>
  useQuery({
    queryKey: ["fees-products", q],
    queryFn: () => findProducts(q),
    enabled: q.length >= 2,
    retry: noRetry,
  });

export const usePreview = () => useMutation({ mutationFn: previewChange });
export const useQuote = () => useMutation({ mutationFn: fetchQuote });

function useWrite<A>(fn: (args: A) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation<unknown, Error, A>({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["fees-rates"] });
      void qc.invalidateQueries({ queryKey: ["fees-proposals"] });
    },
  });
}
export const useProposeChange = () => useWrite(proposeChange);
export const useDecideProposal = () => useWrite(decideProposal);
export const useWithdrawProposal = () => useWrite(withdrawProposal);
