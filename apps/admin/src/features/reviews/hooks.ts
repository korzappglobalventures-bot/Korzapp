import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { fetchQueue, moderate } from "./api";
import type { QueueCursor, ReviewKind } from "./schema";

export const useReviewQueue = (kind: ReviewKind) =>
  useInfiniteQuery({
    queryKey: ["admin-reviews", kind],
    queryFn: ({ pageParam }) => fetchQueue(kind, pageParam),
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
