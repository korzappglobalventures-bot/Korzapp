import "server-only";
import { arr, bool, callRpc, num, optStr, rec, RpcError, str } from "../../lib/rpc";
import { TICKET_STATUSES, type TicketStatus } from "./categories";
import type { TicketItem, TicketMessage, TicketsPage, TicketThread } from "./types";

// Reads for the help pages. They run as the signed-in customer (identity from the token, never a parameter) and are never cached.

function item(raw: unknown): TicketItem {
  const o = rec(raw, "ticket");
  const status = str(o["status"], "status");
  return {
    id: str(o["id"], "id"),
    ticketNo: str(o["ticket_no"], "ticket_no"),
    category: str(o["category"], "category"),
    subject: str(o["subject"], "subject"),
    status: ((TICKET_STATUSES as readonly string[]).includes(status)
      ? status
      : "open") as TicketStatus,
    orderId: optStr(o["order_id"], "order_id"),
    orderNo: optStr(o["order_no"], "order_no"),
    createdAt: str(o["created_at"], "created_at"),
  };
}

/** One page of the caller's tickets, newest first. `after` is the cursor a previous page returned. */
export async function listMyTickets(
  after: { createdAt: string; id: string } | null,
  limit = 20,
): Promise<TicketsPage> {
  const o = rec(
    await callRpc("list_my_tickets", {
      p_limit: limit,
      p_after: after ? { created_at: after.createdAt, id: after.id } : null,
    }),
    "tickets",
  );
  const n = o["next"];
  const next = n == null ? null : rec(n, "next");
  return {
    items: arr(o["items"], "tickets.items").map(item),
    next: next
      ? { createdAt: str(next["created_at"], "created_at"), id: str(next["id"], "id") }
      : null,
  };
}

/** One ticket with its messages (internal notes never reach a customer). null when it is not the caller's. */
export async function getTicket(
  id: string,
  messageAfter: number | null,
): Promise<TicketThread | null> {
  try {
    const o = rec(
      await callRpc("get_ticket", { p_ticket_id: id, p_message_after: messageAfter }),
      "ticket",
    );
    const next = o["messages_next"];
    return {
      ticket: item(o["ticket"]),
      messages: arr(o["messages"], "messages").map((raw): TicketMessage => {
        const m = rec(raw, "message");
        return {
          id: num(m["id"], "id"),
          authorType: str(m["author_type"], "author_type") as TicketMessage["authorType"],
          body: str(m["body"], "body"),
          createdAt: str(m["created_at"], "created_at"),
          mine: bool(m["mine"], "mine"),
        };
      }),
      messagesNext: typeof next === "number" ? next : null,
    };
  } catch (e) {
    if (e instanceof RpcError && e.code === "not_found") return null;
    throw e;
  }
}
