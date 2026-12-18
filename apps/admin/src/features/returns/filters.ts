// Filter state lives in the URL (docs/DESIGN.md section 2.4). The queue reads api.admin_returns_queue (0121, C-125).
export const RETURN_GROUPS = ["needs_answer", "in_progress", "rejected", "closed", "all"] as const;
export type ReturnGroup = (typeof RETURN_GROUPS)[number];

export const DEFAULT_GROUP: ReturnGroup = "needs_answer";
export const RETURNS_PAGE_SIZE = 25;
export const RETURNS_SEARCH_MAX = 40;
export const REASON_MIN = 3;
export const REASON_MAX = 300;

/** `overdue` shows only returns whose refund is past its timer (migration 0135); it ignores `group`. `group` is left out of the URL when it is the default tab. */
export type ReturnsSearch = { group?: ReturnGroup; q?: string; overdue?: true; seller?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseReturnsSearch(search: Record<string, unknown>): ReturnsSearch {
  const group = RETURN_GROUPS.find((g) => g === search.group);
  const q =
    typeof search.q === "string" && search.q.trim() !== ""
      ? search.q.trim().slice(0, RETURNS_SEARCH_MAX)
      : undefined;
  const seller =
    typeof search.seller === "string" && UUID.test(search.seller) ? search.seller : undefined;
  const overdue = search.overdue === true || search.overdue === "true";
  // The overdue filter looks across every group, so a group next to it is dropped.
  return {
    ...(overdue ? { overdue: true as const } : {}),
    ...(!overdue && group && group !== DEFAULT_GROUP ? { group } : {}),
    ...(q ? { q } : {}),
    ...(seller ? { seller } : {}),
  };
}
