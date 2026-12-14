import { supabase } from "../../lib/supabase";
import { bannerStoragePath } from "./image";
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

/** Uploads a compressed banner to a fresh path and returns the path (never overwrites). */
export async function uploadBanner(blob: Blob): Promise<string> {
  const path = bannerStoragePath(crypto.randomUUID());
  const { error } = await supabase.storage
    .from(BANNER_BUCKET)
    .upload(path, blob, { contentType: "image/webp", upsert: false });
  if (error) throw new CmsApiError("upload");
  return path;
}

/** Public URL of a stored banner (the bucket is public). */
export const bannerUrl = (path: string): string =>
  supabase.storage.from(BANNER_BUCKET).getPublicUrl(path).data.publicUrl;
