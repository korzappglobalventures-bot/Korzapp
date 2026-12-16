import type { Locale } from "@korza/i18n";
import { buttonVariants, EmptyState, PaginationNav } from "@korza/ui";
import Link from "next/link";
import { catalogT } from "../catalog/catalog-t";
import { localePath } from "../catalog/paths";
import { RatedProductList } from "../catalog/rated-product-list";
import { searchHelp, searchProducts } from "./api";
import { getCardDelivery } from "./card-delivery";
import { deliveryFor, type CardDelivery } from "./delivery-state";
import { FilterPanel } from "./filter-panel";
import {
  activeFilterCount,
  clearedFilters,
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
        <h1 className="text-3xl font-bold">{t("page.heading")}</h1>
        <EmptyState
          title={t("page.promptTitle")}
          hint={t("page.promptHint")}
          action={
            <Link href={localePath(locale, "/")} className={buttonVariants()}>
              {t("page.promptAction")}
            </Link>
          }
        />
      </>
    );
  }

  const known = await readPincode();
  const pin = known?.pincode ?? null;
  const outcome = await searchProducts(state, pin);
  const heading = (
    <h1 className="text-3xl font-bold">{t("page.headingWithQuery", { query: state.q })}</h1>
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

  return (
    <>
      <header className="flex flex-col gap-1">
        {heading}
        {/* Announced politely when results change; no total counts, only this page and has_more. */}
        <p role="status" aria-live="polite" className="text-muted-foreground">
          {t("page.status", {
            count: result.items.length,
            query: state.q,
            hasMore: String(result.hasMore),
          })}
        </p>
      </header>
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <aside className="lg:w-72 lg:shrink-0">
          <PincodeBox
            state={state}
            locale={locale}
            pincode={known}
            invalid={pincodeInvalid}
            t={t}
          />
          <div className="mt-4">
            <FilterPanel state={state} facets={result.facets} locale={locale} t={t} pincode={pin} />
          </div>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          {result.items.length === 0 ? (
            <>
              <EmptyState
                title={t("page.emptyTitle", { query: state.q })}
                hint={filtered ? t("page.emptyFilteredHint") : t("page.emptyHint")}
                action={
                  filtered ? (
                    <a
                      href={searchHref(locale, clearedFilters(state))}
                      className={buttonVariants()}
                    >
                      {t("page.clearFiltersAction")}
                    </a>
                  ) : (
                    <Link href={localePath(locale, "/")} className={buttonVariants()}>
                      {t("page.emptyAction")}
                    </Link>
                  )
                }
              />
              {help ? <SearchHelpBlock help={help} state={state} locale={locale} t={t} /> : null}
            </>
          ) : (
            <RatedProductList
              items={result.items}
              locale={locale}
              t={ct}
              priorityCount={2}
              delivery={delivery}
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
              className="underline underline-offset-4"
            >
              {t("page.howWeRank")}
            </Link>
          </p>
        </div>
      </div>
    </>
  );
}
