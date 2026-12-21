import type { Locale } from "@korza/i18n";
import { ChipLink } from "@korza/ui";
import { categoryPath } from "../catalog/paths";
import { clearedFilters, searchHref, suggestionState, type SearchState } from "./params";
import type { SearchT } from "./search-t";
import type { SearchHelp } from "./types";

/**
 * What to offer under the "no products found" state (api.search_help). Either the filters are the problem
 * (the query finds products without them) or the spelling may be, in which case only suggestions that
 * find a live product are shown. Plain links (chips), no script.
 */
export function SearchHelpBlock({
  help,
  state,
  locale,
  t,
}: {
  help: SearchHelp;
  state: SearchState;
  locale: Locale;
  t: SearchT;
}) {
  const { withoutFilters, suggestions, categories } = help;
  if (!withoutFilters && suggestions.length === 0 && categories.length === 0) return null;
  return (
    <section
      aria-label={t("help.label")}
      className="flex flex-col items-center gap-4 text-center [overflow-wrap:anywhere]"
    >
      {withoutFilters ? (
        <p>
          {t("help.withoutFilters", {
            count: withoutFilters.count,
            atLeast: String(withoutFilters.atLeast),
            query: state.q,
          })}{" "}
          <a
            href={searchHref(locale, clearedFilters(state))}
            className="font-semibold text-primary underline underline-offset-4"
          >
            {t("page.clearFiltersAction")}
          </a>
        </p>
      ) : null}
      {suggestions.length > 0 ? (
        <div className="flex flex-col items-center gap-2">
          <p className="font-medium">{t("help.didYouMean")}</p>
          <ul className="flex flex-wrap justify-center gap-2">
            {suggestions.map((s) => (
              <li key={s}>
                <ChipLink href={searchHref(locale, suggestionState(state, s))}>{s}</ChipLink>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {categories.length > 0 ? (
        <div className="flex flex-col items-center gap-2">
          <p className="font-medium">{t("help.browse")}</p>
          <ul className="flex flex-wrap justify-center gap-2">
            {categories.map((c) => (
              <li key={c.slug}>
                <ChipLink href={categoryPath(locale, c.slug)}>{c.name}</ChipLink>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
