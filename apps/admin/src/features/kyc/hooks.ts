import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import { fetchKycQueue, fetchReview, reviewDocument, reviewSeller } from "./api";
import type { Review } from "./review-schema";
import type { KycStatus } from "./filters";
import type { KycCursor } from "./schema";

export function useKycQueue(status: KycStatus, { enabled = true }: { enabled?: boolean } = {}) {
  return useInfiniteQuery({
    enabled,
    queryKey: ["kyc-queue", status],
    queryFn: ({ pageParam }) => fetchKycQueue(status, pageParam),
    initialPageParam: null as KycCursor | null,
    getNextPageParam: (last) => last.next,
    retry: (count, err) => err.message !== "forbidden" && count < 1,
  });
}

const reviewKey = (sellerId: string) => ["kyc-review", sellerId] as const;

export function useReview(sellerId: string) {
  return useQuery({
    queryKey: reviewKey(sellerId),
    queryFn: () => fetchReview(sellerId),
    retry: (count, err) => !["forbidden", "not_found"].includes(err.message) && count < 1,
  });
}

/** Every review write answers with the whole application; the cache and the queue are refreshed from the server's answer. */
function useReviewWrite<A>(
  sellerId: string,
  fn: (args: A) => Promise<Review>,
  doneKey: (args: A) => string,
) {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation<Review, Error, A>({
    mutationFn: fn,
    onSuccess: (review, args) => {
      done(doneKey(args));
      qc.setQueryData(reviewKey(sellerId), review);
      void qc.invalidateQueries({ queryKey: ["kyc-queue"] });
    },
    onError: (e) => {
      if (["stale_version", "not_reviewable"].includes(e.message))
        void qc.invalidateQueries({ queryKey: reviewKey(sellerId) });
    },
  });
}

export const useReviewDocument = (sellerId: string) =>
  useReviewWrite(sellerId, reviewDocument, () => "kyc.documentReviewed");
export const useReviewSeller = (sellerId: string) =>
  useReviewWrite(sellerId, reviewSeller, (a) =>
    a.decision === "approve"
      ? "kyc.sellerApproved"
      : a.decision === "reject"
        ? "kyc.sellerRejected"
        : "kyc.infoRequested",
  );
