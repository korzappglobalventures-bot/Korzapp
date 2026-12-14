import { z } from "zod";

export const REVIEW_KINDS = ["review", "question", "answer"] as const;
export const REVIEW_MODES = ["pending", "published", "reported"] as const;
export type ReviewMode = (typeof REVIEW_MODES)[number];
export type ReviewKind = (typeof REVIEW_KINDS)[number];

/** api.review_moderation_queue (migration 0077). One shape for the three kinds; the fields a kind does not have are absent. */
export const queueItemSchema = z.object({
  id: z.string(),
  product_id: z.string(),
  product_title: z.string(),
  body: z.string().nullish(),
  created_at: z.string(),
  own_content: z.boolean().nullish(),
  // review
  rating: z.number().nullish(),
  title: z.string().nullish(),
  language: z.string().nullish(),
  verified_purchase: z.boolean().nullish(),
  media_count: z.number().nullish(),
  // reported tab (api.review_reports_queue, migration 0106): counts, reasons and note text only, never who reported
  report_count: z.number().nullish(),
  reasons: z.record(z.string(), z.number()).nullish(),
  notes: z.array(z.string()).nullish(),
  last_reported_at: z.string().nullish(),
  reviewer: z.string().nullish(),
  // question
  asker: z.string().nullish(),
  // answer
  question_id: z.string().nullish(),
  question: z.string().nullish(),
  answerer_type: z.string().nullish(),
});

export const cursorSchema = z.object({ created_at: z.string(), id: z.string() });

export const queueSchema = z.object({
  kind: z.string().optional(),
  total: z.number(),
  items: z.array(queueItemSchema),
  next: cursorSchema.nullable(),
});

export type QueueItem = z.infer<typeof queueItemSchema>;
export type QueueCursor = z.infer<typeof cursorSchema>;
export type Queue = z.infer<typeof queueSchema>;
