import { z } from "zod";

/** api.admin_ops_trend (migration 0075): the platform window, per IST day, the shipment status mix and the five sellers with most sales. Money in paise. */
export const trendSchema = z.object({
  from: z.string(),
  to: z.string(),
  days: z.array(z.object({ day: z.string(), orders: z.number(), sales_paise: z.number() })),
  status: z.record(z.string(), z.number()),
  top_sellers: z.array(
    z.object({
      seller_id: z.string(),
      seller_name: z.string().nullable(),
      orders: z.number(),
      sales_paise: z.number(),
    }),
  ),
  total_orders: z.number(),
  total_sales_paise: z.number(),
});
export type Trend = z.infer<typeof trendSchema>;
