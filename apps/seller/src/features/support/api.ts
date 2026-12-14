import { supabase } from "../../lib/supabase";
import {
  createdSchema,
  threadSchema,
  ticketsPageSchema,
  type TicketCursor,
  type TicketsPage,
  type Thread,
} from "./schema";

export class SupportApiError extends Error {}
export const TICKETS_PAGE_SIZE = 20;
export const THREAD_PAGE_SIZE = 100;

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new SupportApiError(error.message);
  return data;
}

export async function fetchTickets(after: TicketCursor | null): Promise<TicketsPage> {
  return ticketsPageSchema.parse(
    await call("list_my_tickets", { p_limit: TICKETS_PAGE_SIZE, p_after: after }),
  );
}

export async function fetchThread(ticketId: string, after: number | null): Promise<Thread> {
  return threadSchema.parse(
    await call("get_ticket", {
      p_ticket_id: ticketId,
      p_message_after: after,
      p_message_limit: THREAD_PAGE_SIZE,
    }),
  );
}

export const postMessage = (a: { ticketId: string; body: string }) =>
  call("post_ticket_message", { p_ticket_id: a.ticketId, p_body: a.body });

/** The caller's seller scope decides the requester type on the server; nothing about the seller is sent. */
export async function submitTicket(a: {
  category: string;
  subject: string;
  body: string;
  idempotencyKey: string;
}) {
  return createdSchema.parse(
    await call("submit_ticket", {
      p_category: a.category,
      p_subject: a.subject,
      p_body: a.body,
      p_idempotency_key: a.idempotencyKey,
    }),
  );
}
