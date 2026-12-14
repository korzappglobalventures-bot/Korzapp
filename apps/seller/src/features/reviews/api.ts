import { supabase } from "../../lib/supabase";
import {
  questionsPageSchema,
  reviewsPageSchema,
  type Cursor,
  type QuestionsPage,
  type ReviewsPage,
  type ReviewStatus,
} from "./schema";

export class ReviewsApiError extends Error {}
export const REVIEWS_PAGE_SIZE = 20;

export async function fetchReviews(
  status: ReviewStatus | null,
  after: Cursor | null,
): Promise<ReviewsPage> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_reviews", { p_limit: REVIEWS_PAGE_SIZE, p_after: after, p_status: status });
  if (error) throw new ReviewsApiError(error.message);
  return reviewsPageSchema.parse(data);
}

export async function fetchQuestions(
  unansweredOnly: boolean,
  after: Cursor | null,
): Promise<QuestionsPage> {
  const { data, error } = await supabase.schema("api").rpc("seller_questions", {
    p_limit: REVIEWS_PAGE_SIZE,
    p_after: after,
    p_unanswered_only: unansweredOnly,
  });
  if (error) throw new ReviewsApiError(error.message);
  return questionsPageSchema.parse(data);
}

export async function replyToReview(reviewId: string, reply: string): Promise<void> {
  const { error } = await supabase
    .schema("api")
    .rpc("seller_reply_review", { p_review_id: reviewId, p_reply: reply });
  if (error) throw new ReviewsApiError(error.message);
}

export async function answerQuestion(questionId: string, body: string): Promise<void> {
  const { error } = await supabase
    .schema("api")
    .rpc("answer_question", { p_question_id: questionId, p_body: body, p_answerer_type: "seller" });
  if (error) throw new ReviewsApiError(error.message);
}
