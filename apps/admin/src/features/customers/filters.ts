// Filter state lives in the URL (docs/DESIGN.md section 2.4), same convention as
// ../trust/filters and ../grievances/filters.

export const PAGE_SIZE = 5;

export type CustomersSearch = {
  q?: string;
  page?: number;
};

export function parseCustomersSearch(search: Record<string, unknown>): CustomersSearch {
  const q = typeof search.q === "string" ? search.q : undefined;
  const page = Number(search.page);
  return {
    ...(q && q !== "" ? { q } : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
  };
}

export const offsetForPage = (page: number | undefined) => ((page ?? 1) - 1) * PAGE_SIZE;
