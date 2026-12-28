import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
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
  const done = useDoneToast();
  return useMutation({
    mutationFn: moderate,
    onSuccess: (_, vars) => {
      done(
        vars.action === "publish"
          ? "reviews.published"
          : vars.action === "reject"
            ? "reviews.rejected"
            : "reviews.removed",
      );
      return qc.invalidateQueries({ queryKey: ["admin-reviews"] });
    },
  });
}

export function useDismissReports() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: dismissReports,
    onSuccess: () => {
      done("reviews.reportsDismissed");
      return qc.invalidateQueries({ queryKey: ["admin-reviews"] });
    },
  });
}
