import { z } from "zod";

export const FEE_STATUSES = ["owed", "applied", "collected", "waived"] as const;
export type FeeStatus = (typeof FEE_STATUSES)[number];

const bucketSchema = z.object({
  count: z.number().int().nonnegative(),
  paise: z.number().nonnegative(),
});

/** api.admin_cancellation_fees (migration 0299). No customer data in a row. */
export const feeItemSchema = z.object({
  id: z.string(),
  order_id: z.string(),
  order_no: z.string(),
  seller_name: z.string().nullable(),
  amount_paise: z.number().nonnegative(),
  status: z.enum(FEE_STATUSES),
  created_at: z.string(),
  applied_at: z.string().nullable(),
  carried_by_order_id: z.string().nullable(),
  carried_by_order_no: z.string().nullable(),
});
export type FeeItem = z.infer<typeof feeItemSchema>;

export const feePageSchema = z.object({
  summary: z.object({
    owed: bucketSchema,
    applied: bucketSchema,
    collected: bucketSchema,
    waived: bucketSchema,
    oldest_owed_at: z.string().nullable(),
  }),
  items: z.array(feeItemSchema),
  has_more: z.boolean(),
});
export type FeePage = z.infer<typeof feePageSchema>;
