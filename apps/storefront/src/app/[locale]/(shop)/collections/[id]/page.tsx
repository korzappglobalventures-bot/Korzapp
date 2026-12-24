import { isLocale, type Locale } from "@korza/i18n";
import { Breadcrumb, ProductGridSkeleton, SectionHeader, Skeleton } from "@korza/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { catalogT } from "../../../../../features/catalog/catalog-t";
import { localePath } from "../../../../../features/catalog/paths";
import { RatedProductList } from "../../../../../features/catalog/rated-product-list";
import { getHomeContent } from "../../../../../features/home-cms/api";
import { collectionPath, isCollectionId, pick } from "../../../../../features/home-cms/parse";
import { JsonLd } from "../../../../../lib/json-ld";
import { breadcrumbJsonLd, pageAlternates, socialMeta } from "../../../../../lib/seo";

type Params = Promise<{ locale: string; id: string }>;

/** One active collection from the home page content (the same cached read as the home rails), or null. */
async function findCollection(id: string) {
  if (!isCollectionId(id)) return null;
  const home = await getHomeContent();
  return home.collections.find((c) => c.id === id) ?? null;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale, id } = await params;
  if (!isLocale(locale)) return {};
  const collection = await findCollection(id);
  // The page itself answers notFound() inside <Suspense>, after the response status is sent (200). Keep such a page out
  // of search results.
  if (!collection) return { robots: { index: false, follow: false } };
  const t = catalogT(locale);
  const title = pick(locale, collection.titleEn, collection.titleHi);
  const description = t("collection.description", { title });
  const path = `/collections/${id}`;
  return {
    title,
    description,
    alternates: pageAlternates(locale, path),
    ...socialMeta(locale, { title, description, path }),
  };
}

async function CollectionBody({ params }: { params: Params }) {
  const { locale: rawLocale, id } = await params;
  if (!isLocale(rawLocale)) notFound();
  const locale: Locale = rawLocale;
  const collection = await findCollection(id);
  // An unknown, ended or emptied collection is a real 404, like an unknown category.
  if (!collection) notFound();
  const t = catalogT(locale);
  const title = pick(locale, collection.titleEn, collection.titleHi);
  const crumbs = [{ label: t("breadcrumb.home"), href: localePath(locale, "/") }, { label: title }];
  return (
    <>
      <JsonLd
        json={breadcrumbJsonLd(
          crumbs.map((c) => ({ name: c.label, path: c.href ?? collectionPath(locale, id) })),
        )}
      />
      <Breadcrumb label={t("breadcrumb.label")} items={crumbs} />
      <header className="flex flex-col gap-1">
        <SectionHeader
          as="h1"
          title={<span className="text-2xl sm:text-3xl [overflow-wrap:anywhere]">{title}</span>}
          {...(collection.kind === "deals" ? { badge: t("home.dealsBadge") } : {})}
        />
        <p className="text-sm text-muted-foreground sm:text-base">
          {t("category.resultCount", { total: collection.items.length })}
        </p>
      </header>
      <RatedProductList
        items={collection.items}
        locale={locale}
        t={t}
        priorityCount={2}
        liveDelivery
      />
    </>
  );
}

// "See all" from a home rail (MISSING A4). Static shell; the id is runtime data, read inside <Suspense>. The content is
// the cached home read (tags cms:home and collection:{id}), so a collection page changes when the home rail does.
export default function CollectionPage({ params }: { params: Params }) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 pt-5 pb-8 sm:gap-6 sm:pt-8">
      <Suspense
        fallback={
          <div aria-busy="true" className="flex flex-col gap-5">
            <Skeleton className="h-11 w-1/2 max-w-xs" />
            <Skeleton className="h-9 w-2/3 max-w-md" />
            <ProductGridSkeleton />
          </div>
        }
      >
        <CollectionBody params={params} />
      </Suspense>
    </div>
  );
}
