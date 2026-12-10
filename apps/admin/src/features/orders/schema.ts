// Response parser for api.admin_orders (migration 0036).
import { z } from "zod";

export const adminOrderSchema = z.object({
  order_id: z.string(),
  order_no: z.string(),
  status: z.string(),
  payment_method: z.enum(["prepaid", "cod"]),
  grand_total_paise: z.number().int().nonnegative(),
  placed_at: z.string(),
  shipment_count: z.number().int().nonnegative(),
  seller_count: z.number().int().nonnegative(),
});
export type AdminOrder = z.infer<typeof adminOrderSchema>;

export const adminOrderPageSchema = z.object({
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  items: z.array(adminOrderSchema),
});
export type AdminOrderPage = z.infer<typeof adminOrderPageSchema>;
