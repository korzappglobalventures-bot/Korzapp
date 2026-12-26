import { z } from "zod";

/** api.moderation_flags (migration 0252): banned words found in the title or description of products in review. */
export const flagsSchema = z.object({
  flags: z.array(z.object({ product_id: z.string(), words: z.array(z.string()) })),
});

/** api.moderation_takedown_state. */
export const takedownStateSchema = z.object({
  taken_down: z.boolean(),
  status: z.string(),
  version: z.number(),
  reason: z.string().nullable(),
  at: z.string().nullable(),
  by_you: z.boolean().nullable(),
});
export type TakedownState = z.infer<typeof takedownStateSchema>;

/** api.moderation_find_products. */
export const foundProductsSchema = z.object({
  items: z.array(
    z.object({
      product_id: z.string(),
      title: z.string(),
      status: z.string(),
      version: z.number(),
      seller: z.object({ id: z.string(), display_name: z.string() }),
    }),
  ),
});
export type FoundProduct = z.infer<typeof foundProductsSchema>["items"][number];

/** api.moderation_queue (migration 0060). */
export const queueItemSchema = z.object({
  product_id: z.string(),
  title: z.string(),
  seller: z.object({ id: z.string(), display_name: z.string() }),
  category: z.string(),
  image: z.string().nullable(),
  sku_count: z.number(),
  price_min_paise: z.number().nullable(),
  price_max_paise: z.number().nullable(),
  resubmission: z.boolean(),
  submitted_at: z.string(),
});
export const cursorSchema = z.object({ updated_at: z.string(), id: z.string() });
export const queuePageSchema = z.object({
  items: z.array(queueItemSchema),
  next: cursorSchema.nullable(),
  total: z.number(),
});

/** api.moderation_product and api.review_product answers: the seller's product shape plus the seller and the maker-checker flag. */
export const reviewProductSchema = z.object({
  product_id: z.string(),
  seller_id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  category: z.object({ id: z.string(), name: z.string() }),
  hsn_code: z.string(),
  origin_country: z.string(),
  is_maker_made: z.boolean(),
  brand: z
    .object({ id: z.string(), name: z.string(), verified: z.boolean() })
    .nullable()
    .default(null),
  status: z.string(),
  version: z.number(),
  review_reason: z.string().nullable(),
  skus: z.array(
    z.object({
      sku_id: z.string(),
      seller_sku: z.string(),
      stock_type: z.string(),
      lead_time_days: z.number().nullable(),
      mrp_paise: z.number(),
      selling_paise: z.number().nullable(),
      active: z.boolean(),
    }),
  ),
  images: z
    .array(z.object({ id: z.string(), path: z.string(), alt: z.string().nullable() }))
    .default([]),
  missing: z.array(z.string()).default([]),
  seller: z.object({ id: z.string(), display_name: z.string() }).optional(),
  own_product: z.boolean().default(false),
});

export type QueueItem = z.infer<typeof queueItemSchema>;
export type QueueCursor = z.infer<typeof cursorSchema>;
export type QueuePage = z.infer<typeof queuePageSchema>;
export type ReviewProduct = z.infer<typeof reviewProductSchema>;

/** api.admin_duplicate_groups (migration 0253): products of one shop that share a normalised title. */
export const duplicateGroupsSchema = z.object({
  groups: z.array(
    z.object({
      seller: z.object({ id: z.string(), display_name: z.string() }),
      title: z.string(),
      products: z.array(
        z.object({
          product_id: z.string(),
          title: z.string(),
          status: z.string(),
          version: z.number(),
          created_at: z.string(),
        }),
      ),
    }),
  ),
  total_groups: z.number(),
  truncated: z.boolean(),
  recent: z.array(
    z.object({
      duplicate_id: z.string(),
      duplicate_title: z.string(),
      kept_id: z.string(),
      kept_title: z.string(),
      reason: z.string(),
      marked_at: z.string(),
      by_you: z.boolean(),
    }),
  ),
});
export type DuplicateGroups = z.infer<typeof duplicateGroupsSchema>;
export type DuplicateGroup = DuplicateGroups["groups"][number];

/** api.admin_seller_licences (migration 0254). */
export const licenceRowSchema = z.object({
  code: z.string(),
  name: z.string(),
  required: z.boolean(),
  required_count: z.number(),
  categories: z.array(z.string()),
  status: z.enum(["missing", "unverified", "verified", "expired"]),
  number: z.string().nullable(),
  expires_on: z.string().nullable(),
  note: z.string().nullable(),
  entered_at: z.string().nullable(),
  verified_at: z.string().nullable(),
  verified_by_you: z.boolean().nullable(),
  /** Migration 0280: true when the shop's owner typed the number, false when staff did, null when no number is recorded. */
  entered_by_shop: z.boolean().nullable().optional(),
});
export const sellerLicencesSchema = z.object({
  seller: z.object({ id: z.string(), display_name: z.string() }),
  checklist: z.array(licenceRowSchema),
  codes: z.array(z.string()),
  /** Migration 0281: false for staff who may read the checklist (licences.view) but not change it; missing on an older server means true. */
  can_edit: z.boolean().optional(),
});
export type SellerLicences = z.infer<typeof sellerLicencesSchema>;
export type LicenceRow = z.infer<typeof licenceRowSchema>;
