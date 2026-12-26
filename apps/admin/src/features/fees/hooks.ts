import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import {
  decideBulk,
  decideProposal,
  decideRequest,
  fetchBatchItems,
  fetchBatches,
  fetchFeeCategories,
  fetchProposals,
  fetchQuote,
  fetchRates,
  fetchSellerRequests,
  findProducts,
  holdsPermission,
  previewBulk,
  previewChange,
  proposeBulk,
  proposeChange,
  withdrawBulk,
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

function useWrite<A>(fn: (args: A) => Promise<unknown>, doneKey: string) {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation<unknown, Error, A>({
    mutationFn: fn,
    onSuccess: () => {
      done(doneKey);
      void qc.invalidateQueries({ queryKey: ["fees-rates"] });
      void qc.invalidateQueries({ queryKey: ["fees-proposals"] });
      void qc.invalidateQueries({ queryKey: ["fees-requests"] });
      void qc.invalidateQueries({ queryKey: ["fees-batches"] });
    },
  });
}
export const useProposeChange = () => useWrite(proposeChange, "fees.proposed");
export const useDecideProposal = () => useWrite(decideProposal, "fees.decided");
export const useWithdrawProposal = () => useWrite(withdrawProposal, "fees.withdrawn");

export const useSellerRequests = (status: string) =>
  useQuery({
    queryKey: ["fees-requests", status],
    queryFn: () => fetchSellerRequests(status),
    retry: noRetry,
  });
export const useDecideRequest = () => useWrite(decideRequest, "fees.requestDecided");

export const useBulkPreview = () => useMutation({ mutationFn: previewBulk });
export const useProposeBulk = () => useWrite(proposeBulk, "fees.bulkProposed");
export const useDecideBulk = () => useWrite(decideBulk, "fees.bulkDecided");
export const useWithdrawBulk = () => useWrite(withdrawBulk, "fees.bulkWithdrawn");

export const useBatches = (status: string) =>
  useQuery({
    queryKey: ["fees-batches", status],
    queryFn: () => fetchBatches(status),
    retry: noRetry,
  });

export const useBatchItems = (batchId: string, enabled: boolean) =>
  useQuery({
    queryKey: ["fees-batch-items", batchId],
    queryFn: () => fetchBatchItems(batchId),
    enabled,
    retry: noRetry,
  });
