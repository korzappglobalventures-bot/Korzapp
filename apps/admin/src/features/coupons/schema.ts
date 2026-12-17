import { z } from "zod";

/** api.coupon_* (migration 0160). No staff id and no customer id: the desk learns only whether the caller made the change. */
export const COUPON_STATES = ["draft", "pending_approval", "active", "paused", "expired"] as const;
export type CouponState = (typeof COUPON_STATES)[number];

const redemptionsSchema = z.object({ held: z.number(), applied: z.number(), released: z.number() });

export const couponSchema = z.object({
  id: z.string(),
  code: z.string(),
  title: z.string().nullable(),
  kind: z.enum(["percent", "flat"]),
  value_bps: z.number().nullable(),
  value_paise: z.number().nullable(),
  max_discount_paise: z.number().nullable(),
  min_order_paise: z.number(),
  budget_paise: z.number().nullable(),
  used_paise: z.number(),
  per_user_limit: z.number().nullable(),
  first_order_only: z.boolean(),
  auto_apply: z.boolean(),
  seller_share_bps: z.number().nullable(),
  funded_by: z.string().nullable(),
  seller_id: z.string().nullable(),
  /** 'seller' = made by a shop in the seller app (the shop pays all of it); staff cannot edit those. */
  created_via: z.string().optional(),
  held_by_staff: z.boolean().optional(),
  seller_name: z.string().nullable().optional(),
  category_ids: z.array(z.string()),
  product_ids: z.array(z.string()),
  valid_from: z.string().nullable(),
  valid_to: z.string().nullable(),
  status: z.enum(COUPON_STATES),
  /** status, but an active coupon past its end reads "expired" and one not yet started reads "scheduled". */
  state: z.string(),
  missing: z.array(z.string()),
  needs_approval: z.boolean().nullable(),
  created_by_me: z.boolean(),
  requested_by_me: z.boolean(),
  version: z.number(),
  redemptions: redemptionsSchema,
  history: z
    .array(
      z.object({
        at: z.string(),
        action: z.string(),
        reason: z.string().nullable(),
        by_me: z.boolean(),
      }),
    )
    .optional(),
});
export type Coupon = z.infer<typeof couponSchema>;

export const couponListSchema = z.object({
  items: z.array(couponSchema),
  has_more: z.boolean(),
  counts: z.object({
    draft: z.number(),
    pending_approval: z.number(),
    active: z.number(),
    paused: z.number(),
    expired: z.number(),
  }),
});
export type CouponList = z.infer<typeof couponListSchema>;

export const redemptionsPageSchema = z.object({
  items: z.array(
    z.object({
      id: z.number(),
      status: z.enum(["held", "applied", "released"]),
      discount_paise: z.number(),
      at: z.string(),
      order_no: z.string().nullable(),
    }),
  ),
  has_more: z.boolean(),
});
export type RedemptionsPage = z.infer<typeof redemptionsPageSchema>;

/** api.coupon_abuse_signals (migration 0164): counts only. No customer id, phone or order, only coupon codes staff or shops made. */
export const abuseSignalsSchema = z.object({
  tries: z.object({
    tries_hour: z.number(),
    refused_hour: z.number(),
    sources_hour: z.number(),
    at_limit_hour: z.number(),
    tries_day: z.number(),
    refused_day: z.number(),
    sources_day: z.number(),
  }),
  coupons: z.array(
    z.object({
      coupon_id: z.string(),
      code: z.string(),
      title: z.string().nullable(),
      status: z.string(),
      funded_by: z.string().nullable(),
      redemptions_hour: z.number(),
      redemptions_day: z.number(),
      people_day: z.number(),
      budget_paise: z.number().nullable(),
      used_paise: z.number(),
      used_pct: z.number().nullable(),
      burst: z.boolean(),
    }),
  ),
  limits: z.object({
    per_minute: z.number(),
    failures_per_hour: z.number(),
    guest_per_minute: z.number(),
    retention_hours: z.number(),
  }),
  burst_per_hour: z.number().nullable(),
  generated_at: z.string(),
});
export type AbuseSignals = z.infer<typeof abuseSignalsSchema>;
