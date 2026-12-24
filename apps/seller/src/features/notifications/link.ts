import { bpsToPercentText } from "@korza/shared";
import { formatDay } from "../products/rate-requests";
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
    code: str(n.params.code),
    sku: str(n.params.sku),
    available: str(n.params.available),
    threshold: str(n.params.threshold),
  };
}

const intOrNull = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : null);

/** A rate in basis points as percent text, or "" when the server sent something that is not a valid rate. */
function rateText(v: unknown): string {
  const n = intOrNull(v);
  return n !== null && n >= 0 && n <= 5000 ? bpsToPercentText(n) : "";
}

/** Text values for the two commission kinds. `now` is true when the change already applies (valid_from is now or in the past, or missing). */
export function commissionParamsOf(
  n: SellerNotification,
  locale: "en" | "hi",
  nowMs: number = Date.now(),
): Record<string, string> & { now: string } {
  const from = typeof n.params.valid_from === "string" ? n.params.valid_from : "";
  const fromMs = from ? new Date(from).getTime() : Number.NaN;
  const isNow = Number.isNaN(fromMs) || fromMs <= nowMs;
  const count = intOrNull(n.params.listings);
  return {
    rate: rateText(n.params.rate_bps ?? n.params.proposed_bps),
    count: count === null ? "" : String(count),
    date: isNow ? "" : formatDay(from, locale),
    now: isNow ? "yes" : "",
  };
}
