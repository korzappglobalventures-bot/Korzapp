import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import { fetchFees, waiveFee, type FeeCursor } from "./api";
import type { FeeStatus } from "./schema";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_authenticated", "invalid_input"].includes(err.message) && count < 1;

export const useFees = (status: FeeStatus | null) =>
  useInfiniteQuery({
    queryKey: ["admin-cancellation-fees", status],
    queryFn: ({ pageParam }) => fetchFees(status, pageParam),
    initialPageParam: null as FeeCursor,
    getNextPageParam: (last): FeeCursor => {
      if (!last.has_more || last.items.length === 0) return null;
      const tail = last.items[last.items.length - 1]!;
      return { created_at: tail.created_at, id: tail.id };
    },
    retry: noRetry,
  });

export function useWaiveFee() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: waiveFee,
    onSuccess: () => {
      done("cancellationFees.waived");
      return qc.invalidateQueries({ queryKey: ["admin-cancellation-fees"] });
    },
  });
}
