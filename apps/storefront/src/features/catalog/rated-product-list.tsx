import type { Locale } from "@korza/i18n";
import { getCardMarks } from "./card-marks";
import { getCardRatings } from "../reviews/card-ratings";
import type { CatalogT } from "./catalog-t";
import { ProductList } from "./product-list";
import type { ProductSummary } from "./types";
import type { ProductDelivery } from "./product-list";

/** ProductList with the ratings and Verified Maker marks of this page of cards: ONE extra read each for the whole list (never one per card). */
export async function RatedProductList(props: {
  items: ProductSummary[];
  locale: Locale;
  t: CatalogT;
  priorityCount?: number;
  /** Seller id to the delivery words for the visitor's pincode (search). A card whose seller is not in it says nothing. */
  delivery?: ReadonlyMap<string, ProductDelivery>;
  /** Static pages: fill the delivery words in on the client. */
  liveDelivery?: boolean;
  /** False on a shop page: no shop name or maker mark on the cards, so the maker-mark read is skipped too. */
  showSeller?: boolean;
  /** See ProductList. */
  gridClassName?: string;
}) {
  const [ratings, makers] = await Promise.all([
    getCardRatings(props.items.map((p) => p.productId)),
    props.showSeller === false
      ? Promise.resolve(new Set<string>())
      : getCardMarks(props.items.map((p) => p.seller.slug)),
  ]);
  return <ProductList {...props} ratings={ratings} makers={makers} />;
}
