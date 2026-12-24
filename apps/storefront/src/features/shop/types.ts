// Shapes returned by api.get_shop and api.list_shop_products (supabase/migrations/0100_shop_pages.sql).
import type { ProductSummary } from "../catalog/types";
import type { PickupHours } from "../seller-notices/pickup-hours";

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
  /** A holiday in force today (migration 0233), or null. `message` is seller-written plain text. */
  /** The shop\'s own pickup hours (migration 0234), only when it offers pickup. Plain text. */
  pickupHours: PickupHours | null;
  holiday: { fromDay: string; toDay: string; message: string | null } | null;
};

export type ShopProductsPage = { items: ProductSummary[]; nextCursor: string | null };
