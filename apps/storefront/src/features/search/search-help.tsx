import type { Locale } from "@korza/i18n";
import Link from "next/link";
import { categoryPath } from "../catalog/paths";
import { clearedFilters, searchHref, suggestionState, type SearchState } from "./params";
import type { SearchT } from "./search-t";
import type { SearchHelp } from "./types";

/**
 * What to offer under the "no products found" state (api.search_help). Either the filters are the problem
 * (the query finds products without them) or the spelling may be, in which case only suggestions that
 * find a live product are shown. Plain links, no script.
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
  const linkClass = "underline underline-offset-4";
  return (
    <section aria-label={t("help.label")} className="flex flex-col items-center gap-3 text-center">
      {withoutFilters ? (
        <p>
          {t("help.withoutFilters", {
            count: withoutFilters.count,
            atLeast: String(withoutFilters.atLeast),
            query: state.q,
          })}{" "}
          <a href={searchHref(locale, clearedFilters(state))} className={linkClass}>
            {t("page.clearFiltersAction")}
          </a>
        </p>
      ) : null}
      {suggestions.length > 0 ? (
        <div>
          <p>{t("help.didYouMean")}</p>
          <ul className="mt-1 flex flex-wrap justify-center gap-x-4 gap-y-1">
            {suggestions.map((s) => (
              <li key={s}>
                <a href={searchHref(locale, suggestionState(state, s))} className={linkClass}>
                  {s}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {categories.length > 0 ? (
        <div>
          <p>{t("help.browse")}</p>
          <ul className="mt-1 flex flex-wrap justify-center gap-x-4 gap-y-1">
            {categories.map((c) => (
              <li key={c.slug}>
                <Link href={categoryPath(locale, c.slug)} className={linkClass}>
                  {c.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
