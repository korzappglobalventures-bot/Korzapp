import { z } from "zod";

/** api.seller_products (migration 0056). No cost, commission, buyer or private storage data. */
export const productItemSchema = z.object({
  product_id: z.string(),
  title: z.string(),
  status: z.string(),
  listing_status: z.string().nullable(),
  category: z.object({ id: z.string(), name: z.string() }),
  image: z.object({ path: z.string(), alt: z.string().nullable() }).nullable(),
  sku_count: z.number(),
  price_min_paise: z.number().nullable(),
  price_max_paise: z.number().nullable(),
  stock_available: z.number(),
  has_made_to_order: z.boolean(),
  low_stock: z.boolean(),
  updated_at: z.string(),
});

export const productsCursorSchema = z.object({ updated_at: z.string(), id: z.string() });

export const productsPageSchema = z.object({
  items: z.array(productItemSchema),
  next: productsCursorSchema.nullable(),
  counts: z.record(z.string(), z.number()),
});

export type ProductItem = z.infer<typeof productItemSchema>;
export type ProductsCursor = z.infer<typeof productsCursorSchema>;
export type ProductsPage = z.infer<typeof productsPageSchema>;
