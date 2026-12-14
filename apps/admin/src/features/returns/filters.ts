// Filter state lives in the URL (docs/DESIGN.md section 2.4), same convention as
// ../delivery-exceptions/filters.
import type { ReturnFilter } from "./mock";

export const PAGE_SIZE = 10;

const FILTER_VALUES: ReturnFilter[] = [
  "awaiting_pickup",
  "qc_pending",
  "claim_open",
  "refunded",
  "closed",
];

export type ReturnsSearch = { filter?: ReturnFilter; page?: number };

export function parseReturnsSearch(search: Record<string, unknown>): ReturnsSearch {
  const filter = FILTER_VALUES.find((f) => f === search.filter);
  const page = Number(search.page);
  return {
    ...(filter ? { filter } : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
  };
}

export const offsetForPage = (page: number | undefined) => ((page ?? 1) - 1) * PAGE_SIZE;
