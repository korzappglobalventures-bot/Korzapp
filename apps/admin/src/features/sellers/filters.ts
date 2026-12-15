// Filter state lives in the URL (docs/DESIGN.md section 2.4). The directory shows the post-KYC statuses only (api.admin_sellers_list, 0111);
// applications still in KYC are in the KYC queue (../kyc).
export const SELLER_STATUSES = [
  "approved",
  "live",
  "warned",
  "on_hold",
  "suspended",
  "closed",
] as const;
export type SellerStatus = (typeof SELLER_STATUSES)[number];

export const SELLER_SEGMENTS = ["A", "B", "C"] as const;
export type SellerSegment = (typeof SELLER_SEGMENTS)[number];

export const SELLER_SORTS = ["newest", "name"] as const;
export type SellerSort = (typeof SELLER_SORTS)[number];

export const SELLERS_PAGE_SIZE = 25;
export const SELLERS_SEARCH_MAX = 80;

export type SellersSearch = {
  q?: string;
  status?: SellerStatus;
  segment?: SellerSegment;
  sort?: SellerSort;
};

export function parseSellersSearch(search: Record<string, unknown>): SellersSearch {
  const status = SELLER_STATUSES.find((s) => s === search.status);
  const segment = SELLER_SEGMENTS.find((s) => s === search.segment);
  const sort = SELLER_SORTS.find((s) => s === search.sort);
  const q =
    typeof search.q === "string" && search.q.trim() !== ""
      ? search.q.trim().slice(0, SELLERS_SEARCH_MAX)
      : undefined;
  return {
    ...(q ? { q } : {}),
    ...(status ? { status } : {}),
    ...(segment ? { segment } : {}),
    ...(sort && sort !== "newest" ? { sort } : {}),
  };
}
