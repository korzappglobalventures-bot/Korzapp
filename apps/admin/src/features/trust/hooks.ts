import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import { actOnCase, fetchTrustCase, fetchTrustCases, findCustomer, openCase } from "./api";
import type { TrustCursor } from "./schema";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_found", "invalid_input"].includes(err.message) && count < 1;

export function useTrustCases(status: string | null, type: string | null) {
  return useInfiniteQuery({
    queryKey: ["trust-cases", status, type],
    queryFn: ({ pageParam }) => fetchTrustCases({ status, type, after: pageParam }),
    initialPageParam: null as TrustCursor | null,
    getNextPageParam: (last) => last.next,
    retry: noRetry,
  });
}

/** Every open writes an audit row, so it is not refetched on focus. */
export function useTrustCase(id: string) {
  return useQuery({
    queryKey: ["trust-case", id],
    queryFn: () => fetchTrustCase(id),
    retry: noRetry,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
  });
}

export const useFindCustomer = () => useMutation({ mutationFn: findCustomer });

export function useOpenCase() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: openCase,
    onSuccess: () => {
      done("trust.opened");
      void qc.invalidateQueries({ queryKey: ["trust-cases"] });
    },
  });
}

export function useActOnCase() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: actOnCase,
    onSuccess: async () => {
      done("trust.updated");
      await qc.invalidateQueries({ queryKey: ["trust-cases"] });
      await qc.invalidateQueries({ queryKey: ["trust-case"] });
    },
  });
}
