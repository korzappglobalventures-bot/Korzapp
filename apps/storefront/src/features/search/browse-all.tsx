import type { Locale } from "@korza/i18n";
import { EmptyState, PaginationNav, Search } from "@korza/ui";
import { getProducts } from "../catalog/api";
import { catalogT } from "../catalog/catalog-t";
import { localePath } from "../catalog/paths";
import { RatedProductList } from "../catalog/rated-product-list";
import { BrowseCategories } from "../home/browse-categories";
import { getListDelivery, ListPincode } from "./list-delivery";
import { searchT } from "./search-t";

/** /search with no words: the same paged list the home page uses (every live product, newest first), not a dead end. */
export function browseAllHref(locale: Locale, page: number, category: string | null): string {
  const p = new URLSearchParams();
  if (category) p.set("category", category);
  if (page > 1) p.set("page", String(page));
  const qs = p.toString();
  return localePath(locale, `/search${qs ? `?${qs}` : ""}`);
}

/**
 * Shown when the search box is empty (nothing typed yet, or the text was cleared). Reads api.list_products, which includes a
 * category's sub-categories. Words-only filters (price, origin, rating ...) need a query, so they are not applied here.
 * Any failure or an empty catalogue falls back to the old "what are you looking for?" prompt: this list is an extra.
 */
export async function BrowseAll({
  locale,
  page,
  category,
  pincodeInvalid,
}: {
  locale: Locale;
  page: number;
  category: string | null;
  pincodeInvalid: boolean;
}) {
  const t = searchT(locale);
  const ct = catalogT(locale);

  let list: Awaited<ReturnType<typeof getProducts>> = null;
  try {
    list = await getProducts({ page, ...(category ? { categorySlug: category } : {}) });
    // An unknown category in the URL: show everything instead of an error.
    if (!list && category) list = await getProducts({ page });
  } catch {
    list = null;
  }

  if (!list || (list.items.length === 0 && page > 1)) {
    return (
      <>
        <h1 className="text-2xl font-bold sm:text-3xl">{t("page.heading")}</h1>
        <EmptyState icon={<Search />} title={t("page.promptTitle")} hint={t("page.promptHint")} />
        <BrowseCategories
          locale={locale}
          heading={t("page.browseHeading")}
          headingId="search-browse"
        />
      </>
    );
  }

  if (list.items.length === 0) {
    return (
      <>
        <h1 className="text-2xl font-bold sm:text-3xl">{t("page.allHeading")}</h1>
        <EmptyState icon={<Search />} title={t("page.promptTitle")} hint={t("page.promptHint")} />
        <BrowseCategories
          locale={locale}
          heading={t("page.browseHeading")}
          headingId="search-browse"
        />
      </>
    );
  }

  const { known, delivery } = await getListDelivery(locale, list.items);
  const hasPrev = page > 1;
  const hasNext = list.offset + list.items.length < list.total;

  return (
    <>
      <h1 className="text-2xl font-bold sm:text-3xl">{t("page.allHeading")}</h1>
      <ListPincode
        locale={locale}
        known={known}
        returnTo={browseAllHref(locale, page, category)}
        invalid={pincodeInvalid}
      />
      <RatedProductList
        items={list.items}
        locale={locale}
        t={ct}
        priorityCount={2}
        delivery={delivery}
      />
      <PaginationNav
        label={ct("pagination.label")}
        status={ct("pagination.status", { page })}
        {...(hasPrev
          ? {
              prev: {
                href: browseAllHref(locale, page - 1, category),
                label: ct("pagination.previous"),
              },
            }
          : {})}
        {...(hasNext
          ? {
              next: {
                href: browseAllHref(locale, page + 1, category),
                label: ct("pagination.next"),
              },
            }
          : {})}
      />
    </>
  );
}
