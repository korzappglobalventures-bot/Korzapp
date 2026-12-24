import { z } from "zod";

/** The windows the server accepts (migration 0232). */
export const PERFORMANCE_WINDOWS = [7, 30, 90] as const;
export type PerformanceWindow = (typeof PERFORMANCE_WINDOWS)[number];

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** api.seller_performance: plain counts over the seller's own shipments. No target and no grade exist in the data. */
export const performanceSchema = z.object({
  window_days: z.number().int(),
  from_day: day,
  to_day: day,
  orders: z.number().int(),
  delivered: z.number().int(),
  cancelled: z.number().int(),
  returns: z.number().int(),
  on_time: z.object({
    available: z.boolean(),
    delivered_with_promise: z.number().int(),
    on_time: z.number().int().nullable(),
  }),
  reviews: z.object({ count: z.number().int(), average: z.coerce.number().nullable() }),
});
export type Performance = z.infer<typeof performanceSchema>;
