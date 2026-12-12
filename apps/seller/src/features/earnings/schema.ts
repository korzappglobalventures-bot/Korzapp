import { z } from "zod";

const balance = z.object({ posted_paise: z.number(), pending_paise: z.number() });
const group = z.object({
  shipments: z.number(),
  sales_paise: z.number(),
  commission_paise: z.number(),
  net_paise: z.number(),
});

/** api.seller_earnings (migration 0063). Read only: no customer data, nothing here is a payout. */
export const earningsSchema = z.object({
  seller_id: z.string(),
  balances: z.object({
    seller_payable: balance.optional(),
    seller_receivable: balance.optional(),
    seller_reserve: balance.optional(),
    seller_deposit_liability: balance.optional(),
  }),
  totals: z.object({ in_progress: group, delivered: group, not_counted: z.number() }),
  items: z.array(
    z.object({
      shipment_id: z.string(),
      order_no: z.string(),
      status: z.string(),
      payment_method: z.string(),
      delivery_mode: z.string().nullable(),
      counted: z.boolean(),
      sales_paise: z.number(),
      commission_paise: z.number(),
      net_paise: z.number(),
      created_at: z.string(),
    }),
  ),
  next: z.object({ created_at: z.string(), id: z.string() }).nullable(),
});

export type Earnings = z.infer<typeof earningsSchema>;
export type EarningsCursor = NonNullable<Earnings["next"]>;
export type EarningsItem = Earnings["items"][number];
