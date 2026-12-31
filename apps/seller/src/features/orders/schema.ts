// Response parsers for api.seller_orders / api.get_seller_order (migration 0036). Parsed at the
// boundary so a changed server shape fails loudly here, not as NaN on screen.
import { z } from "zod";

const paise = z.number().int().nonnegative();

export const sellerOrderItemSchema = z.object({
  shipment_id: z.string(),
  order_no: z.string(),
  status: z.string(),
  delivery_mode: z.string().nullish(),
  payment_method: z.enum(["prepaid", "cod"]),
  cod_amount_paise: paise.default(0),
  /** Null for a delivery agent: prices are hidden from them (migration 0089). */
  total_paise: paise.nullish(),
  item_count: z.number().int().nonnegative().default(0),
  placed_at: z.string(),
});
export type SellerOrderSummary = z.infer<typeof sellerOrderItemSchema>;

export const sellerOrderPageSchema = z.object({
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  items: z.array(sellerOrderItemSchema),
});
export type SellerOrderPage = z.infer<typeof sellerOrderPageSchema>;

/**
 * The server returns the item's SKU attributes as a JSON object (e.g. {"pack":"Set of 4"}); older shapes
 * sent a plain string. Either way the screen shows one line of text: the values joined by " / ".
 */
const variantText = z
  .union([z.string(), z.record(z.string(), z.unknown())])
  .nullish()
  .transform((v) => {
    if (v == null) return undefined;
    if (typeof v === "string") return v || undefined;
    const text = Object.values(v)
      .filter((x) => x != null && x !== "")
      .map(String)
      .join(" / ");
    return text || undefined;
  });

export const sellerOrderLineSchema = z.object({
  title: z.string(),
  variant: variantText,
  qty: z.number().int().positive(),
  unit_price_paise: paise.nullish(),
  line_total_paise: paise.nullish(),
});

export const sellerOrderDetailSchema = z.object({
  shipment_id: z.string(),
  order_no: z.string(),
  status: z.string(),
  delivery_mode: z.string().nullish(),
  /** The delivery slot the customer booked (migration 0109): IST day and times; null when none. */
  slot: z
    .object({ day: z.string(), label: z.string().nullish(), from: z.string(), to: z.string() })
    .nullish(),
  payment_method: z.enum(["prepaid", "cod"]),
  cod_amount_paise: paise.default(0),
  /** The delivery charge of this shipment (migration 0118); null for a delivery agent or an older database. */
  delivery_fee_paise: paise.nullish(),
  /** Cash of an earlier order's cancellation fee this shipment carries (migration 0298); it belongs to Korza. 0 on an older database. */
  cancel_fee_cash_paise: paise.default(0),
  /** The fee this shipment's own cancel caused (0298); null for a delivery agent or when none. */
  cancel_fee_paise: paise.nullish(),
  total_paise: paise.nullish(),
  placed_at: z.string(),
  items: z.array(sellerOrderLineSchema),
});
export type SellerOrderDetail = z.infer<typeof sellerOrderDetailSchema>;

/** Grand total to show: the server value, else the sum of the lines. */
export function detailTotalPaise(d: SellerOrderDetail): number | null {
  if (d.total_paise != null) return d.total_paise;
  if (d.items.some((i) => i.line_total_paise == null)) return null;
  return d.items.reduce((sum, i) => sum + (i.line_total_paise ?? 0), 0);
}

/** Body of api.seller_accept_shipment / api.seller_reject_shipment (migration 0038). */
export const shipmentActionSchema = z.object({
  shipment_id: z.string(),
  status: z.string(),
});
export type ShipmentActionResult = z.infer<typeof shipmentActionSchema>;

/** Longest reason the server accepts (0038). */
export const REJECT_REASON_MAX = 200;
