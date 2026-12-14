import type { Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import { ProductCard, ProductGrid, ProductGridItem } from "@korza/ui";
import type { CatalogT } from "./catalog-t";
import { imageUrl } from "./image-url";
import { productPath } from "./paths";
import { toCardRatingProps, type CardRating } from "../reviews/card-rating";
import { getCardRatings } from "../reviews/card-ratings";
import { reviewsT } from "../reviews/reviews-t";
import { WishlistHeart } from "../wishlist/heart";
import { heartLabels } from "../wishlist/heart-labels";
import type { ProductSummary } from "./types";

/**
 * Grid of product cards. Card price is the lowest SKU price; display only, never used to charge. `ratings` (product id to
 * average and count) comes from getCardRatings and holds only products with published reviews; a card without an entry
 * shows no stars.
 */
export function ProductList({
  items,
  locale,
  t,
  ratings,
}: {
  items: ProductSummary[];
  locale: Locale;
  t: CatalogT;
  ratings?: ReadonlyMap<string, CardRating>;
}) {
  const rt = reviewsT(locale);
  return (
    <ProductGrid>
      {items.map((p) => {
        const url = imageUrl(p.image?.path);
        const heart = heartLabels(locale, p.title);
        const rating = toCardRatingProps(rt, ratings?.get(p.productId));
        return (
          <ProductGridItem key={p.listingId}>
            <ProductCard
              href={productPath(locale, p.slug)}
              title={p.title}
              priceLabel={formatPaise(p.pricePaise, locale)}
              {...(url ? { imageUrl: url, imageAlt: p.image?.alt ?? p.title } : {})}
              sellerName={p.seller.displayName}
              stockLabel={p.inStock ? t("stock.inStock") : t("stock.outOfStock")}
              stockTone={p.inStock ? "ok" : "muted"}
              {...(rating ? { rating } : {})}
              action={
                <WishlistHeart
                  productId={p.productId}
                  labels={heart.labels}
                  loginPath={heart.loginPath}
                />
              }
            />
          </ProductGridItem>
        );
      })}
    </ProductGrid>
  );
}

/** ProductList with the ratings of this page of cards: ONE extra read for the whole list (never one per card). */
export async function RatedProductList(props: {
  items: ProductSummary[];
  locale: Locale;
  t: CatalogT;
}) {
  const ratings = await getCardRatings(props.items.map((p) => p.productId));
  return <ProductList {...props} ratings={ratings} />;
}
