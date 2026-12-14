// Shapes returned by api.get_shop and api.list_shop_products (supabase/migrations/0100_shop_pages.sql).
import type { ProductSummary } from "../catalog/types";

export type Shop = {
  slug: string;
  displayName: string;
  /** Object path inside the public store-logos bucket, or null. */
  logoPath: string | null;
  /** Seller-written text. Render as plain text only. */
  description: string | null;
  /** Seller-written text. Render as plain text only. */
  makerStory: string | null;
  city: string | null;
  verifiedMaker: boolean;
};

export type ShopProductsPage = { items: ProductSummary[]; nextCursor: string | null };
