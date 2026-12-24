import type { Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import { ProductCard, ProductGrid, ProductGridItem } from "@korza/ui";
import type { CatalogT } from "./catalog-t";
import { imageSources } from "./image-url";
import { productPath } from "./paths";
import { markLabelFor } from "./card-mark";
import { toCardRatingProps, type CardRating } from "../reviews/card-rating";
import { reviewsT } from "../reviews/reviews-t";
import { CardDeliveryLine } from "../search/delivery-live";
import { WishlistHeart } from "../wishlist/heart";
import { heartLabels } from "../wishlist/heart-labels";
import type { ProductSummary } from "./types";

/** The delivery words and tone for one seller (already translated). */
export type ProductDelivery = { label: string; tone: "ok" | "warn" | "muted" };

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
  makers,
  priorityCount = 0,
  delivery,
  liveDelivery = false,
  showSeller = true,
  gridClassName,
}: {
  items: ProductSummary[];
  locale: Locale;
  t: CatalogT;
  ratings?: ReadonlyMap<string, CardRating>;
  /** Slugs of the sellers whose Verified Maker badge is valid now (getCardMarks). A card whose seller is not in it shows no mark. */
  makers?: ReadonlySet<string>;
  /** How many leading cards are above the fold: their images load eagerly (LCP). Only the first list on a page sets this. */
  priorityCount?: number;
  /** Seller id to delivery words (search with a pincode). A card whose seller is not in it says nothing about delivery. */
  delivery?: ReadonlyMap<string, ProductDelivery>;
  /** For static pages: the delivery words are filled in on the client (needs <DeliveryProvider> above). Ignored when `delivery` is given. */
  liveDelivery?: boolean;
  /** False on a shop page: every card is the same shop, which the page header already names (with its maker mark). */
  showSeller?: boolean;
  /** Column overrides for a grid that sits beside a sidebar (search), where viewport columns would make cards too narrow. */
  gridClassName?: string;
}) {
  const rt = reviewsT(locale);
  return (
    <ProductGrid {...(gridClassName ? { className: gridClassName } : {})}>
      {items.map((p, index) => {
        const img = imageSources(p.image?.path);
        const heart = heartLabels(locale, p.title);
        const rating = toCardRatingProps(rt, ratings?.get(p.productId));
        const deliv = delivery?.get(p.seller.id);
        // A card states only the exception (docs/BRAND.md section 8, no badge pile-up): "in stock" is the normal case.
        const makerLabel = markLabelFor(makers, p.seller.slug, t("shop.verifiedMaker"));
        return (
          <ProductGridItem key={p.listingId}>
            <ProductCard
              href={productPath(locale, p.slug)}
              title={p.title}
              priceLabel={formatPaise(p.pricePaise, locale)}
              {...(img
                ? {
                    imageUrl: img.url,
                    ...(img.srcSet ? { imageSrcSet: img.srcSet } : {}),
                    imageAlt: p.image?.alt ?? p.title,
                  }
                : {})}
              priority={index < priorityCount}
              {...(showSeller ? { sellerName: p.seller.displayName } : {})}
              {...(p.inStock
                ? {}
                : { stockLabel: t("stock.outOfStock"), stockTone: "muted" as const })}
              {...(rating ? { rating } : {})}
              {...(showSeller && makerLabel ? { verifiedMakerLabel: makerLabel } : {})}
              {...(deliv
                ? { deliveryLabel: deliv.label, deliveryTone: deliv.tone }
                : liveDelivery
                  ? { deliverySlot: <CardDeliveryLine sellerId={p.seller.id} /> }
                  : {})}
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
