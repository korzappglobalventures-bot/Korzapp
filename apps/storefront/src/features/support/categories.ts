/**
 * Ticket categories offered on the help page. DRAFT: the real list is [TBD - client] (DBSCHEMA 19). The database only checks the
 * slug shape (lowercase letters, digits, underscore), so extending this list needs no migration, only a message key in each
 * language (`support.categories.<slug>`).
 */
export const TICKET_CATEGORIES = [
  "order",
  "delivery",
  "payment_refund",
  "product",
  "account",
  "other",
] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

export function isTicketCategory(v: unknown): v is TicketCategory {
  return typeof v === "string" && (TICKET_CATEGORIES as readonly string[]).includes(v);
}

export const TICKET_STATUSES = [
  "open",
  "pending_customer",
  "pending_seller",
  "pending_internal",
  "resolved",
  "closed",
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
