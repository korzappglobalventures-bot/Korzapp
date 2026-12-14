import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { createAnonClient } from "../../lib/supabase/anon";
import { parseCardRatings, type CardRating } from "./card-rating";

// Ratings for one page of product cards: ONE read per page (api.product_ratings, migration 0105), never one per card. It reads
// reviews.rating_summary only, so it does not touch search.live_rows or any catalogue read. Cached like the catalogue reads
// (minutes, tags catalog and ratings), so a new rating shows within about a minute. A failed read gives NO ratings: the cards
// still render, they just show no stars.

const CHUNK = 100; // the function's limit

async function readChunk(ids: string[]): Promise<unknown> {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog", "ratings");
  const { data, error } = await createAnonClient()
    .schema("api")
    .rpc("product_ratings", { p_product_ids: ids });
  if (error) throw new Error(`product_ratings failed: ${error.message}`); // thrown, so a failure is not cached
  return data;
}

/** Product id -> rating, only for products that have published reviews. Sorted ids make the cache key stable. */
export async function getCardRatings(
  productIds: readonly string[],
): Promise<Map<string, CardRating>> {
  const ids = [...new Set(productIds)].sort();
  const out = new Map<string, CardRating>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    try {
      for (const [k, v] of parseCardRatings(await readChunk(ids.slice(i, i + CHUNK))))
        out.set(k, v);
    } catch {
      // no stars for this chunk; never an error page
    }
  }
  return out;
}
