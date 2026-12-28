import type { Locale } from "@korza/i18n";
import { Button, buttonVariants, cn, inputClassName, Label } from "@korza/ui";
import { choiceName } from "../search/filter-panel";
import type { SearchT } from "../search/search-t";
import type { AttributeFacets } from "../search/types";
import { ATTRIBUTE_KEYS, hasAttributeFilters, type AttributeFilters } from "./attribute-filter";

/**
 * Diet, gender and material as a plain GET form on a category or shop page (migration 0285): every choice becomes a URL param, so it works
 * without JavaScript and a filtered page can be shared. Submitting drops `page`, so the list restarts on page 1. A chosen value that is no longer
 * among the choices stays as an option so the visitor can see and change it. Shows nothing when there is nothing to choose.
 */
export function AttributeFilterBar({
  locale,
  t,
  action,
  facets,
  filters,
  hidden = {},
  idPrefix = "af",
}: {
  locale: Locale;
  t: SearchT;
  /** The page's own path, without a query string. */
  action: string;
  facets: AttributeFacets | null;
  filters: AttributeFilters;
  /** Params to keep when the form is sent (the shop's sort). */
  hidden?: Record<string, string>;
  idPrefix?: string;
}) {
  const selects = ATTRIBUTE_KEYS.map((key) => {
    const choices = facets?.[key] ?? [];
    const selected = filters[key];
    return {
      key,
      choices,
      selected,
      known: !selected || choices.some((c) => c.value.toLowerCase() === selected.toLowerCase()),
    };
  }).filter((s) => s.choices.length > 0 || s.selected);
  if (selects.length === 0) return null;

  const clearQuery = new URLSearchParams(hidden).toString();
  return (
    <form
      method="get"
      action={action}
      className="flex flex-wrap items-end gap-3"
      data-testid="attribute-filter-bar"
    >
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {selects.map(({ key, choices, selected, known }) => (
        <div key={key} className="min-w-40 flex-1 sm:flex-none">
          <Label htmlFor={`${idPrefix}-${key}`}>{t(`filters.${key}` as never)}</Label>
          <select
            id={`${idPrefix}-${key}`}
            name={key}
            defaultValue={selected ?? ""}
            className={cn(inputClassName, "mt-1")}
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
      ))}
      <Button type="submit">{t("filters.apply")}</Button>
      {hasAttributeFilters(filters) ? (
        <a
          href={`${action}${clearQuery ? `?${clearQuery}` : ""}`}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("filters.clear")}
        </a>
      ) : null}
    </form>
  );
}
