import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchQueue, fetchReviewProduct, reviewProduct } from "./api";
import type { QueueCursor } from "./schema";

export function useModerationQueue({ enabled = true }: { enabled?: boolean } = {}) {
  return useInfiniteQuery({
    enabled,
    queryKey: ["moderation-queue"],
    queryFn: ({ pageParam }) => fetchQueue(pageParam),
    initialPageParam: null as QueueCursor | null,
    getNextPageParam: (last) => last.next,
    retry: (count, err) => err.message !== "forbidden" && count < 1,
  });
}

export function useReviewProduct(productId: string) {
  return useQuery({
    queryKey: ["moderation-product", productId],
    queryFn: () => fetchReviewProduct(productId),
    retry: (count, err) => !["forbidden", "not_found"].includes(err.message) && count < 1,
  });
}

export function useDecision(productId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: reviewProduct,
    onSuccess: (product) => {
      qc.setQueryData(["moderation-product", productId], product);
      void qc.invalidateQueries({ queryKey: ["moderation-queue"] });
    },
    onError: (e) => {
      if (["stale_version", "not_reviewable"].includes(e.message))
        void qc.invalidateQueries({ queryKey: ["moderation-product", productId] });
    },
  });
}
