// Pure rules of the customer inbox: the cursor in the URL, the sentence key and values of a line, and where a line leads. No React, no network.
import type { InboxCursor, InboxItem } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** The `after` search parameter: a JSON object with created_at and id, or nothing. Anything else is ignored (first page). */
export function parseCursor(raw: string | undefined): InboxCursor | null {
  if (!raw || raw.length > 200) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null) return null;
    const o = v as Record<string, unknown>;
    if (typeof o["created_at"] !== "string" || Number.isNaN(Date.parse(o["created_at"])))
      return null;
    if (!isUuid(o["id"])) return null;
    return { created_at: o["created_at"], id: o["id"] };
  } catch {
    return null;
  }
}

const RETURN_KEYS: Record<string, string> = {
  pickup_scheduled: "msgReturnAccepted",
  dropoff_pending: "msgReturnAccepted",
  pickup_rejected: "msgReturnRejected",
  return_picked_up: "msgReturnPickedUp",
  qc_passed: "msgReturnPassed",
  qc_failed_claim: "msgReturnFailed",
  refunded: "msgReturnRefunded",
  refund_denied: "msgReturnDenied",
};

const KIND_KEYS: Record<string, string> = {
  order_confirmed: "msgOrderConfirmed",
  order_cancelled: "msgOrderCancelled",
  order_packed: "msgOrderPacked",
  order_out_for_delivery: "msgOrderOutForDelivery",
  order_delivered: "msgOrderDelivered",
  ticket_reply: "msgTicketReply",
};

/** The catalogue key (under `inbox.`) and the values for the sentence of one line. An unknown status falls back to a neutral sentence. */
export function sentence(item: Pick<InboxItem, "kind" | "params">): {
  key: string;
  values: Record<string, string>;
} {
  const p = item.params;
  const values = {
    orderNo: p["order_no"] ?? "",
    shop: p["shop"] ?? "",
    ticketNo: p["ticket_no"] ?? "",
    code: p["code"] ?? "",
  };
  if (item.kind === "return_update") {
    return { key: RETURN_KEYS[p["status"] ?? ""] ?? "msgFallback", values };
  }
  return { key: KIND_KEYS[item.kind] ?? "msgFallback", values };
}

/**
 * The link an inbox line uses. It goes through `/account/inbox/open`, which marks the line read on the server and then redirects to the real
 * page (so opening a line marks it read, with no client script and no mark on a mere render or prefetch). An already-read line links straight.
 */
export function openHref(item: Pick<InboxItem, "id" | "read" | "entityType" | "entityId">): string {
  if (item.read) return hrefFor(item);
  const q = new URLSearchParams({ id: item.id, t: item.entityType, e: item.entityId });
  return `/account/inbox/open?${q.toString()}`;
}

/** Validates the query of the open route and returns the line id and the destination path, or null for anything malformed. */
export function parseOpen(q: { id?: string | null; t?: string | null; e?: string | null }): {
  id: string;
  to: string;
} | null {
  if (!isUuid(q.id) || !isUuid(q.e)) return null;
  if (q.t !== "order" && q.t !== "return" && q.t !== "ticket") return null;
  return { id: q.id, to: hrefFor({ entityType: q.t, entityId: q.e }) };
}

/** Where a line leads (a path without the locale). */
export function hrefFor(item: Pick<InboxItem, "entityType" | "entityId">): string {
  if (item.entityType === "return") return `/account/returns/${item.entityId}`;
  if (item.entityType === "ticket") return `/help/tickets/${item.entityId}`;
  return `/orders/${item.entityId}`;
}
