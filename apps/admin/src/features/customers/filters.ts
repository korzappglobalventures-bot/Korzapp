// Filter state lives in the URL (docs/DESIGN.md section 2.4). The directory reads api.admin_customers_list (0127, C-131).
export const CUSTOMER_STATUSES = ["active", "suspended", "deletion_requested", "erased"] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

export const CUSTOMER_SORTS = ["newest", "name"] as const;
export type CustomerSort = (typeof CUSTOMER_SORTS)[number];

export const CUSTOMERS_PAGE_SIZE = 25;
export const CUSTOMERS_SEARCH_MAX = 80;
export const NAME_PREFIX_MIN = 3;

export type CustomersSearch = {
  q?: string;
  status?: CustomerStatus;
  sort?: CustomerSort;
};

export function parseCustomersSearch(search: Record<string, unknown>): CustomersSearch {
  const status = CUSTOMER_STATUSES.find((s) => s === search.status);
  const sort = CUSTOMER_SORTS.find((s) => s === search.sort);
  const q =
    typeof search.q === "string" && search.q.trim() !== ""
      ? search.q.trim().slice(0, CUSTOMERS_SEARCH_MAX)
      : undefined;
  return {
    ...(q ? { q } : {}),
    ...(status ? { status } : {}),
    ...(sort && sort !== "newest" ? { sort } : {}),
  };
}

export type SearchKind = "id" | "phone" | "order" | "ticket" | "grievance" | "name";
export type SearchProblem = "phone_incomplete" | "name_too_short";

/**
 * The same split the database makes (0127), so a search that the server would refuse is refused here first and costs
 * neither a call nor a place in the staff member's hourly limit. The server stays the judge; this only saves a round trip.
 */
export function classifySearch(raw: string): { kind: SearchKind } | { problem: SearchProblem } {
  const q = raw.trim();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q))
    return { kind: "id" };
  if (/^[+0-9][0-9 ()+-]*$/.test(q)) {
    const d = q.replace(/\D/g, "");
    const ok =
      /^[6-9][0-9]{9}$/.test(d) || /^91[6-9][0-9]{9}$/.test(d) || /^0[6-9][0-9]{9}$/.test(d);
    return ok ? { kind: "phone" } : { problem: "phone_incomplete" };
  }
  const u = q.toUpperCase();
  if (/^KZ-[0-9A-F]{10}$/.test(u)) return { kind: "order" };
  if (/^T-[0-9]{4}-[0-9]{6}$/.test(u)) return { kind: "ticket" };
  if (/^GRV-[0-9]{4}-[0-9]{6}$/.test(u)) return { kind: "grievance" };
  return q.length >= NAME_PREFIX_MIN ? { kind: "name" } : { problem: "name_too_short" };
}
