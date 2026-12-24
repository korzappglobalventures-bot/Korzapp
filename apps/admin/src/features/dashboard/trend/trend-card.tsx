import { formatPaise } from "@korza/shared";
import { Button, Card, FilterPills, Skeleton, cn, humaniseCode, useDelayed } from "@korza/ui";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { fetchTrend } from "./api";
import { isEmpty, WINDOWS, type Window } from "./model";

// recharts is large: it is fetched only when the dashboard has something to draw
const TrendChart = lazy(() => import("./trend-chart"));

/**
 * About the height of the loaded card body (two stat lines, three charts with their "Show the numbers" toggles and the
 * top sellers), so the page below does not jump when the numbers arrive (admin-platform-9).
 */
const BODY_HEIGHT = "h-[58rem]";

/** Platform orders and sales over 7, 30 or 90 days, the status mix and the top sellers. Read from the order snapshot (migration 0075), the same source as the seller view. */
export function TrendCard() {
  const t = useTranslations("adminDashboard");
  const o = useTranslations("orders");
  const locale = useLocale() as "en" | "hi";
  const [days, setDays] = useState<Window>(30);
  const q = useQuery({
    queryKey: ["admin-trend", days],
    queryFn: () => fetchTrend(days),
    staleTime: 60_000,
    retry: (count, err) => /fetch|network|timeout/i.test(err.message) && count < 1,
  });
  const showSkeleton = useDelayed(q.isPending);
  // a staff member without the orders permission gets no card (the dashboard does not mount it for them either)
  if (q.isError && q.error.message === "forbidden") return null;
  const status = (s: string) =>
    o.has(`shipmentStatus.${s}` as never) ? o(`shipmentStatus.${s}` as never) : humaniseCode(s);
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{t("trend.title")}</h2>
        <FilterPills
          label={t("trend.window")}
          hideLabel
          options={WINDOWS.map((w) => ({ value: String(w), label: t("trend.days", { count: w }) }))}
          value={String(days)}
          onValueChange={(v) => setDays(Number(v) as Window)}
        />
      </div>
      {q.isPending ? (
        // The card frame is drawn at once; the body keeps its loaded height, invisible until the delay passes.
        <Skeleton
          aria-hidden="true"
          className={cn(BODY_HEIGHT, "w-full", !showSkeleton && "invisible")}
        />
      ) : q.isError ? (
        <div role="alert" className="space-y-2">
          <p className="text-sm text-muted-foreground">{t("trend.error")}</p>
          <Button variant="outline" onClick={() => void q.refetch()}>
            {t("trend.retry")}
          </Button>
        </div>
      ) : isEmpty(q.data) ? (
        <p className="text-muted-foreground">{t("trend.empty", { count: days })}</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3">
            <div>
              <dt className="text-sm text-muted-foreground">{t("trend.orders")}</dt>
              <dd className="text-xl font-semibold tabular-nums">{q.data.total_orders}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">{t("trend.sales")}</dt>
              <dd className="text-xl font-semibold tabular-nums">
                {formatPaise(q.data.total_sales_paise, locale)}
              </dd>
            </div>
          </dl>
          <Suspense fallback={<Skeleton className="h-[44rem] w-full" />}>
            <TrendChart
              trend={q.data}
              locale={locale}
              labels={{
                sales: t("trend.sales"),
                orders: t("trend.orders"),
                statusName: status,
                salesChart: t("trend.salesChart"),
                ordersChart: t("trend.ordersChart"),
                statusChart: t("trend.statusChart"),
                showData: t("trend.showData"),
                day: t("trend.day"),
                statusHead: t("trend.status"),
                peak: (name, value) => t("trend.peak", { name, value }),
              }}
            />
          </Suspense>
          {q.data.top_sellers.length > 0 ? (
            <div className="space-y-1">
              <h3 className="text-sm font-medium">{t("trend.topSellers")}</h3>
              <ol className="space-y-1 text-sm">
                {q.data.top_sellers.map((s) => (
                  <li key={s.seller_id} className="flex justify-between gap-2">
                    <span>
                      {t("trend.sellerRow", {
                        name: s.seller_name ?? t("trend.unnamedShop"),
                        orders: s.orders,
                      })}
                    </span>
                    <span className="tabular-nums">{formatPaise(s.sales_paise, locale)}</span>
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
