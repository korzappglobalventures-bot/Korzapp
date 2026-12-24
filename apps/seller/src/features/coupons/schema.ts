import { z } from "zod";

export const COUPON_STATES = ["draft", "pending_approval", "active", "paused", "expired"] as const;

/** The shop's rules from api.seller_coupon_list (migration 0163). A null limit means no approved limit exists yet. */
export const rulesSchema = z.object({
  self_serve: z.boolean(),
  max_percent_bps: z.number().nullable(),
  max_budget_paise: z.number().nullable(),
  max_days: z.number().nullable(),
  max_open: z.number(),
  max_auto: z.number(),
});
export type CouponRules = z.infer<typeof rulesSchema>;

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
  valid_from: z.string().nullable(),
  valid_to: z.string().nullable(),
  /** Where it applies (migration 0163): empty lists mean the whole shop. */
  category_ids: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  product_ids: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  status: z.enum(COUPON_STATES),
  /** status, but an active coupon past its end reads "expired" and one not yet started reads "scheduled". */
  state: z.string(),
  missing: z.array(z.string()),
  limits: z.array(z.string()),
  held_by_staff: z.boolean(),
  version: z.number(),
  redemptions: z.object({ held: z.number(), applied: z.number(), released: z.number() }),
  rules: rulesSchema.optional(),
  history: z
    .array(
      z.object({
        at: z.string(),
        action: z.string(),
        reason: z.string().nullable(),
        by_staff: z.boolean(),
      }),
    )
    .optional(),
});
export type Coupon = z.infer<typeof couponSchema>;

export const couponListSchema = z.object({
  items: z.array(couponSchema),
  has_more: z.boolean(),
  rules: rulesSchema,
  counts: z.record(z.string(), z.number()),
});
export type CouponList = z.infer<typeof couponListSchema>;

export const redemptionsSchema = z.object({
  items: z.array(
    z.object({
      id: z.number(),
      status: z.string(),
      discount_paise: z.number(),
      at: z.string(),
      order_no: z.union([z.string(), z.number()]).nullable(),
    }),
  ),
  has_more: z.boolean(),
});
export type Redemptions = z.infer<typeof redemptionsSchema>;

export const deletedSchema = z.object({ deleted: z.boolean() });
