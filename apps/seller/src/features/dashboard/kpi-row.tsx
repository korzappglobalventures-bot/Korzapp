import { formatPaise } from "@korza/shared";
import {
  buttonVariants,
  Card,
  Skeleton,
  navIcons,
  useDelayed,
  type BottomNavItem,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useSellerProductsSummary } from "../products/hooks";
import type { Trend } from "./trend/schema";
import type { Window } from "./trend/model";

type IconComponent = BottomNavItem["icon"];

function Tile({
  icon: Icon,
  title,
  children,
}: {
  icon: IconComponent;
  title: string;
  children: ReactNode;
}) {
  return (
    <Card className="space-y-2 rounded-2xl p-4 md:p-5">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Icon aria-hidden="true" className="size-4" />
        <span>{title}</span>
      </div>
      {children}
    </Card>
  );
}

function TileSkeleton() {
  return <Skeleton className="h-24 w-full rounded-2xl" />;
}

/** Orders and Sales read the same windowed trend query as the chart below; a staff role without money access gets neither tile. */
function OrdersAndSalesTiles({
  trendQuery,
  days,
}: {
  trendQuery: UseQueryResult<Trend, Error>;
  days: Window;
}) {
  const t = useTranslations("dashboard");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const showSkeleton = useDelayed(trendQuery.isPending);

  if (trendQuery.isError && trendQuery.error.message === "forbidden") return null;
  if (trendQuery.isPending)
    return showSkeleton ? (
      <>
        <TileSkeleton />
        <TileSkeleton />
      </>
    ) : null;
  if (trendQuery.isError) return null;

  const sub = t("trend.inLast", { count: days });
  return (
    <>
      <Tile icon={navIcons.orders} title={t("trend.orders")}>
        <p className="text-2xl font-semibold tabular-nums">{trendQuery.data.total_orders}</p>
        <p className="text-sm text-muted-foreground">{sub}</p>
      </Tile>
      <Tile icon={navIcons.reports} title={t("trend.sales")}>
        <p className="text-2xl font-semibold tabular-nums">
          {formatPaise(trendQuery.data.total_sales_paise, locale)}
        </p>
        <p className="text-sm text-muted-foreground">{sub}</p>
      </Tile>
    </>
  );
}

/** Live / in review / draft counts, same source as /products (migration 0056); a rejected product still gets its own call-out line. */
function CatalogTile() {
  const t = useTranslations("dashboard");
  const q = useSellerProductsSummary();
  const showSkeleton = useDelayed(q.isPending);

  if (q.isPending) return showSkeleton ? <TileSkeleton /> : null;

  if (q.isError) {
    return (
      <Tile icon={navIcons.catalog} title={t("catalog.title")}>
        <p className="text-sm text-muted-foreground">{t("catalog.errorTitle")}</p>
      </Tile>
    );
  }

  const counts = q.data.counts;
  const published = counts.published ?? 0;
  const inReview = counts.in_review ?? 0;
  const draft = counts.draft ?? 0;
  const rejected = counts.rejected ?? 0;
  const hasAny = Object.values(counts).some((n) => n > 0);

  if (!hasAny) {
    return (
      <Tile icon={navIcons.catalog} title={t("catalog.title")}>
        <p className="text-sm text-muted-foreground">{t("catalog.empty")}</p>
        <Link to="/products/new" className={buttonVariants({ size: "sm" })}>
          {t("catalog.ctaAdd")}
        </Link>
      </Tile>
    );
  }

  return (
    <Tile icon={navIcons.catalog} title={t("catalog.title")}>
      <p className="text-2xl font-semibold tabular-nums">
        {t("catalog.live", { count: published })}
      </p>
      <p className="text-sm text-muted-foreground">
        <span>{t("catalog.inReview", { count: inReview })}</span>
        {" · "}
        <span>{t("catalog.draft", { count: draft })}</span>
      </p>
      {rejected > 0 ? (
        <p className="text-sm font-medium text-warning">
          {t("catalog.rejected", { count: rejected })}
        </p>
      ) : null}
    </Tile>
  );
}

/** Orders, Sales and Catalog at a glance; Orders/Sales track the same 7/30/90-day window as the Sales overview card below. */
export function KpiRow({
  trendQuery,
  days,
}: {
  trendQuery: UseQueryResult<Trend, Error>;
  days: Window;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <OrdersAndSalesTiles trendQuery={trendQuery} days={days} />
      <CatalogTile />
    </div>
  );
}
