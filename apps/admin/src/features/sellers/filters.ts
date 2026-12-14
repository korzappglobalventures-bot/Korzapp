// Filter state lives in the URL (docs/DESIGN.md section 2.4), same convention as
// ../returns/filters and ../delivery-exceptions/filters.
import type { SellerSegment, SellerStatus } from "./mock";

export const PAGE_SIZE = 5;

const TABS = ["directory", "success"] as const;
export type SellersTab = (typeof TABS)[number];

const STATUS_VALUES: SellerStatus[] = [
  "approved",
  "live",
  "warned",
  "on_hold",
  "suspended",
  "closed",
];
const SEGMENT_VALUES: SellerSegment[] = ["A", "B", "C"];

export type SellersSearch = {
  tab?: SellersTab;
  status?: SellerStatus;
  segment?: SellerSegment;
  q?: string;
  page?: number;
};

export function parseSellersSearch(search: Record<string, unknown>): SellersSearch {
  const tab = TABS.find((t) => t === search.tab);
  const status = STATUS_VALUES.find((s) => s === search.status);
  const segment = SEGMENT_VALUES.find((s) => s === search.segment);
  const q = typeof search.q === "string" && search.q.trim() !== "" ? search.q : undefined;
  const page = Number(search.page);
  return {
    ...(tab ? { tab } : {}),
    ...(status ? { status } : {}),
    ...(segment ? { segment } : {}),
    ...(q ? { q } : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
  };
}

export const offsetForPage = (page: number | undefined) => ((page ?? 1) - 1) * PAGE_SIZE;
