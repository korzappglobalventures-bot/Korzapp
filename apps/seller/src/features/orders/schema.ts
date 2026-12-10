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
  total_paise: paise,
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

export const sellerOrderLineSchema = z.object({
  title: z.string(),
  variant: z.string().nullish(),
  qty: z.number().int().positive(),
  unit_price_paise: paise,
  line_total_paise: paise,
});

export const sellerOrderDetailSchema = z.object({
  shipment_id: z.string(),
  order_no: z.string(),
  status: z.string(),
  delivery_mode: z.string().nullish(),
  payment_method: z.enum(["prepaid", "cod"]),
  cod_amount_paise: paise.default(0),
  total_paise: paise.nullish(),
  placed_at: z.string(),
  items: z.array(sellerOrderLineSchema),
});
export type SellerOrderDetail = z.infer<typeof sellerOrderDetailSchema>;

/** Grand total to show: the server value, else the sum of the lines. */
export function detailTotalPaise(d: SellerOrderDetail): number {
  return d.total_paise ?? d.items.reduce((sum, i) => sum + i.line_total_paise, 0);
}
