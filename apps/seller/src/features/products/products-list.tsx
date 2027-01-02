import { formatPaise } from "@korza/shared";
import {
  Button,
  Card,
  ChevronRight,
  EmptyState,
  ErrorState,
  ImageOff,
  Input,
  Skeleton,
  StatusChip,
  buttonVariants,
  cn,
  useDelayed,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { failedBeforeData, LoadMore } from "../shell/load-more";
import { useLocale, useTranslations } from "use-intl";
import { env } from "../../lib/env";
import { PRODUCT_STATUSES, type ProductsSearch } from "./filters";
import { CommissionRate } from "./commission-line";
import { useCommissionRates, useSellerProducts } from "./hooks";
import { ProductsSummary } from "./products-summary";
import { useAgentOnly } from "../auth/seller-role";
import type { ProductItem } from "./schema";
import { BulkSubmit } from "./bulk-submit-panel";

/** Only a draft or a rejected product can be sent for review. */
const canSelect = (i: ProductItem) => i.status === "draft" || i.status === "rejected";

type Pick = { selected: Set<string>; toggle: (id: string) => void } | null;

function PickBox({ item, pick }: { item: ProductItem; pick: Pick }) {
  const t = useTranslations("products");
  if (!pick || !canSelect(item)) return <span className="size-5 shrink-0" aria-hidden="true" />;
  return (
    <input
      type="checkbox"
      className="size-5 shrink-0 accent-[var(--color-primary)]"
      checked={pick.selected.has(item.product_id)}
      onChange={() => pick.toggle(item.product_id)}
      aria-label={t("bulkSubmit.select", { title: item.title })}
    />
  );
}

/** Stored paths are bucket-relative ("bucket/object"); a leading slash means a demo file that this app does not serve. */
function imageSrc(path: string | undefined): string | null {
  if (!path || path.startsWith("/")) return null;
  return `${env.supabaseUrl}/storage/v1/object/public/${path}`;
}

function Chips({
  search,
  counts,
}: {
  search: ProductsSearch;
  counts: Record<string, number> | undefined;
}) {
  const t = useTranslations("products");
  const chip = (selected: boolean) =>
    cn(
      buttonVariants({ variant: selected ? "default" : "outline", size: "default" }),
      "min-h-11 shrink-0 rounded-full px-4 md:min-h-9",
    );
  const base = search.q ? { q: search.q } : {};
  const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : null;
  const listRef = useRef<HTMLUListElement>(null);
  // A later chip that is selected (after a reload or Back) is scrolled into view, so the choice is visible.
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>("[aria-current=page]");
    el?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [search.status]);
  return (
    <nav aria-label={t("filterLabel")}>
      <ul
        ref={listRef}
        className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0 [&::-webkit-scrollbar]:hidden"
      >
        <li className="shrink-0">
          <Link
            to="/products"
            search={base}
            className={chip(!search.status)}
            aria-current={!search.status ? "page" : undefined}
          >
            {t("filterAll")}
            {total !== null ? ` (${total})` : ""}
          </Link>
        </li>
        {PRODUCT_STATUSES.map((s) => (
          <li key={s} className="shrink-0">
            <Link
              to="/products"
              search={{ ...base, status: s }}
              className={chip(search.status === s)}
              aria-current={search.status === s ? "page" : undefined}
            >
              {t(`status.${s}`)}
              {counts && s !== "archived" && counts[s] ? ` (${counts[s]})` : ""}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Price text and stock text for one product, shared by the table row and the phone card. */
function useProductTexts(item: ProductItem) {
  const t = useTranslations("products");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const price =
    item.price_min_paise === null || item.price_max_paise === null
      ? t("noPrice")
      : item.price_min_paise === item.price_max_paise
        ? formatPaise(item.price_min_paise, locale)
        : t("priceRange", {
            min: formatPaise(item.price_min_paise, locale),
            max: formatPaise(item.price_max_paise, locale),
          });
  const stock =
    item.sku_count === 0
      ? t("noSkus")
      : item.has_made_to_order && item.stock_available === 0
        ? t("madeToOrder")
        : t("stock", { count: item.stock_available });
  return { price, stock };
}

function LowStockPill() {
  const t = useTranslations("products");
  return (
    <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
      {t("lowStock")}
    </span>
  );
}

function Thumb({ item, className }: { item: ProductItem; className: string }) {
  const t = useTranslations("products");
  const src = imageSrc(item.image?.path);
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground",
        className,
      )}
    >
      {src ? (
        <img src={src} alt={item.image?.alt ?? item.title} className="size-full object-cover" />
      ) : (
        <>
          <ImageOff aria-hidden="true" className="size-5" />
          <span className="sr-only">{t("noImage")}</span>
        </>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const t = useTranslations("products");
  return (
    <StatusChip
      machine="product"
      status={status}
      label={t(`status.${status}` as never)}
      fallbackLabel={t("statusUnknown")}
      className="shrink-0"
    />
  );
}

/** Phone card: the whole card opens the product. */
function ProductCard({ item, rateBps }: { item: ProductItem; rateBps?: number | null }) {
  const { price, stock } = useProductTexts(item);
  return (
    <Link
      to="/products/$productId"
      params={{ productId: item.product_id }}
      className="flex min-h-14 gap-3 rounded-2xl border border-border bg-card p-3 text-card-foreground transition-colors hover:border-primary/40 hover:bg-secondary/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <Thumb item={item} className="size-16" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-col items-start gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-2">
          <p className="font-medium [overflow-wrap:anywhere]">{item.title}</p>
          <StatusBadge status={item.status} />
        </div>
        <p className="text-sm text-muted-foreground">{item.category.name}</p>
        <p className="text-sm font-medium tabular-nums">{price}</p>
        <CommissionRate bps={rateBps} />
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>{stock}</span>
          {item.low_stock ? <LowStockPill /> : null}
        </p>
      </div>
      <ChevronRight
        aria-hidden="true"
        className="size-5 shrink-0 self-center text-muted-foreground"
      />
    </Link>
  );
}

function ProductRow({
  item,
  rateBps,
  showCommission,
  pick,
}: {
  item: ProductItem;
  rateBps: number | null;
  showCommission: boolean;
  pick: Pick;
}) {
  const t = useTranslations("products");
  const { price, stock } = useProductTexts(item);
  const fix = item.status === "rejected";
  return (
    <tr className="border-b border-border transition-colors last:border-0 hover:bg-secondary/30">
      <th scope="row" className="px-4 py-3 text-left font-normal">
        <div className="flex items-center gap-3">
          <PickBox item={item} pick={pick} />
          <Thumb item={item} className="size-12" />
          <div className="min-w-0">
            <Link
              to="/products/$productId"
              params={{ productId: item.product_id }}
              className="font-semibold text-foreground underline-offset-4 [overflow-wrap:anywhere] hover:text-primary hover:underline"
            >
              {item.title}
            </Link>
            <p className="text-xs text-muted-foreground">{item.category.name}</p>
          </div>
        </div>
      </th>
      <td className="px-4 py-3 tabular-nums">{price}</td>
      {showCommission ? (
        <td className="px-4 py-3">
          {rateBps === null ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <CommissionRate bps={rateBps} />
          )}
        </td>
      ) : null}
      <td className="px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span>{stock}</span>
          {item.low_stock ? <LowStockPill /> : null}
        </div>
      </td>
      <td className="px-4 py-3">
        <StatusBadge status={item.status} />
      </td>
      <td className="px-4 py-3 text-right">
        <Link
          to="/products/$productId"
          params={{ productId: item.product_id }}
          aria-label={t(fix ? "listActions.fixLabel" : "listActions.editLabel", {
            title: item.title,
          })}
          className={cn(
            buttonVariants({ variant: fix ? "default" : "outline", size: "sm" }),
            "min-h-9",
          )}
        >
          {fix ? t("listActions.fix") : t("listActions.edit")}
        </Link>
      </td>
    </tr>
  );
}

/** Wide screens: one row per product. The phone cards below carry the same facts. */
function ProductsTable({
  items,
  rateOf,
  showCommission,
  pick,
}: {
  items: ProductItem[];
  rateOf: Map<string, number | null>;
  showCommission: boolean;
  pick: Pick;
}) {
  const t = useTranslations("products");
  return (
    <Card className="hidden overflow-hidden rounded-2xl md:block">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border bg-secondary/40 text-left text-muted-foreground">
              <th scope="col" className="px-4 py-3 font-medium">
                {t("columns.product")}
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                {t("columns.price")}
              </th>
              {showCommission ? (
                <th scope="col" className="px-4 py-3 font-medium">
                  {t("columns.commission")}
                </th>
              ) : null}
              <th scope="col" className="px-4 py-3 font-medium">
                {t("columns.stock")}
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                {t("columns.status")}
              </th>
              <th scope="col" className="px-4 py-3 text-right font-medium">
                {t("columns.action")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <ProductRow
                key={i.product_id}
                item={i}
                rateBps={rateOf.get(i.product_id) ?? null}
                showCommission={showCommission}
                pick={pick}
              />
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function SearchBox({ search }: { search: ProductsSearch }) {
  const t = useTranslations("products");
  const navigate = useNavigate();
  const [value, setValue] = useState(search.q ?? "");
  const go = (q: string) =>
    void navigate({
      to: "/products",
      search: { ...(search.status ? { status: search.status } : {}), ...(q ? { q } : {}) },
    });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    go(value.trim());
  };
  // Emptying the box (backspace, the browser's clear "x", Escape, cut) brings the full list back
  // at once; the URL drops `q`, which resets the query key and so the paging cursor.
  const onChange = (next: string) => {
    setValue(next);
    if (next.trim() === "" && search.q) go("");
  };
  return (
    <form role="search" onSubmit={onSubmit} className="flex gap-2 md:max-w-xl">
      <Input
        size="lg"
        type="search"
        aria-label={t("searchLabel")}
        placeholder={t("searchPlaceholder")}
        maxLength={100}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <Button type="submit" size="lg" variant="outline">
        {t("search")}
      </Button>
    </form>
  );
}

/** /products: the seller's own products. Error before empty (a failed load never reads as "no products"), then a table on wide screens and cards on phones. */
export function ProductsList({ search }: { search: ProductsSearch }) {
  const t = useTranslations("products");
  const q = useSellerProducts(search.status, search.q);
  const showSkeleton = useDelayed(q.isPending);
  const counts = q.data?.pages[0]?.counts;
  const { agentOnly, ready } = useAgentOnly();
  // one batched read for the last page only would miss earlier rows: ask for every loaded id (the hook caps at 100)
  const loadedIds = (q.data?.pages ?? []).flatMap((p) => p.items.map((i) => i.product_id));
  const rates = useCommissionRates(loadedIds, ready && !agentOnly && !q.isError);
  const rateOf = new Map((rates.data?.items ?? []).map((r) => [r.product_id, r.rate_bps]));
  const showCommission = ready && !agentOnly;
  // Several drafts can be sent for review at once. Not offered to a delivery agent (they cannot edit products).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const pick: Pick =
    ready && !agentOnly
      ? {
          selected,
          toggle: (id) =>
            setSelected((cur) => {
              const next = new Set(cur);
              if (!next.delete(id)) next.add(id);
              return next;
            }),
        }
      : null;
  const selectable = (q.data?.pages ?? []).flatMap((p) => p.items).filter(canSelect);

  let body;
  // A failed next page keeps the rows already shown (wave 1 T9): the full-page error is only for a first load.
  if (failedBeforeData(q)) {
    body = (
      <ErrorState
        title={t("errorTitle")}
        hint={t("errorHint")}
        retryLabel={t("retry")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  } else if (!q.data) {
    body = showSkeleton ? (
      <div className="space-y-3" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-30 w-full rounded-2xl" />
        ))}
      </div>
    ) : null;
  } else {
    const items = q.data.pages.flatMap((p) => p.items);
    body =
      items.length === 0 ? (
        search.q || search.status ? (
          <EmptyState
            title={t("emptyFiltered")}
            hint={t("emptyFilteredHint")}
            action={
              <Link to="/products" className={buttonVariants({ variant: "outline", size: "lg" })}>
                {t("clearFilters")}
              </Link>
            }
          />
        ) : (
          <EmptyState title={t("empty")} hint={t("emptyHint")} />
        )
      ) : (
        <>
          {pick && selectable.length > 0 ? (
            <div className="space-y-3 rounded-2xl border border-border bg-card p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  onClick={() => setSelected(new Set(selectable.map((i) => i.product_id)))}
                >
                  {t("bulkSubmit.selectAll", { count: selectable.length })}
                </Button>
                {selected.size > 0 ? (
                  <Button variant="outline" onClick={() => setSelected(new Set())}>
                    {t("bulkSubmit.clear")}
                  </Button>
                ) : null}
                <span className="text-sm text-muted-foreground">
                  {t("bulkSubmit.selectedCount", { count: selected.size })}
                </span>
              </div>
              {selected.size > 0 ? (
                <BulkSubmit
                  ids={[...selected]}
                  label={t("bulkSubmit.sendSelected", { count: selected.size })}
                  onDone={(s) =>
                    setSelected((cur) => {
                      const next = new Set(cur);
                      for (const i of s.items) if (i.result === "sent") next.delete(i.id);
                      return next;
                    })
                  }
                />
              ) : null}
            </div>
          ) : null}
          <ProductsTable
            items={items}
            rateOf={rateOf}
            showCommission={showCommission}
            pick={pick}
          />
          <ul className="space-y-3 md:hidden">
            {items.map((i) => (
              <li key={i.product_id} className="flex items-center gap-2">
                {pick && canSelect(i) ? <PickBox item={i} pick={pick} /> : null}
                <div className="min-w-0 flex-1">
                  <ProductCard
                    item={i}
                    rateBps={showCommission ? (rateOf.get(i.product_id) ?? null) : null}
                  />
                </div>
              </li>
            ))}
          </ul>
          <LoadMore
            hasNextPage={q.hasNextPage}
            isFetchingNextPage={q.isFetchingNextPage}
            isFetchNextPageError={q.isFetchNextPageError}
            fetchNextPage={() => q.fetchNextPage()}
          />
        </>
      );
  }

  return (
    <div className="space-y-5">
      <ProductsSummary search={search} counts={counts} loading={q.isPending} />
      <SearchBox key={search.q ?? ""} search={search} />
      <Chips search={search} counts={counts} />
      <div aria-live="polite" aria-busy={q.isFetching} className="space-y-4">
        {body}
      </div>
    </div>
  );
}
