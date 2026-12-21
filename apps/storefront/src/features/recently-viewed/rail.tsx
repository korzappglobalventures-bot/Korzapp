import type { Locale } from "@korza/i18n";
import { SectionHeader } from "@korza/ui";
import { catalogT } from "../catalog/catalog-t";
import { RatedProductList } from "../catalog/rated-product-list";
import { clearRecentlyViewed } from "./actions";
import { getRecentlyViewed } from "./api";

/**
 * "Recently viewed" (home) / "You also looked at" (product page, the product being viewed is left out). Server component:
 * reads the customer's own history, so it must sit inside a <Suspense fallback={null}> and the page around it stays static.
 * Renders nothing when the visitor is signed out, has no history, or the read fails.
 */
export async function RecentlyViewedRail({
  locale,
  excludeProductId,
}: {
  locale: Locale;
  excludeProductId?: string;
}) {
  const items = await getRecentlyViewed(excludeProductId);
  if (items.length === 0) return null;
  const t = catalogT(locale);
  const onProduct = excludeProductId !== undefined;
  return (
    <section aria-labelledby="recently-viewed" className="flex flex-col gap-4">
      <SectionHeader
        id="recently-viewed"
        title={onProduct ? t("recentlyViewed.headingProduct") : t("recentlyViewed.heading")}
        action={
          <form action={clearRecentlyViewed}>
            <button
              type="submit"
              aria-label={t("recentlyViewed.clearLabel")}
              title={t("recentlyViewed.note")}
              className="inline-flex min-h-11 items-center px-2 text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
            >
              {t("recentlyViewed.clear")}
            </button>
          </form>
        }
      />
      <RatedProductList items={items} locale={locale} t={t} />
    </section>
  );
}
