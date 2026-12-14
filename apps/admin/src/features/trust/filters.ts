// Filter state lives in the URL (docs/DESIGN.md section 2.4), same convention as
// ../grievances/filters and ../catalog-waves/filters.

export const PAGE_SIZE = 5;

const TAB_VALUES = ["all", "cod_abuse", "return_abuse", "fake_review", "linked_accounts"] as const;
export type TrustTabFilter = (typeof TAB_VALUES)[number];

export type TrustSearch = {
  tab?: TrustTabFilter;
  page?: number;
};

export function parseTrustSearch(search: Record<string, unknown>): TrustSearch {
  const tab = TAB_VALUES.find((t) => t === search.tab);
  const page = Number(search.page);
  return {
    ...(tab && tab !== "all" ? { tab } : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
  };
}

export const offsetForPage = (page: number | undefined) => ((page ?? 1) - 1) * PAGE_SIZE;
