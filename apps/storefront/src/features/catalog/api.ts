import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { createAnonClient } from "../../lib/supabase/anon";
import type { CustomisationField } from "../cart/customisation";
import { PAGE_SIZE } from "./paths";
import { parseProductAttributes, type ProductAttribute } from "./product-attributes";
import type {
  Category,
  Product,
  ProductImage,
  ProductMedia,
  ProductPage,
  ProductSummary,
  Sku,
} from "./types";

// Public catalogue reads. Display data only: price, stock and tax are recomputed at cart and
// checkout (docs/RULES.md section 9). Every function is cached and shared between visitors
// ('minutes' = revalidate 1 min, expire 1 h) and tagged so a catalogue change can revalidate it.
// A failing RPC THROWS so the route error boundary shows an error; it must never turn into an
// empty list (docs/DESIGN.md 3.3). The only soft failure is `not_found`, returned as null.

export class CatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogError";
  }
}

// ---- tiny validators: throw CatalogError when the jsonb is not the documented shape ----------

type Json = Record<string, unknown>;

export function rec(v: unknown, what: string): Json {
  if (typeof v !== "object" || v === null || Array.isArray(v))
    throw new CatalogError(`unexpected ${what}`);
  return v as Json;
}
export function arr(v: unknown, what: string): unknown[] {
  if (!Array.isArray(v)) throw new CatalogError(`unexpected ${what}`);
  return v;
}
export function str(v: unknown, what: string): string {
  if (typeof v !== "string") throw new CatalogError(`unexpected ${what}`);
  return v;
}
export function num(v: unknown, what: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new CatalogError(`unexpected ${what}`);
  return v;
}
export function bool(v: unknown, what: string): boolean {
  if (typeof v !== "boolean") throw new CatalogError(`unexpected ${what}`);
  return v;
}
export const optStr = (v: unknown, what: string) => (v == null ? null : str(v, what));

export function ref(v: unknown, what: string) {
  const o = rec(v, what);
  return {
    id: str(o["id"], `${what}.id`),
    slug: str(o["slug"], `${what}.slug`),
    name: str(o["name"], `${what}.name`),
  };
}
/**
 * The optional public details in get_product's seller object. A blank, missing or odd value is null (never "", never a
 * failed page): these lines are extras under the seller's name.
 */
function sellerIdentity(v: unknown) {
  const o = rec(v, "seller");
  const opt = (k: string) => {
    const raw = o[k];
    const s = typeof raw === "string" ? raw.trim() : "";
    return s ? s : null;
  };
  return {
    gstin: opt("gstin"),
    udyam: opt("udyam_number"),
    city: opt("city"),
    stateCode: opt("state_code"),
  };
}

export function seller(v: unknown) {
  const o = rec(v, "seller");
  return {
    id: str(o["id"], "seller.id"),
    displayName: str(o["display_name"], "seller.display_name"),
    slug: str(o["slug"], "seller.slug"),
  };
}

function parseCategories(data: unknown): Category[] {
  const items = arr(rec(data, "categories response")["categories"], "categories");
  return items.map((raw) => {
    const o = rec(raw, "category");
    return {
      id: str(o["id"], "category.id"),
      parentId: optStr(o["parent_id"], "category.parent_id"),
      slug: str(o["slug"], "category.slug"),
      name: str(o["name"], "category.name"),
      nameHi: optStr(o["name_hi"], "category.name_hi"),
      sortOrder: num(o["sort_order"], "category.sort_order"),
      depth: num(o["depth"], "category.depth"),
    };
  });
}

export function parseImage(v: unknown): ProductImage | null {
  if (v == null) return null;
  const o = rec(v, "image");
  return { path: str(o["path"], "image.path"), alt: optStr(o["alt"], "image.alt") };
}

/** One product card as returned by api.list_products and api.search_products. */
export function parseProductItem(raw: unknown): ProductSummary {
  const i = rec(raw, "product item");
  return {
    listingId: str(i["listing_id"], "listing_id"),
    productId: str(i["product_id"], "product_id"),
    slug: str(i["slug"], "slug"),
    title: str(i["title"], "title"),
    pricePaise: num(i["price_paise"], "price_paise"),
    mrpPaise: num(i["mrp_paise"], "mrp_paise"),
    inStock: bool(i["in_stock"], "in_stock"),
    image: parseImage(i["image"]),
    category: ref(i["category"], "category"),
    seller: seller(i["seller"]),
  };
}

function parseProductPage(data: unknown): ProductPage {
  const o = rec(data, "products response");
  const items: ProductSummary[] = arr(o["items"], "items").map(parseProductItem);
  return {
    total: num(o["total"], "total"),
    limit: num(o["limit"], "limit"),
    offset: num(o["offset"], "offset"),
    items,
  };
}

function parseSku(raw: unknown): Sku {
  const s = rec(raw, "sku");
  const variant = s["variant"];
  return {
    skuId: str(s["sku_id"], "sku_id"),
    variant:
      variant && typeof variant === "object" && !Array.isArray(variant) ? (variant as Json) : {},
    stockType: str(s["stock_type"], "stock_type"),
    leadTimeDays: s["lead_time_days"] == null ? null : num(s["lead_time_days"], "lead_time_days"),
    pricePaise: num(s["price_paise"], "sku.price_paise"),
    mrpPaise: num(s["mrp_paise"], "sku.mrp_paise"),
    priorPricePaise:
      s["prior_price_paise"] == null ? null : num(s["prior_price_paise"], "sku.prior_price_paise"),
    perishable: bool(s["perishable"], "sku.perishable"),
    inStock: bool(s["in_stock"], "sku.in_stock"),
    maxQty: num(s["max_qty"], "max_qty"),
  };
}

function parseDelivery(v: unknown) {
  const d = rec(v, "delivery");
  return { self: bool(d["self"], "delivery.self"), pickup: bool(d["pickup"], "delivery.pickup") };
}

function parseCustomisationFields(v: unknown): CustomisationField[] {
  if (v == null) return []; // an older server (before 0083) has no such key
  return arr(v, "customisation_fields").map((raw) => {
    const f = rec(raw, "customisation field");
    const type = str(f["type"], "customisation.type");
    if (type !== "text" && type !== "choice") throw new CatalogError("unknown customisation type");
    return {
      code: str(f["code"], "customisation.code"),
      label: str(f["label"], "customisation.label"),
      type,
      required: bool(f["required"], "customisation.required"),
      maxLen: f["max_len"] == null ? null : num(f["max_len"], "customisation.max_len"),
      priceDeltaPaise: num(f["price_delta_paise"], "customisation.price_delta_paise"),
      options:
        f["options"] == null
          ? []
          : arr(f["options"], "customisation.options").map((o) => {
              const x = rec(o, "customisation option");
              return {
                value: str(x["value"], "option.value"),
                label: str(x["label"], "option.label"),
                priceDeltaPaise: num(x["price_delta_paise"] ?? 0, "option.price_delta_paise"),
              };
            }),
    };
  });
}

function parseProduct(data: unknown): Product {
  const o = rec(data, "product response");
  const skus = arr(o["skus"], "skus").map(parseSku);
  if (skus.length === 0) throw new CatalogError("product has no SKUs");
  const media: ProductMedia[] = arr(o["media"], "media").map((raw) => {
    const m = rec(raw, "media item");
    return {
      path: str(m["path"], "media.path"),
      alt: optStr(m["alt"], "media.alt"),
      kind: str(m["kind"], "media.kind"),
    };
  });
  return {
    id: str(o["id"], "id"),
    listingId: str(o["listing_id"], "listing_id"),
    slug: str(o["slug"], "slug"),
    title: str(o["title"], "title"),
    description: optStr(o["description"], "description"),
    brand: optStr(o["brand"], "brand"),
    originCountry: optStr(o["origin_country"], "origin_country"),
    isMakerMade: bool(o["is_maker_made"], "is_maker_made"),
    inStock: bool(o["in_stock"], "in_stock"),
    category: ref(o["category"], "category"),
    categoryPath: arr(o["category_path"], "category_path").map((c) => ref(c, "category_path item")),
    seller: seller(o["seller"]),
    sellerIdentity: sellerIdentity(o["seller"]),
    delivery: parseDelivery(o["delivery"]),
    skus,
    customisationFields: parseCustomisationFields(o["customisation_fields"]),
    media,
  };
}

// ---- cached reads ------------------------------------------------------------------------------

export async function getCategories(): Promise<Category[]> {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog", "categories");

  const { data, error } = await createAnonClient().schema("api").rpc("list_categories");
  if (error) throw new CatalogError(`list_categories failed: ${error.message}`);
  return parseCategories(data);
}

/** One page of products. Returns null only when `categorySlug` is unknown (the page 404s). */
export async function getProducts(opts: {
  categorySlug?: string;
  page: number;
}): Promise<ProductPage | null> {
  "use cache";
  cacheLife("minutes");
  const categorySlug = opts.categorySlug;
  cacheTag("catalog", ...(categorySlug ? [`category:${categorySlug}`] : []));

  const { data, error } = await createAnonClient()
    .schema("api")
    .rpc("list_products", {
      p_category_slug: categorySlug ?? null,
      p_limit: PAGE_SIZE,
      p_offset: (opts.page - 1) * PAGE_SIZE,
    });
  if (error) {
    if (error.message === "not_found") return null;
    throw new CatalogError(`list_products failed: ${error.message}`);
  }
  return parseProductPage(data);
}

/** One product by its live listing slug, or null when it does not exist (the page 404s). */
export async function getProduct(slug: string): Promise<Product | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog", `product:${slug}`);

  const { data, error } = await createAnonClient()
    .schema("api")
    .rpc("get_product_by_slug", { p_slug: slug });
  if (error) {
    if (error.message === "not_found") return null;
    throw new CatalogError(`get_product_by_slug failed: ${error.message}`);
  }
  return parseProduct(data);
}

/**
 * The category attributes of a public product (FSSAI number, net quantity, fabric...), labelled (api.get_product_attributes, 0276).
 * An extra on the product page: not_found gives an empty list, and the page also catches a failure, so these rows never break it.
 */
export async function getProductAttributes(productId: string): Promise<ProductAttribute[]> {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog", `product-attributes:${productId}`);

  const { data, error } = await createAnonClient()
    .schema("api")
    .rpc("get_product_attributes", { p_product_id: productId });
  if (error) {
    if (error.message === "not_found") return [];
    throw new CatalogError(`get_product_attributes failed: ${error.message}`);
  }
  return parseProductAttributes(data);
}
