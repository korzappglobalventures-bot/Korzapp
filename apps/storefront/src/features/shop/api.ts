import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { createAnonClient } from "../../lib/supabase/anon";
import { CatalogError, arr, bool, optStr, parseProductItem, rec, str } from "../catalog/api";
import { PAGE_SIZE } from "../catalog/paths";
import { parsePickupHours } from "../seller-notices/pickup-hours";
import type { ShopSort } from "./params";
import type { Shop, ShopProductsPage } from "./types";

// Public shop reads (0100). Same pattern as the catalogue reads: `use cache` ('minutes' = revalidate
// 1 min, expire 1 h), tagged so a change can revalidate them. A failing RPC THROWS (error boundary);
// the only soft failure is `not_found`, returned as null. The database answers an unknown slug and a
// hidden (not approved) seller identically, so null never tells the two apart.

function parseShop(data: unknown): Shop {
  const o = rec(data, "shop response");
  return {
    slug: str(o["slug"], "shop.slug"),
    displayName: str(o["display_name"], "shop.display_name"),
    logoPath: optStr(o["logo_path"], "shop.logo_path"),
    description: optStr(o["description"], "shop.description"),
    makerStory: optStr(o["maker_story"], "shop.maker_story"),
    city: optStr(o["city"], "shop.city"),
    verifiedMaker: bool(o["verified_maker"], "shop.verified_maker"),
    holiday: parseHoliday(o["holiday"]),
    pickupHours: parsePickupHours(o["pickup_hours"]),
  };
}

// Migration 0233. Absent (an older database) or malformed means no notice: this never breaks the shop page.
function parseHoliday(v: unknown): Shop["holiday"] {
  if (typeof v !== "object" || v === null) return null;
  const h = v as Record<string, unknown>;
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const from = h["from_day"];
  const to = h["to_day"];
  if (typeof from !== "string" || typeof to !== "string" || !day.test(from) || !day.test(to))
    return null;
  const m = h["message"];
  return { fromDay: from, toDay: to, message: typeof m === "string" && m.trim() ? m : null };
}

export async function getShop(slug: string): Promise<Shop | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog", `shop:${slug}`);

  const { data, error } = await createAnonClient().schema("api").rpc("get_shop", { p_slug: slug });
  if (error) {
    if (error.message === "not_found") return null;
    throw new CatalogError(`get_shop failed: ${error.message}`);
  }
  return parseShop(data);
}

/** One page of a shop's products. Null when the shop is unknown or hidden. `after` is the cursor of the previous page. */
export async function getShopProducts(opts: {
  slug: string;
  sort: ShopSort;
  after?: string | undefined;
}): Promise<ShopProductsPage | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog", `shop:${opts.slug}`);

  const { data, error } = await createAnonClient()
    .schema("api")
    .rpc("list_shop_products", {
      p_slug: opts.slug,
      p_sort: opts.sort,
      p_limit: PAGE_SIZE,
      p_after: opts.after ?? null,
    });
  if (error) {
    if (error.message === "not_found") return null;
    throw new CatalogError(`list_shop_products failed: ${error.message}`);
  }
  const o = rec(data, "shop products response");
  return {
    items: arr(o["items"], "items").map(parseProductItem),
    nextCursor: optStr(o["next_cursor"], "next_cursor"),
  };
}

export type ShopRating = { count: number; average: number | null };

/** Published-review count and average over all of a shop's products (0223). Null when the shop is unknown or hidden or the read fails: the rating is a nicety, never a reason to break the page. */
export async function getShopRating(slug: string): Promise<ShopRating | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog", `shop:${slug}`);

  const { data, error } = await createAnonClient()
    .schema("api")
    .rpc("get_shop_rating", { p_slug: slug });
  if (error) return null;
  return parseShopRating(data);
}

export function parseShopRating(data: unknown): ShopRating | null {
  if (typeof data !== "object" || data === null) return null;
  const o = data as Record<string, unknown>;
  const count = o["count"];
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0) return null;
  const avg = o["average"];
  if (count === 0) return { count: 0, average: null };
  if (typeof avg !== "number" || avg < 1 || avg > 5) return null;
  return { count, average: avg };
}
