import { z } from "zod";

/** api.seller_sales_trend (migration 0075): per IST day orders and sales, the shipment status mix and the best products. Money in paise. */
export const trendSchema = z.object({
  seller_id: z.string(),
  from: z.string(),
  to: z.string(),
  days: z.array(z.object({ day: z.string(), orders: z.number(), sales_paise: z.number() })),
  status: z.record(z.string(), z.number()),
  top_products: z.array(
    z.object({ title: z.string(), units: z.number(), sales_paise: z.number() }),
  ),
  total_orders: z.number(),
  total_sales_paise: z.number(),
});
export type Trend = z.infer<typeof trendSchema>;
