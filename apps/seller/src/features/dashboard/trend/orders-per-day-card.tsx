import { Card, ChartData, Skeleton, useDelayed } from "@korza/ui";
import type { UseQueryResult } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { useLocale, useTranslations } from "use-intl";
import { dayPoints, isEmpty } from "./model";
import type { Trend } from "./schema";

const OrdersChart = lazy(() => import("./trend-chart").then((m) => ({ default: m.OrdersChart })));

/** The bottom-left chart of the mockup: orders per day, green bars, sharing the Sales overview card's 7/30/90-day window. */
export function OrdersPerDayCard({ trendQuery }: { trendQuery: UseQueryResult<Trend, Error> }) {
  const t = useTranslations("dashboard");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const showSkeleton = useDelayed(trendQuery.isPending);

  if (trendQuery.isError) return null; // the Sales overview card already shows the error and a retry
  if (trendQuery.isPending)
    return showSkeleton ? <Skeleton className="h-64 w-full rounded-2xl" /> : null;

  const trend = trendQuery.data;
  if (isEmpty(trend)) return null;
  const points = dayPoints(trend, locale);

  return (
    <Card className="space-y-3 rounded-2xl p-4 md:p-5">
      <h2 className="text-base font-semibold">{t("trend.ordersChart")}</h2>
      <Suspense fallback={<Skeleton className="h-36 w-full" />}>
        <OrdersChart points={points} label={t("trend.ordersChart")} />
      </Suspense>
      <ChartData
        summary={t("trend.peak", {
          name: points.reduce((b, p) => (p.orders > b.orders ? p : b), points[0]!).label,
          value: String(points.reduce((b, p) => (p.orders > b.orders ? p : b), points[0]!).orders),
        })}
        caption={t("trend.ordersChart")}
        toggle={t("trend.showData")}
        columns={[t("trend.day"), t("trend.orders")]}
        rows={points.map((p) => [p.label, String(p.orders)])}
      />
    </Card>
  );
}
