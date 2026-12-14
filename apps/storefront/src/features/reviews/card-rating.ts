// The rating shown on a product card (migration 0106, api.product_ratings). Pure, so it can be unit-tested; no server-only import.
import type { ReviewsT } from "./reviews-t";

export type CardRating = { average: number; count: number };

/** Props for ProductCard's `rating`. Only a product with published reviews has one: there is never a "0 stars" card. */
export function toCardRatingProps(
  t: ReviewsT,
  r: CardRating | undefined,
): { average: string; count: string; label: string } | undefined {
  if (!r || !Number.isFinite(r.average) || !Number.isFinite(r.count) || r.count < 1)
    return undefined;
  const average = r.average.toFixed(1);
  return { average, count: String(r.count), label: t("card.stars", { average, count: r.count }) };
}

/** Parse the api.product_ratings answer; anything that is not a well-formed row is dropped, never guessed. */
export function parseCardRatings(raw: unknown): Map<string, CardRating> {
  const out = new Map<string, CardRating>();
  if (!Array.isArray(raw)) return out;
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const o = row as Record<string, unknown>;
    const id = o["product_id"];
    const count = Number(o["count"]);
    const average = Number(o["average"]);
    if (
      typeof id === "string" &&
      Number.isFinite(count) &&
      count >= 1 &&
      Number.isFinite(average)
    ) {
      out.set(id, { average, count });
    }
  }
  return out;
}
