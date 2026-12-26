import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { createAnonClient } from "../../lib/supabase/anon";
import { EMPTY_HOME, parseHomeContent, type HomeContent } from "./parse";
import { unstable_rethrow } from "next/navigation";

// Public home page content: active banners and curated collections (migration 0092). Display data only: price and stock are
// recomputed at cart and checkout. Shared between visitors ('minutes' = revalidate 1 min) and tagged `cms:home` plus one
// `collection:{id}` per collection (docs/05 section 9). It THROWS inside the cache (a failure must not be cached as "empty"),
// and getHomeContent turns any failure into "no CMS sections": banners and rails are decoration, the page still works without.

async function fetchHomeContent(): Promise<HomeContent> {
  "use cache";
  cacheLife("minutes");
  cacheTag("cms:home");
  const { data, error } = await createAnonClient().schema("api").rpc("get_home_content");
  if (error) throw new Error(`get_home_content failed: ${error.message}`);
  const content = parseHomeContent(data);
  cacheTag(...content.collections.map((c) => `collection:${c.id}`));
  return content;
}

export async function getHomeContent(): Promise<HomeContent> {
  try {
    return await fetchHomeContent();
  } catch (e) {
    // Next.js aborts a cached read when a prerender ends; that is not a failure to log or to show.
    unstable_rethrow(e);
    console.error("home content failed", e instanceof Error ? e.message : e);
    return EMPTY_HOME;
  }
}
