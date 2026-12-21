import type { Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import {
  buttonVariants,
  EmptyState,
  Heart,
  ProductCard,
  ProductGrid,
  ProductGridItem,
} from "@korza/ui";
import Link from "next/link";
import { catalogT } from "../catalog/catalog-t";
import { imageSources } from "../catalog/image-url";
import { toCardRatingProps } from "../reviews/card-rating";
import { getCardMarks } from "../catalog/card-marks";
import type { CardDelivery } from "../search/delivery-state";
import { markLabelFor } from "../catalog/card-mark";
import { getCardRatings } from "../reviews/card-ratings";
import { reviewsT } from "../reviews/reviews-t";
import { localePath, productPath } from "../catalog/paths";
import { moveToCart, removeFromWishlist } from "./actions";
import type { SavedAvailable, WishlistPage } from "./types";
import { wishlistT } from "./wishlist-t";

const outlineLink =
  "inline-flex h-11 items-center justify-center rounded-md border border-border bg-background px-4 text-base font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** Can go straight to the cart: exactly one variant for sale, and it is in stock. Everything else is decided by the cart RPCs anyway. */
const canMove = (i: SavedAvailable): i is SavedAvailable & { skuId: string } =>
  i.skuCount === 1 && i.skuId !== null && i.inStock;

/** The saved list: live price and stock from the database, never from what the customer saw when they saved it. */
export async function WishlistView({
  page,
  locale,
  delivery,
}: {
  page: WishlistPage;
  locale: Locale;
  /** Seller id to the delivery words for the visitor's pincode; a seller not in it says nothing. */
  delivery?: ReadonlyMap<string, CardDelivery>;
}) {
  const t = wishlistT(locale);
  const [ratings, makers] = await Promise.all([
    getCardRatings(page.items.map((i) => i.productId)),
    getCardMarks(page.items.flatMap((i) => (i.unavailable ? [] : [i.seller.slug]))),
  ]);
  const rt = reviewsT(locale);
  if (page.items.length === 0) {
    return (
      <EmptyState
        icon={<Heart />}
        title={t("page.emptyTitle")}
        hint={t("page.emptyHint")}
        action={
          <Link href={localePath(locale, "/")} className={outlineLink}>
            {t("page.browse")}
          </Link>
        }
      />
    );
  }
  const movable = page.items.filter(
    (i): i is SavedAvailable & { skuId: string } => !i.unavailable && canMove(i),
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t("page.count", { count: page.total })}</p>
        {movable.length > 1 ? (
          <form action={moveToCart} className="flex flex-col items-start gap-1">
            <input type="hidden" name="locale" value={locale} />
            {movable.map((i) => (
              <span key={i.productId} hidden>
                <input type="hidden" name="product" value={i.productId} />
                <input type="hidden" name="sku" value={i.skuId} />
                <input type="hidden" name="title" value={i.title} />
              </span>
            ))}
            <button type="submit" className={buttonVariants()}>
              {t("page.moveAll")}
            </button>
            <span className="text-sm text-muted-foreground">{t("page.moveAllHint")}</span>
          </form>
        ) : null}
      </div>

      <ProductGrid>
        {page.items.map((i) => {
          if (i.unavailable) {
            return (
              <ProductGridItem key={i.productId}>
                <div className="flex h-full flex-col gap-2 rounded-xl border border-dashed border-border bg-card p-3">
                  <p className="text-base font-medium">{t("page.unavailableTitle")}</p>
                  <p className="text-sm text-muted-foreground">{t("page.unavailableHint")}</p>
                  <RemoveForm
                    locale={locale}
                    productId={i.productId}
                    label={t("page.removeLabel", { title: t("page.unavailableTitle") })}
                    text={t("page.remove")}
                  />
                </div>
              </ProductGridItem>
            );
          }
          const img = imageSources(i.image?.path);
          const deliv = delivery?.get(i.seller.id);
          const rating = toCardRatingProps(rt, ratings.get(i.productId));
          const makerLabel = markLabelFor(
            makers,
            i.seller.slug,
            catalogT(locale)("shop.verifiedMaker"),
          );
          return (
            <ProductGridItem key={i.productId}>
              <div className="flex h-full flex-col gap-2">
                <ProductCard
                  href={productPath(locale, i.slug)}
                  title={i.title}
                  priceLabel={formatPaise(i.pricePaise, locale)}
                  {...(img
                    ? {
                        imageUrl: img.url,
                        ...(img.srcSet ? { imageSrcSet: img.srcSet } : {}),
                        imageAlt: i.image?.alt ?? i.title,
                      }
                    : {})}
                  sellerName={i.seller.displayName}
                  stockLabel={i.inStock ? t("page.inStock") : t("page.outOfStock")}
                  stockTone={i.inStock ? "ok" : "muted"}
                  {...(rating ? { rating } : {})}
                  {...(makerLabel ? { verifiedMakerLabel: makerLabel } : {})}
                  {...(deliv ? { deliveryLabel: deliv.label, deliveryTone: deliv.tone } : {})}
                />
                <div className="flex flex-wrap gap-2">
                  {canMove(i) ? (
                    <form action={moveToCart}>
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="product" value={i.productId} />
                      <input type="hidden" name="sku" value={i.skuId} />
                      <input type="hidden" name="title" value={i.title} />
                      <button
                        type="submit"
                        aria-label={t("page.moveToCartLabel", { title: i.title })}
                        className={buttonVariants()}
                      >
                        {t("page.moveToCart")}
                      </button>
                    </form>
                  ) : i.skuCount > 1 ? (
                    <Link
                      href={productPath(locale, i.slug)}
                      aria-label={t("page.chooseOptionsLabel", { title: i.title })}
                      className={outlineLink}
                    >
                      {t("page.chooseOptions")}
                    </Link>
                  ) : null}
                  <RemoveForm
                    locale={locale}
                    productId={i.productId}
                    label={t("page.removeLabel", { title: i.title })}
                    text={t("page.remove")}
                  />
                </div>
              </div>
            </ProductGridItem>
          );
        })}
      </ProductGrid>
    </div>
  );
}

function RemoveForm({
  locale,
  productId,
  label,
  text,
}: {
  locale: Locale;
  productId: string;
  label: string;
  text: string;
}) {
  return (
    <form action={removeFromWishlist}>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="product" value={productId} />
      <button type="submit" aria-label={label} className={buttonVariants({ variant: "outline" })}>
        {text}
      </button>
    </form>
  );
}
