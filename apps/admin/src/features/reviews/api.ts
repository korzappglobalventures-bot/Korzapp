import { supabase } from "../../lib/supabase";
import { queueSchema, type Queue, type QueueCursor, type ReviewKind } from "./schema";

/** PostgREST errors carry the machine code in `message`. */
export class ReviewsApiError extends Error {}
export const REVIEWS_PAGE_SIZE = 25;

export async function fetchQueue(kind: ReviewKind, after: QueueCursor | null): Promise<Queue> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("review_moderation_queue", { p_kind: kind, p_limit: REVIEWS_PAGE_SIZE, p_after: after });
  if (error) throw new ReviewsApiError(error.message);
  return queueSchema.parse(data);
}

/**
 * publish and reject work on a pending item. `remove` (on a published one) is accepted by the RPC but is not offered in the
 * screen: no read lists published items yet (DBSCHEMA C-79).
 */
export async function moderate(a: {
  kind: ReviewKind;
  id: string;
  action: "publish" | "reject";
  reason: string | null;
}): Promise<void> {
  const { error } = await supabase.schema("api").rpc("review_moderate", {
    p_kind: a.kind,
    p_id: a.id,
    p_action: a.action,
    p_reason: a.reason,
  });
  if (error) throw new ReviewsApiError(error.message);
}
