import { z } from "zod";

export const BILLING_PERIODS = ["monthly", "yearly"] as const;
export type BillingPeriod = (typeof BILLING_PERIODS)[number];

export const planSchema = z.object({
  id: z.string(),
  name: z.string(),
  price_paise: z.number(),
  billing_period: z.enum(BILLING_PERIODS),
});
export type Plan = z.infer<typeof planSchema>;
export const planListSchema = z.array(planSchema);

export const SUBSCRIPTION_STATUSES = [
  "pending_payment",
  "awaiting_approval",
  "active",
  "rejected",
  "expired",
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const subscriptionSchema = z.object({
  id: z.string(),
  plan_id: z.string(),
  plan_name: z.string(),
  status: z.enum(SUBSCRIPTION_STATUSES),
  amount_paise: z.number(),
  billing_period: z.enum(BILLING_PERIODS),
  reference: z.string().nullable(),
  decision_reason: z.string().nullable(),
  featured_product_id: z.string().nullable(),
  period_start: z.string().nullable(),
  period_end: z.string().nullable(),
  version: z.number(),
});
export type Subscription = z.infer<typeof subscriptionSchema>;
