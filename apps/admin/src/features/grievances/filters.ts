// Filter state lives in the URL (docs/DESIGN.md section 2.4), same convention as
// ../sellers/filters and ../catalog-waves/filters.

export const PAGE_SIZE = 5;

const TAB_VALUES = ["open", "ack_due", "nch_escalated", "resolved", "closed"] as const;
export type GrievanceTabFilter = (typeof TAB_VALUES)[number];

export type GrievancesSearch = {
  tab?: GrievanceTabFilter;
  page?: number;
};

export function parseGrievancesSearch(search: Record<string, unknown>): GrievancesSearch {
  const tab = TAB_VALUES.find((t) => t === search.tab);
  const page = Number(search.page);
  return {
    ...(tab ? { tab } : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
  };
}

export const offsetForPage = (page: number | undefined) => ((page ?? 1) - 1) * PAGE_SIZE;
