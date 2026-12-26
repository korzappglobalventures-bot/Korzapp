"use server";

// Support Server Actions. Inputs are validated before the RPC and the database repeats every check; the requester is taken from the
// token (no user id is ever sent). The client only gets stable error codes. Ticket text is personal data and is never logged.
import { isLocale, type Locale } from "@korza/i18n";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { callRpc, rec, RpcError, str } from "../../lib/rpc";
import { localePath } from "../catalog/paths";
import { parseAttachmentIds } from "./attachment-ids";
import { isTicketCategory } from "./categories";
import type { SupportActionState } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const seqNow = () => Date.now();
const fail = (code: string): SupportActionState => ({ status: "error", code, seq: seqNow() });
const codeOf = (e: unknown) => (e instanceof RpcError ? e.code : "network");
const text = (fd: FormData, key: string) => {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const localeOf = (fd: FormData): Locale => {
  const v = fd.get("locale");
  return isLocale(v) ? v : "en";
};

/** Raises a ticket and sends the customer to its thread. */
export async function submitTicket(
  _prev: SupportActionState,
  fd: FormData,
): Promise<SupportActionState> {
  const locale = localeOf(fd);
  const category = text(fd, "category");
  const subject = text(fd, "subject");
  const body = text(fd, "body");
  const orderId = text(fd, "orderId");
  const shipmentId = text(fd, "shipmentId");
  const key = text(fd, "idempotencyKey");
  if (!isTicketCategory(category)) return fail("invalid_input");
  if (subject === "" || subject.length > 200) return fail("invalid_input");
  if (body === "" || body.length > 8000) return fail("invalid_input");
  if (orderId !== "" && !UUID.test(orderId)) return fail("invalid_input");
  if (shipmentId !== "" && !UUID.test(shipmentId)) return fail("invalid_input");
  // Pictures the browser already uploaded (migration 0270): file uuids, at most 3, each checked again by the database.
  const attachments = parseAttachmentIds(text(fd, "attachments"));
  if (!attachments) return fail("invalid_input");
  let id: string;
  try {
    const o = rec(
      await callRpc("submit_ticket", {
        p_category: category,
        p_subject: subject,
        p_body: body,
        p_order_id: orderId === "" ? null : orderId,
        p_shipment_id: shipmentId === "" ? null : shipmentId,
        p_idempotency_key: key !== "" && key.length <= 100 ? key : null,
        ...(attachments.length > 0 ? { p_attachment_media_ids: attachments } : {}),
      }),
      "ticket",
    );
    id = str(o["id"], "id");
  } catch (e) {
    return fail(codeOf(e));
  }
  redirect(localePath(locale, `/help/tickets/${id}?created=1`));
}

/** Adds the customer's reply to a ticket. */
export async function replyToTicket(
  _prev: SupportActionState,
  fd: FormData,
): Promise<SupportActionState> {
  const ticketId = text(fd, "ticketId");
  const body = text(fd, "body");
  if (!UUID.test(ticketId) || body === "" || body.length > 8000) return fail("invalid_input");
  // Pictures the browser already uploaded (migration 0226): file uuids, at most 3, each checked again by the database.
  const attachments = parseAttachmentIds(text(fd, "attachments"));
  if (!attachments) return fail("invalid_input");
  try {
    await callRpc("post_ticket_message", {
      p_ticket_id: ticketId,
      p_body: body,
      ...(attachments.length > 0 ? { p_attachment_media_ids: attachments } : {}),
    });
    refresh();
    return { status: "ok", seq: seqNow() };
  } catch (e) {
    return fail(codeOf(e));
  }
}
