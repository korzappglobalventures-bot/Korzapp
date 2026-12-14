import { supabase } from "../../lib/supabase";
import {
  queueSchema,
  type Queue,
  type QueueCursor,
  type ReviewKind,
  type ReviewMode,
} from "./schema";

/** PostgREST errors carry the machine code in `message`. */
export class ReviewsApiError extends Error {}
export const REVIEWS_PAGE_SIZE = 25;

/** `pending` is the moderation queue (oldest first); `published` lists live content (newest first) so it can be removed. */
export async function fetchQueue(
  kind: ReviewKind,
  mode: ReviewMode,
  after: QueueCursor | null,
): Promise<Queue> {
  const { data, error } = await supabase
    .schema("api")
    .rpc(mode === "published" ? "review_moderation_published" : "review_moderation_queue", {
      p_kind: kind,
      p_limit: REVIEWS_PAGE_SIZE,
      p_after: after,
    });
  if (error) throw new ReviewsApiError(error.message);
  return queueSchema.parse(data);
}

/** publish and reject work on a pending item; `remove` works on a published one (migration 0086 lists those). */
export async function moderate(a: {
  kind: ReviewKind;
  id: string;
  action: "publish" | "reject" | "remove";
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
