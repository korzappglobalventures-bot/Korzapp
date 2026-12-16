import "server-only";
import { parseChoices, type CustomisationChoice } from "../cart/customisation";
import { arr, callRpc, num, optNum, optStr, rec, RpcError, str } from "../../lib/rpc";

// Signed-in order reads (contract: migration 0036). Never cached.

/** The booked slot of a shipment (migration 0109), or null when the customer chose none. */
function parseSlot(
  v: unknown,
): { day: string; label: string | null; from: string; to: string } | null {
  if (v == null) return null;
  const o = rec(v, "slot");
  return {
    day: str(o["day"], "slot.day"),
    label: optStr(o["label"], "slot.label"),
    from: str(o["from"], "slot.from"),
    to: str(o["to"], "slot.to"),
  };
}

export type OrderSummary = {
  orderId: string;
  orderNo: string;
  status: string;
  paymentMethod: string;
  grandTotalPaise: number;
  placedAt: string;
  itemCount: number;
};
export type OrderPage = { total: number; limit: number; offset: number; items: OrderSummary[] };

export type OrderDetail = {
  orderId: string;
  orderNo: string;
  status: string;
  paymentMethod: string;
  placedAt: string;
  taxMode: string;
  totals: {
    itemsPaise: number;
    deliveryFeePaise: number;
    codFeePaise: number;
    roundOffPaise: number;
    grandTotalPaise: number;
    /** Coupon discount in the total (migration for coupons); 0 when none or the server predates it. */
    discountPaise: number;
  };
  /** The coupon code used on this order, or null. */
  couponCode: string | null;
  items: {
    /** The SKU bought (migration 0065); null when the server predates that key. */
    skuId: string | null;
    title: string;
    variant: string | null;
    /** What the customer chose on a customised item (frozen at order time, 0083); empty otherwise. */
    customisation: CustomisationChoice[];
    qty: number;
    unitPricePaise: number;
    /** What the customer paid for the line, after its share of the discount. */
    lineTotalPaise: number;
    /** This line's share of the coupon discount (0 when none). */
    discountPaise: number;
  }[];
  shipments: {
    shipmentId: string;
    sellerName: string;
    status: string;
    deliveryMode: string | null;
    /** The delivery slot the customer booked (migration 0109): IST day and times; null when none. */
    slot: { day: string; label: string | null; from: string; to: string } | null;
  }[];
  invoices: { number: string; status: string }[];
  /** Server says the customer may cancel now (migration 0042); false when the key is absent. */
  canCancel: boolean;
  /** Refunds on this order, newest first (migration 0045); empty when the key is absent. */
  refunds: OrderRefund[];
};

/** Refund states the page knows; anything else the server may add later is shown as in progress. */
export type RefundStatus = "initiated" | "pending" | "processed" | "failed" | "manual";
export type OrderRefund = {
  refundId: string;
  amountPaise: number;
  status: RefundStatus;
  /** The raw reason code; the page maps unknown ones to a generic line. */
  reason: string;
  initiatedAt: string;
  processedAt: string | null;
};

const REFUND_STATUSES: readonly string[] = [
  "initiated",
  "pending",
  "processed",
  "failed",
  "manual",
];

export function parseRefund(raw: unknown): OrderRefund {
  const r = rec(raw, "refund");
  const status = str(r["status"], "status");
  return {
    refundId: str(r["refund_id"], "refund_id"),
    amountPaise: num(r["amount_paise"], "amount_paise"),
    // An unknown status must never crash the page: treat it as still in progress.
    status: REFUND_STATUSES.includes(status) ? (status as RefundStatus) : "pending",
    reason: optStr(r["reason"], "reason") ?? "unknown",
    initiatedAt: str(r["initiated_at"], "initiated_at"),
    processedAt: optStr(r["processed_at"], "processed_at"),
  };
}

export async function getMyOrders(page: number, limit: number): Promise<OrderPage> {
  const data = rec(
    await callRpc("my_orders", { p_limit: limit, p_offset: (page - 1) * limit }),
    "my_orders response",
  );
  return {
    total: num(data["total"], "total"),
    limit: num(data["limit"], "limit"),
    offset: num(data["offset"], "offset"),
    items: arr(data["items"], "items").map((raw) => {
      const o = rec(raw, "order item");
      return {
        orderId: str(o["order_id"], "order_id"),
        orderNo: str(o["order_no"], "order_no"),
        status: str(o["status"], "status"),
        paymentMethod: str(o["payment_method"], "payment_method"),
        grandTotalPaise: num(o["grand_total_paise"], "grand_total_paise"),
        placedAt: str(o["placed_at"], "placed_at"),
        itemCount: num(o["item_count"], "item_count"),
      };
    }),
  };
}

/** The variant may arrive as text or as an attribute object; show its values, or nothing. */
function variantText(v: unknown): string | null {
  if (typeof v === "string") return v.trim() || null;
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const parts = Object.values(v).filter(
      (x): x is string | number => typeof x === "string" || typeof x === "number",
    );
    return parts.length ? parts.join(" / ") : null;
  }
  return null;
}

/** One of the caller's orders, or null when it does not exist (`not_found`: the page 404s). */
export async function getMyOrder(orderId: string): Promise<OrderDetail | null> {
  let raw: unknown;
  try {
    raw = await callRpc("get_my_order", { p_order_id: orderId });
  } catch (e) {
    if (e instanceof RpcError && e.code === "not_found") return null;
    throw e;
  }
  const o = rec(raw, "order");
  const t = rec(o["totals"], "totals");
  return {
    orderId: str(o["order_id"], "order_id"),
    orderNo: str(o["order_no"], "order_no"),
    status: str(o["status"], "status"),
    paymentMethod: str(o["payment_method"], "payment_method"),
    placedAt: str(o["placed_at"], "placed_at"),
    taxMode: str(o["tax_mode"], "tax_mode"),
    totals: {
      itemsPaise: num(t["items_paise"], "items_paise"),
      deliveryFeePaise: num(t["delivery_fee_paise"], "delivery_fee_paise"),
      codFeePaise: num(t["cod_fee_paise"], "cod_fee_paise"),
      roundOffPaise: num(t["round_off_paise"], "round_off_paise"),
      grandTotalPaise: num(t["grand_total_paise"], "grand_total_paise"),
      discountPaise: optNum(t["discount_paise"], "discount_paise") ?? 0,
    },
    couponCode: optStr(o["coupon_code"], "coupon_code"),
    items: arr(o["items"], "items").map((r) => {
      const i = rec(r, "order line");
      return {
        skuId: optStr(i["sku_id"], "sku_id"),
        title: str(i["title"], "title"),
        variant: variantText(i["variant"]),
        customisation: parseChoices(i["customisation"]),
        qty: num(i["qty"], "qty"),
        unitPricePaise: num(i["unit_price_paise"], "unit_price_paise"),
        lineTotalPaise: num(i["line_total_paise"], "line_total_paise"),
        discountPaise: optNum(i["discount_paise"], "discount_paise") ?? 0,
      };
    }),
    shipments: arr(o["shipments"], "shipments").map((r) => {
      const s = rec(r, "shipment");
      return {
        shipmentId: str(s["shipment_id"], "shipment_id"),
        sellerName: str(s["seller_name"], "seller_name"),
        status: str(s["status"], "status"),
        deliveryMode: optStr(s["delivery_mode"], "delivery_mode"),
        slot: parseSlot(s["slot"]),
      };
    }),
    invoices: arr(o["invoices"] ?? [], "invoices").map((r) => {
      const v = rec(r, "invoice");
      return { number: str(v["number"], "number"), status: str(v["status"], "status") };
    }),
    canCancel: o["can_cancel"] === true,
    refunds: arr(o["refunds"] ?? [], "refunds").map(parseRefund),
  };
}
