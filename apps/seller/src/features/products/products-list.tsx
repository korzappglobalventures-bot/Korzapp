import { formatPaise } from "@korza/shared";
import {
  Button,
  Card,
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
import { useAgentOnly } from "../auth/seller-role";
import type { ProductItem } from "./schema";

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
    cn(buttonVariants({ variant: selected ? "default" : "outline", size: "default" }), "shrink-0");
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
      <ul ref={listRef} className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1">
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

function ProductCard({ item, rateBps }: { item: ProductItem; rateBps?: number | null }) {
  const t = useTranslations("products");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const src = imageSrc(item.image?.path);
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
  return (
    <Card className="flex gap-3 p-3">
      <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground">
        {src ? (
          <img src={src} alt={item.image?.alt ?? item.title} className="size-full object-cover" />
        ) : (
          <ImageOff aria-hidden="true" className="size-6" />
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-start justify-between gap-2">
          <p className="font-medium">{item.title}</p>
          <StatusChip
            machine="product"
            status={item.status}
            label={t(`status.${item.status}` as never)}
            fallbackLabel={t("statusUnknown")}
            className="shrink-0"
          />
        </div>
        <p className="text-sm text-muted-foreground">{item.category.name}</p>
        <p className="text-sm tabular-nums">{price}</p>
        <CommissionRate bps={rateBps} />
        <p className="text-sm text-muted-foreground">
          {stock}
          {item.low_stock ? (
            <span className="ml-2 font-medium text-destructive">{t("lowStock")}</span>
          ) : null}
        </p>
      </div>
    </Card>
  );
}

function SearchBox({ search }: { search: ProductsSearch }) {
  const t = useTranslations("products");
  const navigate = useNavigate();
  const [value, setValue] = useState(search.q ?? "");
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = value.trim();
    void navigate({
      to: "/products",
      search: { ...(search.status ? { status: search.status } : {}), ...(q ? { q } : {}) },
    });
  };
  return (
    <form role="search" onSubmit={onSubmit} className="flex gap-2">
      <Input
        size="lg"
        type="search"
        aria-label={t("searchLabel")}
        placeholder={t("searchPlaceholder")}
        maxLength={100}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <Button type="submit" size="lg" variant="outline">
        {t("search")}
      </Button>
    </form>
  );
}

/** /products: the seller's own products. Error before empty (a failed load never reads as "no products"), then cards. Read only. */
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
          <Skeleton key={i} className="h-30 w-full rounded-xl" />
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
          <ul className="space-y-3">
            {items.map((i) => (
              <li key={i.product_id}>
                <Link
                  to="/products/$productId"
                  params={{ productId: i.product_id }}
                  className="block rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <ProductCard item={i} rateBps={rateOf.get(i.product_id) ?? null} />
                </Link>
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
    <div className="space-y-4">
      {/* One primary action; bulk upload is a quieter text link beside it, so the list starts higher. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link to="/products/new" className={buttonVariants({ size: "lg" })}>
          {t("addProduct")}
        </Link>
        <Link
          to="/products/import"
          className="inline-flex min-h-12 items-center font-medium text-primary underline underline-offset-4"
        >
          {t("import.link")}
        </Link>
      </div>
      <SearchBox key={search.q ?? ""} search={search} />
      <Chips search={search} counts={counts} />
      {body}
    </div>
  );
}
