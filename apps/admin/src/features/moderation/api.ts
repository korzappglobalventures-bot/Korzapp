import { supabase } from "../../lib/supabase";
import {
  queuePageSchema,
  reviewProductSchema,
  type QueueCursor,
  type QueuePage,
  type ReviewProduct,
} from "./schema";

export class ModerationApiError extends Error {}
export const QUEUE_PAGE_SIZE = 25;

export async function fetchQueue(after: QueueCursor | null): Promise<QueuePage> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("moderation_queue", { p_limit: QUEUE_PAGE_SIZE, p_after: after });
  if (error) throw new ModerationApiError(error.message);
  return queuePageSchema.parse(data);
}

export async function fetchReviewProduct(productId: string): Promise<ReviewProduct> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("moderation_product", { p_product_id: productId });
  if (error) throw new ModerationApiError(error.message);
  return reviewProductSchema.parse(data);
}

export async function reviewProduct(args: {
  productId: string;
  decision: "approve" | "reject";
  reason: string | null;
  expectedVersion: number;
  idempotencyKey: string;
}): Promise<ReviewProduct> {
  const { data, error } = await supabase.schema("api").rpc("review_product", {
    p_product_id: args.productId,
    p_decision: args.decision,
    p_reason: args.reason,
    p_expected_version: args.expectedVersion,
    p_idempotency_key: args.idempotencyKey,
  });
  if (error) throw new ModerationApiError(error.message);
  return reviewProductSchema.parse(data);
}
