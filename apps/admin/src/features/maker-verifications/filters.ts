// The queue tabs are the statuses api.maker_verification_queue accepts (migration 0105). The active tab lives in the URL (DESIGN 2.4).
export const MAKER_STATUSES = ["pending", "passed", "failed", "revoked"] as const;
export type MakerStatusTab = (typeof MAKER_STATUSES)[number];

export const MAKER_PAGE_SIZE = 25;

export type MakerSearch = { status?: MakerStatusTab };

export function parseMakerSearch(search: Record<string, unknown>): MakerSearch {
  const status = MAKER_STATUSES.find((s) => s === search.status);
  return status && status !== "pending" ? { status } : {};
}

export const activeTab = (search: MakerSearch): MakerStatusTab => search.status ?? "pending";
