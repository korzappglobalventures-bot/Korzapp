import { isLocale, type Locale } from "@korza/i18n";
import {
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
import { catalogT } from "../../../../../features/catalog/catalog-t";
import { imageUrl } from "../../../../../features/catalog/image-url";
import { localePath } from "../../../../../features/catalog/paths";
import { RatedProductList } from "../../../../../features/catalog/rated-product-list";
import { getListDelivery, ListPincode } from "../../../../../features/search/list-delivery";
import { getShop, getShopProducts } from "../../../../../features/shop/api";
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

  // Errors from either read throw to error.tsx; only not_found (null) is a 404.
  const [shop, products] = await Promise.all([
    getShop(slug),
    getShopProducts({ slug, sort, after }),
  ]);
  if (!shop || !products) notFound();
  if (after && products.items.length === 0) notFound();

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
      <Breadcrumb label={t("breadcrumb.label")} items={crumbs} />

      <header className="flex flex-col gap-4 sm:flex-row sm:items-center">
        {logo ? (
          <img
            src={logo}
            alt={t("shop.logoAlt", { name: shop.displayName })}
            width={96}
            height={96}
            decoding="async"
            fetchPriority="high"
            className="size-24 shrink-0 rounded-lg border border-border bg-muted object-cover"
          />
        ) : null}
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-bold">{shop.displayName}</h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {shop.city ? (
              <p className="text-muted-foreground">{t("shop.cityLine", { city: shop.city })}</p>
            ) : null}
            {shop.verifiedMaker ? <VerifiedMakerBadge label={t("shop.verifiedMaker")} /> : null}
          </div>
          {shop.description ? <p className="max-w-prose">{shop.description}</p> : null}
        </div>
      </header>

      <ShopStory
        heading={t("shop.storyHeading")}
        note={t("shop.storyNote")}
        empty={t("shop.storyEmpty")}
        story={shop.makerStory}
      />

      <section aria-labelledby="shop-products" className="flex flex-col gap-4">
        <h2 id="shop-products" className="text-xl font-semibold">
          {t("shop.productsHeading", { name: shop.displayName })}
        </h2>
        {products.items.length === 0 ? (
          <EmptyState title={t("shop.productsEmptyTitle")} hint={t("shop.productsEmptyHint")} />
        ) : (
          <>
            <nav aria-label={t("shop.sortLabel")} className="flex flex-wrap gap-2 text-sm">
              {SHOP_SORTS.map((s) => (
                <Link
                  key={s}
                  href={shopPath(locale, slug, { sort: s })}
                  aria-current={s === sort ? "true" : undefined}
                  className={
                    s === sort
                      ? "rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground"
                      : "rounded-md border border-border px-3 py-1.5 hover:bg-muted"
                  }
                >
                  {t(`shop.sortOptions.${s}`)}
                </Link>
              ))}
            </nav>
            <ListPincode
              locale={locale}
              known={known}
              returnTo={shopPath(locale, slug, { sort, ...(after ? { after } : {}) })}
              invalid={sp.pinerr === "1"}
              scope="one"
            />
            <RatedProductList
              items={products.items}
              locale={locale}
              t={t}
              priorityCount={2}
              delivery={delivery}
            />
            <PaginationNav
              label={t("pagination.label")}
              {...(after
                ? { prev: { href: shopPath(locale, slug, { sort }), label: t("shop.firstPage") } }
                : {})}
              {...(products.nextCursor
                ? {
                    next: {
                      href: shopPath(locale, slug, { sort, after: products.nextCursor }),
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
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-8">
      <Suspense fallback={<ProductGridSkeleton />}>
        <ShopBody params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
