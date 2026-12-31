import { z } from "zod";

export const BILLING_PERIODS = ["monthly", "yearly"] as const;
export type BillingPeriod = (typeof BILLING_PERIODS)[number];

export const SUBSCRIPTION_STATUSES = [
  "pending_payment",
  "awaiting_approval",
  "active",
  "rejected",
  "expired",
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/** api.admin_subscription_plans (migration 0296). */
export const planSchema = z.object({
  id: z.string(),
  name: z.string(),
  price_paise: z.number(),
  billing_period: z.enum(BILLING_PERIODS),
  active: z.boolean(),
  version: z.number(),
  created_at: z.string(),
});
export type Plan = z.infer<typeof planSchema>;
export const planListSchema = z.array(planSchema);

/** api.admin_subscription_queue. */
export const queueItemSchema = z.object({
  id: z.string(),
  seller_id: z.string(),
  seller_name: z.string(),
  plan_id: z.string(),
  plan_name: z.string(),
  status: z.enum(SUBSCRIPTION_STATUSES),
  amount_paise: z.number(),
  billing_period: z.enum(BILLING_PERIODS),
  reference: z.string().nullable(),
  recorded_at: z.string().nullable(),
  approved_at: z.string().nullable(),
  decision_reason: z.string().nullable(),
  period_start: z.string().nullable(),
  period_end: z.string().nullable(),
  created_at: z.string(),
  version: z.number(),
});
export type QueueItem = z.infer<typeof queueItemSchema>;

export const queueSchema = z.object({
  items: z.array(queueItemSchema),
  has_more: z.boolean(),
  can_record: z.boolean(),
  can_decide: z.boolean(),
});
export type Queue = z.infer<typeof queueSchema>;
