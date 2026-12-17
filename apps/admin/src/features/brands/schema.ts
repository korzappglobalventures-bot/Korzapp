import { z } from "zod";

/** api.admin_brands_list, admin_brand_detail, admin_brand_set_verified (migration 0185). No seller contact, no tax id. */
export const brandSchema = z.object({
  id: z.string(),
  name: z.string(),
  verified: z.boolean(),
  owner: z.union([
    z.object({ kind: z.literal("platform") }),
    z.object({ kind: z.literal("seller"), seller_id: z.string(), display_name: z.string() }),
  ]),
  products: z.number(),
  live_products: z.number(),
  other_shops: z.number(),
});
export type Brand = z.infer<typeof brandSchema>;

export const cursorSchema = z.object({ n: z.string(), id: z.string() });
export type Cursor = z.infer<typeof cursorSchema>;

export const brandPageSchema = z.object({
  items: z.array(brandSchema),
  total: z.number(),
  next: cursorSchema.nullable(),
});

export const brandDetailSchema = z.object({
  brand: brandSchema,
  products: z.array(
    z.object({ id: z.string(), title: z.string(), status: z.string(), shop: z.string() }),
  ),
  history: z.array(
    z.object({
      at: z.string(),
      action: z.string(),
      by_you: z.boolean(),
      reason: z.string().nullable(),
    }),
  ),
});
export type BrandDetail = z.infer<typeof brandDetailSchema>;

export type BrandFilter = "pending" | "verified" | "platform" | "all";
