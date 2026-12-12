import { z } from "zod";

/** api.seller_get_product and every seller product write (migration 0057). Same shape each time. */
export const skuSchema = z.object({
  sku_id: z.string(),
  seller_sku: z.string(),
  variant: z.record(z.string(), z.unknown()),
  stock_type: z.string(),
  lead_time_days: z.number().nullable(),
  handling_flags: z.array(z.string()),
  weight_g: z.number().nullable(),
  dims_mm: z.array(z.number()).nullable(),
  mrp_paise: z.number(),
  active: z.boolean(),
  version: z.number(),
  selling_paise: z.number().nullable(),
  stock: z
    .object({
      on_hand: z.number(),
      reserved: z.number(),
      available: z.number(),
      low_stock_threshold: z.number().nullable(),
    })
    .nullable(),
});

export const productDetailSchema = z.object({
  product_id: z.string(),
  seller_id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  category: z.object({ id: z.string(), name: z.string() }),
  hsn_code: z.string(),
  origin_country: z.string(),
  is_maker_made: z.boolean(),
  attributes: z.record(z.string(), z.unknown()).default({}),
  status: z.string(),
  version: z.number(),
  review_reason: z.string().nullable(),
  listing_status: z.string().nullable(),
  skus: z.array(skuSchema),
  images: z
    .array(
      z.object({
        id: z.string(),
        path: z.string(),
        alt: z.string().nullable(),
        position: z.number(),
      }),
    )
    .default([]),
  can_edit: z.boolean(),
  can_submit: z.boolean(),
  missing: z.array(z.string()),
});

export const categoriesSchema = z.object({
  categories: z.array(
    z.object({
      id: z.string(),
      parent_id: z.string().nullable(),
      name: z.string(),
      depth: z.number(),
    }),
  ),
});

/** api.list_category_attributes (migration 0069): the category's own attributes plus its ancestors', required first. */
export const categoryAttributesSchema = z.object({
  attributes: z.array(
    z.object({
      code: z.string(),
      label: z.string(),
      type: z.enum(["text", "number", "enum", "bool"]),
      enum_values: z.array(z.string()).nullable(),
      required: z.boolean(),
    }),
  ),
});

export type CategoryAttribute = z.infer<typeof categoryAttributesSchema>["attributes"][number];
export type Sku = z.infer<typeof skuSchema>;
export type ProductDetail = z.infer<typeof productDetailSchema>;
