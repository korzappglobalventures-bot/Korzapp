// UI-ONLY MOCK DATA — wire to RPC later
//
// Models the `returns` schema (docs/DBSCHEMA.md §19, migration slot 0019,
// NOT YET BUILT). Status vocabulary matches the real CHECK constraints so
// this desk's UI will not need reshaping once the schema lands.

export type ReturnStatus =
  | "return_requested"
  | "pickup_scheduled"
  | "dropoff_pending"
  | "return_picked_up"
  | "qc_passed"
  | "qc_failed_claim"
  | "refunded"
  | "pickup_rejected"
  | "return_cancelled"
  | "not_returnable";

export type PickupBy = "seller" | "partner" | "shop";

export type QcOutcome = "pass" | "fail" | "partial";

export type ClaimType =
  "qc_fail" | "lost" | "damaged" | "non_delivery" | "delivered_disputed" | "promise_breach";

export type ClaimAgainst = "seller" | "provider" | "platform";

export type ClaimStatus = "open" | "approved" | "rejected" | "recovered" | "written_off";

export type ReturnFilter = "awaiting_pickup" | "qc_pending" | "claim_open" | "refunded" | "closed";

export type ReturnAction =
  "record_qc" | "allocate_cost" | "approve_refund" | "escalate_dispute" | "cancel_return";

export interface ReturnHistoryEntry {
  id: string;
  action: string;
  reason: string;
  at: string;
  actor: string;
}

export interface QcResult {
  checkedBy: "seller" | "partner" | "staff";
  outcome: QcOutcome;
  restockable: boolean;
  otpVerified: boolean;
  photoProof: boolean;
  gpsCaptured: boolean;
}

export interface Claim {
  claimType: ClaimType;
  against: ClaimAgainst;
  status: ClaimStatus;
  amountPaise: number;
}

export interface ReturnRequest {
  returnId: string;
  orderNo: string;
  sellerName: string;
  customerName: string;
  itemName: string;
  qty: number;
  reasonCode: string;
  reasonText: string;
  isChangeOfMind: boolean;
  status: ReturnStatus;
  pickupBy: PickupBy | null;
  windowEndsAt: string;
  openedAt: string;
  pickedUpAt: string | null;
  refundDueAt: string | null;
  qc: QcResult | null;
  claim: Claim | null;
  disputed: boolean;
  history: ReturnHistoryEntry[];
}

const SELLERS = ["Anand Kirana Store", "Shree Fabrics", "Modern Electronics", "Fresh Basket Co."];
const CUSTOMERS = [
  "Priya Sharma",
  "Rahul Verma",
  "Ananya Iyer",
  "Vikram Singh",
  "Neha Gupta",
  "Arjun Nair",
];
const ITEMS = [
  "Cotton bedsheet set",
  "Stainless steel cooker",
  "Wireless earbuds",
  "Basmati rice 5kg",
  "Men's running shoes",
  "LED desk lamp",
];
const REASON_CODES: Array<[string, string]> = [
  ["wrong_item", "Received a different item than ordered"],
  ["damaged", "Item arrived damaged"],
  ["defective", "Item stopped working"],
  ["not_as_described", "Item does not match the listing"],
  ["no_longer_needed", "Changed my mind"],
  ["size_issue", "Size did not fit"],
];

const STATUSES: ReturnStatus[] = [
  "return_requested",
  "pickup_scheduled",
  "dropoff_pending",
  "return_picked_up",
  "qc_passed",
  "qc_failed_claim",
  "refunded",
  "pickup_rejected",
  "return_cancelled",
  "not_returnable",
];

const REFUND_SLA_HOURS = 24;
export const REFUND_SLA_ALERT_HOURS = 18;

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const BASE_NOW = Date.parse("2026-12-14T09:00:00Z");

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function buildHistory(r: {
  returnId: string;
  openedAt: number;
  status: ReturnStatus;
  pickedUpAt: number | null;
}): ReturnHistoryEntry[] {
  const entries: ReturnHistoryEntry[] = [
    {
      id: `${r.returnId}-h1`,
      action: "Return requested",
      reason: "Customer opened a return",
      at: iso(r.openedAt),
      actor: "customer",
    },
  ];
  if (r.pickedUpAt !== null) {
    entries.push({
      id: `${r.returnId}-h2`,
      action: "Pickup completed",
      reason: "Item collected from customer",
      at: iso(r.pickedUpAt),
      actor: "partner",
    });
  }
  if (r.status === "qc_passed" || r.status === "qc_failed_claim" || r.status === "refunded") {
    entries.push({
      id: `${r.returnId}-h3`,
      action: "QC recorded",
      reason: "Quality check completed",
      at: iso((r.pickedUpAt ?? r.openedAt) + HOUR_MS * 2),
      actor: "staff",
    });
  }
  if (r.status === "refunded") {
    entries.push({
      id: `${r.returnId}-h4`,
      action: "Refund approved",
      reason: "Refund released to customer",
      at: iso((r.pickedUpAt ?? r.openedAt) + HOUR_MS * 6),
      actor: "staff",
    });
  }
  if (r.status === "pickup_rejected") {
    entries.push({
      id: `${r.returnId}-h5`,
      action: "Pickup rejected",
      reason: "Partner could not verify the item at pickup",
      at: iso(r.openedAt + HOUR_MS * 4),
      actor: "partner",
    });
  }
  if (r.status === "return_cancelled") {
    entries.push({
      id: `${r.returnId}-h6`,
      action: "Return cancelled",
      reason: "Customer withdrew the return before pickup",
      at: iso(r.openedAt + HOUR_MS * 3),
      actor: "customer",
    });
  }
  if (r.status === "not_returnable") {
    entries.push({
      id: `${r.returnId}-h7`,
      action: "Marked not returnable",
      reason: "Item is outside the eligible return window or category",
      at: iso(r.openedAt + HOUR_MS),
      actor: "staff",
    });
  }
  return entries;
}

function buildOne(i: number): ReturnRequest {
  const returnId = `ret-${String(i + 1).padStart(4, "0")}`;
  const seller = SELLERS[i % SELLERS.length]!;
  const customer = CUSTOMERS[i % CUSTOMERS.length]!;
  const item = ITEMS[i % ITEMS.length]!;
  const [reasonCode, reasonText] = REASON_CODES[i % REASON_CODES.length]!;
  const status = STATUSES[i % STATUSES.length]!;
  const openedAt = BASE_NOW - (i + 1) * HOUR_MS * 5 - DAY_MS;
  const isChangeOfMind = reasonCode === "no_longer_needed";
  const pickupBy: PickupBy | null =
    status === "return_requested" || status === "return_cancelled" || status === "not_returnable"
      ? null
      : (["partner", "seller", "shop"][i % 3] as PickupBy);

  let pickedUpAt: number | null = null;
  let qc: QcResult | null = null;
  let claim: Claim | null = null;
  let refundDueAt: string | null = null;

  const pickupHappens =
    status === "return_picked_up" ||
    status === "qc_passed" ||
    status === "qc_failed_claim" ||
    status === "refunded";

  if (pickupHappens) {
    pickedUpAt = openedAt + HOUR_MS * 20;
    refundDueAt = iso(pickedUpAt + REFUND_SLA_HOURS * HOUR_MS);
  }

  if (status === "qc_passed" || status === "qc_failed_claim" || status === "refunded") {
    const outcome: QcOutcome =
      status === "qc_failed_claim" ? (i % 2 === 0 ? "fail" : "partial") : "pass";
    qc = {
      checkedBy: ["seller", "partner", "staff"][i % 3] as QcResult["checkedBy"],
      outcome,
      restockable: outcome !== "fail" && i % 2 === 0,
      otpVerified: pickupBy !== "shop",
      photoProof: i % 3 !== 0,
      gpsCaptured: pickupBy === "partner",
    };
  }

  if (status === "qc_failed_claim") {
    claim = {
      claimType: "qc_fail",
      against: ["seller", "provider", "platform"][i % 3] as ClaimAgainst,
      status: "open",
      amountPaise: 45000 + i * 1500,
    };
  }

  if (status === "refunded" && i % 4 === 0) {
    claim = {
      claimType: "qc_fail",
      against: ["seller", "provider", "platform"][i % 3] as ClaimAgainst,
      status: i % 8 === 0 ? "recovered" : "approved",
      amountPaise: 45000 + i * 1500,
    };
  }

  const disputed = (status === "qc_failed_claim" || status === "refunded") && i % 6 === 0;

  return {
    returnId,
    orderNo: `ORD-${2026000 + i}`,
    sellerName: seller,
    customerName: customer,
    itemName: item,
    qty: 1 + (i % 3),
    reasonCode,
    reasonText,
    isChangeOfMind,
    status,
    pickupBy,
    windowEndsAt: iso(openedAt + 7 * DAY_MS),
    openedAt: iso(openedAt),
    pickedUpAt: pickedUpAt === null ? null : iso(pickedUpAt),
    refundDueAt,
    qc,
    claim,
    disputed,
    history: buildHistory({ returnId, openedAt, status, pickedUpAt }),
  };
}

export const RETURN_COUNT = 24;

export const ALL_RETURNS: ReturnRequest[] = Array.from({ length: RETURN_COUNT }, (_, i) =>
  buildOne(i),
);

function matchesFilter(r: ReturnRequest, filter: ReturnFilter): boolean {
  switch (filter) {
    case "awaiting_pickup":
      return (
        r.status === "return_requested" ||
        r.status === "pickup_scheduled" ||
        r.status === "dropoff_pending"
      );
    case "qc_pending":
      return r.status === "return_picked_up" || r.status === "qc_passed";
    case "claim_open":
      return r.status === "qc_failed_claim" || (r.claim !== null && r.claim.status === "open");
    case "refunded":
      return r.status === "refunded";
    case "closed":
      return (
        r.status === "pickup_rejected" ||
        r.status === "return_cancelled" ||
        r.status === "not_returnable"
      );
  }
}

export function listReturns(
  filter: ReturnFilter | undefined,
  offset: number,
  limit: number,
): { items: ReturnRequest[]; total: number } {
  const filtered =
    filter === undefined ? ALL_RETURNS : ALL_RETURNS.filter((r) => matchesFilter(r, filter));
  return {
    items: filtered.slice(offset, offset + limit).map((r) => structuredClone(r)),
    total: filtered.length,
  };
}

export function getMockReturn(returnId: string): ReturnRequest | null {
  const found = ALL_RETURNS.find((r) => r.returnId === returnId);
  return found ? structuredClone(found) : null;
}

export function isRefundSlaBreached(r: ReturnRequest, now: number = Date.now()): boolean {
  if (r.refundDueAt === null || r.status === "refunded") return false;
  return now >= Date.parse(r.refundDueAt);
}

export function isRefundSlaAlerting(r: ReturnRequest, now: number = Date.now()): boolean {
  if (r.refundDueAt === null || r.status === "refunded") return false;
  const dueAt = Date.parse(r.refundDueAt);
  const alertAt = dueAt - (REFUND_SLA_HOURS - REFUND_SLA_ALERT_HOURS) * HOUR_MS;
  return now >= alertAt && now < dueAt;
}
