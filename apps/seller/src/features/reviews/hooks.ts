import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { answerQuestion, fetchQuestions, fetchReviews, replyToReview } from "./api";
import type { Cursor, ReviewStatus } from "./schema";

export const useSellerReviews = (status: ReviewStatus | null) =>
  useInfiniteQuery({
    queryKey: ["seller-reviews", "reviews", status],
    queryFn: ({ pageParam }) => fetchReviews(status, pageParam),
    initialPageParam: null as Cursor | null,
    getNextPageParam: (last) => last.next,
    retry: false,
  });

export const useSellerQuestions = (unansweredOnly: boolean) =>
  useInfiniteQuery({
    queryKey: ["seller-reviews", "questions", unansweredOnly],
    queryFn: ({ pageParam }) => fetchQuestions(unansweredOnly, pageParam),
    initialPageParam: null as Cursor | null,
    getNextPageParam: (last) => last.next,
    retry: false,
  });

export function useReply() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { reviewId: string; reply: string }) => replyToReview(a.reviewId, a.reply),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["seller-reviews"] }),
  });
}

export function useAnswer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { questionId: string; body: string }) => answerQuestion(a.questionId, a.body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["seller-reviews"] }),
  });
}
