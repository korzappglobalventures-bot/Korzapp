// The queue's filters live in the URL (docs/DESIGN.md section 2.4, wave 1 operations-7), so going back from a
// ticket or reloading keeps them. Defaults (every open status, every ticket, every shop) are left out.
import { QUEUE_SCOPES, TICKET_STATUSES, type QueueScope, type TicketStatus } from "./schema";

export type SupportSearch = {
  status?: TicketStatus;
  scope?: Exclude<QueueScope, "all">;
  seller?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseSupportSearch(search: Record<string, unknown>): SupportSearch {
  const status = TICKET_STATUSES.find((s) => s === search.status);
  const scope = QUEUE_SCOPES.find((s) => s === search.scope && s !== "all") as
    Exclude<QueueScope, "all"> | undefined;
  const seller =
    typeof search.seller === "string" && UUID.test(search.seller) ? search.seller : undefined;
  return {
    ...(status ? { status } : {}),
    ...(scope ? { scope } : {}),
    ...(seller ? { seller } : {}),
  };
}
