import { supabase } from "../../lib/supabase";
import {
  PRODUCT_IMAGE_CACHE_SECONDS,
  productImagePath,
  productVariantPath,
  variantPathsOf,
  type ProductImageVariant,
} from "./product-image";
import { orderAsTree } from "./category-tree";
import { PRODUCTS_PAGE_SIZE, type ProductStatus } from "./filters";
import {
  brandSchema,
  brandsSchema,
  categoriesSchema,
  categoryAttributesSchema,
  productDetailSchema,
  type ProductDetail,
} from "./detail-schema";
import {
  commissionQuoteSchema,
  commissionRatesSchema,
  type CommissionQuote,
  type CommissionRates,
} from "./commission";
import { productsPageSchema, type ProductsCursor, type ProductsPage } from "./schema";

/** PostgREST errors carry the machine code in `message`. */
export class ProductsApiError extends Error {}

/** One keyset page (migration 0056). `after` is the cursor the previous page returned. */
export async function fetchSellerProducts(
  status: ProductStatus | undefined,
  query: string | undefined,
  after: ProductsCursor | null,
): Promise<ProductsPage> {
  const { data, error } = await supabase.schema("api").rpc("seller_products", {
    p_status: status ?? null,
    p_query: query ?? null,
    p_limit: PRODUCTS_PAGE_SIZE,
    p_after: after,
  });
  if (error) throw new ProductsApiError(error.message);
  return productsPageSchema.parse(data);
}

/**
 * Uploads a compressed photo to the public product-media bucket, then records it (migrations 0060, 0117).
 * Variants go first and the original last, because the original's name lists the variants that really exist. A variant that fails to upload is
 * left out of the name and the seller sees nothing: the original is what counts. Every file carries a one-year cache time (unique names, never overwritten).
 */
export async function addProductImage(a: {
  productId: string;
  sellerId: string;
  blob: Blob;
  /** The original's real width; only needed together with `variants`. */
  width?: number;
  variants?: ProductImageVariant[];
  alt: string | null;
  idempotencyKey: string;
}): Promise<ProductDetail> {
  const uuid = crypto.randomUUID();
  const options = {
    contentType: "image/webp",
    upsert: false,
    cacheControl: PRODUCT_IMAGE_CACHE_SECONDS,
  };
  const stored: { width: number; path: string }[] = [];
  for (const v of a.variants ?? []) {
    const vPath = productVariantPath(a.sellerId, uuid, v.width);
    const { error } = await supabase.storage.from("product-media").upload(vPath, v.blob, options);
    if (!error) stored.push({ width: v.width, path: vPath });
  }
  const path = productImagePath(
    a.sellerId,
    uuid,
    stored.map((s) => s.width),
    a.width,
  );
  const { error: upError } = await supabase.storage
    .from("product-media")
    .upload(path, a.blob, options);
  if (upError) {
    await removeStoredFiles(stored.map((s) => s.path));
    throw new ProductsApiError("network");
  }
  try {
    return await callProduct("seller_add_product_image", {
      p_product_id: a.productId,
      p_storage_path: path,
      p_alt_text: a.alt,
      p_idempotency_key: a.idempotencyKey,
    });
  } catch (error) {
    // the files are not recorded on any product: do not leave them behind
    await removeStoredImage(path);
    throw error;
  }
}

async function removeStoredFiles(names: string[]): Promise<void> {
  if (names.length === 0) return;
  try {
    await supabase.storage.from("product-media").remove(names);
  } catch {
    // a failed cleanup leaves a harmless unreferenced file; it must never fail the seller's action
  }
}

/** Best effort: deletes a photo's original and its variant files from the public product-media bucket (the seller may delete only objects under their own seller folder). */
export async function removeStoredImage(objectPath: string): Promise<void> {
  await removeStoredFiles([
    objectPath.replace(/^product-media\//, ""),
    ...variantPathsOf(objectPath),
  ]);
}

/** Removes the photo from the product, then deletes its file. Each photo has its own file (the add RPC refuses a path that is already recorded), so nothing else can use it. */
export async function removeProductImage(a: {
  mediaId: string;
  idempotencyKey: string;
  path?: string;
}): Promise<ProductDetail> {
  const product = await callProduct("seller_remove_product_image", {
    p_media_id: a.mediaId,
    p_idempotency_key: a.idempotencyKey,
  });
  if (a.path && !product.images.some((m) => m.path === a.path)) await removeStoredImage(a.path);
  return product;
}

export const reorderProductImages = (a: {
  productId: string;
  mediaIds: string[];
  idempotencyKey: string;
}) =>
  callProduct("seller_reorder_product_images", {
    p_product_id: a.productId,
    p_media_ids: a.mediaIds,
    p_idempotency_key: a.idempotencyKey,
  });

// ---------- listing tools (migration 0057): every write answers with the whole product ----------
async function callProduct(name: string, args: Record<string, unknown>): Promise<ProductDetail> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new ProductsApiError(error.message);
  return productDetailSchema.parse(data);
}

export const fetchProduct = (productId: string) =>
  callProduct("seller_get_product", { p_product_id: productId });

/** The caller's seller id (an owner has exactly one). */
export async function fetchSellerId(): Promise<string> {
  const { data, error } = await supabase.schema("api").rpc("current_seller_ids");
  if (error) throw new ProductsApiError(error.message);
  const id = Array.isArray(data) ? (data[0] as unknown) : null;
  if (typeof id !== "string") throw new ProductsApiError("not_found");
  return id;
}

export async function fetchCategories() {
  const { data, error } = await supabase.schema("api").rpc("list_categories");
  if (error) throw new ProductsApiError(error.message);
  return orderAsTree(categoriesSchema.parse(data).categories);
}

export async function fetchCategoryAttributes(categoryId: string) {
  const { data, error } = await supabase
    .schema("api")
    .rpc("list_category_attributes", { p_category_id: categoryId });
  if (error) throw new ProductsApiError(error.message);
  return categoryAttributesSchema.parse(data).attributes;
}

export interface ProductFields {
  title: string;
  description: string | null;
  category_id: string;
  hsn_code: string;
  is_maker_made: boolean;
  origin_country: string;
  attributes?: Record<string, unknown>;
  /** A brand the seller may use (api.seller_brands); null on an update clears it. */
  brand_id?: string | null;
}

export async function fetchSellerBrands(sellerId: string) {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_brands", { p_seller_id: sellerId });
  if (error) throw new ProductsApiError(error.message);
  return brandsSchema.parse(data);
}

/** Adds one of the seller's own brands (unverified), or answers the one they already hold under that name. */
export async function createBrand(a: { sellerId: string; name: string; idempotencyKey: string }) {
  const { data, error } = await supabase.schema("api").rpc("seller_create_brand", {
    p_seller_id: a.sellerId,
    p_name: a.name,
    p_idempotency_key: a.idempotencyKey,
  });
  if (error) throw new ProductsApiError(error.message);
  return brandSchema.parse(data);
}

export const createProduct = (a: {
  sellerId: string;
  fields: ProductFields;
  idempotencyKey: string;
}) =>
  callProduct("seller_create_product", {
    p_seller_id: a.sellerId,
    p_title: a.fields.title,
    p_category_id: a.fields.category_id,
    p_description: a.fields.description,
    p_hsn_code: a.fields.hsn_code,
    p_is_maker_made: a.fields.is_maker_made,
    p_origin_country: a.fields.origin_country,
    p_attributes: a.fields.attributes ?? {},
    p_idempotency_key: a.idempotencyKey,
    ...(a.fields.brand_id ? { p_brand_id: a.fields.brand_id } : {}),
  });

export const updateProduct = (a: {
  productId: string;
  expectedVersion: number;
  patch: Partial<ProductFields>;
  idempotencyKey: string;
}) =>
  callProduct("seller_update_product", {
    p_product_id: a.productId,
    p_expected_version: a.expectedVersion,
    p_patch: a.patch,
    p_idempotency_key: a.idempotencyKey,
  });

export const saveSku = (a: {
  productId: string;
  skuId: string | null;
  expectedVersion: number | null;
  sku: Record<string, unknown>;
  idempotencyKey: string;
}) =>
  callProduct("seller_save_sku", {
    p_product_id: a.productId,
    p_sku_id: a.skuId,
    p_expected_version: a.expectedVersion,
    p_sku: a.sku,
    p_idempotency_key: a.idempotencyKey,
  });

export const setPrice = (a: {
  skuId: string;
  sellingPaise: number;
  mrpPaise: number;
  idempotencyKey: string;
}) =>
  callProduct("seller_set_price", {
    p_sku_id: a.skuId,
    p_selling_paise: a.sellingPaise,
    p_mrp_paise: a.mrpPaise,
    p_idempotency_key: a.idempotencyKey,
  });

export const setStock = (a: {
  skuId: string;
  onHand: number;
  threshold: number | null;
  idempotencyKey: string;
}) =>
  callProduct("seller_set_stock", {
    p_sku_id: a.skuId,
    p_on_hand: a.onHand,
    p_low_stock_threshold: a.threshold,
    p_idempotency_key: a.idempotencyKey,
  });

export const submitProduct = (a: {
  productId: string;
  expectedVersion: number;
  idempotencyKey: string;
}) =>
  callProduct("seller_submit_product", {
    p_product_id: a.productId,
    p_expected_version: a.expectedVersion,
    p_idempotency_key: a.idempotencyKey,
  });

export const changeProductStatus = (a: {
  productId: string;
  action: "pause" | "resume" | "archive";
  expectedVersion: number;
  idempotencyKey: string;
}) =>
  callProduct("seller_change_product_status", {
    p_product_id: a.productId,
    p_action: a.action,
    p_expected_version: a.expectedVersion,
    p_idempotency_key: a.idempotencyKey,
  });

/** Takes back the last pause or archive of this shop's own, within two minutes (migration 0284). */
export const undoProductStatus = (a: {
  productId: string;
  expectedVersion: number;
  idempotencyKey: string;
}) =>
  callProduct("seller_undo_product_status", {
    p_product_id: a.productId,
    p_expected_version: a.expectedVersion,
    p_idempotency_key: a.idempotencyKey,
  });

/** Turns cash on delivery on or off for this product only (migration 0287). Any status but archived; no version check. */
export const setProductCod = (a: {
  productId: string;
  codAllowed: boolean;
  idempotencyKey: string;
}) =>
  callProduct("seller_set_product_cod", {
    p_product_id: a.productId,
    p_cod_allowed: a.codAllowed,
    p_idempotency_key: a.idempotencyKey,
  });

/** Creates a customisation field, or edits the one with the same code (migration 0083). Draft, rejected or paused products only. */
export const saveCustomisationField = (a: {
  productId: string;
  field: Record<string, unknown>;
  idempotencyKey: string;
}) =>
  callProduct("seller_save_customisation_field", {
    p_product_id: a.productId,
    p_field: a.field,
    p_idempotency_key: a.idempotencyKey,
  });

export const deleteCustomisationField = (a: {
  productId: string;
  code: string;
  idempotencyKey: string;
}) =>
  callProduct("seller_delete_customisation_field", {
    p_product_id: a.productId,
    p_code: a.code,
    p_idempotency_key: a.idempotencyKey,
  });

/**
 * Permanently deletes a draft or rejected product that never went live (migration 0081). The server answers with the photo files; they are deleted
 * from storage here, best effort, because the database cannot delete storage objects.
 */
export async function deleteProduct(a: {
  productId: string;
  expectedVersion: number;
  idempotencyKey: string;
}): Promise<{ productId: string }> {
  const { data, error } = await supabase.schema("api").rpc("seller_delete_product", {
    p_product_id: a.productId,
    p_expected_version: a.expectedVersion,
    p_idempotency_key: a.idempotencyKey,
  });
  if (error) throw new ProductsApiError(error.message);
  const out = data as { product_id?: string; image_paths?: unknown } | null;
  const paths = Array.isArray(out?.image_paths)
    ? out.image_paths.filter((p): p is string => typeof p === "string")
    : [];
  for (const p of paths) await removeStoredImage(p);
  return { productId: out?.product_id ?? a.productId };
}

// ---------- commission advice (migration 0130): advisory reads, never part of saving ----------
export async function fetchCommissionQuote(a: {
  productId: string | null;
  categoryId: string | null;
  pricePaise: number;
}): Promise<CommissionQuote> {
  const { data, error } = await supabase.schema("api").rpc("commission_quote", {
    p_product_id: a.productId,
    p_category_id: a.productId ? null : a.categoryId,
    p_price_paise: a.pricePaise,
    p_qty: 1,
  });
  if (error) throw new ProductsApiError(error.message);
  return commissionQuoteSchema.parse(data);
}

export async function fetchCommissionRates(productIds: string[]): Promise<CommissionRates> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_commission_rates", { p_product_ids: productIds });
  if (error) throw new ProductsApiError(error.message);
  return commissionRatesSchema.parse(data);
}
