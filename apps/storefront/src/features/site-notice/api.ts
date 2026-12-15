import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { createAnonClient } from "../../lib/supabase/anon";
import { parseNotice, type SiteNotice } from "./parse";

// Public site notice (migration 0119). Shared between visitors and revalidated every minute ('minutes'), so a change by staff shows
// within about a minute (plus the one page view that triggers the refresh). It THROWS inside the cache (a failure must not be cached
// as "no notice"); getSiteNotice turns any failure into "no notice": the notice never blocks or breaks a page.

async function fetchNotice(): Promise<SiteNotice | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag("site:notice");
  const { data, error } = await createAnonClient().schema("api").rpc("get_site_notice");
  if (error) throw new Error(`get_site_notice failed: ${error.message}`);
  return parseNotice(data);
}

export async function getSiteNotice(): Promise<SiteNotice | null> {
  try {
    return await fetchNotice();
  } catch (e) {
    console.error("site notice failed", e instanceof Error ? e.message : e);
    return null;
  }
}
