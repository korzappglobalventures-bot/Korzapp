import "server-only";
import { arr, callRpc, num, optStr, rec, RpcError, str } from "../../lib/rpc";

// Signed-in tracking reads (contract: migration 0059). Never cached.

/** Step keys the server returns, in display order; an unknown key from a newer server is skipped. */
export const STEP_KEYS = [
  "placed",
  "confirmed",
  "seller_accepted",
  "packed",
  "ready_for_pickup",
  "shipped",
  "out_for_delivery",
  "delivered",
] as const;
export type StepKey = (typeof STEP_KEYS)[number];
export type StepState = "done" | "current" | "pending";

export type TimelineShipment = {
  shipmentId: string;
  sellerName: string;
  /** `cancelled` when the shipment ended; the page then shows the done steps and the end. */
  terminal: "cancelled" | null;
  terminalAt: string | null;
  steps: { key: StepKey; state: StepState; at: string | null }[];
};

export type OrderTimeline = {
  shipments: TimelineShipment[];
  refundedAt: string | null;
  canChangeAddress: boolean;
  addressChangedAt: string | null;
  placeOfSupplyState: string;
  shipTo: {
    name: string;
    line1: string;
    line2: string | null;
    landmark: string | null;
    city: string;
    stateCode: string;
    pincode: string;
    addressId: string | null;
  };
};

const isStepKey = (k: string): k is StepKey => (STEP_KEYS as readonly string[]).includes(k);

/** The order's timeline, or null when it does not exist (the page 404s). */
export async function getOrderTimeline(orderId: string): Promise<OrderTimeline | null> {
  let raw: unknown;
  try {
    raw = await callRpc("get_my_order_timeline", { p_order_id: orderId });
  } catch (e) {
    if (e instanceof RpcError && e.code === "not_found") return null;
    throw e;
  }
  const o = rec(raw, "timeline");
  const to = rec(o["ship_to"], "ship_to");
  return {
    shipments: arr(o["shipments"], "shipments").map((s) => {
      const r = rec(s, "shipment");
      return {
        shipmentId: str(r["shipment_id"], "shipment_id"),
        sellerName: optStr(r["seller_name"], "seller_name") ?? "",
        terminal: r["terminal"] === "cancelled" ? "cancelled" : null,
        terminalAt: optStr(r["terminal_at"], "terminal_at"),
        steps: arr(r["steps"], "steps").flatMap((raw2) => {
          const st = rec(raw2, "step");
          const key = str(st["key"], "key");
          if (!isStepKey(key)) return [];
          const state = str(st["state"], "state");
          return [
            {
              key,
              state: (state === "done" || state === "current" ? state : "pending") as StepState,
              at: optStr(st["at"], "at"),
            },
          ];
        }),
      };
    }),
    refundedAt: optStr(o["refunded_at"], "refunded_at"),
    canChangeAddress: o["can_change_address"] === true,
    addressChangedAt: optStr(o["address_changed_at"], "address_changed_at"),
    placeOfSupplyState: str(o["place_of_supply_state"], "place_of_supply_state"),
    shipTo: {
      name: str(to["name"], "name"),
      line1: str(to["line1"], "line1"),
      line2: optStr(to["line2"], "line2"),
      landmark: optStr(to["landmark"], "landmark"),
      city: str(to["city"], "city"),
      stateCode: str(to["state_code"], "state_code"),
      pincode: str(to["pincode"], "pincode"),
      addressId: optStr(to["address_id"], "address_id"),
    },
  };
}

export type InvoiceDoc = {
  number: string;
  docType: "INV" | "BOS" | "SIM";
  status: string;
  issuedAt: string;
  sellerLegalName: string;
  sellerTaxId: string;
  placeOfSupplyState: string;
  billTo: { name: string; city: string; stateCode: string; pincode: string };
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  roundOffPaise: number;
  totalPaise: number;
  lines: {
    description: string;
    hsn: string;
    qty: number;
    taxablePaise: number;
    gstRateBps: number;
    taxPaise: number;
  }[];
};
export type OrderInvoices = {
  orderNo: string;
  paymentMethod: string;
  taxMode: string;
  invoices: InvoiceDoc[];
};

export async function getOrderInvoices(orderId: string): Promise<OrderInvoices | null> {
  let raw: unknown;
  try {
    raw = await callRpc("get_my_order_invoices", { p_order_id: orderId });
  } catch (e) {
    if (e instanceof RpcError && e.code === "not_found") return null;
    throw e;
  }
  const o = rec(raw, "invoices");
  return {
    orderNo: str(o["order_no"], "order_no"),
    paymentMethod: str(o["payment_method"], "payment_method"),
    taxMode: str(o["tax_mode"], "tax_mode"),
    invoices: arr(o["invoices"], "invoices").map((raw2) => {
      const v = rec(raw2, "invoice");
      const b = rec(v["bill_to"] ?? {}, "bill_to");
      const doc = str(v["doc_type"], "doc_type");
      return {
        number: str(v["number"], "number"),
        docType: doc === "BOS" || doc === "SIM" ? doc : "INV",
        status: str(v["status"], "status"),
        issuedAt: str(v["issued_at"], "issued_at"),
        sellerLegalName: optStr(v["seller_legal_name"], "seller_legal_name") ?? "",
        sellerTaxId: str(v["seller_tax_id"], "seller_tax_id"),
        placeOfSupplyState: str(v["place_of_supply_state"], "place_of_supply_state"),
        billTo: {
          name: optStr(b["name"], "name") ?? "",
          city: optStr(b["city"], "city") ?? "",
          stateCode: optStr(b["state_code"], "state_code") ?? "",
          pincode: optStr(b["pincode"], "pincode") ?? "",
        },
        taxablePaise: num(v["taxable_paise"], "taxable_paise"),
        cgstPaise: num(v["cgst_paise"], "cgst_paise"),
        sgstPaise: num(v["sgst_paise"], "sgst_paise"),
        igstPaise: num(v["igst_paise"], "igst_paise"),
        roundOffPaise: num(v["round_off_paise"], "round_off_paise"),
        totalPaise: num(v["total_paise"], "total_paise"),
        lines: arr(v["lines"], "lines").map((raw3) => {
          const l = rec(raw3, "line");
          return {
            description: str(l["description"], "description"),
            hsn: str(l["hsn"], "hsn"),
            qty: num(l["qty"], "qty"),
            taxablePaise: num(l["taxable_paise"], "taxable_paise"),
            gstRateBps: num(l["gst_rate_bps"], "gst_rate_bps"),
            taxPaise:
              num(l["cgst_paise"], "cgst_paise") +
              num(l["sgst_paise"], "sgst_paise") +
              num(l["igst_paise"], "igst_paise"),
          };
        }),
      };
    }),
  };
}

export type DeliveryCode = {
  shipmentId: string;
  kind: "delivery_otp" | "pickup_code";
  code: string;
  sellerName: string;
};

/**
 * The open delivery and pickup codes of the caller's own order (migration 0071). The code is shown to the customer and to nobody else; the seller types
 * it at the door. A read failure returns an empty list: the order page must not break because this optional panel could not load.
 */
export async function getDeliveryCodes(orderId: string): Promise<DeliveryCode[]> {
  try {
    const o = rec(
      await callRpc("get_my_delivery_codes", { p_order_id: orderId }),
      "delivery codes",
    );
    return arr(o["codes"], "codes").flatMap((raw) => {
      const r = rec(raw, "code");
      const kind = str(r["kind"], "kind");
      const code = str(r["code"], "code");
      if ((kind !== "delivery_otp" && kind !== "pickup_code") || !/^[0-9]{6}$/.test(code))
        return [];
      return [
        {
          shipmentId: str(r["shipment_id"], "shipment_id"),
          kind,
          code,
          sellerName: optStr(r["seller_name"], "seller_name") ?? "",
        } satisfies DeliveryCode,
      ];
    });
  } catch {
    return [];
  }
}

/** After a seller accepted: may the customer still cancel, and what would it cost (0294)? Null when not allowed or the read fails. */
export async function getCancelAfterAccept(orderId: string): Promise<{ feePaise: number } | null> {
  try {
    const raw = rec(
      await callRpc("my_order_cancel_options", { p_order_id: orderId }),
      "cancel_options",
    );
    if (raw["can_cancel_after_accept"] !== true) return null;
    const fee = Number(raw["fee_paise"] ?? 0);
    return { feePaise: Number.isFinite(fee) && fee > 0 ? fee : 0 };
  } catch {
    return null;
  }
}
