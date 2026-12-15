import type { SellerNotification } from "./schema";

const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

/** Values for the message text. Missing ones become empty strings so a message never prints "undefined". */
export function paramsOf(n: SellerNotification): Record<string, string> {
  return {
    order_no: str(n.params.order_no),
    title: str(n.params.title),
    short_code: str(n.params.short_code),
    reason: str(n.params.reason),
    status: str(n.params.status),
    rating: str(n.params.rating),
    date: str(n.params.badge_valid_to),
  };
}
