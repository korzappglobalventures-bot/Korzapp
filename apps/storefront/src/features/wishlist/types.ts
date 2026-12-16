// Shapes returned by api.wishlist_list (supabase/migrations/0068_wishlist.sql). api.ts validates the jsonb into these.
import type { ProductImage } from "../catalog/types";

export type SavedAvailable = {
  unavailable: false;
  productId: string;
  savedAt: string;
  slug: string;
  title: string;
  pricePaise: number;
  mrpPaise: number;
  inStock: boolean;
  image: ProductImage | null;
  seller: { id: string; displayName: string; slug: string };
  /** How many variants are for sale. With exactly one, `skuId` names it; otherwise the customer picks on the product page. */
  skuCount: number;
  skuId: string | null;
};
export type SavedGone = { unavailable: true; productId: string; savedAt: string };
export type SavedItem = SavedAvailable | SavedGone;

export type WishlistCursor = { beforeAt: string; beforeId: string };
export type WishlistPage = {
  total: number;
  hasMore: boolean;
  next: WishlistCursor | null;
  items: SavedItem[];
};

/** Result of the heart's Server Action. */
export type SetSavedResult =
  { status: "ok" } | { status: "signed_out" } | { status: "error"; code: string };
