import type { Coupon } from "./schema";

/** The machine codes api.coupon_* raises (SQLSTATE P0001, in the PostgREST `message`). */
export const KNOWN_ERRORS = [
  "forbidden",
  "not_authenticated",
  "invalid_input",
  "invalid_code",
  "code_taken",
  "not_found",
  "version_conflict",
  "invalid_state",
  "not_complete",
  "same_person",
] as const;

export function mapCouponsError(err: unknown): string {
  const m = err instanceof Error ? err.message : "";
  return (KNOWN_ERRORS as readonly string[]).includes(m) ? m : "unknown";
}

/** "250" or "250.5" or "1,250.50" rupees to integer paise; null when it is not a plain amount with at most two decimals. */
export function rupeesToPaise(text: string): number | null {
  const s = text.replace(/[,\s]/g, "");
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) return null;
  const [whole = "0", frac = ""] = s.split(".");
  return Number(whole) * 100 + Number((frac + "00").slice(0, 2));
}

export const paiseToRupees = (paise: number | null): string =>
  paise === null ? "" : (paise / 100).toFixed(2).replace(/\.00$/, "");

/** "12.5" percent to basis points; null when outside 0.01 to 100 or with more than two decimals. */
export function percentToBps(text: string): number | null {
  const s = text.trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const bps = Math.round(Number(s) * 100);
  return bps >= 1 && bps <= 10000 ? bps : null;
}

export const bpsToPercent = (bps: number | null): string =>
  bps === null ? "" : (bps / 100).toFixed(2).replace(/\.?0+$/, "");

/** The desk works in IST: a <input type="datetime-local"> value becomes an ISO instant with the +05:30 offset. */
export const istToIso = (local: string): string | null =>
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) ? `${local}:00+05:30` : null;

export function isoToIst(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 330 * 60_000);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 16);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A comma or newline separated list of ids; null if any entry is not a UUID or there are more than 50. */
export function parseIds(text: string): string[] | null {
  const parts = text
    .split(/[\s,]+/)
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length > 50 || parts.some((p) => !UUID.test(p))) return null;
  return [...new Set(parts)];
}

/** Which buttons a coupon offers (UX only; the server checks every call and the version). */
export function actionsFor(c: Coupon, can: { manage: boolean; approve: boolean }) {
  const decides = can.approve && !c.created_by_me && !c.requested_by_me;
  // a coupon a shop made is the shop's to edit, start, copy and delete; staff may approve, reject, pause, end it and lift a staff hold
  const own = c.created_via !== "seller";
  return {
    edit: own && can.manage && c.status === "draft",
    activate: own && can.manage && c.status === "draft",
    remove: own && can.manage && c.status === "draft",
    approve: c.status === "pending_approval" && decides,
    reject: c.status === "pending_approval" && decides,
    pause: can.manage && c.status === "active" && c.state !== "expired",
    resume: can.manage && c.status === "paused" && (own || c.held_by_staff === true),
    end: can.manage && (c.status === "active" || c.status === "paused") && c.state !== "expired",
    duplicate: own && can.manage,
  };
}
