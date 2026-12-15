import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "./api";
import type { ReturnCursor, ReturnGroup } from "./schema";

export const useReturns = (group: ReturnGroup | null) =>
  useInfiniteQuery({
    queryKey: ["seller-returns", "list", group],
    queryFn: ({ pageParam }) => api.fetchReturns(group, pageParam),
    initialPageParam: null as ReturnCursor | null,
    getNextPageParam: (last) => last.next,
    retry: false,
  });

export const useReturn = (returnId: string) =>
  useQuery({
    queryKey: ["seller-returns", "detail", returnId],
    queryFn: () => api.fetchReturn(returnId),
    retry: false,
  });

/** A signed link per photo. Kept for less than its life so a revisit asks for a fresh one. */
export const useEvidenceUrl = (path: string) =>
  useQuery({
    queryKey: ["seller-returns", "evidence", path],
    queryFn: () => api.fetchEvidenceUrl(path),
    staleTime: 30_000,
    gcTime: 30_000,
    retry: false,
  });

/** After an answer the list, the detail and the bell all change. */
export function useReturnAction<A, R>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation<R, Error, A>({
    mutationFn: fn,
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["seller-returns"] });
      void qc.invalidateQueries({ queryKey: ["seller-notifications"] });
      return r;
    },
  });
}
