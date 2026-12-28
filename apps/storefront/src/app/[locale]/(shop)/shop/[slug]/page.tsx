import { isLocale, type Locale } from "@korza/i18n";
import {
  buttonVariants,
  ChipLink,
  MapPin,
  Star,
  ShoppingBag,
  SectionHeader,
  Breadcrumb,
  EmptyState,
  PaginationNav,
  ProductGridSkeleton,
  VerifiedMakerBadge,
} from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { wave3T } from "../../../../../features/wave3/wave3-t";
import { catalogT } from "../../../../../features/catalog/catalog-t";
import { imageUrl } from "../../../../../features/catalog/image-url";
import {
  hasAttributeFilters,
  parseAttributeFilters,
} from "../../../../../features/catalog/attribute-filter";
import { AttributeFilterBar } from "../../../../../features/catalog/attribute-filter-bar";
import {
  browseChoices,
  browseFiltered,
} from "../../../../../features/catalog/browse-attribute-api";
import { localePath, PAGE_SIZE, parsePage } from "../../../../../features/catalog/paths";
import { RatedProductList } from "../../../../../features/catalog/rated-product-list";
import { getListDelivery, ListPincode } from "../../../../../features/search/list-delivery";
import { searchT } from "../../../../../features/search/search-t";
import { HolidayNotice } from "../../../../../features/seller-notices/holiday-notice";
import { PickupHoursBlock } from "../../../../../features/seller-notices/pickup-hours-block";
import { getShop, getShopProducts, getShopRating } from "../../../../../features/shop/api";
import { ShopStory } from "../../../../../features/shop/shop-story";
import {
  SHOP_SORTS,
  isShopSlug,
  parseShopCursor,
  parseShopSort,
  shopPath,
  shopTitle,
  trimDescription,
} from "../../../../../features/shop/params";
import { JsonLd } from "../../../../../lib/json-ld";
import { absoluteUrl, breadcrumbJsonLd, pageAlternates, socialMeta } from "../../../../../lib/seo";

type Params = Promise<{ locale: string; slug: string }>;
type SearchParams = Promise<{
  sort?: string | string[];
  after?: string | string[];
  pinerr?: string | string[];
  page?: string | string[];
  diet?: string | string[];
  gender?: string | string[];
  material?: string | string[];
}>;

// Public shop page (PRD 4.1 "Shop pages and maker stories"). The seller's description and story are
// text the seller typed: they are only ever rendered as React text nodes (escaped), never as HTML.
// An unknown slug, a malformed slug and a seller who is not approved give the same notFound().

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isLocale(locale) || !isShopSlug(slug)) return {};
  const shop = await getShop(slug);
  if (!shop) return {};
  const t = catalogT(locale);
  // Title and description never claim "handmade" or "made locally": that claim belongs to a verified maker (PRD line 119).
  const title = shopTitle(shop.displayName, shop.city);
  const description =
    trimDescription(shop.description) ??
    t("seo.shopDescriptionFallback", { name: shop.displayName });
  const logo = imageUrl(shop.logoPath);
  const path = `/shop/${encodeURIComponent(slug)}`;
  const first = await getShopProducts({ slug, sort: "newest" });
  const empty = !first || first.items.length === 0;
  return {
    title,
    description,
    alternates: pageAlternates(locale, path),
    // A shop with nothing for sale is thin: reachable, but not indexed (and not in the sitemap).
    ...(empty ? { robots: { index: false, follow: true } } : {}),
    ...socialMeta(locale, {
      title,
      description,
      path,
      ...(logo
        ? { images: [{ url: logo, alt: t("shop.logoAlt", { name: shop.displayName }) }] }
        : {}),
    }),
  };
}

async function ShopBody({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const [{ locale: rawLocale, slug }, sp] = await Promise.all([params, searchParams]);
  if (!isLocale(rawLocale) || !isShopSlug(slug)) notFound();
  const locale: Locale = rawLocale;
  const sort = parseShopSort(sp.sort);
  const after = parseShopCursor(sp.after);
  const t = catalogT(locale);
  const w3 = wave3T(locale);

  // Diet, gender and material (migration 0285): with a choice picked the list comes from the filtering read (paged by ?page=, which also
  // returns the choices); without one the page reads what it always did, and the choices are an optional extra (no bar when that read fails).
  const filters = parseAttributeFilters(sp);
  const filtered = hasAttributeFilters(filters);
  const page = parsePage(sp.page);

  // Errors from either read throw to error.tsx; only not_found (null) is a 404.
  const [shop, plain, browsed, shopRating, plainChoices] = await Promise.all([
    getShop(slug),
    filtered ? Promise.resolve(null) : getShopProducts({ slug, sort, after }),
    filtered
      ? browseFiltered({
          sellerSlug: slug,
          filters,
          sort,
          limit: PAGE_SIZE,
          offset: (page - 1) * PAGE_SIZE,
        })
      : Promise.resolve(null),
    getShopRating(slug),
    filtered ? Promise.resolve(null) : browseChoices({ sellerSlug: slug }),
  ]);
  const products = filtered ? browsed : plain;
  const nextCursor = filtered ? null : (plain?.nextCursor ?? null);
  const hasNextPage = filtered
    ? browsed !== null && browsed.offset + browsed.items.length < browsed.total
    : nextCursor !== null;
  const choices = filtered ? (browsed?.facets ?? null) : plainChoices;
  if (!shop || !products) notFound();
  if (filtered ? page > 1 && products.items.length === 0 : after && products.items.length === 0)
    notFound();

  // The visitor's own pincode and one availability read for this page of cards (none without a pincode).
  const { known, delivery } = await getListDelivery(locale, products.items);

  const logo = imageUrl(shop.logoPath);
  const crumbs = [
    { label: t("breadcrumb.home"), href: localePath(locale, "/") },
    { label: shop.displayName },
  ];
  const reportHref = `${localePath(locale, "/grievance")}?${new URLSearchParams({
    category: "seller",
    about: t("shop.reportPrefill", {
      name: shop.displayName,
      url: absoluteUrl(shopPath(locale, slug)),
    }),
  }).toString()}`;

  return (
    <>
      <JsonLd
        json={breadcrumbJsonLd([
          { name: t("breadcrumb.home"), path: localePath(locale, "/") },
          { name: shop.displayName, path: shopPath(locale, slug) },
        ])}
      />
      {filtered ? <meta name="robots" content="noindex, follow" /> : null}
      <Breadcrumb label={t("breadcrumb.label")} items={crumbs} />

      {/* The shop's own header card: its logo (or a round initial when it has none), name, city, maker mark and description. */}
      {/* Logo and name share one row on a phone too, so the products start higher. */}
      <header className="flex flex-row items-center gap-4 rounded-2xl bg-secondary p-4 sm:gap-6 sm:p-6">
        {logo ? (
          <img
            src={logo}
            alt={t("shop.logoAlt", { name: shop.displayName })}
            width={96}
            height={96}
            decoding="async"
            fetchPriority="high"
            className="size-16 shrink-0 self-start rounded-2xl border border-border bg-background object-cover sm:size-24 sm:self-center"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex size-16 shrink-0 items-center justify-center self-start rounded-2xl bg-background text-2xl font-bold text-primary sm:size-24 sm:self-center sm:text-3xl"
          >
            {[...shop.displayName.trim()][0]?.toLocaleUpperCase() ?? ""}
          </span>
        )}
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="text-2xl font-bold [overflow-wrap:anywhere] sm:text-3xl">
            {shop.displayName}
          </h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {shop.city ? (
              <p className="inline-flex items-center gap-1 text-muted-foreground">
                <MapPin aria-hidden="true" className="size-4 text-primary" />
                {t("shop.cityLine", { city: shop.city })}
              </p>
            ) : null}
            {shop.verifiedMaker ? <VerifiedMakerBadge label={t("shop.verifiedMaker")} /> : null}
            {shopRating && shopRating.count > 0 && shopRating.average !== null ? (
              <span
                aria-label={w3("shopRating.label", {
                  average: shopRating.average.toFixed(1),
                  count: shopRating.count,
                })}
                className="inline-flex items-center gap-1 text-sm"
              >
                <Star aria-hidden="true" className="size-4 fill-rating text-rating" />
                <span aria-hidden="true" className="font-semibold tabular-nums">
                  {shopRating.average.toFixed(1)}
                </span>
                <span aria-hidden="true" className="text-muted-foreground tabular-nums">
                  {w3("shopRating.count", { count: shopRating.count })}
                </span>
              </span>
            ) : null}
          </div>
          {shop.description ? (
            <p className="max-w-prose [overflow-wrap:anywhere]">{shop.description}</p>
          ) : null}
        </div>
      </header>

      <HolidayNotice holiday={shop.holiday} locale={locale} />

      <PickupHoursBlock hours={shop.pickupHours} locale={locale} />

      <ShopStory
        heading={t("shop.storyHeading")}
        note={t("shop.storyNote")}
        story={shop.makerStory}
      />

      <section aria-labelledby="shop-products" className="flex flex-col gap-4">
        <SectionHeader
          id="shop-products"
          title={t("shop.productsHeading", { name: shop.displayName })}
        />
        {filtered || products.items.length > 0 ? (
          <AttributeFilterBar
            locale={locale}
            t={searchT(locale)}
            action={shopPath(locale, slug)}
            facets={choices}
            filters={filters}
            hidden={sort !== "newest" ? { sort } : {}}
          />
        ) : null}
        {filtered && products.items.length === 0 ? (
          <EmptyState
            icon={<ShoppingBag />}
            title={t("category.noMatchTitle")}
            hint={t("category.noMatchHint")}
          />
        ) : products.items.length === 0 ? (
          <EmptyState
            icon={<ShoppingBag />}
            title={t("shop.productsEmptyTitle")}
            hint={t("shop.productsEmptyHint")}
            action={
              <Link
                href={localePath(locale, "/")}
                className={buttonVariants({ variant: "outline" })}
              >
                {t("category.emptyAction")}
              </Link>
            }
          />
        ) : (
          <>
            <nav
              aria-label={t("shop.sortLabel")}
              className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0"
            >
              {SHOP_SORTS.map((s) => (
                <ChipLink
                  key={s}
                  href={shopPath(locale, slug, { sort: s, filters })}
                  current={s === sort}
                >
                  {t(`shop.sortOptions.${s}`)}
                </ChipLink>
              ))}
            </nav>
            <ListPincode
              locale={locale}
              known={known}
              returnTo={shopPath(locale, slug, {
                sort,
                filters,
                ...(filtered ? { page } : after ? { after } : {}),
              })}
              invalid={sp.pinerr === "1"}
              scope="one"
            />
            <RatedProductList
              items={products.items}
              locale={locale}
              t={t}
              priorityCount={2}
              delivery={delivery}
              showSeller={false}
            />
            <PaginationNav
              label={t("pagination.label")}
              {...(filtered
                ? page > 1
                  ? {
                      prev: {
                        href: shopPath(locale, slug, { sort, filters, page: page - 1 }),
                        label: t("pagination.previous"),
                      },
                    }
                  : {}
                : after
                  ? { prev: { href: shopPath(locale, slug, { sort }), label: t("shop.firstPage") } }
                  : {})}
              {...(hasNextPage
                ? {
                    next: {
                      href: filtered
                        ? shopPath(locale, slug, { sort, filters, page: page + 1 })
                        : shopPath(locale, slug, { sort, after: nextCursor ?? "" }),
                      label: t("pagination.next"),
                    },
                  }
                : {})}
            />
          </>
        )}
      </section>

      <p className="text-sm text-muted-foreground">
        {t("shop.reportHint")}{" "}
        <Link href={reportHref} className="underline underline-offset-4">
          {t("shop.reportLink")}
        </Link>
      </p>
    </>
  );
}

// Static shell; the slug, sort and cursor are runtime data read inside <Suspense>. The two reads are
// `use cache` (tags: catalog, shop:{slug}) and shared between visitors.
export default function ShopPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-5 sm:gap-8 sm:py-8">
      <Suspense fallback={<ProductGridSkeleton />}>
        <ShopBody params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
