import type { Locale } from "@korza/i18n";
import {
  buttonVariants,
  cn,
  EmptyState,
  PaginationNav,
  Search,
  SlidersHorizontal,
} from "@korza/ui";
import Link from "next/link";
import { catalogT } from "../catalog/catalog-t";
import { localePath } from "../catalog/paths";
import { RatedProductList } from "../catalog/rated-product-list";
import { searchHelp, searchProducts } from "./api";
import { getCardDelivery } from "./card-delivery";
import { deliveryFor, type CardDelivery } from "./delivery-state";
import { BrowseCategories } from "../home/browse-categories";
import { AppliedFilters } from "./applied-filters";
import { FilterPanel } from "./filter-panel";
import {
  activeFilterCount,
  clearedFilters,
  isQueryTooShort,
  nextPageState,
  pageNumber,
  previousPageState,
  searchHref,
  type SearchState,
} from "./params";
import { PincodeBox } from "./pincode-box";
import { readPincode } from "./pincode-server";
import { SearchHelpBlock } from "./search-help";
import { searchT } from "./search-t";

/**
 * The results page body. It checks the outcome of the RPC FIRST: an error or an invalid query is
 * shown as such and can never fall through to the "no results" state (docs/DESIGN.md 3.3).
 */
export async function ResultsView({
  state,
  locale,
  pincodeInvalid = false,
}: {
  state: SearchState;
  locale: Locale;
  pincodeInvalid?: boolean;
}) {
  const t = searchT(locale);
  const ct = catalogT(locale);

  if (!state.q) {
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

  // One letter: answer at once with a hint, never reaching the database.
  if (isQueryTooShort(state.q)) {
    return (
      <>
        <h1 className="text-2xl font-bold [overflow-wrap:anywhere] sm:text-3xl">
          {t("page.headingWithQuery", { query: state.q })}
        </h1>
        <EmptyState
          icon={<Search />}
          title={t("page.tooShortTitle")}
          hint={t("page.tooShortHint")}
        />
        <BrowseCategories
          locale={locale}
          heading={t("page.browseHeading")}
          headingId="search-browse"
        />
      </>
    );
  }

  const known = await readPincode();
  const pin = known?.pincode ?? null;
  const outcome = await searchProducts(state, pin);
  const heading = (
    <h1 className="text-2xl font-bold [overflow-wrap:anywhere] sm:text-3xl">
      {t("page.headingWithQuery", { query: state.q })}
    </h1>
  );

  if (outcome.status === "error") {
    return (
      <>
        {heading}
        <EmptyState
          role="alert"
          title={t("page.errorTitle")}
          hint={t("page.errorHint")}
          action={
            <a href={searchHref(locale, state)} className={buttonVariants()}>
              {t("page.errorRetry")}
            </a>
          }
        />
      </>
    );
  }

  if (outcome.status === "invalid") {
    return (
      <>
        {heading}
        <EmptyState
          title={t("page.invalidTitle")}
          hint={t("page.invalidHint")}
          action={
            <Link href={localePath(locale, "/")} className={buttonVariants()}>
              {t("page.emptyAction")}
            </Link>
          }
        />
      </>
    );
  }

  const { result } = outcome;
  const filtered = activeFilterCount(state) > 0;
  const prevState = previousPageState(state);
  const nextState =
    result.hasMore && result.nextCursor ? nextPageState(state, result.nextCursor) : null;
  const page = pageNumber(state);
  // Delivery words on the cards: ONE read for the whole page, only when the visitor has a pincode.
  const delivery = new Map<string, CardDelivery>();
  if (pin && result.items.length > 0) {
    const states = await getCardDelivery(
      pin,
      result.items.map((p) => p.seller.id),
    );
    for (const [sellerId, st] of states) {
      const d = deliveryFor(t, st, pin);
      if (d) delivery.set(sellerId, d);
    }
  }
  // Only a first page with no items: spelling, "without your filters" and categories (an extra; null when it fails).
  const help = result.items.length === 0 && !state.after ? await searchHelp(state, pin) : null;

  const activeCount = activeFilterCount(state);
  const empty = result.items.length === 0;
  // Category tiles under an unfiltered empty result when the search help had none to offer.
  const browseInstead = empty && !filtered && !state.after && !(help && help.categories.length > 0);

  return (
    <>
      <header className="flex flex-col gap-1">
        {heading}
        {/* Announced politely when results change; no total counts, only this page and has_more. With no results the
            empty state below says it in words, so the count is only read out, not shown a second time. */}
        <p
          role="status"
          aria-live="polite"
          className={cn(
            "text-sm text-muted-foreground sm:text-base [overflow-wrap:anywhere]",
            result.items.length === 0 && "sr-only",
          )}
        >
          {t("page.status", {
            count: result.items.length,
            hasMore: String(result.hasMore),
          })}
        </p>
      </header>
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        {/* Desktop: the filters in a sidebar that stays in view (and scrolls on its own when taller than the screen). */}
        {/* The frame is on the scroll container, so its edges are always drawn; Apply stays pinned at its bottom. */}
        <aside className="hidden lg:sticky lg:top-20 lg:block lg:max-h-[calc(100dvh-6rem)] lg:w-72 lg:shrink-0 lg:overflow-y-auto lg:rounded-xl lg:border lg:border-border">
          <FilterPanel
            state={state}
            facets={result.facets}
            locale={locale}
            t={t}
            pincode={pin}
            sticky
          />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col gap-5">
          {/* Phone and tablet: results come first; the same GET form sits in a native disclosure (no script needed). */}
          <details className="group rounded-xl border border-border lg:hidden">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 py-2 font-semibold [&::-webkit-details-marker]:hidden">
              <SlidersHorizontal aria-hidden="true" className="size-5 text-primary" />
              {t("filters.toggle")}
              {activeCount > 0 ? (
                <span className="rounded-full bg-primary px-2 text-sm text-primary-foreground tabular-nums">
                  {activeCount}
                </span>
              ) : null}
            </summary>
            <div className="border-t border-border p-4">
              <FilterPanel
                state={state}
                facets={result.facets}
                locale={locale}
                t={t}
                pincode={pin}
                idPrefix="m"
                bare
              />
            </div>
          </details>
          <AppliedFilters
            state={state}
            facets={result.facets}
            locale={locale}
            t={t}
            pincode={pin}
          />
          {/* Delivery words matter only next to products; an invalid pincode is still answered where it was typed. */}
          {!empty || pincodeInvalid ? (
            <PincodeBox
              returnTo={searchHref(locale, state)}
              pincode={known}
              invalid={pincodeInvalid}
              t={t}
            />
          ) : null}
          {empty ? (
            <>
              <EmptyState
                icon={<Search />}
                title={t("page.emptyTitle", { query: state.q })}
                hint={filtered ? t("page.emptyFilteredHint") : t("page.emptyHint")}
                className="[overflow-wrap:anywhere]"
                action={
                  // The help line below repeats this action with a count, so the button is only shown without it.
                  filtered && !help?.withoutFilters ? (
                    <a
                      href={searchHref(locale, clearedFilters(state))}
                      className={buttonVariants()}
                    >
                      {t("page.clearFiltersAction")}
                    </a>
                  ) : null
                }
              />
              {help ? <SearchHelpBlock help={help} state={state} locale={locale} t={t} /> : null}
              {browseInstead ? (
                <BrowseCategories
                  locale={locale}
                  heading={t("page.browseHeading")}
                  headingId="search-browse"
                />
              ) : null}
            </>
          ) : (
            <RatedProductList
              items={result.items}
              locale={locale}
              t={ct}
              priorityCount={2}
              delivery={delivery}
              // Beside the filter sidebar: 3 columns from 1024 px and 4 from 1280 px, not 4 and 5 (cards were 147 px wide).
              gridClassName="lg:grid-cols-3 xl:grid-cols-4"
            />
          )}
          <PaginationNav
            label={t("pagination.label")}
            status={t("pagination.status", { page })}
            {...(prevState
              ? { prev: { href: searchHref(locale, prevState), label: t("pagination.previous") } }
              : {})}
            {...(nextState
              ? { next: { href: searchHref(locale, nextState), label: t("pagination.next") } }
              : {})}
          />
          <p className="text-sm">
            <Link
              href={localePath(locale, "/how-we-rank")}
              className="inline-flex min-h-11 items-center text-muted-foreground underline underline-offset-4 hover:text-foreground"
            >
              {t("page.howWeRank")}
            </Link>
          </p>
        </div>
      </div>
    </>
  );
}
