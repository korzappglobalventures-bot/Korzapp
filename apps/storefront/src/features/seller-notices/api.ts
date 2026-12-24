import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { createAnonClient } from "../../lib/supabase/anon";

export interface ReadyBy {
  from: string;
  to: string;
  capacityFullToday: boolean;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Parses api.product_ready_by (0230). Anything unexpected is "no line": this never breaks the product page. */
export function parseReadyBy(data: unknown): ReadyBy | null {
  if (typeof data !== "object" || data === null) return null;
  const o = data as Record<string, unknown>;
  const from = o["ready_by_from"];
  const to = o["ready_by_to"];
  if (typeof from !== "string" || typeof to !== "string" || !DAY.test(from) || !DAY.test(to))
    return null;
  return { from, to, capacityFullToday: o["capacity_full_today"] === true };
}

/** The ready-by dates of a made-to-order product; null for anything else or on any failure. Cached for a minute or so (the date rolls at midnight IST). */
export async function getReadyBy(productId: string): Promise<ReadyBy | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog", `ready-by:${productId}`);
  const { data, error } = await createAnonClient()
    .schema("api")
    .rpc("product_ready_by", { p_product_id: productId });
  if (error) return null;
  return parseReadyBy(data);
}
