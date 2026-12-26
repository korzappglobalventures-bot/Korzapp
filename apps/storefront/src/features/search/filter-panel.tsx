import type { Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import { buttonVariants, cn, inputClassName, Label } from "@korza/ui";
import { localePath } from "../catalog/paths";
import {
  activeFilterCount,
  clearedFilters,
  paiseToRupees,
  RATING_STEPS,
  searchHref,
  SORTS,
} from "./params";
import type { SearchState } from "./params";
import type { SearchT } from "./search-t";
import type { SearchFacets } from "./types";

export function regionName(code: string, locale: Locale): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * Filters and sort as a plain GET form: every choice becomes a URL param, so a filtered search is
 * shareable and works without JavaScript. Submitting drops `after` and `trail` (paging restarts).
 * Options come from the facets of the CURRENT result; a filter that is already applied but no
 * longer in the facets is kept as an option so the shopper can see and change it.
 */
export function FilterPanel({
  state,
  facets,
  locale,
  t,
  pincode = null,
  idPrefix = "f",
  bare = false,
  sticky = false,
}: {
  state: SearchState;
  facets: SearchFacets | null;
  locale: Locale;
  t: SearchT;
  /** The visitor's pincode; the "deliverable" choice is offered only with one. */
  pincode?: string | null;
  /** Prefix for every id in the form, so two copies (phone disclosure and desktop sidebar) can be on one page. */
  idPrefix?: string;
  /** No frame and a visually hidden heading: used inside the phone disclosure, whose summary already names it. */
  bare?: boolean;
  /**
   * Desktop sidebar: the scroll container around the form draws the frame, and Apply / Clear stay pinned at its bottom
   * edge, so they are in view even when the filters are taller than the screen.
   */
  sticky?: boolean;
}) {
  const categories = facets?.categories ?? [];
  const origins = facets?.origin ?? [];
  const brands = facets?.brands ?? [];
  const attributeSelects = ATTRIBUTE_FILTERS.map((key) => {
    const choices = facets?.attributes[key] ?? [];
    const selected = state[key];
    return {
      key,
      choices,
      selected,
      known: !selected || choices.some((c) => c.value.toLowerCase() === selected.toLowerCase()),
    };
  });
  const activeCount = activeFilterCount(state);
  const selectedCategoryKnown =
    !state.category || categories.some((c) => c.slug === state.category);
  const selectedOriginKnown = !state.origin || origins.some((o) => o.code === state.origin);
  const selectedBrandKnown =
    !state.brand || brands.some((b) => b.name.toLowerCase() === state.brand?.toLowerCase());
  const fieldClass = cn(inputClassName, "mt-1");

  return (
    <form
      method="get"
      action={localePath(locale, "/search")}
      aria-labelledby={`${idPrefix}-filters-heading`}
      className={cn(
        "flex flex-col gap-4",
        sticky ? "px-4 pt-4" : bare ? "" : "rounded-xl border border-border p-4",
      )}
    >
      <div className={cn("flex items-baseline justify-between gap-2", bare && "sr-only")}>
        <h2 id={`${idPrefix}-filters-heading`} className="text-lg font-semibold">
          {t("filters.heading")}
        </h2>
        {activeCount > 0 ? (
          <span className="text-sm text-muted-foreground">
            {t("filters.active", { count: activeCount })}
          </span>
        ) : null}
      </div>
      <input type="hidden" name="q" value={state.q} />

      <div>
        <Label htmlFor={`${idPrefix}-sort`}>{t("filters.sort")}</Label>
        <select
          id={`${idPrefix}-sort`}
          name="sort"
          defaultValue={state.sort}
          className={fieldClass}
        >
          {SORTS.map((s) => (
            <option key={s} value={s}>
              {t(`filters.sortOptions.${s}`)}
            </option>
          ))}
        </select>
      </div>

      <div>
        <Label htmlFor={`${idPrefix}-category`}>{t("filters.category")}</Label>
        <select
          id={`${idPrefix}-category`}
          name="category"
          defaultValue={state.category ?? ""}
          className={fieldClass}
        >
          <option value="">{t("filters.categoryAny")}</option>
          {!selectedCategoryKnown && state.category ? (
            <option value={state.category}>{state.category}</option>
          ) : null}
          {categories.map((c) => (
            <option key={c.id} value={c.slug}>
              {t("filters.categoryOption", { name: c.name, count: c.count })}
            </option>
          ))}
        </select>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("filters.priceHeading")}</legend>
        {/* Short visible labels under the "Price (₹)" legend; the spoken name stays the full one and starts with them. */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor={`${idPrefix}-min`}>{t("filters.priceMinShort")}</Label>
            <input
              id={`${idPrefix}-min`}
              aria-label={t("filters.priceMin")}
              name="min"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              maxLength={12}
              defaultValue={state.minPaise !== null ? paiseToRupees(state.minPaise) : ""}
              className={fieldClass}
            />
          </div>
          <div>
            <Label htmlFor={`${idPrefix}-max`}>{t("filters.priceMaxShort")}</Label>
            <input
              id={`${idPrefix}-max`}
              aria-label={t("filters.priceMax")}
              name="max"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              maxLength={12}
              defaultValue={state.maxPaise !== null ? paiseToRupees(state.maxPaise) : ""}
              className={fieldClass}
            />
          </div>
        </div>
        {facets?.price ? (
          <p className="text-sm text-muted-foreground">
            {t("filters.priceRange", {
              min: formatPaise(facets.price.min, locale),
              max: formatPaise(facets.price.max, locale),
            })}
          </p>
        ) : null}
      </fieldset>

      <div>
        <Label htmlFor={`${idPrefix}-origin`}>{t("filters.origin")}</Label>
        <select
          id={`${idPrefix}-origin`}
          name="origin"
          defaultValue={state.origin ?? ""}
          className={fieldClass}
        >
          <option value="">{t("filters.originAny")}</option>
          {!selectedOriginKnown && state.origin ? (
            <option value={state.origin}>{regionName(state.origin, locale)}</option>
          ) : null}
          {origins.map((o) => (
            <option key={o.code} value={o.code}>
              {t("filters.originOption", { name: regionName(o.code, locale), count: o.count })}
            </option>
          ))}
        </select>
      </div>

      {brands.length > 0 || state.brand ? (
        <div>
          <Label htmlFor={`${idPrefix}-brand`}>{t("filters.brand")}</Label>
          <select
            id={`${idPrefix}-brand`}
            name="brand"
            defaultValue={state.brand ?? ""}
            className={fieldClass}
          >
            <option value="">{t("filters.brandAny")}</option>
            {!selectedBrandKnown && state.brand ? (
              <option value={state.brand}>{state.brand}</option>
            ) : null}
            {brands.map((b) => (
              <option key={b.name} value={b.name}>
                {t("filters.brandOption", { name: b.name, count: b.count })}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {attributeSelects.map(({ key, choices, selected, known }) =>
        choices.length > 0 || selected ? (
          <div key={key}>
            <Label htmlFor={`${idPrefix}-${key}`}>{t(`filters.${key}` as never)}</Label>
            <select
              id={`${idPrefix}-${key}`}
              name={key}
              defaultValue={selected ?? ""}
              className={fieldClass}
            >
              <option value="">{t(`filters.${key}Any` as never)}</option>
              {!known && selected ? <option value={selected}>{selected}</option> : null}
              {choices.map((c) => (
                <option key={c.value} value={c.value}>
                  {t("filters.attributeOption", { name: choiceName(c, locale), count: c.count })}
                </option>
              ))}
            </select>
          </div>
        ) : null,
      )}

      <div>
        <Label htmlFor={`${idPrefix}-rating`}>{t("filters.rating")}</Label>
        <select
          id={`${idPrefix}-rating`}
          name="rating"
          defaultValue={state.minRating !== null ? String(state.minRating) : ""}
          className={fieldClass}
        >
          <option value="">{t("filters.ratingAny")}</option>
          {RATING_STEPS.map((n) => (
            <option key={n} value={String(n)}>
              {t("filters.ratingOption", { n })}
            </option>
          ))}
        </select>
        <p className="mt-1 text-sm text-muted-foreground">{t("filters.ratingHint")}</p>
      </div>

      <div className="flex min-h-11 items-center gap-3">
        <input
          id={`${idPrefix}-stock`}
          name="stock"
          type="checkbox"
          value="1"
          defaultChecked={state.inStockOnly}
          className="size-5 accent-primary"
        />
        <Label htmlFor={`${idPrefix}-stock`} className="text-base font-normal leading-normal">
          {t("filters.inStockOnly")}
        </Label>
      </div>

      {pincode ? (
        <div className="flex min-h-11 items-center gap-3">
          <input
            id={`${idPrefix}-deliver`}
            name="deliver"
            type="checkbox"
            value="1"
            defaultChecked={state.deliverable}
            className="size-5 accent-primary"
          />
          <Label htmlFor={`${idPrefix}-deliver`} className="text-base font-normal leading-normal">
            {t("filters.deliverable", { pincode })}
          </Label>
        </div>
      ) : null}

      <div
        className={cn(
          "flex flex-wrap items-center gap-3",
          sticky && "sticky bottom-0 -mx-4 border-t border-border bg-background px-4 py-3",
        )}
      >
        <button type="submit" className={buttonVariants()}>
          {t("filters.apply")}
        </button>
        {activeCount > 0 ? (
          <a
            href={searchHref(locale, clearedFilters(state))}
            className={buttonVariants({ variant: "outline" })}
          >
            {t("filters.clear")}
          </a>
        ) : null}
      </div>
    </form>
  );
}

/** The attribute filters search offers, in the order the panel shows them (migration 0283). */
export const ATTRIBUTE_FILTERS = ["diet", "gender", "material"] as const;

/** The word a visitor reads for a choice: the Hindi word on the Hindi page when there is one, else the stored English value. */
export function choiceName(c: { value: string; valueHi: string | null }, locale: string): string {
  return locale === "hi" && c.valueHi ? c.valueHi : c.value;
}
