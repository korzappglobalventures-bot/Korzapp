import type { ProductSummary } from "../catalog/types";

// Validates api.recently_viewed_products into the card shape ProductList renders. No server-only import so a unit test can
// load it. A response that is not the documented shape throws; the rail catches that and shows nothing (it never breaks a page).

export class RecentlyViewedShapeError extends Error {
  constructor(what: string) {
    super(`unexpected ${what}`);
    this.name = "RecentlyViewedShapeError";
  }
}

type Json = Record<string, unknown>;
const rec = (v: unknown, what: string): Json => {
  if (typeof v !== "object" || v === null || Array.isArray(v))
    throw new RecentlyViewedShapeError(what);
  return v as Json;
};
const str = (v: unknown, what: string): string => {
  if (typeof v !== "string") throw new RecentlyViewedShapeError(what);
  return v;
};
const num = (v: unknown, what: string): number => {
  if (typeof v !== "number") throw new RecentlyViewedShapeError(what);
  return v;
};

export function parseItem(raw: unknown): ProductSummary {
  const i = rec(raw, "recently viewed item");
  const img = i["image"] == null ? null : rec(i["image"], "image");
  const cat = rec(i["category"], "category");
  const seller = rec(i["seller"], "seller");
  const alt = img?.["alt"];
  return {
    listingId: str(i["listing_id"], "listing_id"),
    productId: str(i["product_id"], "product_id"),
    slug: str(i["slug"], "slug"),
    title: str(i["title"], "title"),
    pricePaise: num(i["price_paise"], "price_paise"),
    mrpPaise: num(i["mrp_paise"], "mrp_paise"),
    inStock: i["in_stock"] === true,
    image: img
      ? { path: str(img["path"], "image.path"), alt: typeof alt === "string" ? alt : null }
      : null,
    category: {
      id: str(cat["id"], "category.id"),
      slug: str(cat["slug"], "category.slug"),
      name: str(cat["name"], "category.name"),
    },
    seller: {
      id: str(seller["id"], "seller.id"),
      displayName: str(seller["display_name"], "seller.display_name"),
      slug: str(seller["slug"], "seller.slug"),
    },
  };
}

export function parseRecentlyViewed(data: unknown): ProductSummary[] {
  const items = rec(data, "recently viewed response")["items"];
  if (!Array.isArray(items)) throw new RecentlyViewedShapeError("items");
  return items.map(parseItem);
}
