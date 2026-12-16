import "server-only";
import { arr, bool, callRpc, num, optNum, optStr, rec, str } from "../../lib/rpc";
import type { SavedItem, WishlistCursor, WishlistPage } from "./types";

// Signed-in reads of the customer's saved list. Never cached (personal data); callers sit behind <Suspense>.

export const WISHLIST_PAGE_SIZE = 24;

function parseItem(raw: unknown): SavedItem {
  const i = rec(raw, "wishlist item");
  const productId = str(i["product_id"], "product_id");
  const savedAt = str(i["saved_at"], "saved_at");
  if (bool(i["unavailable"], "unavailable")) return { unavailable: true, productId, savedAt };
  const img = i["image"] == null ? null : rec(i["image"], "image");
  const seller = rec(i["seller"], "seller");
  return {
    unavailable: false,
    productId,
    savedAt,
    slug: str(i["slug"], "slug"),
    title: str(i["title"], "title"),
    pricePaise: num(i["price_paise"], "price_paise"),
    mrpPaise: optNum(i["mrp_paise"], "mrp_paise") ?? num(i["price_paise"], "price_paise"),
    inStock: bool(i["in_stock"], "in_stock"),
    image: img
      ? { path: str(img["path"], "image.path"), alt: optStr(img["alt"], "image.alt") }
      : null,
    seller: {
      id: str(seller["id"], "seller.id"),
      displayName: str(seller["display_name"], "seller.display_name"),
      slug: str(seller["slug"], "seller.slug"),
    },
    skuCount: num(i["sku_count"], "sku_count"),
    skuId: optStr(i["sku_id"], "sku_id"),
  };
}

export async function getWishlist(cursor: WishlistCursor | null): Promise<WishlistPage> {
  const o = rec(
    await callRpc("wishlist_list", {
      p_limit: WISHLIST_PAGE_SIZE,
      p_before_at: cursor?.beforeAt ?? null,
      p_before_id: cursor?.beforeId ?? null,
    }),
    "wishlist",
  );
  const next = o["next"] == null ? null : rec(o["next"], "next");
  return {
    total: num(o["total"], "total"),
    hasMore: bool(o["has_more"], "has_more"),
    next: next
      ? {
          beforeAt: str(next["before_at"], "before_at"),
          beforeId: str(next["before_id"], "before_id"),
        }
      : null,
    items: arr(o["items"], "items").map(parseItem),
  };
}

export async function getSavedProductIds(): Promise<string[]> {
  const o = rec(await callRpc("wishlist_product_ids"), "saved ids");
  return arr(o["product_ids"], "product_ids").map((x) => str(x, "product id"));
}
