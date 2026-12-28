import { isLocale, type Locale } from "@korza/i18n";
import {
  Breadcrumb,
  ChipLink,
  EmptyState,
  ShoppingBag,
  PaginationNav,
  ProductGridSkeleton,
  Skeleton,
  buttonVariants,
} from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getCategories, getProducts } from "../../../../../features/catalog/api";
import {
  hasAttributeFilters,
  parseAttributeFilters,
  withAttributeParams,
} from "../../../../../features/catalog/attribute-filter";
import { AttributeFilterBar } from "../../../../../features/catalog/attribute-filter-bar";
import {
  browseChoices,
  browseFiltered,
} from "../../../../../features/catalog/browse-attribute-api";
import { localiseCategories } from "../../../../../features/catalog/category-name";
import { catalogT } from "../../../../../features/catalog/catalog-t";
import {
  categoryPath,
  localePath,
  PAGE_SIZE,
  parsePage,
} from "../../../../../features/catalog/paths";
import { RatedProductList } from "../../../../../features/catalog/rated-product-list";
import { getListDelivery, ListPincode } from "../../../../../features/search/list-delivery";
import { searchT } from "../../../../../features/search/search-t";
import { BrowseCategories } from "../../../../../features/home/browse-categories";
import { JsonLd } from "../../../../../lib/json-ld";
import { breadcrumbJsonLd, pageAlternates, socialMeta } from "../../../../../lib/seo";

type Params = Promise<{ locale: string; slug: string }>;
type SearchParams = Promise<{
  page?: string | string[];
  pinerr?: string | string[];
  diet?: string | string[];
  gender?: string | string[];
  material?: string | string[];
}>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isLocale(locale)) return {};
  const t = catalogT(locale);
  const category = localiseCategories(await getCategories(), locale).find((c) => c.slug === slug);
  if (!category) return {};
  const title = t("seo.categoryTitle", { name: category.name });
  const description = t("seo.categoryDescription", { name: category.name });
  const path = `/c/${encodeURIComponent(slug)}`;
  // Canonical is page 1: generateMetadata cannot read ?page= without making the route dynamic.
  return {
    title,
    description,
    alternates: pageAlternates(locale, path),
    ...socialMeta(locale, { title, description, path }),
  };
}

async function CategoryBody({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const [{ locale: rawLocale, slug }, sp] = await Promise.all([params, searchParams]);
  if (!isLocale(rawLocale)) notFound();
  const locale: Locale = rawLocale;
  const t = catalogT(locale);
  const page = parsePage(sp.page);
  // Diet, gender and material (migration 0285): with a choice picked the list comes from the filtering read, which also returns the choices;
  // without one the page reads exactly what it always did, and the choices are an optional extra (no bar when that read fails).
  const filters = parseAttributeFilters(sp);
  const filtered = hasAttributeFilters(filters);

  // Errors from either read throw to error.tsx; only a successful call may show the empty state.
  const [allCategories, products, browsed, plainChoices] = await Promise.all([
    getCategories(),
    filtered ? Promise.resolve(null) : getProducts({ categorySlug: slug, page }),
    filtered
      ? browseFiltered({
          categorySlug: slug,
          filters,
          sort: "newest",
          limit: PAGE_SIZE,
          offset: (page - 1) * PAGE_SIZE,
        })
      : Promise.resolve(null),
    filtered ? Promise.resolve(null) : browseChoices({ categorySlug: slug }),
  ]);
  const list = filtered ? browsed : products;
  const choices = filtered ? (browsed?.facets ?? null) : plainChoices;
  const categories = localiseCategories(allCategories, locale);
  const category = categories.find((c) => c.slug === slug);
  if (!list || !category) notFound();
  if (page > 1 && list.items.length === 0) notFound();

  const byId = new Map(categories.map((c) => [c.id, c]));
  const trail: typeof categories = [];
  for (
    let c: (typeof categories)[number] | undefined = category;
    c;
    c = c.parentId ? byId.get(c.parentId) : undefined
  ) {
    trail.unshift(c);
    if (trail.length > 8) break;
  }
  const crumbs = [
    { label: t("breadcrumb.home"), href: localePath(locale, "/") },
    ...trail.map((c, i) =>
      i === trail.length - 1
        ? { label: c.name }
        : { label: c.name, href: categoryPath(locale, c.slug) },
    ),
  ];

  // The visitor's own pincode and one availability read for this page of cards (none without a pincode).
  const { known, delivery } = await getListDelivery(locale, list.items);

  // Direct children, in the order staff set; the visitor can narrow down without the search page.
  const children = categories
    .filter((c) => c.parentId === category.id)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  const hasPrev = page > 1;
  const hasNext = list.offset + list.items.length < list.total;
  const pageHref = (n: number) => withAttributeParams(categoryPath(locale, slug, n), filters);

  return (
    <>
      <JsonLd
        json={breadcrumbJsonLd(
          crumbs.map((c) => ({ name: c.label, path: c.href ?? categoryPath(locale, slug) })),
        )}
      />
      {filtered ? <meta name="robots" content="noindex, follow" /> : null}
      <Breadcrumb label={t("breadcrumb.label")} items={crumbs} />
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold [overflow-wrap:anywhere] sm:text-3xl">{category.name}</h1>
        {/* "0 products" above "No products here yet" says the same thing twice: the count shows only with products. */}
        {list.total > 0 ? (
          <p className="text-sm text-muted-foreground sm:text-base">
            {t("category.resultCount", { total: list.total })}
          </p>
        ) : null}
      </header>
      {children.length > 0 ? (
        <nav aria-label={t("category.subcategoriesLabel", { name: category.name })}>
          {/* One row that scrolls sideways on a phone; wraps from 768 px. */}
          <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0">
            {children.map((c) => (
              <li key={c.id}>
                <ChipLink href={categoryPath(locale, c.slug)}>{c.name}</ChipLink>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      <AttributeFilterBar
        locale={locale}
        t={searchT(locale)}
        action={categoryPath(locale, slug)}
        facets={choices}
        filters={filters}
      />
      {list.items.length === 0 && filtered ? (
        <EmptyState
          icon={<ShoppingBag />}
          title={t("category.noMatchTitle")}
          hint={t("category.noMatchHint")}
        />
      ) : list.items.length === 0 ? (
        <>
          <EmptyState
            icon={<ShoppingBag />}
            title={t("category.emptyTitle")}
            hint={t("category.emptyHint")}
            action={
              <Link href={localePath(locale, "/")} className={buttonVariants()}>
                {t("category.emptyAction")}
              </Link>
            }
          />
          <BrowseCategories
            locale={locale}
            heading={t("category.otherCategories")}
            exclude={slug}
            headingId="category-browse"
          />
        </>
      ) : (
        <>
          <ListPincode
            locale={locale}
            known={known}
            returnTo={pageHref(page)}
            invalid={sp.pinerr === "1"}
          />
          <RatedProductList
            items={list.items}
            locale={locale}
            t={t}
            priorityCount={2}
            delivery={delivery}
          />
          <PaginationNav
            label={t("pagination.label")}
            status={t("pagination.status", { page })}
            {...(hasPrev
              ? {
                  prev: {
                    href: pageHref(page - 1),
                    label: t("pagination.previous"),
                  },
                }
              : {})}
            {...(hasNext
              ? {
                  next: { href: pageHref(page + 1), label: t("pagination.next") },
                }
              : {})}
          />
        </>
      )}
    </>
  );
}

function CategorySkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-5 sm:gap-6">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-24" />
      </div>
      <ProductGridSkeleton />
    </div>
  );
}

// The page itself is a static shell. Slug and ?page= are runtime data, so they are read inside
// <Suspense>; the catalogue reads are `use cache` (tags: catalog, category:{slug}) and shared.
export default function CategoryPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-5 sm:gap-6 sm:py-8">
      <Suspense fallback={<CategorySkeleton />}>
        <CategoryBody params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
