import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { dismissReports, fetchQueue, moderate } from "./api";
import type { QueueCursor, ReviewKind, ReviewMode } from "./schema";

export const useReviewQueue = (kind: ReviewKind, mode: ReviewMode = "pending") =>
  useInfiniteQuery({
    queryKey: ["admin-reviews", mode, kind],
    queryFn: ({ pageParam }) => fetchQueue(kind, mode, pageParam),
    initialPageParam: null as QueueCursor | null,
    getNextPageParam: (last) => last.next,
    retry: (count, err) => /fetch|network|timeout/i.test(err.message) && count < 1,
  });

export function useModerate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: moderate,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-reviews"] }),
  });
}

export function useDismissReports() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: dismissReports,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-reviews"] }),
  });
}
