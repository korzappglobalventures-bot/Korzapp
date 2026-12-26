import { getMessages, isLocale, type Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import {
  Breadcrumb,
  Gallery,
  PriceBlock,
  SellerBlock,
  Skeleton,
  Star,
  StockBadge,
  Store,
  VerifiedMakerBadge,
} from "@korza/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AddToCartPanel, type PanelSku } from "../../../../../features/cart/add-to-cart-panel";
import { WishlistHeart } from "../../../../../features/wishlist/heart";
import { heartLabels } from "../../../../../features/wishlist/heart-labels";
import { IntlProvider } from "../../../../../i18n/intl-provider";
import { getProduct, getProductAttributes } from "../../../../../features/catalog/api";
import { catalogT, type CatalogT } from "../../../../../features/catalog/catalog-t";
import { DeliveryOptions, ReturnTerms } from "../../../../../features/catalog/product-info";
import { attributeRows } from "../../../../../features/catalog/product-attributes";
import { getReviews } from "../../../../../features/reviews/api";
import { ReviewsSection } from "../../../../../features/reviews/reviews-section";
import { RecordProductView } from "../../../../../features/recently-viewed/record-view";
import { RecentlyViewedRail } from "../../../../../features/recently-viewed/rail";
import type { ReviewSummary } from "../../../../../features/reviews/types";
import { toCardRatingProps } from "../../../../../features/reviews/card-rating";
import { reviewsT } from "../../../../../features/reviews/reviews-t";
import { imageSources } from "../../../../../features/catalog/image-url";
import { categoryPath, localePath, productPath } from "../../../../../features/catalog/paths";
import { stateName } from "../../../../../features/checkout/india-states";
import { PincodeBox } from "../../../../../features/search/pincode-box";
import { ProductPincode } from "../../../../../features/search/product-delivery";
import { searchT } from "../../../../../features/search/search-t";
import { ProductSkeleton } from "../../../../../features/catalog/product-skeleton";
import { HolidayNotice } from "../../../../../features/seller-notices/holiday-notice";
import { ReadyByLine } from "../../../../../features/seller-notices/ready-by-line";
import { getShop } from "../../../../../features/shop/api";
import { shopPath } from "../../../../../features/shop/params";
import type { Product, Sku } from "../../../../../features/catalog/types";
import { JsonLd } from "../../../../../lib/json-ld";
import { breadcrumbJsonLd, pageAlternates, socialMeta } from "../../../../../lib/seo";

type Params = Promise<{ locale: string; slug: string }>;
type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

const isAbsolute = (u: string | null): u is string => !!u && /^https?:\/\//.test(u);

function firstImages(product: Product) {
  return product.media
    .filter((m) => m.kind === "image")
    .flatMap((m) => {
      const img = imageSources(m.path);
      return img ? [{ ...img, alt: m.alt ?? product.title }] : [];
    });
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isLocale(locale)) return {};
  const product = await getProduct(slug);
  if (!product) return {};
  const t = catalogT(locale);
  const description =
    product.description?.trim().slice(0, 160) ||
    t("seo.productFallbackDescription", {
      title: product.title,
      seller: product.seller.displayName,
    });
  // Relative image paths (the demo seed) are fine here: metadataBase makes them absolute.
  const images = firstImages(product).map((i) => ({ url: i.url, alt: i.alt }));
  const path = `/p/${encodeURIComponent(slug)}`;
  return {
    title: product.title,
    description,
    alternates: pageAlternates(locale, path),
    ...socialMeta(locale, { title: product.title, description, images: images.slice(0, 4), path }),
  };
}

function variantText(sku: Sku, fallback: string): string {
  const parts = Object.values(sku.variant).filter(
    (v): v is string | number => typeof v === "string" || typeof v === "number",
  );
  return parts.length ? parts.join(" / ") : fallback;
}

function skuStock(sku: Sku, t: CatalogT): { label: string; tone: "ok" | "info" | "muted" } {
  if (!sku.inStock) return { label: t("stock.outOfStock"), tone: "muted" };
  if (sku.stockType === "made_to_order") {
    return {
      label:
        sku.leadTimeDays && sku.leadTimeDays > 0
          ? t("stock.madeToOrder", { days: sku.leadTimeDays })
          : t("stock.madeToOrderPlain"),
      tone: "info",
    };
  }
  return { label: t("stock.readyToShip"), tone: "ok" };
}

/** Product JSON-LD. `<` and line separators are escaped so the JSON can never close the script tag. */
function jsonLd(product: Product, images: string[], rating: ReviewSummary | null): string {
  const prices = product.skus.map((s) => s.pricePaise);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const rupees = (paise: number) => (paise / 100).toFixed(2);
  const availability = `https://schema.org/${product.inStock ? "InStock" : "OutOfStock"}`;
  const offers =
    low === high
      ? { "@type": "Offer", priceCurrency: "INR", price: rupees(low), availability }
      : {
          "@type": "AggregateOffer",
          priceCurrency: "INR",
          lowPrice: rupees(low),
          highPrice: rupees(high),
          offerCount: product.skus.length,
          availability,
        };
  const data = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.title,
    ...(product.description ? { description: product.description } : {}),
    ...(product.brand ? { brand: { "@type": "Brand", name: product.brand } } : {}),
    ...(images.length ? { image: images } : {}),
    // Only real, published ratings, all of them (PRD section 8); nothing is written when there are none.
    ...(rating && rating.count > 0 && rating.average !== null
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: rating.average,
            reviewCount: rating.count,
            bestRating: 5,
            worstRating: 1,
          },
        }
      : {}),
    offers,
  };
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** The seller's place and tax registration under their name (empty values are left out, never shown as blanks). */
function sellerDetails(
  s: Product["sellerIdentity"],
  locale: Locale,
  t: CatalogT,
): { label: string; value: string }[] {
  const place = [s.city, s.stateCode ? stateName(s.stateCode, locale) : null]
    .filter(Boolean)
    .join(", ");
  return [
    ...(place ? [{ label: t("product.sellerPlace"), value: place }] : []),
    ...(s.gstin ? [{ label: t("product.sellerGstin"), value: s.gstin }] : []),
    ...(s.udyam ? [{ label: t("product.sellerUdyam"), value: s.udyam }] : []),
  ];
}

function countryName(code: string, locale: Locale): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

async function ProductBody({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { locale: rawLocale, slug } = await params;
  if (!isLocale(rawLocale)) notFound();
  const locale: Locale = rawLocale;
  const product = await getProduct(slug); // throws on RPC failure; null only for not_found
  if (!product) notFound();
  const t = catalogT(locale);
  // The Verified Maker flag comes from the cached shop read (the same one the shop page uses). A failed
  // read only leaves the badge off; it never breaks the product page.
  // A failed reviews read never breaks the product page: the section shows a notice instead.
  // Both reads need only the product, so they run side by side (one round trip instead of two).
  // The category attributes are one more read of the same kind: a failure leaves the section out.
  const [shop, reviewsPage, attributes] = await Promise.all([
    getShop(product.seller.slug).catch(() => null),
    getReviews(product.id, null).catch(() => null),
    getProductAttributes(product.id).catch(() => []),
  ]);

  const skus = product.skus; // ordered by price ascending
  const lowest = skus[0]!;
  const differ = skus.some((s) => s.pricePaise !== lowest.pricePaise);
  const images = firstImages(product);
  const stock = product.inStock
    ? { label: t("stock.inStock"), tone: "ok" as const }
    : { label: t("stock.outOfStock"), tone: "muted" as const };
  const showVariants = skus.length > 1 || Object.keys(lowest.variant).length > 0;
  const priceLabel = formatPaise(lowest.pricePaise, locale);
  const mrpLabel =
    lowest.mrpPaise > lowest.pricePaise ? formatPaise(lowest.mrpPaise, locale) : undefined;
  const crumbs = [
    { label: t("breadcrumb.home"), href: localePath(locale, "/") },
    ...product.categoryPath.map((c) => ({ label: c.name, href: categoryPath(locale, c.slug) })),
    { label: product.title },
  ];
  const panelSkus: PanelSku[] = skus.map((sku) => {
    const st = skuStock(sku, t);
    return {
      skuId: sku.skuId,
      label: variantText(sku, product.title),
      pricePaise: sku.pricePaise,
      priceLabel: formatPaise(sku.pricePaise, locale),
      mrpLabel: sku.mrpPaise > sku.pricePaise ? formatPaise(sku.mrpPaise, locale) : null,
      stockLabel: st.label,
      tone: st.tone,
      inStock: sku.inStock,
      maxQty: sku.maxQty,
    };
  });
  const fromProps = differ ? { fromLabel: t("product.from") } : {};
  // Only real, published reviews give a rating line (never "0 stars"); a failed read gives none.
  const summary = reviewsPage?.summary;
  const rating = toCardRatingProps(
    reviewsT(locale),
    summary && summary.average !== null
      ? { average: summary.average, count: summary.count }
      : undefined,
  );
  // Facts shown under "About this product"; empty values are left out, never shown as blanks.
  const facts: { label: string; value: string }[] = [
    ...(product.brand ? [{ label: t("product.brand"), value: product.brand }] : []),
    ...(product.originCountry
      ? [{ label: t("product.origin"), value: countryName(product.originCountry, locale) }]
      : []),
  ];
  const detailRows = attributeRows(
    attributes,
    { yes: t("product.yes"), no: t("product.no") },
    locale,
  );
  // PLACEHOLDER [VERIFY - CA]: the GST label ("inclusive of GST" or similar) goes here once the
  // CA confirms tax_mode; the RPC currently returns 'placeholder_no_gst', so no tax wording is shown.
  const mrpProps = mrpLabel ? { mrpLabel, mrpPrefix: t("product.mrpLabel") } : {};
  // Prior price: only a real, recent drop (api.get_product, 0069). Absent = show nothing.
  const priorProps =
    lowest.priorPricePaise !== null
      ? {
          priorLabel: t("product.priorPrice", {
            price: formatPaise(lowest.priorPricePaise, locale),
          }),
        }
      : {};

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLd(
            product,
            images.map((i) => i.url).filter(isAbsolute),
            reviewsPage?.summary ?? null,
          ),
        }}
      />
      <JsonLd
        json={breadcrumbJsonLd(
          crumbs.map((c) => ({
            name: c.label,
            path: c.href ?? localePath(locale, `/p/${encodeURIComponent(slug)}`),
          })),
        )}
      />
      <Breadcrumb label={t("breadcrumb.label")} items={crumbs} />

      <div className="grid gap-6 md:grid-cols-2 md:gap-10">
        {/* The photo stays in view while the details scroll past on a wide screen. */}
        <div className="md:sticky md:top-20 md:self-start">
          <Gallery images={images} emptyLabel={t("product.noImage")} />
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <div className="flex flex-col gap-2">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <Store aria-hidden="true" className="size-4 text-primary" />
              <span className="text-muted-foreground">{t("product.soldBy")}</span>
              {/* A 44 px target on its own row (a negative margin would overlap the title). */}
              <a
                href={shopPath(locale, product.seller.slug)}
                className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline"
              >
                {product.seller.displayName}
              </a>
              {shop?.verifiedMaker ? <VerifiedMakerBadge label={t("shop.verifiedMaker")} /> : null}
            </p>
            <h1 className="text-2xl font-bold leading-tight [overflow-wrap:anywhere] md:text-3xl">
              {product.title}
            </h1>
            {rating ? (
              <a
                href="#reviews-heading"
                aria-label={rating.label}
                className="inline-flex min-h-11 items-center gap-1 self-start text-sm hover:underline"
              >
                <Star aria-hidden="true" className="size-4 fill-rating text-rating" />
                <span aria-hidden="true" className="font-semibold tabular-nums">
                  {rating.average}
                </span>
                <span aria-hidden="true" className="text-muted-foreground tabular-nums">
                  ({rating.count})
                </span>
              </a>
            ) : null}
          </div>

          {/* The stock badge follows the price on its line instead of floating at the far edge. */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <PriceBlock priceLabel={priceLabel} {...mrpProps} {...fromProps} {...priorProps} />
            <StockBadge label={stock.label} tone={stock.tone} className="text-sm" />
          </div>
          <HolidayNotice holiday={shop?.holiday ?? null} locale={locale} />
          <Suspense fallback={null}>
            <ReadyByLine productId={product.id} locale={locale} />
          </Suspense>

          <div className="flex flex-col gap-4 rounded-2xl border border-border p-4">
            <IntlProvider locale={locale} messages={getMessages(locale, ["checkout"])}>
              <AddToCartPanel
                locale={locale}
                slug={slug}
                skus={panelSkus}
                fields={product.customisationFields}
                showOptions={showVariants}
                optionsHeading={t("product.variantsHeading")}
                mrpPrefix={t("product.mrpLabel")}
              />
            </IntlProvider>
            <div>
              <WishlistHeart
                productId={product.id}
                variant="inline"
                {...heartLabels(locale, product.title)}
              />
            </div>
          </div>

          <DeliveryOptions locale={locale} delivery={product.delivery}>
            {/* The visitor's own pincode lives in its own hole so the page stays cached and shared. */}
            {/* The fallback is the empty pincode form (the usual first visit), so the cards below do not jump. */}
            <Suspense
              fallback={
                <PincodeBox
                  returnTo={productPath(locale, slug)}
                  pincode={null}
                  invalid={false}
                  t={searchT(locale)}
                  hint={searchT(locale)("pincode.hintProduct")}
                />
              }
            >
              <PincodeHole
                locale={locale}
                sellerId={product.seller.id}
                slug={slug}
                searchParams={searchParams}
              />
            </Suspense>
          </DeliveryOptions>

          <SellerBlock
            heading={t("product.soldBy")}
            name={product.seller.displayName}
            details={sellerDetails(product.sellerIdentity, locale, t)}
            href={shopPath(locale, product.seller.slug)}
            actionLabel={t("product.visitShop")}
          />

          {product.description || facts.length > 0 || product.isMakerMade ? (
            <section aria-labelledby="description-heading" className="flex flex-col gap-3">
              <h2 id="description-heading" className="text-lg font-semibold">
                {t("product.descriptionHeading")}
              </h2>
              {product.description ? (
                <p className="whitespace-pre-line leading-relaxed [overflow-wrap:anywhere]">
                  {product.description}
                </p>
              ) : null}
              {product.isMakerMade ? (
                <p className="text-sm font-medium">{t("product.makerMade")}</p>
              ) : null}
              {facts.length > 0 ? (
                <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-xl bg-secondary p-4 text-sm">
                  {facts.map((f) => (
                    <div key={f.label} className="contents">
                      <dt className="text-muted-foreground">{f.label}</dt>
                      <dd className="font-medium [overflow-wrap:anywhere]">{f.value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </section>
          ) : null}

          {detailRows.length > 0 ? (
            <section aria-labelledby="details-heading" className="flex flex-col gap-3">
              <h2 id="details-heading" className="text-lg font-semibold">
                {t("product.detailsHeading")}
              </h2>
              <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-xl bg-secondary p-4 text-sm">
                {detailRows.map((r) => (
                  <div key={r.code} className="contents">
                    <dt className="text-muted-foreground">{r.label}</dt>
                    <dd className="font-medium [overflow-wrap:anywhere]">{r.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}

          <ReturnTerms locale={locale} skus={skus} />
        </div>
      </div>

      <div className="mt-8 flex flex-col gap-8">
        {/* Its own boundary: eligibility, sign-in, Q&A and the customer's own reviews are read here, so the photo, price and
            Add to cart above stream first instead of waiting for them (the first page of reviews is already read above). */}
        <Suspense fallback={<ReviewsSkeleton />}>
          <ReviewsSection
            productId={product.id}
            slug={slug}
            locale={locale}
            reviews={reviewsPage}
          />
        </Suspense>
      </div>

      <RecordProductView productId={product.id} />
      <div className="mt-8">
        <Suspense fallback={null}>
          <RecentlyViewedRail locale={locale} excludeProductId={product.id} />
        </Suspense>
      </div>
    </>
  );
}

async function PincodeHole({
  locale,
  sellerId,
  slug,
  searchParams,
}: {
  locale: Locale;
  sellerId: string;
  slug: string;
  searchParams: SearchParams;
}) {
  const sp = await searchParams;
  return (
    <ProductPincode
      locale={locale}
      sellerId={sellerId}
      returnTo={productPath(locale, slug)}
      invalid={sp.pinerr === "1"}
    />
  );
}

/** Placeholder for the reviews and Q&A while their reads finish (reserves the space, so nothing below jumps). */
function ReviewsSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-4 border-t border-border pt-8">
      <Skeleton className="h-7 w-48" />
      <Skeleton className="h-28 w-full rounded-2xl" />
      <Skeleton className="h-28 w-full rounded-2xl" />
    </div>
  );
}

// Static shell; the slug is runtime data so it is read inside <Suspense>. getProduct is
// `use cache` (tags: catalog, product:{slug}) so the data is shared between visitors.
export default function ProductPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 pt-5 pb-8 sm:gap-6 sm:pt-8">
      <Suspense fallback={<ProductSkeleton />}>
        <ProductBody params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
