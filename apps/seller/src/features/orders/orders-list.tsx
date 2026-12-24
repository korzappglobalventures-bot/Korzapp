import { Button, EmptyState, Skeleton, buttonVariants, cn, useDelayed } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { PAGE_SIZE, type OrdersSearch } from "./filters";
import { useSellerOrders } from "./hooks";
import { OrderCard } from "./order-card";
import { StatusFilters } from "./status-filters";

export function OrdersList({ search }: { search: OrdersSearch }) {
  const t = useTranslations("orders");
  const { status, page = 1 } = search;
  const q = useSellerOrders(status, search.page);
  // Delay the skeleton so fast loads do not flash (DESIGN 3.3).
  const showSkeleton = useDelayed(q.isPending);

  let body;
  // Error is checked BEFORE empty, so a failed load never reads as "no orders".
  if (q.isError) {
    body = (
      <EmptyState
        role="alert"
        title={t("seller.errorTitle")}
        hint={t("seller.errorHint")}
        action={
          <Button size="lg" onClick={() => void q.refetch()}>
            {t("retry")}
          </Button>
        }
      />
    );
  } else if (q.isPending) {
    body = showSkeleton ? (
      <div className="space-y-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-40 w-full rounded-2xl" />
        ))}
      </div>
    ) : null;
  } else if (q.data.items.length === 0 && q.data.total > 0) {
    // A page past the end (an old link, or orders that left this status meanwhile): a way back, never "No orders yet".
    body = (
      <EmptyState
        title={t("seller.pastEndTitle")}
        hint={t("seller.pastEndHint", { total: q.data.total })}
        action={
          <Link
            to="/orders"
            search={status ? { status } : {}}
            className={buttonVariants({ variant: "outline", size: "lg" })}
          >
            {t("pager.first")}
          </Link>
        }
      />
    );
  } else if (q.data.items.length === 0) {
    body = (
      <EmptyState
        title={status ? t("seller.emptyFiltered") : t("seller.empty")}
        hint={t("seller.emptyHint")}
      />
    );
  } else {
    const { total, offset, items } = q.data;
    const hasPrev = page > 1;
    const hasNext = offset + items.length < total;
    const btn = (disabled: boolean) =>
      cn(buttonVariants({ variant: "outline", size: "lg" }), disabled && "invisible");
    body = (
      <>
        <ul className="space-y-3">
          {items.map((o) => (
            <li key={o.shipment_id}>
              <OrderCard order={o} />
            </li>
          ))}
        </ul>
        {hasPrev || hasNext ? (
          <nav aria-label={t("pager.label")} className="flex items-center justify-between gap-3">
            <Link
              to="/orders"
              search={{ ...(status ? { status } : {}), ...(page > 2 ? { page: page - 1 } : {}) }}
              rel="prev"
              className={btn(!hasPrev)}
              aria-hidden={!hasPrev}
              tabIndex={hasPrev ? undefined : -1}
            >
              {t("pager.previous")}
            </Link>
            <span className="text-sm text-muted-foreground">
              {t("pager.range", {
                from: offset + 1,
                to: Math.min(offset + PAGE_SIZE, total),
                total,
              })}
            </span>
            <Link
              to="/orders"
              search={{ ...(status ? { status } : {}), page: page + 1 }}
              rel="next"
              className={btn(!hasNext)}
              aria-hidden={!hasNext}
              tabIndex={hasNext ? undefined : -1}
            >
              {t("pager.next")}
            </Link>
          </nav>
        ) : null}
      </>
    );
  }

  return (
    <div className="space-y-4">
      <StatusFilters active={status} />
      <div aria-live="polite" aria-busy={q.isFetching} className="space-y-4">
        {q.isPending && !q.isError ? <p className="sr-only">{t("loading")}</p> : null}
        {body}
      </div>
    </div>
  );
}
