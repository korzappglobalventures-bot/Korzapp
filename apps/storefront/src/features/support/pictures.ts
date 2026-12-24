import "server-only";
import { arr, callRpc, num, rec, str } from "../../lib/rpc";
import { createClient } from "../../lib/supabase/server";

export type TicketPicture = { url: string };

/** Short-lived link: the page is read per visitor and never cached, and a link only works while the policy lets this person read the file. */
const SIGNED_SECONDS = 300;

/**
 * The pictures on a ticket's messages, by message id (api.ticket_attachments, 0226), each with a signed link made by the reader's own
 * session (storage policy `ticket_attachments_select`). A display extra: any failure gives no pictures and the thread renders as before.
 */
export async function getTicketPictures(ticketId: string): Promise<Map<number, TicketPicture[]>> {
  const out = new Map<number, TicketPicture[]>();
  try {
    const rows = arr(
      await callRpc("ticket_attachments", { p_ticket_id: ticketId }),
      "pictures",
    ).map((raw) => {
      const r = rec(raw, "picture");
      return { messageId: num(r["message_id"], "message_id"), path: str(r["path"], "path") };
    });
    if (rows.length === 0) return out;
    const supabase = await createClient();
    const { data } = await supabase.storage.from("ticket-attachments").createSignedUrls(
      rows.map((r) => r.path),
      SIGNED_SECONDS,
    );
    const byPath = new Map((data ?? []).map((d) => [d.path ?? "", d.signedUrl] as const));
    for (const r of rows) {
      const url = byPath.get(r.path);
      if (!url) continue;
      out.set(r.messageId, [...(out.get(r.messageId) ?? []), { url }]);
    }
  } catch {
    return new Map();
  }
  return out;
}
