import { z } from "zod";

export const REVIEW_STATUSES = ["pending", "published", "rejected", "removed"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

const cursor = z.object({ created_at: z.string(), id: z.string() });
export type Cursor = z.infer<typeof cursor>;

/** api.seller_reviews (migration 0077): the shop's own reviews, any status. The reviewer is a first name only. */
export const reviewSchema = z.object({
  id: z.string(),
  product_id: z.string(),
  product_title: z.string(),
  rating: z.number(),
  title: z.string().nullish(),
  body: z.string().nullish(),
  language: z.string().nullish(),
  status: z.string(),
  created_at: z.string(),
  seller_reply: z.string().nullish(),
  seller_replied_at: z.string().nullish(),
  reviewer: z.string().nullish(),
});
export const reviewsPageSchema = z.object({
  items: z.array(reviewSchema),
  next: cursor.nullable(),
});

/** One published answer under a question (0272): first name only, no name for staff, never a user id. */
export const answerItemSchema = z.object({
  id: z.string(),
  body: z.string(),
  answered_at: z.string(),
  answerer_type: z.enum(["seller", "customer", "staff"]),
  answered_by_name: z.string().nullable(),
});

/** api.seller_questions: published questions on the shop's products; `answers` is the number of published answers, `answer_items` the answers themselves (0272). */
export const questionSchema = z.object({
  id: z.string(),
  product_id: z.string(),
  product_title: z.string(),
  body: z.string(),
  created_at: z.string(),
  answers: z.number(),
  answer_items: z.array(answerItemSchema).default([]),
});
export const questionsPageSchema = z.object({
  items: z.array(questionSchema),
  next: cursor.nullable(),
});

export type Review = z.infer<typeof reviewSchema>;
export type ReviewsPage = z.infer<typeof reviewsPageSchema>;
export type Question = z.infer<typeof questionSchema>;
export type AnswerItem = z.infer<typeof answerItemSchema>;
export type QuestionsPage = z.infer<typeof questionsPageSchema>;
