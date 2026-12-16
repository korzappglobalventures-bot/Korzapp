import { isLocale } from "@korza/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { pageAlternates, socialMeta } from "../../../lib/seo";
import { getCategories, getProducts } from "../../../features/catalog/api";
import { catalogT } from "../../../features/catalog/catalog-t";
import { categoryPath } from "../../../features/catalog/paths";
import { RatedProductList } from "../../../features/catalog/rated-product-list";
import { EmptyState } from "@korza/ui";
import { Suspense } from "react";
import { getHomeContent } from "../../../features/home-cms/api";
import { HomeBanners, HomeCollections } from "../../../features/home-cms/sections";
import { getCardMarks } from "../../../features/catalog/card-marks";
import { getCardRatings } from "../../../features/reviews/card-ratings";
import { RecentlyViewedRail } from "../../../features/recently-viewed/rail";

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
  const topLevel = categories.filter((c) => c.depth === 1);
  // one read for every rail of the home page (the main list below reads its own)
  const homeItems = home.collections.flatMap((c) => c.items);
  const [homeRatings, homeMakers] = await Promise.all([
    getCardRatings(homeItems.map((i) => i.productId)),
    getCardMarks(homeItems.map((i) => i.seller.slug)),
  ]);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-4 py-8">
      <HomeBanners locale={locale} banners={home.banners} />

      <section className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold">{t("home.heroTitle")}</h1>
        <p className="max-w-2xl text-lg text-muted-foreground">{t("home.heroSubtitle")}</p>
      </section>

      {topLevel.length > 0 ? (
        <section aria-labelledby="home-categories" className="flex flex-col gap-3">
          <h2 id="home-categories" className="text-xl font-semibold">
            {t("home.categoriesHeading")}
          </h2>
          <ul className="flex flex-wrap gap-2">
            {topLevel.map((c) => (
              <li key={c.id}>
                <Link
                  href={categoryPath(locale, c.slug)}
                  className="inline-flex min-h-11 items-center rounded-md border border-border px-4 hover:bg-accent"
                >
                  {c.name}
                </Link>
              </li>
            ))}
          </ul>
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
        <h2 id="home-products" className="text-xl font-semibold">
          {t("home.productsHeading")}
        </h2>
        {products && products.items.length > 0 ? (
          <RatedProductList
            items={products.items}
            locale={locale}
            t={t}
            priorityCount={home.collections.length === 0 ? 2 : 0}
            liveDelivery
          />
        ) : (
          <EmptyState title={t("list.emptyTitle")} hint={t("list.emptyHint")} />
        )}
      </section>
    </div>
  );
}
