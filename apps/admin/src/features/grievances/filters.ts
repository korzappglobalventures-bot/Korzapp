// Filter state lives in the URL (docs/DESIGN.md section 2.4), same convention as
// ../sellers/filters and ../catalog-waves/filters. The list is keyset-paged by the server
// (api.grievance_queue), so only the tab is kept in the URL.
import type { GrievanceStatus } from "./schema";

const TAB_VALUES = ["open", "ack_due", "nch_escalated", "resolved", "closed"] as const;
export type GrievanceTabFilter = (typeof TAB_VALUES)[number];

export type GrievancesSearch = {
  tab?: GrievanceTabFilter;
};

export function parseGrievancesSearch(search: Record<string, unknown>): GrievancesSearch {
  const tab = TAB_VALUES.find((t) => t === search.tab);
  return tab ? { tab } : {};
}

/** The queue status each tab asks for; null = every open status (received, acknowledged, investigating, escalated). */
export const STATUS_FOR_TAB: Record<GrievanceTabFilter, GrievanceStatus | null> = {
  open: null,
  ack_due: "received",
  nch_escalated: "escalated",
  resolved: "resolved",
  closed: "rejected",
};
