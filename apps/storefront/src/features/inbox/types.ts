export const INBOX_KINDS = [
  "order_confirmed",
  "order_cancelled",
  "order_packed",
  "order_out_for_delivery",
  "order_delivered",
  "return_update",
  "ticket_reply",
] as const;
export type InboxKind = (typeof INBOX_KINDS)[number];

export type InboxEntity = "order" | "return" | "ticket";

export type InboxItem = {
  id: string;
  kind: InboxKind;
  entityType: InboxEntity;
  entityId: string;
  /** Scalars the database wrote: order_no, shop, ticket_no, code, status. Plain text, never HTML. */
  params: Record<string, string>;
  createdAt: string;
  read: boolean;
};

export type InboxCursor = { created_at: string; id: string };
export type InboxPage = { items: InboxItem[]; next: InboxCursor | null; unreadCount: number };
