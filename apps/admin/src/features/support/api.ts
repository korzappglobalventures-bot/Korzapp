import { supabase } from "../../lib/supabase";
import {
  picturesSchema,
  queueSchema,
  sellerOptionsSchema,
  staffSchema,
  threadSchema,
  type Queue,
  type SellerOption,
  type StaffMember,
  type QueueCursor,
  type QueueScope,
  type QueueSort,
  type Thread,
  type TicketPriority,
  type TicketStatus,
} from "./schema";

/** PostgREST errors carry the machine code in `message`. */
export class SupportApiError extends Error {}
export const QUEUE_PAGE_SIZE = 25;
export const THREAD_PAGE_SIZE = 100;

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new SupportApiError(error.message);
  return data;
}

export async function fetchQueue(
  status: TicketStatus | null,
  scope: QueueScope,
  after: QueueCursor | null,
  sellerId: string | null = null,
  sort: QueueSort = "newest",
): Promise<Queue> {
  return queueSchema.parse(
    await call("support_queue", {
      p_status: status,
      p_scope: scope,
      p_limit: QUEUE_PAGE_SIZE,
      p_after: after,
      p_seller_id: sellerId,
      p_sort: sort,
    }),
  );
}

/** The shops that have tickets, for the filter dropdown. */
export async function fetchSellerOptions(): Promise<SellerOption[]> {
  return sellerOptionsSchema.parse(await call("support_seller_options", {}));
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

export const postMessage = (a: { ticketId: string; body: string; internal: boolean }) =>
  call("post_ticket_message", {
    p_ticket_id: a.ticketId,
    p_body: a.body,
    p_is_internal: a.internal,
  });

/** Active staff who can work tickets (names only), for the assignee picker. */
export async function fetchStaff(): Promise<StaffMember[]> {
  return staffSchema.parse(await call("support_staff", {}));
}

/** `assignee` null clears the assignee (the RPC reads null as "nobody", not "me"). */
export const assignTicket = (ticketId: string, assignee: string | null) =>
  call("assign_ticket", { p_ticket_id: ticketId, p_assignee: assignee });

export const setStatus = (ticketId: string, status: TicketStatus) =>
  call("set_ticket_status", { p_ticket_id: ticketId, p_status: status });

export const setPriority = (ticketId: string, priority: TicketPriority) =>
  call("set_ticket_priority", { p_ticket_id: ticketId, p_priority: priority });

/** The signed-in staff member's id, for "assign to me". */
export async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new SupportApiError("not_authenticated");
  return id;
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
