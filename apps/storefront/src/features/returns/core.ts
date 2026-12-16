// Pure rules for the customer returns form. The database repeats every check (api.request_return); these only save a round trip and
// pick the right words. No React, no network: unit tested.
import type {
  BlockCode,
  EligibleLine,
  PhotosRule,
  ReasonKind,
  RefundInfo,
  ReturnReason,
  ReturnRequestInput,
  ReturnChoice,
} from "./types";

export const MAX_NOTE = 500;
export const MAX_PHOTOS = 5;
export const MAX_LINES = 20;
export const KEY_MIN = 8;
export const KEY_MAX = 80;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** Shipment states for which the customer can ask for a return (the same list as api.return_eligibility). */
const DELIVERED = ["delivered", "picked_up_by_customer", "settlement_eligible"];
export function hasDeliveredShipment(shipments: { status: string }[]): boolean {
  return shipments.some((s) => DELIVERED.includes(s.status));
}

/** One key per form session; it is reused on every retry so a repeat never creates a second request (api.request_return replays it). */
export function newRequestKey(): string {
  return `ret-${crypto.randomUUID()}`;
}

/** The kinds of reason a line can still be returned for (empty when it cannot be returned at all). */
export function allowedKinds(line: EligibleLine): ReasonKind[] {
  if (line.qtyAvailable < 1) return [];
  const kinds: ReasonKind[] = [];
  if (line.blockedFault === null) kinds.push("fault");
  if (line.blockedChangeOfMind === null) kinds.push("change_of_mind");
  return kinds;
}

export type LineState =
  { kind: "open"; both: boolean } | { kind: "taken" } | { kind: "blocked"; code: BlockCode };

/** How one line is shown: open (can be chosen), already requested in full, or blocked with the reason in words. */
export function lineState(line: EligibleLine): LineState {
  if (line.qtyAvailable < 1) return { kind: "taken" };
  const kinds = allowedKinds(line);
  if (kinds.length === 0)
    return {
      kind: "blocked",
      code: line.blockedChangeOfMind ?? line.blockedFault ?? "not_delivered",
    };
  return { kind: "open", both: kinds.length === 2 };
}

/** The reasons offered for one line: only those whose kind is allowed for it. */
export function reasonsFor(line: EligibleLine, reasons: ReturnReason[]): ReturnReason[] {
  const kinds = allowedKinds(line);
  return reasons.filter((r) => kinds.includes(r.kind));
}

export function reasonText(r: { en: string; hi: string }, locale: string): string {
  return locale === "hi" && r.hi.trim() !== "" ? r.hi : r.en;
}

export type ChosenLine = { orderItemId: string; qty: number; reasonCode: string };

/** Whether photos are needed for this set of chosen lines under the rule the API returned. */
export function photosNeeded(
  rule: PhotosRule,
  chosen: ChosenLine[],
  reasons: ReturnReason[],
): boolean {
  if (rule === "always") return true;
  if (rule === "never") return false;
  return chosen.some((c) => reasons.find((r) => r.code === c.reasonCode)?.kind === "fault");
}

export type FormCheck = { ok: true } | { ok: false; code: string };

/** Checks a request before it is sent. The returned code is one of the API's own error codes, so one table of words serves both. */
export function checkRequest(args: {
  lines: EligibleLine[];
  chosen: ChosenLine[];
  reasons: ReturnReason[];
  rule: PhotosRule;
  note: string;
  photoCount: number;
  choice: ReturnChoice | "";
}): FormCheck {
  const { lines, chosen, reasons, rule, note, photoCount, choice } = args;
  if (chosen.length < 1 || chosen.length > MAX_LINES) return { ok: false, code: "no_item_chosen" };
  if (choice !== "pickup" && choice !== "dropoff") return { ok: false, code: "no_choice" };
  if (note.trim().length > MAX_NOTE) return { ok: false, code: "invalid_input" };
  if (photoCount > MAX_PHOTOS) return { ok: false, code: "invalid_input" };
  const seen = new Set<string>();
  for (const c of chosen) {
    const line = lines.find((l) => l.orderItemId === c.orderItemId);
    if (!line || seen.has(c.orderItemId)) return { ok: false, code: "item_invalid" };
    seen.add(c.orderItemId);
    if (!Number.isInteger(c.qty) || c.qty < 1) return { ok: false, code: "invalid_input" };
    if (c.qty > line.qtyAvailable) return { ok: false, code: "quantity_exceeded" };
    const reason = reasons.find((r) => r.code === c.reasonCode);
    if (!reason) return { ok: false, code: "no_reason" };
    if (!allowedKinds(line).includes(reason.kind)) {
      const block = reason.kind === "fault" ? line.blockedFault : line.blockedChangeOfMind;
      return { ok: false, code: block ?? "reason_invalid" };
    }
  }
  if (photosNeeded(rule, chosen, reasons) && photoCount === 0)
    return { ok: false, code: "photos_required" };
  return { ok: true };
}

export function buildInput(args: {
  shipmentId: string;
  chosen: ChosenLine[];
  choice: ReturnChoice;
  note: string;
  photos: string[];
  key: string;
}): ReturnRequestInput {
  return {
    shipmentId: args.shipmentId,
    lines: args.chosen.map((c) => ({
      orderItemId: c.orderItemId,
      qty: c.qty,
      reasonCode: c.reasonCode,
    })),
    choice: args.choice,
    note: args.note.trim(),
    photos: args.photos,
    key: args.key,
  };
}

/** Structural check the Server Action runs on what the browser sent (the database checks again). */
export function validateInput(i: ReturnRequestInput): boolean {
  return (
    isUuid(i.shipmentId) &&
    Array.isArray(i.lines) &&
    i.lines.length >= 1 &&
    i.lines.length <= MAX_LINES &&
    i.lines.every(
      (l) =>
        isUuid(l.orderItemId) &&
        Number.isInteger(l.qty) &&
        l.qty >= 1 &&
        l.qty <= 9999 &&
        /^[a-z][a-z0-9_]{1,39}$/.test(l.reasonCode),
    ) &&
    (i.choice === "pickup" || i.choice === "dropoff") &&
    typeof i.note === "string" &&
    i.note.length <= MAX_NOTE &&
    Array.isArray(i.photos) &&
    i.photos.length <= MAX_PHOTOS &&
    i.photos.every((p) => /^customers\/[0-9a-f-]{36}\/returns\/[0-9a-f-]{36}\.webp$/.test(p)) &&
    typeof i.key === "string" &&
    i.key.length >= KEY_MIN &&
    i.key.length <= KEY_MAX
  );
}

/** Error codes that have their own words (en and hi); anything else gets the generic sentence. */
export const REQUEST_ERRORS = [
  "invalid_input",
  "no_item_chosen",
  "no_choice",
  "no_reason",
  "not_found",
  "returns_not_available",
  "idempotency_conflict",
  "rate_limited",
  "reason_invalid",
  "item_invalid",
  "not_delivered",
  "non_returnable",
  "no_window",
  "window_closed",
  "quantity_exceeded",
  "photos_required",
  "photo_invalid",
  "photo_type",
  "photo_decode",
  "photo_too_large",
  "photo_upload",
  "network",
] as const;
export const CANCEL_ERRORS = ["invalid_state", "not_found", "invalid_input", "network"] as const;

export function errorKey(group: "form" | "cancel", code: string): string {
  const list: readonly string[] = group === "form" ? REQUEST_ERRORS : CANCEL_ERRORS;
  return list.includes(code) ? `${group}.errors.${code}` : `${group}.errors.generic`;
}

/** Statuses that have their own words; a new status never breaks a page. */
export const RETURN_STATUSES = [
  "return_requested",
  "pickup_scheduled",
  "dropoff_pending",
  "return_picked_up",
  "qc_passed",
  "refunded",
  "pickup_rejected",
  "qc_failed_claim",
  "return_cancelled",
  "not_returnable",
  "refund_denied",
] as const;
export function statusKey(status: string): string {
  return (RETURN_STATUSES as readonly string[]).includes(status) ? status : "unknown";
}

/** "Return by" cursor for the list: a malformed value is ignored (the database validates it again). */
export function parseCursor(raw: string | undefined): { at: string; id: string } | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { at?: unknown; id?: unknown };
    return typeof o.at === "string" && !Number.isNaN(Date.parse(o.at)) && isUuid(o.id)
      ? { at: o.at, id: o.id }
      : null;
  } catch {
    return null;
  }
}

export const photoPath = (uid: string, fileUuid: string) =>
  `customers/${uid}/returns/${fileUuid}.webp`;

/** Longest side stays within `max`; never enlarges. */
export function fitWithin(
  width: number,
  height: number,
  max: number,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= max) return { width, height };
  const f = max / longest;
  return { width: Math.max(1, Math.round(width * f)), height: Math.max(1, Math.round(height * f)) };
}

/** Message keys for a status. Typed `string` on purpose: the status is runtime data, and next-intl checks the key at run time. */
export const statusMessage = (status: string): string => `status.${statusKey(status)}`;
export const nextMessage = (status: string): string => `next.${statusKey(status)}`;

export type RefundView =
  | { kind: "hidden" }
  | { kind: "starts_after_check" }
  | { kind: "on_its_way"; amountPaise: number | null; dueAt: string | null }
  | { kind: "done"; amountPaise: number | null; processedAt: string | null }
  | { kind: "looking" };

/** What the Refund section says, from the refund and the return status only. A promise (a date) appears only when the database gave one. */
export function refundView(refund: RefundInfo, status: string): RefundView {
  switch (refund.state) {
    case "none":
      return status === "return_picked_up" || status === "qc_passed"
        ? { kind: "starts_after_check" }
        : { kind: "hidden" };
    case "initiated":
    case "pending":
      return { kind: "on_its_way", amountPaise: refund.amountPaise, dueAt: refund.dueAt };
    case "processed":
      return { kind: "done", amountPaise: refund.amountPaise, processedAt: refund.processedAt };
    default:
      return { kind: "looking" };
  }
}
