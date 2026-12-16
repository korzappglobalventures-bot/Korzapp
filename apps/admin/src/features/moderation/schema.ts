import { z } from "zod";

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
