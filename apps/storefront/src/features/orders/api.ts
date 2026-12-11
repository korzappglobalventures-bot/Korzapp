import "server-only";
import { arr, callRpc, num, optStr, rec, RpcError, str } from "../../lib/rpc";

// Signed-in order reads (contract: migration 0036). Never cached.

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
  };
  items: {
    title: string;
    variant: string | null;
    qty: number;
    unitPricePaise: number;
    lineTotalPaise: number;
  }[];
  shipments: {
    shipmentId: string;
    sellerName: string;
    status: string;
    deliveryMode: string | null;
  }[];
  invoices: { number: string; status: string }[];
  /** Server says the customer may cancel now (migration 0042); false when the key is absent. */
  canCancel: boolean;
};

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
    },
    items: arr(o["items"], "items").map((r) => {
      const i = rec(r, "order line");
      return {
        title: str(i["title"], "title"),
        variant: variantText(i["variant"]),
        qty: num(i["qty"], "qty"),
        unitPricePaise: num(i["unit_price_paise"], "unit_price_paise"),
        lineTotalPaise: num(i["line_total_paise"], "line_total_paise"),
      };
    }),
    shipments: arr(o["shipments"], "shipments").map((r) => {
      const s = rec(r, "shipment");
      return {
        shipmentId: str(s["shipment_id"], "shipment_id"),
        sellerName: str(s["seller_name"], "seller_name"),
        status: str(s["status"], "status"),
        deliveryMode: optStr(s["delivery_mode"], "delivery_mode"),
      };
    }),
    invoices: arr(o["invoices"] ?? [], "invoices").map((r) => {
      const v = rec(r, "invoice");
      return { number: str(v["number"], "number"), status: str(v["status"], "status") };
    }),
    canCancel: o["can_cancel"] === true,
  };
}
