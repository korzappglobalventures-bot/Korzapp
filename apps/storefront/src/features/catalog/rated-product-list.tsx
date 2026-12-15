import type { Locale } from "@korza/i18n";
import { getCardRatings } from "../reviews/card-ratings";
import type { CatalogT } from "./catalog-t";
import { ProductList } from "./product-list";
import type { ProductSummary } from "./types";

/** ProductList with the ratings of this page of cards: ONE extra read for the whole list (never one per card). */
export async function RatedProductList(props: {
  items: ProductSummary[];
  locale: Locale;
  t: CatalogT;
  priorityCount?: number;
}) {
  const ratings = await getCardRatings(props.items.map((p) => p.productId));
  return <ProductList {...props} ratings={ratings} />;
}
