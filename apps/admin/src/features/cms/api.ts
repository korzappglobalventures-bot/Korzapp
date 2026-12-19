import { supabase } from "../../lib/supabase";
import { bannerStoragePath, bannerVariantPath, type BannerImage } from "./image";
import {
  bannerSchema,
  collectionDetailSchema,
  collectionSchema,
  homeSchema,
  productHitsSchema,
  type Banner,
  type BannerPatch,
  type Collection,
  type CollectionDetail,
  type CollectionPatch,
  type HomeContent,
  type ProductHit,
} from "./schema";

/** PostgREST errors carry the machine code in `message`. */
export class CmsApiError extends Error {}
export const BANNER_BUCKET = "cms-banners";

const rpc = (name: string, args: Record<string, unknown> = {}) =>
  supabase.schema("api").rpc(name, args);
async function call(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const { data, error } = await rpc(name, args);
  if (error) throw new CmsApiError(error.message);
  return data;
}

export const fetchHome = async (): Promise<HomeContent> =>
  homeSchema.parse(await call("cms_list_home"));

export const fetchCollection = async (id: string): Promise<CollectionDetail> =>
  collectionDetailSchema.parse(await call("cms_get_collection", { p_id: id }));

export async function findProducts(query: string): Promise<ProductHit[]> {
  return productHitsSchema.parse(await call("cms_find_products", { p_query: query, p_limit: 10 }))
    .items;
}

export async function saveBanner(a: {
  id: string | null;
  expectedVersion: number | null;
  patch: BannerPatch;
  key: string;
}): Promise<Banner> {
  return bannerSchema.parse(
    await call("cms_save_banner", {
      p_id: a.id,
      p_expected_version: a.expectedVersion,
      p_patch: a.patch,
      p_key: a.key,
    }),
  );
}

export async function setBannerActive(a: {
  id: string;
  active: boolean;
  expectedVersion: number;
  key: string;
}): Promise<Banner> {
  return bannerSchema.parse(
    await call("cms_set_banner_active", {
      p_id: a.id,
      p_active: a.active,
      p_expected_version: a.expectedVersion,
      p_key: a.key,
    }),
  );
}

export async function reorderBanners(a: { ids: string[]; key: string }): Promise<void> {
  await call("cms_reorder_banners", { p_ids: a.ids, p_key: a.key });
}

export async function saveCollection(a: {
  id: string | null;
  expectedVersion: number | null;
  patch: CollectionPatch;
  key: string;
}): Promise<Collection> {
  return collectionSchema.parse(
    await call("cms_save_collection", {
      p_id: a.id,
      p_expected_version: a.expectedVersion,
      p_patch: a.patch,
      p_key: a.key,
    }),
  );
}

export async function setCollectionActive(a: {
  id: string;
  active: boolean;
  expectedVersion: number;
  key: string;
}): Promise<Collection> {
  return collectionSchema.parse(
    await call("cms_set_collection_active", {
      p_id: a.id,
      p_active: a.active,
      p_expected_version: a.expectedVersion,
      p_key: a.key,
    }),
  );
}

export async function reorderCollections(a: { ids: string[]; key: string }): Promise<void> {
  await call("cms_reorder_collections", { p_ids: a.ids, p_key: a.key });
}

export async function setCollectionItems(a: {
  id: string;
  productIds: string[];
  expectedVersion: number;
  key: string;
}): Promise<CollectionDetail> {
  return collectionDetailSchema.parse(
    await call("cms_set_collection_items", {
      p_id: a.id,
      p_product_ids: a.productIds,
      p_expected_version: a.expectedVersion,
      p_key: a.key,
    }),
  );
}

/**
 * Uploads a compressed banner to fresh paths and returns the original's path (never overwrites). The narrower copies go first and the
 * original last, so a banner that points at the original never lacks a copy it lists. If one upload fails, the ones already stored are removed.
 */
export async function uploadBanner(image: BannerImage): Promise<string> {
  const uuid = crypto.randomUUID();
  const bucket = supabase.storage.from(BANNER_BUCKET);
  const stored: string[] = [];
  const put = async (path: string, blob: Blob) => {
    const { error } = await bucket.upload(path, blob, { contentType: "image/webp", upsert: false });
    if (error) throw new CmsApiError("upload");
    stored.push(path);
  };
  try {
    for (const v of image.variants) await put(bannerVariantPath(uuid, v.width), v.blob);
    const path = bannerStoragePath(
      uuid,
      image.variants.map((v) => v.width),
      image.width,
    );
    await put(path, image.original);
    return path;
  } catch (error) {
    if (stored.length > 0) await bucket.remove(stored).catch(() => undefined);
    throw error;
  }
}

/** Public URL of a stored banner (the bucket is public). */
export const bannerUrl = (path: string): string =>
  supabase.storage.from(BANNER_BUCKET).getPublicUrl(path).data.publicUrl;
