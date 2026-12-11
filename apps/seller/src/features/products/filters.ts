// The status tabs of the seller's product list. Values are catalog.product statuses (migration 0007 CHECK); "all" has no value.
export const PRODUCT_STATUSES = [
  "draft",
  "in_review",
  "published",
  "paused",
  "rejected",
  "archived",
] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export interface ProductsSearch {
  status?: ProductStatus;
  q?: string;
}

/** TanStack Router validateSearch: drop anything that is not a known status or a plain short string. */
export function parseProductsSearch(raw: Record<string, unknown>): ProductsSearch {
  const out: ProductsSearch = {};
  if (
    typeof raw.status === "string" &&
    (PRODUCT_STATUSES as readonly string[]).includes(raw.status)
  )
    out.status = raw.status as ProductStatus;
  if (typeof raw.q === "string" && raw.q.trim() !== "") out.q = raw.q.trim().slice(0, 100);
  return out;
}

export const PRODUCTS_PAGE_SIZE = 25;
