import { supabase } from "../../lib/supabase";
import {
  picturesSchema,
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

/** Short-lived links: a picture is shown only while the storage policy lets this person read it. */
const PICTURE_SECONDS = 300;

/**
 * The pictures a customer attached to a ticket's messages, by message id (api.ticket_attachments, 0226 and 0270), each as a signed
 * link made by the reader's own session. A display extra: any failure gives no pictures and the thread shows as before.
 */
export async function fetchPictures(ticketId: string): Promise<Record<number, string[]>> {
  const out: Record<number, string[]> = {};
  try {
    const rows = picturesSchema.parse(await call("ticket_attachments", { p_ticket_id: ticketId }));
    if (rows.length === 0) return out;
    const { data } = await supabase.storage.from("ticket-attachments").createSignedUrls(
      rows.map((r) => r.path),
      PICTURE_SECONDS,
    );
    const byPath = new Map((data ?? []).map((d) => [d.path ?? "", d.signedUrl] as const));
    for (const r of rows) {
      const url = byPath.get(r.path);
      if (url) (out[r.message_id] ??= []).push(url);
    }
  } catch {
    return {};
  }
  return out;
}
