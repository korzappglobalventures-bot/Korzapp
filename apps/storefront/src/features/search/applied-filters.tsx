import type { Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import { RemovableChip } from "@korza/ui";
import { ATTRIBUTE_FILTERS, choiceName, regionName } from "./filter-panel";
import { clearedFilters, searchHref, type SearchState } from "./params";
import type { SearchT } from "./search-t";
import type { SearchFacets } from "./types";

type Chip = { key: string; label: string; without: Partial<SearchState> };

/**
 * The applied filters as chips. Each chip links to the same search WITHOUT that one filter, back on the first page (a cursor
 * belongs to one filter set). Plain links: no script, shareable URLs. Renders nothing when no filter is applied; sort is not
 * a filter and has no chip.
 */
export function AppliedFilters({
  state,
  facets,
  locale,
  t,
  pincode,
}: {
  state: SearchState;
  facets: SearchFacets | null;
  locale: Locale;
  t: SearchT;
  pincode: string | null;
}) {
  const chips: Chip[] = [];
  if (state.category) {
    // The facet carries the readable name; a category no longer in the facets falls back to its slug.
    const name = facets?.categories.find((c) => c.slug === state.category)?.name ?? state.category;
    chips.push({ key: "category", label: name, without: { category: null } });
  }
  if (state.minPaise !== null || state.maxPaise !== null) {
    const min = state.minPaise !== null ? formatPaise(state.minPaise, locale) : null;
    const max = state.maxPaise !== null ? formatPaise(state.maxPaise, locale) : null;
    const label =
      min && max
        ? t("filters.chipPrice", { min, max })
        : min
          ? t("filters.chipPriceFrom", { min })
          : t("filters.chipPriceTo", { max: max ?? "" });
    chips.push({ key: "price", label, without: { minPaise: null, maxPaise: null } });
  }
  if (state.origin) {
    chips.push({
      key: "origin",
      label: regionName(state.origin, locale),
      without: { origin: null },
    });
  }
  if (state.brand) chips.push({ key: "brand", label: state.brand, without: { brand: null } });
  for (const key of ATTRIBUTE_FILTERS) {
    const value = state[key];
    if (!value) continue;
    // the facet carries the Hindi word; a choice no longer in the facets is shown as it is in the URL
    const known = facets?.attributes[key].find(
      (c) => c.value.toLowerCase() === value.toLowerCase(),
    );
    chips.push({
      key,
      label: known ? choiceName(known, locale) : value,
      without: { [key]: null },
    });
  }
  if (state.minRating !== null) {
    chips.push({
      key: "rating",
      label: t("filters.ratingOption", { n: state.minRating }),
      without: { minRating: null },
    });
  }
  if (state.inStockOnly) {
    chips.push({ key: "stock", label: t("filters.chipInStock"), without: { inStockOnly: false } });
  }
  if (state.deliverable) {
    chips.push({
      key: "deliver",
      label: pincode ? t("filters.chipDeliverable", { pincode }) : t("filters.chipDeliverableAny"),
      without: { deliverable: false },
    });
  }
  if (chips.length === 0) return null;

  return (
    <section aria-label={t("filters.appliedLabel")} className="flex flex-wrap items-center gap-2">
      {chips.map((c) => (
        <RemovableChip
          key={c.key}
          href={searchHref(locale, { ...state, ...c.without, after: null, trail: [] })}
          label={c.label}
          removeLabel={t("filters.removeChip", { label: c.label })}
        />
      ))}
      {chips.length > 1 ? (
        <a
          href={searchHref(locale, clearedFilters(state))}
          className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-primary hover:underline"
        >
          {t("filters.clearAll")}
        </a>
      ) : null}
    </section>
  );
}
