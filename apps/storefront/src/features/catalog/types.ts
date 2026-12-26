// Shapes returned by api.list_categories / list_products / get_product_by_slug
// (supabase/migrations/0033_rpc_catalog_read.sql). The RPCs return jsonb, so api.ts validates
// every response into these types instead of casting.

export type Category = {
  id: string;
  parentId: string | null;
  slug: string;
  name: string;
  /** Hindi name staff set (0250); null when unset. */
  nameHi: string | null;
  sortOrder: number;
  depth: number;
};

export type ProductImage = { path: string; alt: string | null };

export type ProductSummary = {
  listingId: string;
  productId: string;
  slug: string;
  title: string;
  pricePaise: number;
  mrpPaise: number;
  inStock: boolean;
  image: ProductImage | null;
  category: { id: string; slug: string; name: string };
  seller: { id: string; displayName: string; slug: string };
};

export type ProductPage = {
  total: number;
  limit: number;
  offset: number;
  items: ProductSummary[];
};

export type Sku = {
  skuId: string;
  variant: Record<string, unknown>;
  stockType: string;
  leadTimeDays: number | null;
  pricePaise: number;
  mrpPaise: number;
  /** Lowest price in the 30 days before the current price began; null unless a real recent drop (0069). */
  priorPricePaise: number | null;
  perishable: boolean;
  inStock: boolean;
  maxQty: number;
};

/** Delivery modes the seller has switched on. Modes only: no fee, date or area (0069). */
export type DeliveryModes = { self: boolean; pickup: boolean };

/** Shown on the product page as the law asks of a marketplace (seller name, address city, tax registration). */
export type SellerIdentity = {
  gstin: string | null;
  udyam: string | null;
  city: string | null;
  stateCode: string | null;
};

export type ProductMedia = { path: string; alt: string | null; kind: string };

import type { CustomisationField } from "../cart/customisation";

export type { CustomisationField };

export type Product = {
  id: string;
  listingId: string;
  slug: string;
  title: string;
  description: string | null;
  brand: string | null;
  originCountry: string | null;
  isMakerMade: boolean;
  inStock: boolean;
  category: { id: string; slug: string; name: string };
  categoryPath: { id: string; slug: string; name: string }[];
  seller: { id: string; displayName: string; slug: string };
  /** The seller's public business details (0069): each is null when the seller has none. */
  sellerIdentity: SellerIdentity;
  delivery: DeliveryModes;
  skus: Sku[];
  /** Personalisation inputs (text or choose-one); empty for most products (0083). */
  customisationFields: CustomisationField[];
  media: ProductMedia[];
};
