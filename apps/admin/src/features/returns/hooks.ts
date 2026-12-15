import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { decideReturn, fetchReturnDetail, fetchReturns } from "./api";
import type { ReturnsSearch } from "./filters";
import type { ReturnsCursor } from "./schema";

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
