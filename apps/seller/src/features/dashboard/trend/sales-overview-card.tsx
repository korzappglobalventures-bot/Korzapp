import { formatPaise } from "@korza/shared";
import { Button, Card, ChartData, Skeleton, useDelayed } from "@korza/ui";
import type { UseQueryResult } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { useLocale, useTranslations } from "use-intl";
import { dayPoints, isEmpty, WINDOWS, type Window } from "./model";
import type { Trend } from "./schema";

// recharts is large: it is fetched only when a seller with orders opens the dashboard
const SalesChart = lazy(() => import("./trend-chart").then((m) => ({ default: m.SalesChart })));

/**
 * The home screen's headline chart: total sales for the chosen window, the 7/30/90-day pills, the
 * sales-per-day bars (tallest one called out), and the same best-sellers list the old trend card
 * had. Orders per day moved into its own card lower on the page (docs mockup, no migration).
 */
export function SalesOverviewCard({
  trendQuery,
  days,
  setDays,
}: {
  trendQuery: UseQueryResult<Trend, Error>;
  days: Window;
  setDays: (days: Window) => void;
}) {
  const t = useTranslations("dashboard");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const showSkeleton = useDelayed(trendQuery.isPending);

  // a staff member whose role may not see money gets no card at all
  if (trendQuery.isError && trendQuery.error.message === "forbidden") return null;
  if (trendQuery.isPending)
    return showSkeleton ? <Skeleton className="h-64 w-full rounded-2xl" /> : null;

  const pills = (
    <div role="group" aria-label={t("trend.window")} className="flex gap-1">
      {WINDOWS.map((w) => (
        <Button
          key={w}
          variant={w === days ? "default" : "outline"}
          size="sm"
          aria-pressed={w === days}
          onClick={() => setDays(w)}
        >
          {t("trend.days", { count: w })}
        </Button>
      ))}
    </div>
  );

  if (trendQuery.isError) {
    return (
      <Card className="space-y-3 rounded-2xl p-4 md:p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{t("trend.title")}</h2>
          {pills}
        </div>
        <p className="text-sm text-muted-foreground">{t("trend.error")}</p>
        <Button variant="outline" onClick={() => void trendQuery.refetch()}>
          {t("trend.retry")}
        </Button>
      </Card>
    );
  }

  const trend = trendQuery.data;
  const points = dayPoints(trend, locale);
  const peak = points.reduce((best, p) => (p.salesPaise > best.salesPaise ? p : best), points[0]!);

  return (
    <Card className="space-y-4 rounded-2xl p-4 md:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">{t("trend.title")}</h2>
          <p className="text-2xl font-semibold tabular-nums">
            {formatPaise(trend.total_sales_paise, locale)}
          </p>
        </div>
        {pills}
      </div>
      {isEmpty(trend) ? (
        <p className="text-muted-foreground">{t("trend.empty", { count: days })}</p>
      ) : (
        <>
          <Suspense fallback={<Skeleton className="h-56 w-full" />}>
            <SalesChart points={points} locale={locale} label={t("trend.salesChart")} />
          </Suspense>
          <ChartData
            summary={t("trend.peak", {
              name: peak.label,
              value: formatPaise(peak.salesPaise, locale),
            })}
            caption={t("trend.salesChart")}
            toggle={t("trend.showData")}
            columns={[t("trend.day"), t("trend.sales")]}
            rows={points.map((p) => [p.label, formatPaise(p.salesPaise, locale)])}
          />
          {trend.top_products.length > 0 ? (
            <div className="space-y-1">
              <h3 className="text-sm font-medium">{t("trend.top")}</h3>
              <ol className="space-y-1 text-sm">
                {trend.top_products.map((p) => (
                  <li key={p.title} className="flex justify-between gap-2">
                    <span>{t("trend.topRow", { title: p.title, units: p.units })}</span>
                    <span className="tabular-nums">{formatPaise(p.sales_paise, locale)}</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground">{t("trend.note")}</p>
        </>
      )}
    </Card>
  );
}
