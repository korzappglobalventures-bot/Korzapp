import type { Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import { ProductCard, ProductGrid, ProductGridItem } from "@korza/ui";
import type { CatalogT } from "./catalog-t";
import { imageUrl } from "./image-url";
import { productPath } from "./paths";
import { WishlistHeart } from "../wishlist/heart";
import { heartLabels } from "../wishlist/heart-labels";
import type { ProductSummary } from "./types";

/** Grid of product cards. Card price is the lowest SKU price; display only, never used to charge. */
export function ProductList({
  items,
  locale,
  t,
}: {
  items: ProductSummary[];
  locale: Locale;
  t: CatalogT;
}) {
  return (
    <ProductGrid>
      {items.map((p) => {
        const url = imageUrl(p.image?.path);
        const heart = heartLabels(locale, p.title);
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
