import { isLocale } from "@korza/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { pageAlternates, socialMeta } from "../../../lib/seo";
import { getCategories, getProducts } from "../../../features/catalog/api";
import { localiseCategories } from "../../../features/catalog/category-name";
import { catalogT } from "../../../features/catalog/catalog-t";
import { categoryPath } from "../../../features/catalog/paths";
import { RatedProductList } from "../../../features/catalog/rated-product-list";
import { CategoryTile, CategoryTiles, EmptyState, SectionHeader, ShoppingBag } from "@korza/ui";
import { Suspense } from "react";
import { getHomeContent } from "../../../features/home-cms/api";
import { HomeBanners, HomeCollections } from "../../../features/home-cms/sections";
import { getCardMarks } from "../../../features/catalog/card-marks";
import { getCardRatings } from "../../../features/reviews/card-ratings";
import { RecentlyViewedRail } from "../../../features/recently-viewed/rail";
import { categoryIcon } from "../../../features/home/category-icon";
import { TrustStrip } from "../../../features/home/trust-strip";
import { localePath } from "../../../features/catalog/paths";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = catalogT(locale);
  return {
    title: { absolute: t("seo.siteTitle") },
    description: t("seo.siteDescription"),
    alternates: pageAlternates(locale, "/"),
    ...socialMeta(locale, {
      title: t("seo.siteTitle"),
      description: t("seo.siteDescription"),
      path: "/",
    }),
  };
}

// How many categories show before "See more" (the first ones in the order staff set).
const MAIN_CATEGORIES = 8;

// Static + cached: the product, category and CMS reads are `use cache` (tags: catalog, categories, cms:home, collection:{id}),
// so this route prerenders and revalidates in the background.
export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = catalogT(locale);
  const [categories, products, home] = await Promise.all([
    getCategories(),
    getProducts({ page: 1 }),
    getHomeContent(),
  ]);
  const topLevel = localiseCategories(categories, locale).filter((c) => c.depth === 1);
  // one read for every rail of the home page (the main list below reads its own)
  const homeItems = home.collections.flatMap((c) => c.items);
  const [homeRatings, homeMakers] = await Promise.all([
    getCardRatings(homeItems.map((i) => i.productId)),
    getCardMarks(homeItems.map((i) => i.seller.slug)),
  ]);

  const renderTile = (c: (typeof topLevel)[number]) => {
    const Icon = categoryIcon(c.slug, c.name);
    return (
      <CategoryTile key={c.id} href={categoryPath(locale, c.slug)} label={c.name} icon={<Icon />} />
    );
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-5 sm:gap-10 sm:py-8">
      <section className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold sm:text-3xl">{t("home.heroTitle")}</h1>
        <p className="max-w-2xl text-sm text-muted-foreground sm:text-base">
          {t("home.heroSubtitle")}
        </p>
      </section>

      <HomeBanners locale={locale} banners={home.banners} />

      <TrustStrip t={t} />

      {topLevel.length > 0 ? (
        <section aria-labelledby="home-categories" className="flex flex-col gap-4">
          <SectionHeader
            id="home-categories"
            title={t("home.categoriesHeading")}
            action={
              <Link
                href={localePath(locale, "/search")}
                className="inline-flex min-h-11 items-center hover:underline"
              >
                {t("home.seeAll")}
              </Link>
            }
          />
          <CategoryTiles
            moreLabel={t("home.seeMoreCategories")}
            lessLabel={t("home.seeFewerCategories")}
            more={topLevel.slice(MAIN_CATEGORIES).map(renderTile)}
          >
            {topLevel.slice(0, MAIN_CATEGORIES).map(renderTile)}
          </CategoryTiles>
        </section>
      ) : null}

      <HomeCollections
        locale={locale}
        collections={home.collections}
        ratings={homeRatings}
        makers={homeMakers}
        liveDelivery
      />

      {/* Private part of an otherwise static page: only a signed-in customer with history sees it (docs/05 section 9). */}
      <Suspense fallback={null}>
        <RecentlyViewedRail locale={locale} />
      </Suspense>

      <section aria-labelledby="home-products" className="flex flex-col gap-4">
        <SectionHeader
          id="home-products"
          title={t("home.productsHeading")}
          action={
            <Link
              href={localePath(locale, "/search")}
              className="inline-flex min-h-11 items-center hover:underline"
            >
              {t("home.seeAll")}
            </Link>
          }
        />
        {products && products.items.length > 0 ? (
          <RatedProductList
            items={products.items}
            locale={locale}
            t={t}
            priorityCount={home.collections.length === 0 ? 2 : 0}
            liveDelivery
          />
        ) : (
          <EmptyState
            icon={<ShoppingBag />}
            title={t("list.emptyTitle")}
            hint={t("list.emptyHint")}
          />
        )}
      </section>
    </div>
  );
}
