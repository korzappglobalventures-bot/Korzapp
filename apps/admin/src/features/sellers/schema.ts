import { z } from "zod";

/** api.admin_sellers_list (migration 0111): no tax identifier and no legal name in a list row. */
export const sellerItemSchema = z.object({
  seller_id: z.string(),
  display_name: z.string(),
  slug: z.string(),
  city: z.string().nullable(),
  tax_segment: z.string(),
  status: z.string(),
  created_at: z.string(),
  verified_maker: z.boolean(),
});
export type SellerItem = z.infer<typeof sellerItemSchema>;

export const sellersCursorSchema = z.object({ k: z.string(), id: z.string() });
export type SellersCursor = z.infer<typeof sellersCursorSchema>;

export const sellersPageSchema = z.object({
  items: z.array(sellerItemSchema),
  next: sellersCursorSchema.nullable(),
  total: z.number(),
  total_capped: z.boolean(),
});
export type SellersPage = z.infer<typeof sellersPageSchema>;

const last4 = z.string().nullable();

/** api.admin_seller_detail: tax identifiers and the bank account as last four only; no phone, email or grievance contact. */
export const sellerDetailSchema = z.object({
  seller_id: z.string(),
  display_name: z.string(),
  legal_name: z.string().nullable(),
  slug: z.string(),
  city: z.string().nullable(),
  home_state_code: z.string(),
  tax_segment: z.string(),
  status: z.string(),
  cod_status: z.enum(["disabled", "eligible", "enabled", "blocked"]),
  created_at: z.string(),
  approved_at: z.string().nullable(),
  tax_ids: z.object({
    gstin_last4: last4,
    udyam_last4: last4,
    enrolment_last4: last4,
    pan_last4: last4,
  }),
  bank: z.object({ status: z.string(), last4: z.string(), is_primary: z.boolean() }).nullable(),
  maker: z.object({
    verified: z.boolean(),
    badge_valid_to: z.string().nullable(),
    open_request: z.boolean(),
  }),
  store: z.object({
    logo_path: z.string().nullable(),
    description: z.string().nullable(),
    maker_story: z.string().nullable(),
    saved: z.boolean(),
  }),
  counts: z.object({
    products: z.record(z.string(), z.number()),
    orders_30d: z.number(),
    shipments_30d: z.record(z.string(), z.number()),
    grievances_open: z.number(),
    tickets_open_raised_by_seller: z.number(),
  }),
  application_events: z.array(
    z.object({
      kind: z.string(),
      from_status: z.string().nullable(),
      to_status: z.string().nullable(),
      at: z.string(),
      reason: z.string().nullable(),
    }),
  ),
  maker_history: z.array(
    z.object({
      status: z.string(),
      method: z.string(),
      requested_at: z.string().nullable(),
      decided_at: z.string().nullable(),
      reason: z.string().nullable(),
      badge_valid_to: z.string().nullable(),
    }),
  ),
});
export type SellerDetail = z.infer<typeof sellerDetailSchema>;

/** api.admin_seller_funnel (migration 0114): counts only, no seller id. `lead` is null: no table records a lead. */
export const funnelSchema = z.object({
  lead: z.null(),
  kyc_submitted: z.number(),
  kyc_approved: z.number(),
  first_listing: z.number(),
  live_5_products: z.number(),
  first_sale: z.number(),
  as_of: z.string(),
});
export type SellerFunnel = z.infer<typeof funnelSchema>;
