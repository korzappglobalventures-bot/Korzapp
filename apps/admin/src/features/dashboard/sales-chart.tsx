import { formatPaise } from "@korza/shared";
import { Button, Card, ChartData, FilterPills, Skeleton, cn, useDelayed } from "@korza/ui";
import { lazy, Suspense, useMemo, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import type { Metric } from "./chart-plot";
import { dayPoints, isEmpty } from "./trend/model";
import type { DashboardTrend } from "./use-trend";

// recharts is fetched only when there is something to draw
const ChartPlot = lazy(() => import("./chart-plot"));

const HEIGHT = "h-64";

export function SalesChart({ trend }: { trend: DashboardTrend }) {
  const t = useTranslations("adminDashboard.chart");
  const locale = useLocale() as "en" | "hi";
  const [metric, setMetric] = useState<Metric>("sales");
  const delayed = useDelayed(trend.state === "loading");
  const cur = trend.current;
  const points = useMemo(() => (cur ? dayPoints(cur, locale) : []), [cur, locale]);
  const name = metric === "sales" ? t("sales") : t("orders");

  const summary = useMemo(() => {
    let best: (typeof points)[number] | null = null;
    for (const p of points) {
      const v = metric === "sales" ? p.salesPaise : p.orders;
      const b = best ? (metric === "sales" ? best.salesPaise : best.orders) : -1;
      if (v > b) best = p;
    }
    if (!best || (metric === "sales" ? best.salesPaise : best.orders) === 0) return "";
    return t("peak", {
      name: best.label,
      value: metric === "sales" ? formatPaise(best.salesPaise, locale) : String(best.orders),
    });
  }, [points, metric, locale, t]);

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{t("title")}</h2>
        <FilterPills
          label={t("show")}
          hideLabel
          options={[
            { value: "sales", label: t("sales") },
            { value: "orders", label: t("orders") },
          ]}
          value={metric}
          onValueChange={(v) => setMetric(v as Metric)}
        />
      </div>
      {trend.state === "loading" ? (
        <Skeleton aria-hidden="true" className={cn(HEIGHT, "w-full", !delayed && "invisible")} />
      ) : trend.state === "error" || !cur ? (
        <div role="alert" className="space-y-2">
          <p className="text-sm text-muted-foreground">{t("error")}</p>
          <Button variant="outline" onClick={trend.refetch}>
            {t("retry")}
          </Button>
        </div>
      ) : isEmpty(cur) ? (
        <p className={cn(HEIGHT, "flex items-center justify-center text-muted-foreground")}>
          {t("empty", { count: points.length })}
        </p>
      ) : (
        <>
          <div
            className={cn(HEIGHT, "w-full")}
            role="img"
            aria-label={`${t("title")}, ${name}. ${summary}`}
          >
            <Suspense fallback={<Skeleton aria-hidden="true" className="h-full w-full" />}>
              <ChartPlot points={points} metric={metric} locale={locale} name={name} />
            </Suspense>
          </div>
          <ChartData
            summary={summary}
            caption={`${t("title")}, ${name}`}
            toggle={t("showData")}
            columns={[t("day"), name]}
            rows={points.map((p) => [
              p.label,
              metric === "sales" ? formatPaise(p.salesPaise, locale) : String(p.orders),
            ])}
          />
          <p className="text-xs text-muted-foreground">{t("note")}</p>
        </>
      )}
    </Card>
  );
}
