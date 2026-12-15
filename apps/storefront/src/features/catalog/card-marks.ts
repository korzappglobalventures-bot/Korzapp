import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { createAnonClient } from "../../lib/supabase/anon";
import { parseCardMarks } from "./card-mark";

// Verified Maker marks for one page of product cards: ONE read per page (api.maker_marks, migration 0123), never one per card, and
// never a column on the search read model. Cached like the ratings (minutes), so a revoked badge can show for about a minute, the
// same as the shop page. A failed read gives NO marks: the cards still render, they just show no mark.

const CHUNK = 100; // the function's limit

async function readChunk(slugs: string[]): Promise<unknown> {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog", "makers");
  const { data, error } = await createAnonClient()
    .schema("api")
    .rpc("maker_marks", { p_seller_slugs: slugs });
  if (error) throw new Error(`maker_marks failed: ${error.message}`); // thrown, so a failure is not cached
  return data;
}

/** Slugs of the sellers, out of those given, whose Verified Maker badge is valid now. Sorted slugs make the cache key stable. */
export async function getCardMarks(sellerSlugs: readonly string[]): Promise<Set<string>> {
  const slugs = [...new Set(sellerSlugs)].sort();
  const out = new Set<string>();
  for (let i = 0; i < slugs.length; i += CHUNK) {
    try {
      for (const s of parseCardMarks(await readChunk(slugs.slice(i, i + CHUNK)))) out.add(s);
    } catch {
      // no marks for this chunk; never an error page
    }
  }
  return out;
}
