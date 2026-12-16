import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { createAnonClient } from "../../lib/supabase/anon";
import { parseRankDisclosure, type RankDisclosure } from "./ranking";

/** The signals that really order search results now (public read, cached for minutes). Throws on any failure: the page must not guess. */
export async function getRankDisclosure(): Promise<RankDisclosure> {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog", "search");
  const { data, error } = await createAnonClient().schema("api").rpc("get_ranking_disclosure");
  if (error) throw new Error(`get_ranking_disclosure failed: ${error.message}`);
  return parseRankDisclosure(data);
}
