import { z } from "zod";

/** api.fees_* and api.commission_quote (migration 0130). Staff ids are never returned. */
export const scopes = ["platform", "category", "category_band", "product"] as const;
export type Scope = (typeof scopes)[number];

export const rateSchema = z.object({
  id: z.number(),
  scope: z.enum(scopes),
  scope_id: z.string().nullable(),
  scope_label: z.string().nullable(),
  category_id: z.string().nullable(),
  band_min_paise: z.number().nullable(),
  band_max_paise: z.number().nullable(),
  rate_bps: z.number(),
  valid_from: z.string(),
  valid_to: z.string().nullable(),
  status: z.enum(["scheduled", "active", "expired"]),
  reason: z.string().nullable(),
  made_by: z.enum(["you", "staff", "system"]),
  approved_by_you: z.boolean().nullable().optional(),
});
export type Rate = z.infer<typeof rateSchema>;

export const cursorSchema = z.object({ from: z.string(), id: z.number() });
export type RateCursor = z.infer<typeof cursorSchema>;

export const ratesSchema = z.object({ items: z.array(rateSchema), next: cursorSchema.nullable() });
export type RatesPage = z.infer<typeof ratesSchema>;

export const proposalSchema = z.object({
  id: z.number(),
  scope: z.enum(scopes),
  scope_id: z.string().nullable(),
  scope_label: z.string().nullable(),
  category_id: z.string().nullable(),
  band_min_paise: z.number().nullable(),
  band_max_paise: z.number().nullable(),
  proposed_bps: z.number(),
  current_bps: z.number().nullable(),
  valid_from: z.string().nullable(),
  reason: z.string(),
  increase: z.boolean(),
  rising_listings: z.number(),
  affected_listings: z.number(),
  status: z.enum(["pending", "approved", "rejected", "withdrawn"]),
  created_at: z.string(),
  decided_at: z.string().nullable(),
  decision_reason: z.string().nullable(),
  mine: z.boolean(),
});
export type Proposal = z.infer<typeof proposalSchema>;
export const proposalsSchema = z.object({ items: z.array(proposalSchema) });

export const categoriesSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      parent_id: z.string().nullable(),
      path: z.string().nullable(),
    }),
  ),
});
export type FeeCategory = z.infer<typeof categoriesSchema>["items"][number];

export const productsSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      category_name: z.string().nullable(),
      status: z.string().nullable(),
      rate_bps: z.number().nullable(),
    }),
  ),
});
export type FeeProduct = z.infer<typeof productsSchema>["items"][number];

export const previewSchema = z.object({
  affected: z.number(),
  rising: z.number(),
  falling: z.number().optional(),
  unknown: z.number().optional(),
  max_rise_bps: z.number().optional(),
  capped: z.boolean().optional(),
  increase: z.boolean(),
  notice_days: z.number().nullable(),
});
export type Preview = z.infer<typeof previewSchema>;

export const quoteSchema = z.object({
  rate_bps: z.number().nullable(),
  rate_scope: z.string().nullable(),
  qty: z.number(),
  base_paise: z.number(),
  commission_paise: z.number().nullable(),
  take_home_paise: z.number().nullable(),
  upcoming: z.object({ rate_bps: z.number(), from: z.string() }).nullable(),
  not_included: z.array(z.string()).optional(),
});
export type Quote = z.infer<typeof quoteSchema>;
