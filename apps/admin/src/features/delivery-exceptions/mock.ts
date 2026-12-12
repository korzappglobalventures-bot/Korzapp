// UI-ONLY MOCK DATA — wire to RPC later. Nothing in this file calls Supabase; it synthesises a
// fixed, self-consistent set of delivery exceptions so the Delivery Exceptions Desk (Group A,
// Batch 2) can be built and reviewed before a real admin_delivery_exceptions RPC exists.

export type DeliveryMode = "SELF" | "HYPERLOCAL" | "PICKUP" | "COURIER";

export const REASSIGN_MODES: readonly DeliveryMode[] = ["SELF", "HYPERLOCAL", "PICKUP", "COURIER"];

/** Real shipment CHECK-constraint values (packages/ui/src/lib/status-map.ts "shipment" machine)
 * that represent a delivery exception, reused as-is so the chip never needs a made-up status. */
export const EXCEPTION_KINDS = [
  "delivery_failed",
  "partner_unavailable",
  "lost_in_transit",
  "damaged_in_transit",
  "delivered_disputed",
] as const;
export type ExceptionKind = (typeof EXCEPTION_KINDS)[number];

/** The desk's own triage state; not a shipment/order lifecycle status, so it has no StatusChip
 * entry (same reasoning as delivery_mode in the order-detail Batch 1 fixture). */
export type Resolution = "open" | "resolved" | "escalated";

export type ExceptionAction =
  "mark_resolved" | "escalate" | "unlock_otp" | "initiate_rto" | "reassign_partner";

export interface ExceptionHistoryEntry {
  id: string;
  action: ExceptionAction;
  reason: string;
  at: string;
  detail: string;
}

export interface DeliveryAttempt {
  at: string;
  note: string;
}

export interface DeliveryException {
  exception_id: string;
  order_no: string;
  seller_name: string;
  delivery_mode: DeliveryMode;
  kind: ExceptionKind;
  resolution: Resolution;
  opened_at: string;
  sla_due_at: string;
  otp_attempts: number;
  otp_locked: boolean;
  gps_captured_at: string | null;
  photo_proof: boolean;
  attempts: DeliveryAttempt[];
  history: ExceptionHistoryEntry[];
}

const SELLERS = [
  "Spice Route Kitchen",
  "Urban Thread Co.",
  "GreenLeaf Mart",
  "Paws & Claws Supplies",
  "BrightHome Essentials",
  "Chai Point Traders",
];

const ATTEMPT_NOTES = [
  "Customer did not answer the call.",
  "Address could not be located.",
  "Customer asked to reschedule.",
  "Gate locked, no response.",
  "Recipient refused the delivery.",
];

function buildOne(i: number): DeliveryException {
  const kind = EXCEPTION_KINDS[i % EXCEPTION_KINDS.length]!;
  const mode = REASSIGN_MODES[(i * 3) % REASSIGN_MODES.length]!;
  const seller = SELLERS[i % SELLERS.length]!;
  const openedHoursAgo = 2 + (i % 30);
  const slaWindowHours = 6 + (i % 4) * 6;
  const resolution: Resolution = i % 5 === 0 ? "resolved" : i % 7 === 0 ? "escalated" : "open";
  const otpEligible = mode === "SELF" || mode === "PICKUP";
  // Decorrelated from `i * 3` (the mode pick) so attempts still reach the 3-strike lock on some
  // OTP-eligible rows instead of only ever landing on an even residue.
  const otpAttempts = otpEligible ? Math.floor(i / 2) % 4 : 0;
  const now = Date.now();
  const attempts: DeliveryAttempt[] = Array.from({ length: 1 + (i % 3) }, (_, a) => ({
    at: new Date(now - openedHoursAgo * 3_600_000 + a * 40 * 60_000).toISOString(),
    note: ATTEMPT_NOTES[(i + a) % ATTEMPT_NOTES.length]!,
  }));
  return {
    exception_id: `exc-${String(i + 1).padStart(4, "0")}`,
    order_no: `KZ-${(100_000 + i * 37).toString().padStart(6, "0")}`,
    seller_name: seller,
    delivery_mode: mode,
    kind,
    resolution,
    opened_at: new Date(now - openedHoursAgo * 3_600_000).toISOString(),
    sla_due_at: new Date(now + (slaWindowHours - openedHoursAgo) * 3_600_000).toISOString(),
    otp_attempts: otpAttempts,
    otp_locked: otpAttempts >= 3,
    gps_captured_at:
      mode === "SELF" || mode === "HYPERLOCAL"
        ? new Date(now - openedHoursAgo * 3_600_000 + 20 * 60_000).toISOString()
        : null,
    photo_proof: i % 2 === 0,
    attempts,
    history: [],
  };
}

const EXCEPTION_COUNT = 23;
const ALL_EXCEPTIONS: readonly DeliveryException[] = Array.from(
  { length: EXCEPTION_COUNT },
  (_, i) => buildOne(i),
);

/** Only meaningful while the exception is still open: a resolved/escalated one is no longer
 * racing the clock on this desk. `now` is a parameter, not an internal `Date.now()` call, so a
 * React render can pass one captured value instead of reading the clock on every call. */
export function isSlaBreached(
  ex: Pick<DeliveryException, "sla_due_at" | "resolution">,
  now: number = Date.now(),
): boolean {
  return ex.resolution === "open" && new Date(ex.sla_due_at).getTime() < now;
}

export interface ListExceptionsResult {
  items: DeliveryException[];
  total: number;
}

/** A page of the fixed mock list, optionally filtered by kind. Deterministic for the life of this
 * module; the caller owns no state of its own here. */
export function listExceptions(
  kind: ExceptionKind | undefined,
  offset: number,
  limit: number,
): ListExceptionsResult {
  const filtered = kind ? ALL_EXCEPTIONS.filter((e) => e.kind === kind) : ALL_EXCEPTIONS;
  return { items: filtered.slice(offset, offset + limit), total: filtered.length };
}

/** A fresh, independent copy so the detail Sheet's own actions never mutate the shared list (the
 * same "caller owns all further state" rule the order-detail fixture follows). */
export function getMockException(exceptionId: string): DeliveryException | undefined {
  const found = ALL_EXCEPTIONS.find((e) => e.exception_id === exceptionId);
  return found ? structuredClone(found) : undefined;
}
