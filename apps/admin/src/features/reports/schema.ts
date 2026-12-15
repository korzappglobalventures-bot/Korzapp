import { z } from "zod";

/** The three admin report RPCs (migration 0125, DBSCHEMA C-129). Counts, sums and medians only; money in paise. */
const head = {
  window: z.enum(["last_7d", "last_30d", "current_fy"]),
  from: z.string(),
  to: z.string(),
  bucket: z.enum(["day", "month"]),
  fy: z.string().nullable(),
  as_of: z.string(),
};

const point = (key: string) =>
  z
    .array(z.object({ period: z.string() }).catchall(z.number()))
    .transform((a) => a.map((p) => ({ period: p.period, value: p[key] ?? 0 })));

export const ordersSchema = z.object({
  ...head,
  orders_placed: z.number(),
  orders_cod: z.number(),
  orders_prepaid: z.number(),
  item_value_paise: z.number(),
  series: point("orders"),
  delivered_by_mode: z.array(
    z.object({ mode: z.string(), delivered: z.number(), median_hours: z.number().nullable() }),
  ),
  failed_by_mode: z.array(z.object({ mode: z.string(), failed: z.number() })),
  codes_locked_now: z.number(),
  shipments_confirmed: z.number(),
  shipments_cancelled: z.number(),
  cancellation_rate_pct: z.number().nullable(),
  cancelled_by: z.object({
    customer: z.number(),
    seller: z.number(),
    system: z.number(),
    admin: z.number(),
  }),
});
export type OrdersReport = z.infer<typeof ordersSchema>;

export const supplySchema = z.object({
  ...head,
  sellers_by_segment: z.object({ A: z.number(), B: z.number(), C: z.number() }),
  active_sellers: z.number(),
  live_products: z.number(),
  listings_in_review: z.number(),
  listings_rejected: z.number(),
  new_customers_total: z.number(),
  new_customers: point("customers"),
});
export type SupplyReport = z.infer<typeof supplySchema>;

export const serviceSchema = z.object({
  ...head,
  tickets_opened: z.number(),
  tickets_open_now: z.number(),
  grievances_received: z.number(),
  grievances_open_now: z.number(),
  breaches: z.object({ ack_overdue: z.number(), resolve_overdue: z.number() }),
  searches: z.number(),
  searches_zero_result: z.number(),
  zero_result_pct: z.number().nullable(),
  searches_log_from: z.string().nullable(),
});
export type ServiceReport = z.infer<typeof serviceSchema>;
