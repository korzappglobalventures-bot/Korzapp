import { z } from "zod";

/** api.cms_list_home and the banner / collection writes (migration 0089). */
export const bannerSchema = z.object({
  id: z.string(),
  image_path: z.string(),
  alt_en: z.string(),
  alt_hi: z.string().nullable(),
  label_en: z.string().nullable(),
  label_hi: z.string().nullable(),
  link: z.string(),
  is_active: z.boolean(),
  starts_at: z.string().nullable(),
  ends_at: z.string().nullable(),
  position: z.number(),
  version: z.number(),
  live_now: z.boolean(),
});

export const collectionSchema = z.object({
  id: z.string(),
  title_en: z.string(),
  title_hi: z.string().nullable(),
  kind: z.enum(["curated", "deals"]),
  is_active: z.boolean(),
  position: z.number(),
  version: z.number(),
  item_count: z.number(),
});

export const collectionItemSchema = z.object({
  product_id: z.string(),
  title: z.string(),
  for_sale: z.boolean(),
});
export const collectionDetailSchema = collectionSchema.extend({
  items: z.array(collectionItemSchema),
});

export const homeSchema = z.object({
  banners: z.array(bannerSchema),
  collections: z.array(collectionSchema),
  limits: z.object({ max_active_banners: z.number(), collection_max_items: z.number() }),
});

export const productHitSchema = z.object({
  product_id: z.string(),
  title: z.string(),
  price_paise: z.number(),
  in_stock: z.boolean(),
  seller: z.string(),
  image_path: z.string().nullable(),
});
export const productHitsSchema = z.object({ items: z.array(productHitSchema) });

export type Banner = z.infer<typeof bannerSchema>;
export type Collection = z.infer<typeof collectionSchema>;
export type CollectionDetail = z.infer<typeof collectionDetailSchema>;
export type CollectionItem = z.infer<typeof collectionItemSchema>;
export type HomeContent = z.infer<typeof homeSchema>;
export type ProductHit = z.infer<typeof productHitSchema>;
export type BannerPatch = Partial<
  Pick<
    Banner,
    "image_path" | "alt_en" | "alt_hi" | "label_en" | "label_hi" | "link" | "starts_at" | "ends_at"
  >
>;
export type CollectionPatch = Partial<Pick<Collection, "title_en" | "title_hi" | "kind">>;
