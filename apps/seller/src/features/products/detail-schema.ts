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
  /** Migration 0279: 8 digits, or 12 to 14; null or missing when none. */
  barcode: z.string().nullable().optional(),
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

/** One customisation field (migration 0083). A choice field's price lives on its options; a text field's price applies when the customer fills it in. */
export const customisationFieldSchema = z.object({
  code: z.string(),
  label: z.string(),
  type: z.enum(["text", "choice"]),
  required: z.boolean(),
  max_len: z.number().nullable(),
  price_delta_paise: z.number(),
  options: z
    .array(z.object({ value: z.string(), label: z.string(), price_delta_paise: z.number() }))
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
  brand: z
    .object({ id: z.string(), name: z.string(), verified: z.boolean() })
    .nullable()
    .default(null),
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
  customisation_fields: z.array(customisationFieldSchema).default([]),
  /** Migration 0286: a payment preference, not catalog content; cod_allowed is on by default. */
  cod_allowed: z.boolean().default(true),
  can_edit_cod: z.boolean().default(true),
  can_edit: z.boolean(),
  can_submit: z.boolean(),
  missing: z.array(z.string()),
});

/** api.seller_brands and api.seller_create_brand (migration 0177): the brands this seller may pick. */
export const brandSchema = z.object({
  id: z.string(),
  name: z.string(),
  verified: z.boolean(),
  own: z.boolean(),
});
export const brandsSchema = z.array(brandSchema);
export type Brand = z.infer<typeof brandSchema>;

export const categoriesSchema = z.object({
  categories: z.array(
    z.object({
      id: z.string(),
      parent_id: z.string().nullable(),
      name: z.string(),
      /** The Hindi name staff set (migration 0250); null or missing when none. */
      name_hi: z.string().nullable().optional(),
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
      /** The Hindi label (migration 0277); null or missing when none. */
      label_hi: z.string().nullable().optional(),
      type: z.enum(["text", "number", "enum", "bool"]),
      enum_values: z.array(z.string()).nullable(),
      /** The Hindi word of each choice, same order (migration 0278); null or missing when none. */
      enum_values_hi: z.array(z.string()).nullable().optional(),
      required: z.boolean(),
    }),
  ),
});

export type CategoryAttribute = z.infer<typeof categoryAttributesSchema>["attributes"][number];
export type CustomisationField = z.infer<typeof customisationFieldSchema>;
export type Sku = z.infer<typeof skuSchema>;
export type ProductDetail = z.infer<typeof productDetailSchema>;
