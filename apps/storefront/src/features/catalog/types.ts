// Shapes returned by api.list_categories / list_products / get_product_by_slug
// (supabase/migrations/0033_rpc_catalog_read.sql). The RPCs return jsonb, so api.ts validates
// every response into these types instead of casting.

export type Category = {
  id: string;
  parentId: string | null;
  slug: string;
  name: string;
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
  inStock: boolean;
  maxQty: number;
};

export type ProductMedia = { path: string; alt: string | null; kind: string };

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
  skus: Sku[];
  media: ProductMedia[];
};
