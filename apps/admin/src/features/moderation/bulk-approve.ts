import { fetchReviewProduct, reviewProduct } from "./api";

export type ApproveResult = "approved" | "skipped" | "failed";

export interface ApproveItem {
  id: string;
  title: string;
  result: ApproveResult;
  /** The server's word for why it was not approved (`maker_checker`, `incomplete`, `not_reviewable` ...), or a short code of ours. */
  reason?: string | undefined;
}

export interface ApproveSummary {
  items: ApproveItem[];
  approved: number;
  skipped: number;
  failed: number;
}

/**
 * Approves many listings with the SAME call as the button on one listing (`review_product`, decision approve), each read fresh first so the version
 * is current and a product that is no longer in review is left alone. One after the other: a refusal (not your own seller, something incomplete)
 * is reported for that product and the next one still runs. Rejecting is never done in bulk (it needs a reason the seller reads).
 */
export async function approveMany(
  ids: string[],
  opts: {
    onProgress?: (done: number, total: number) => void;
    read?: typeof fetchReviewProduct;
    decide?: typeof reviewProduct;
  } = {},
): Promise<ApproveSummary> {
  const read = opts.read ?? fetchReviewProduct;
  const decide = opts.decide ?? reviewProduct;
  const unique = [...new Set(ids)];
  const items: ApproveItem[] = [];
  for (const id of unique) {
    let title = id;
    try {
      const p = await read(id);
      title = p.title;
      if (p.status !== "in_review") {
        items.push({ id, title, result: "skipped", reason: "not_reviewable" });
      } else {
        await decide({
          productId: id,
          decision: "approve",
          reason: null,
          expectedVersion: p.version,
          idempotencyKey: `bulk-approve-${id}-${p.version}`,
        });
        items.push({ id, title, result: "approved" });
      }
    } catch (e) {
      items.push({
        id,
        title,
        result: "failed",
        reason: e instanceof Error ? e.message : "unknown",
      });
    }
    opts.onProgress?.(items.length, unique.length);
  }
  const n = (r: ApproveResult) => items.filter((i) => i.result === r).length;
  return { items, approved: n("approved"), skipped: n("skipped"), failed: n("failed") };
}
