import { formatPaise } from "@korza/shared";
import { useDelayed } from "@korza/ui";
import { useMemo } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useSupplyReport } from "../reports/hooks";
import type { ReportWindow } from "../reports/model";
import { StatTile, TileSkeleton } from "./bits";
import { averageOrderValue, cancellationRate, percentChange, pointChange, toneOf } from "./model";
import type { Window } from "./trend/model";
import type { DashboardTrend } from "./use-trend";

/** ₹1,23,456 in full below a lakh, compact ("₹1.2L") above it, so a tile never overflows. */
function money(paise: number, locale: "en" | "hi"): string {
  if (paise < 10_000_000) return formatPaise(paise, locale);
  return new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    style: "currency",
    currency: "INR",
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(paise / 100);
}

const SUPPLY_WINDOW: Record<Window, ReportWindow | null> = {
  7: "last_7d",
  30: "last_30d",
  90: null,
};

const GRID: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-2 lg:grid-cols-3",
  4: "grid-cols-2 xl:grid-cols-4",
  5: "grid-cols-2 lg:grid-cols-3 xl:grid-cols-5",
  6: "grid-cols-2 lg:grid-cols-3 xl:grid-cols-6",
};

export function KpiStrip({
  days,
  trend,
  showTrend,
  showSupply,
}: {
  days: Window;
  trend: DashboardTrend;
  showTrend: boolean;
  showSupply: boolean;
}) {
  const t = useTranslations("adminDashboard.kpi");
  const locale = useLocale() as "en" | "hi";
  const supplyWindow = SUPPLY_WINDOW[days];
  const supply = useSupplyReport(supplyWindow ?? "last_30d", {
    enabled: showSupply && supplyWindow !== null,
  });
  const supplyForbidden = supply.isError && supply.error.message === "forbidden";
  const supplyShown = showSupply && !supplyForbidden;
  const trendShown = showTrend && trend.state !== "forbidden";
  const loading =
    (trendShown && trend.state === "loading") ||
    (supplyShown && supplyWindow !== null && supply.isPending);
  const delayed = useDelayed(loading);
  const cur = trend.current;

  const tiles = useMemo(() => {
    if (!cur) return null;
    const prev = trend.previous;
    const prevAov = prev ? averageOrderValue(prev.salesPaise, prev.orders) : null;
    const aov = averageOrderValue(cur.total_sales_paise, cur.total_orders);
    const rate = cancellationRate(cur.status);
    const prevRate = trend.previousStatus ? cancellationRate(trend.previousStatus) : null;
    const comparable = prev !== null;
    const sales = percentChange(cur.total_sales_paise, prev ? prev.salesPaise : null);
    const orders = percentChange(cur.total_orders, prev ? prev.orders : null);
    const aovChange =
      aov === null || !comparable ? percentChange(0, null) : percentChange(aov, prevAov);
    const rateChange = pointChange(rate, prevRate);
    return {
      sales,
      orders,
      aov,
      aovChange,
      rate,
      rateChange,
      salesSpark: cur.days.map((d) => d.sales_paise),
      ordersSpark: cur.days.map((d) => d.orders),
    };
  }, [cur, trend.previous, trend.previousStatus]);

  const count = (trendShown ? 4 : 0) + (supplyShown ? 2 : 0);
  if (count === 0) return null;

  if (loading && !tiles && trendShown) {
    return (
      <div className={`grid gap-4 ${GRID[count]}`} aria-busy="true">
        {Array.from({ length: count }, (_, i) => (
          <TileSkeleton key={i} visible={delayed} />
        ))}
      </div>
    );
  }

  const vs = (n: number) => (trend.previous ? t("vs", { count: n }) : t("noComparison"));

  return (
    <section aria-label={t("title")} className={`grid gap-4 ${GRID[count]}`}>
      {trendShown && tiles ? (
        <>
          <StatTile
            label={t("sales")}
            value={money(cur!.total_sales_paise, locale)}
            change={tiles.sales}
            tone={toneOf(tiles.sales, true)}
            caption={vs(days)}
            spark={tiles.salesSpark}
          />
          <StatTile
            label={t("orders")}
            value={String(cur!.total_orders)}
            change={tiles.orders}
            tone={toneOf(tiles.orders, true)}
            caption={vs(days)}
            spark={tiles.ordersSpark}
          />
          <StatTile
            label={t("aov")}
            value={tiles.aov === null ? null : money(tiles.aov, locale)}
            change={tiles.aovChange}
            tone={toneOf(tiles.aovChange, true)}
            caption={tiles.aov === null ? t("noOrders") : vs(days)}
          />
          <StatTile
            label={t("cancellation")}
            value={
              tiles.rate === null
                ? null
                : `${(Math.round(tiles.rate * 10) / 10).toLocaleString(locale === "hi" ? "hi-IN" : "en-IN")}%`
            }
            change={tiles.rateChange}
            tone={toneOf(tiles.rateChange, false)}
            caption={tiles.rate === null ? t("noOrders") : vs(days)}
          />
        </>
      ) : trendShown ? (
        <>
          {[t("sales"), t("orders"), t("aov"), t("cancellation")].map((label) => (
            <StatTile key={label} label={label} value={null} caption={t("loadFailed")} />
          ))}
        </>
      ) : null}
      {supplyShown ? (
        <>
          <StatTile
            label={t("newCustomers")}
            value={
              supply.data
                ? supply.data.new_customers_total.toLocaleString(
                    locale === "hi" ? "hi-IN" : "en-IN",
                  )
                : null
            }
            caption={
              supplyWindow === null
                ? t("supplyWindows")
                : supply.isError
                  ? t("loadFailed")
                  : t("inPeriod", { count: days })
            }
          />
          <StatTile
            label={t("activeShops")}
            value={
              supply.data
                ? supply.data.active_sellers.toLocaleString(locale === "hi" ? "hi-IN" : "en-IN")
                : null
            }
            caption={
              supplyWindow === null
                ? t("supplyWindows")
                : supply.isError
                  ? t("loadFailed")
                  : t("nowCaption")
            }
          />
        </>
      ) : null}
    </section>
  );
}
