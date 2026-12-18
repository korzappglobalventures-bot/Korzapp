import { supabase } from "../../lib/supabase";
import {
  queueSchema,
  sellerOptionsSchema,
  staffSchema,
  threadSchema,
  type Queue,
  type SellerOption,
  type StaffMember,
  type QueueCursor,
  type QueueScope,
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
): Promise<Queue> {
  return queueSchema.parse(
    await call("support_queue", {
      p_status: status,
      p_scope: scope,
      p_limit: QUEUE_PAGE_SIZE,
      p_after: after,
      p_seller_id: sellerId,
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
