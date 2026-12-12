import type { TicketStatus } from "./categories";

export type TicketItem = {
  id: string;
  ticketNo: string;
  category: string;
  subject: string;
  status: TicketStatus;
  orderId: string | null;
  orderNo: string | null;
  createdAt: string;
};

export type TicketsPage = { items: TicketItem[]; next: { createdAt: string; id: string } | null };

export type TicketMessage = {
  id: number;
  authorType: "customer" | "seller" | "staff" | "bot" | "system";
  body: string;
  createdAt: string;
  mine: boolean;
};

export type TicketThread = {
  ticket: TicketItem;
  messages: TicketMessage[];
  messagesNext: number | null;
};

/** Result of a support Server Action; `seq` makes each result distinct for `useActionState`. */
export type SupportActionState =
  | { status: "idle" }
  | { status: "ok"; seq: number }
  | { status: "error"; seq: number; code: string };
