import "server-only";
import { callRpc } from "../../lib/rpc";
import { createClient } from "../../lib/supabase/server";
import type { ProductSummary } from "../catalog/types";
import { parseRecentlyViewed } from "./parse";

// Signed-in read of the customer's browsing history. Never cached (personal data); callers sit behind <Suspense>.
export const RAIL_SIZE = 12;

/**
 * The rail's products, newest first. Returns [] for a signed-out visitor (no RPC call) and for ANY failure: a history rail
 * is a nicety and must never break the page it sits on.
 */
export async function getRecentlyViewed(excludeProductId?: string): Promise<ProductSummary[]> {
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getClaims();
    if (!data?.claims) return [];
    return parseRecentlyViewed(
      await callRpc("recently_viewed_products", {
        p_limit: RAIL_SIZE,
        p_exclude_product_id: excludeProductId ?? null,
      }),
    );
  } catch {
    return [];
  }
}
