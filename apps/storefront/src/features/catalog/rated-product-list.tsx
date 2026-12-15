import type { Locale } from "@korza/i18n";
import { getCardMarks } from "./card-marks";
import { getCardRatings } from "../reviews/card-ratings";
import type { CatalogT } from "./catalog-t";
import { ProductList } from "./product-list";
import type { ProductSummary } from "./types";

/** ProductList with the ratings and Verified Maker marks of this page of cards: ONE extra read each for the whole list (never one per card). */
export async function RatedProductList(props: {
  items: ProductSummary[];
  locale: Locale;
  t: CatalogT;
  priorityCount?: number;
}) {
  const [ratings, makers] = await Promise.all([
    getCardRatings(props.items.map((p) => p.productId)),
    getCardMarks(props.items.map((p) => p.seller.slug)),
  ]);
  return <ProductList {...props} ratings={ratings} makers={makers} />;
}
