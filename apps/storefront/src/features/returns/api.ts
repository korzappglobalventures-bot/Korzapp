import "server-only";
import { arr, bool, callRpc, isAuthError, num, optStr, rec, RpcError, str } from "../../lib/rpc";
import { parseDestination, type RefundDestination } from "./destination";
import { snapshotTitle } from "./title";
import type {
  BlockCode,
  PhotosRule,
  PickupCode,
  ReasonKind,
  RefundInfo,
  RefundState,
  ReturnDetail,
  ReturnEligibility,
  ReturnReason,
  ReturnRider,
  ReturnsPage,
} from "./types";

// Reads for the returns screens. They run as the signed-in customer (identity from the token) and are never cached.

const BLOCKS: BlockCode[] = ["not_delivered", "non_returnable", "no_window", "window_closed"];
const block = (v: unknown, what: string): BlockCode | null =>
  v == null
    ? null
    : (BLOCKS as string[]).includes(str(v, what))
      ? (v as BlockCode)
      : "not_delivered";

function reason(raw: unknown): ReturnReason {
  const o = rec(raw, "reason");
  const kind = str(o["kind"], "kind");
  return {
    code: str(o["code"], "code"),
    kind: (kind === "fault" ? "fault" : "change_of_mind") satisfies ReasonKind,
    en: str(o["en"], "en"),
    hi: typeof o["hi"] === "string" ? o["hi"] : str(o["en"], "en"),
  };
}

/** What can be returned from one order. `{ enabled: false }` when returns are off, and also when the read fails: the order page must never break. */
export async function getReturnEligibility(orderId: string): Promise<ReturnEligibility> {
  let raw: unknown;
  try {
    raw = await callRpc("return_eligibility", { p_order_id: orderId });
  } catch (e) {
    if (isAuthError(e)) throw e;
    console.error("return_eligibility failed", e instanceof RpcError ? e.code : "unknown");
    return { enabled: false };
  }
  const o = rec(raw, "eligibility");
  if (o["enabled"] !== true) return { enabled: false };
  const rule = str(o["photos_required"], "photos_required");
  return {
    enabled: true,
    reasons: arr(o["reasons"], "reasons").map(reason),
    photosRequired: (["always", "faults", "never"].includes(rule) ? rule : "faults") as PhotosRule,
    shipments: arr(o["shipments"], "shipments").map((s) => {
      const x = rec(s, "shipment");
      return {
        shipmentId: str(x["shipment_id"], "shipment_id"),
        sellerName: str(x["seller_name"], "seller_name"),
        deliveredAt: optStr(x["delivered_at"], "delivered_at"),
        lines: arr(x["lines"], "lines").map((l) => {
          const y = rec(l, "line");
          return {
            orderItemId: str(y["order_item_id"], "order_item_id"),
            title: snapshotTitle(y["title"]),
            qtyDelivered: num(y["qty_delivered"], "qty_delivered"),
            qtyAvailable: num(y["qty_available"], "qty_available"),
            windowEndsAt: optStr(y["window_ends_at"], "window_ends_at"),
            blockedChangeOfMind: block(y["blocked_change_of_mind"], "blocked_change_of_mind"),
            blockedFault: block(y["blocked_fault"], "blocked_fault"),
          };
        }),
      };
    }),
  };
}

/** One page of my returns, newest first. */
export async function listMyReturns(
  after: { at: string; id: string } | null,
  limit = 20,
): Promise<ReturnsPage> {
  const o = rec(
    await callRpc("my_returns", {
      p_limit: limit,
      p_after_at: after?.at ?? null,
      p_after_id: after?.id ?? null,
    }),
    "returns",
  );
  const n = o["next"];
  const next = n == null ? null : rec(n, "next");
  return {
    items: arr(o["items"], "items").map((r) => {
      const x = rec(r, "return");
      return {
        returnId: str(x["return_id"], "return_id"),
        shortCode: str(x["short_code"], "short_code"),
        status: str(x["status"], "status"),
        createdAt: str(x["created_at"], "created_at"),
        orderNo: str(x["order_no"], "order_no"),
        sellerName: str(x["seller_name"], "seller_name"),
        itemCount: num(x["item_count"], "item_count"),
      };
    }),
    next: next ? { at: str(next["at"], "at"), id: str(next["id"], "id") } : null,
  };
}

const REFUND_STATES = ["none", "initiated", "pending", "processed", "failed", "manual"] as const;

/** `pickup_code` is null when there is nothing to show; a code that is not exactly six digits is treated as absent. */
export function parsePickupCode(v: unknown): PickupCode | null {
  if (v == null || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o["code"] !== "string" || !/^\d{6}$/.test(o["code"])) return null;
  return {
    code: o["code"],
    attemptsLeft: typeof o["attempts_left"] === "number" ? o["attempts_left"] : null,
    lockedUntil: typeof o["locked_until"] === "string" ? o["locked_until"] : null,
  };
}

/** `refund` always has a state; a missing or unknown one becomes "none" or "manual" so no promise is made by mistake. */
export function parseRefund(v: unknown): RefundInfo {
  const empty: RefundInfo = {
    state: "none",
    amountPaise: null,
    dueAt: null,
    trigger: null,
    processedAt: null,
  };
  if (v == null || typeof v !== "object" || Array.isArray(v)) return empty;
  const o = v as Record<string, unknown>;
  const st = o["state"];
  const state: RefundState =
    typeof st === "string" && (REFUND_STATES as readonly string[]).includes(st)
      ? (st as RefundState)
      : "manual";
  const s = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : null);
  const n = o["amount_paise"];
  return {
    state,
    amountPaise: typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null,
    dueAt: s("due_at"),
    trigger: s("trigger"),
    processedAt: s("processed_at"),
  };
}

/** One return with its timeline; null when it is not the caller's. */
export async function getMyReturn(id: string): Promise<ReturnDetail | null> {
  let raw: unknown;
  try {
    raw = await callRpc("get_my_return", { p_id: id });
  } catch (e) {
    if (e instanceof RpcError && e.code === "not_found") return null;
    throw e;
  }
  const o = rec(raw, "return");
  const choice = str(o["customer_choice"], "customer_choice");
  return {
    returnId: str(o["return_id"], "return_id"),
    shortCode: str(o["short_code"], "short_code"),
    status: str(o["status"], "status"),
    createdAt: str(o["created_at"], "created_at"),
    orderId: str(o["order_id"], "order_id"),
    orderNo: str(o["order_no"], "order_no"),
    sellerName: str(o["seller_name"], "seller_name"),
    customerChoice: choice === "dropoff" ? "dropoff" : "pickup",
    pickupBy: optStr(o["pickup_by"], "pickup_by"),
    customerNote: optStr(o["customer_note"], "customer_note"),
    windowEndsAt: optStr(o["window_ends_at"], "window_ends_at"),
    decisionReason: optStr(o["decision_reason"], "decision_reason"),
    canCancel: bool(o["can_cancel"], "can_cancel"),
    lines: arr(o["lines"], "lines").map((l) => {
      const y = rec(l, "line");
      const r = y["reason"];
      const rr = r == null ? null : rec(r, "reason");
      return {
        orderItemId: str(y["order_item_id"], "order_item_id"),
        title: snapshotTitle(y["title"]),
        qty: num(y["qty"], "qty"),
        reasonCode: str(y["reason_code"], "reason_code"),
        reasonKind: str(y["reason_kind"], "reason_kind") === "fault" ? "fault" : "change_of_mind",
        reason: rr
          ? {
              en: str(rr["en"], "en"),
              hi: typeof rr["hi"] === "string" && rr["hi"] !== "" ? rr["hi"] : str(rr["en"], "en"),
            }
          : null,
      };
    }),
    events: arr(o["events"], "events").map((e) => {
      const y = rec(e, "event");
      return {
        at: str(y["at"], "at"),
        status: str(y["status"], "status"),
        by: str(y["by"], "by"),
        reason: optStr(y["reason"], "reason"),
      };
    }),
    photoCount: arr(o["photos"], "photos").length,
    pickupCode: parsePickupCode(o["pickup_code"]),
    refund: parseRefund(o["refund"]),
  };
}

const RIDER_STATUSES = [
  "requested",
  "booked",
  "assigned",
  "picked_up",
  "delivered",
  "cancelled",
  "failed",
];

/** The rider pickup of one return, or null when there is none. Never throws: a failed read must not break the return page. */
export async function getReturnRider(id: string): Promise<ReturnRider | null> {
  try {
    const o = rec(await callRpc("get_return_pickup", { p_return_id: id }), "return pickup");
    if (o["pickup"] == null) return null;
    const p = rec(o["pickup"], "pickup");
    const status = str(p["status"], "status");
    if (!RIDER_STATUSES.includes(status)) return null;
    const url = optStr(p["tracking_url"], "tracking_url");
    return {
      status: status as ReturnRider["status"],
      riderLabel: optStr(p["rider_label"], "rider_label"),
      trackingUrl: url !== null && url.startsWith("https://") ? url : null,
    };
  } catch {
    return null;
  }
}

/** Where the customer wants the money for a cash-on-delivery return (api.get_return_refund_destination). A failed read is "does not apply": the page then simply leaves the section out. */
export async function getReturnDestination(id: string): Promise<RefundDestination> {
  try {
    return parseDestination(await callRpc("get_return_refund_destination", { p_id: id }));
  } catch {
    return { applies: false };
  }
}
