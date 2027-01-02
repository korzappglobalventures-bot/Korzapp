// The queue's filters live in the URL (docs/DESIGN.md section 2.4, wave 1 operations-7), so going back from a
// ticket or reloading keeps them. Defaults (every open status, every ticket, every shop) are left out.
import {
  QUEUE_SCOPES,
  QUEUE_SORTS,
  TICKET_STATUSES,
  type QueueScope,
  type QueueSort,
  type TicketStatus,
} from "./schema";

export type SupportSearch = {
  status?: TicketStatus;
  scope?: Exclude<QueueScope, "all">;
  seller?: string;
  /** Left out for the default (newest first). */
  sort?: Exclude<QueueSort, "newest">;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseSupportSearch(search: Record<string, unknown>): SupportSearch {
  const status = TICKET_STATUSES.find((s) => s === search.status);
  const scope = QUEUE_SCOPES.find((s) => s === search.scope && s !== "all") as
    Exclude<QueueScope, "all"> | undefined;
  const seller =
    typeof search.seller === "string" && UUID.test(search.seller) ? search.seller : undefined;
  const sort = QUEUE_SORTS.find((s) => s === search.sort && s !== "newest") as
    Exclude<QueueSort, "newest"> | undefined;
  return {
    ...(status ? { status } : {}),
    ...(scope ? { scope } : {}),
    ...(seller ? { seller } : {}),
    ...(sort ? { sort } : {}),
  };
}
