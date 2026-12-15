import { formatPaise } from "@korza/shared";
import { Button, Card, cn, Skeleton, useDelayed } from "@korza/ui";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useOrdersReport, useServiceReport, useSupplyReport } from "./hooks";
import {
  formatPct,
  hasCancellations,
  hasDelivery,
  hasOrders,
  hasSearches,
  ordersCsv,
  periodLabel,
  REPORT_TABS,
  REPORT_WINDOWS,
  serviceCsv,
  supplyCsv,
  type ReportTab,
  type ReportWindow,
} from "./model";

// recharts is large: it is fetched only when a chart has something to draw
const SeriesChart = lazy(() => import("./series-chart"));

type Loc = "en" | "hi";

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="space-y-1 p-3 text-center">
      <p className="text-xl font-semibold tabular-nums">{value}</p>
      <p className="text-sm text-muted-foreground">{label}</p>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </Card>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function NoData() {
  const t = useTranslations("adminReports");
  return (
    <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
      {t("common.noData")}
    </p>
  );
}

/** A chart with its text alternative: the same numbers in a table behind "Show the numbers". */
function SeriesBlock({
  series,
  bucket,
  locale,
  name,
  valueLabel,
}: {
  series: { period: string; value: number }[];
  bucket: "day" | "month";
  locale: Loc;
  name: string;
  valueLabel: string;
}) {
  const t = useTranslations("adminReports");
  const points = series.map((p) => ({
    label: periodLabel(p.period, bucket, locale),
    value: p.value,
  }));
  return (
    <div className="space-y-2">
      <Suspense fallback={<Skeleton className="h-48 w-full" />}>
        <SeriesChart points={points} name={name} valueLabel={valueLabel} />
      </Suspense>
      <details>
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium">
          {t("common.showNumbers")}
        </summary>
        <table className="w-full text-sm">
          <caption className="sr-only">{name}</caption>
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th scope="col" className="py-1 pr-3 font-medium">
                {t("common.periodColumn")}
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                {valueLabel}
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.label} className="border-b last:border-0">
                <th scope="row" className="py-1 pr-3 text-left font-normal">
                  {p.label}
                </th>
                <td className="py-1 text-right tabular-nums">{p.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

function download(name: string, csv: string) {
  const url = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function Frame({
  q,
  window,
  csvName,
  csv,
  children,
}: {
  q: {
    isPending: boolean;
    isError: boolean;
    error: Error | null;
    refetch: () => unknown;
    data?: { from: string; to: string; as_of: string; fy: string | null } | undefined;
  };
  window: ReportWindow;
  csvName: string;
  csv: () => string;
  children: ReactNode;
}) {
  const t = useTranslations("adminReports");
  const locale = useLocale() as Loc;
  const slow = useDelayed(q.isPending);
  if (q.isPending)
    return slow ? <Skeleton className="h-64 w-full" aria-label={t("common.loading")} /> : null;
  if (q.isError || !q.data) {
    return (
      <div className="space-y-2" role="alert">
        <p className="text-sm text-muted-foreground">
          {q.error?.message === "forbidden" ? t("common.forbidden") : t("common.error")}
        </p>
        {q.error?.message === "forbidden" ? null : (
          <Button variant="outline" className="min-h-11" onClick={() => void q.refetch()}>
            {t("common.retry")}
          </Button>
        )}
      </div>
    );
  }
  const d = q.data;
  const time = new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(d.as_of));
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5 text-xs text-muted-foreground">
          <p>{t("common.period", { from: d.from, to: d.to })}</p>
          {window === "current_fy" && d.fy ? (
            <p>{t("common.financialYear", { fy: d.fy })}</p>
          ) : null}
          <p>{t("common.asOf", { time })}</p>
        </div>
        <Button variant="outline" className="min-h-11" onClick={() => download(csvName, csv())}>
          {t("common.export")}
        </Button>
      </div>
      {children}
    </div>
  );
}

function OrdersTab({ window }: { window: ReportWindow }) {
  const t = useTranslations("adminReports");
  const locale = useLocale() as Loc;
  const q = useOrdersReport(window);
  const d = q.data;
  const unit = t(d?.bucket === "month" ? "common.perMonth" : "common.perDay");
  const mode = (m: string) =>
    t.has(`orders.modeNames.${m}` as never) ? t(`orders.modeNames.${m}` as never) : m;
  const nf = new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN");
  return (
    <Frame
      q={q}
      window={window}
      csvName={`reports-orders-${window}.csv`}
      csv={() => (d ? ordersCsv(d) : "")}
    >
      {d ? (
        <>
          <Section title={t("orders.placedTitle")}>
            {hasOrders(d) ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Metric label={t("orders.placed")} value={nf.format(d.orders_placed)} />
                  <Metric label={t("orders.cod")} value={nf.format(d.orders_cod)} />
                  <Metric label={t("orders.prepaid")} value={nf.format(d.orders_prepaid)} />
                  <Metric
                    label={t("orders.itemValue")}
                    value={formatPaise(d.item_value_paise, locale)}
                    hint={t("orders.itemValueHint")}
                  />
                </div>
                <SeriesBlock
                  series={d.series}
                  bucket={d.bucket}
                  locale={locale}
                  name={t("orders.seriesChart", { unit })}
                  valueLabel={t("orders.seriesValue")}
                />
              </>
            ) : (
              <NoData />
            )}
          </Section>

          <Section title={t("orders.deliveryTitle")}>
            {hasDelivery(d) ? (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th scope="col" className="py-1 pr-3 font-medium">
                      {t("orders.mode")}
                    </th>
                    <th scope="col" className="py-1 pr-3 text-right font-medium">
                      {t("orders.delivered")}
                    </th>
                    <th scope="col" className="py-1 text-right font-medium">
                      {t("orders.medianHours")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {d.delivered_by_mode.map((m) => (
                    <tr key={m.mode} className="border-b last:border-0">
                      <th scope="row" className="py-1.5 pr-3 text-left font-medium">
                        {mode(m.mode)}
                      </th>
                      <td className="py-1.5 pr-3 text-right tabular-nums">
                        {nf.format(m.delivered)}
                      </td>
                      <td className="py-1.5 text-right tabular-nums">{m.median_hours ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <NoData />
            )}
          </Section>

          <Section title={t("orders.failuresTitle")}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Card className="space-y-1 p-3">
                <p className="text-sm font-medium">{t("orders.failed")}</p>
                {d.failed_by_mode.length > 0 ? (
                  <ul className="text-sm">
                    {d.failed_by_mode.map((f) => (
                      <li key={f.mode} className="flex justify-between gap-2">
                        <span>{mode(f.mode)}</span>
                        <span className="tabular-nums">{nf.format(f.failed)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">{t("orders.failedNone")}</p>
                )}
              </Card>
              <Metric
                label={t("orders.codesLocked")}
                value={nf.format(d.codes_locked_now)}
                hint={t("orders.codesLockedHint")}
              />
            </div>
          </Section>

          <Section title={t("orders.cancelTitle")}>
            {hasCancellations(d) ? (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Metric label={t("orders.confirmed")} value={nf.format(d.shipments_confirmed)} />
                  <Metric label={t("orders.cancelled")} value={nf.format(d.shipments_cancelled)} />
                  <Metric
                    label={t("orders.cancelRate")}
                    value={formatPct(d.cancellation_rate_pct, locale) ?? "-"}
                  />
                </div>
                <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                  <dt className="font-medium">{t("orders.cancelledBy")}</dt>
                  {(["customer", "seller", "system", "admin"] as const).map((k) => (
                    <dd key={k} className="tabular-nums">
                      {t(`orders.by.${k}`)}: {nf.format(d.cancelled_by[k])}
                    </dd>
                  ))}
                </dl>
              </>
            ) : (
              <NoData />
            )}
          </Section>
        </>
      ) : null}
    </Frame>
  );
}

function SupplyTab({ window }: { window: ReportWindow }) {
  const t = useTranslations("adminReports");
  const locale = useLocale() as Loc;
  const q = useSupplyReport(window);
  const d = q.data;
  const unit = t(d?.bucket === "month" ? "common.perMonth" : "common.perDay");
  const nf = new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN");
  const segTotal = d ? d.sellers_by_segment.A + d.sellers_by_segment.B + d.sellers_by_segment.C : 0;
  return (
    <Frame
      q={q}
      window={window}
      csvName={`reports-supply-${window}.csv`}
      csv={() => (d ? supplyCsv(d) : "")}
    >
      {d ? (
        <>
          <Section title={t("supply.sellersTitle")}>
            {segTotal > 0 || d.active_sellers > 0 || d.live_products > 0 ? (
              <>
                <p className="text-xs text-muted-foreground">
                  {t("supply.segmentTitle")}: {t("common.snapshot")}
                </p>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  <Metric label={t("supply.segmentA")} value={nf.format(d.sellers_by_segment.A)} />
                  <Metric label={t("supply.segmentB")} value={nf.format(d.sellers_by_segment.B)} />
                  <Metric label={t("supply.segmentC")} value={nf.format(d.sellers_by_segment.C)} />
                  <Metric
                    label={t("supply.active")}
                    value={nf.format(d.active_sellers)}
                    hint={t("supply.activeHint")}
                  />
                  <Metric label={t("supply.liveProducts")} value={nf.format(d.live_products)} />
                </div>
              </>
            ) : (
              <NoData />
            )}
          </Section>
          <Section title={t("supply.queueTitle")}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Metric label={t("supply.inReview")} value={nf.format(d.listings_in_review)} />
              <Metric label={t("supply.rejected")} value={nf.format(d.listings_rejected)} />
            </div>
          </Section>
          <Section title={t("supply.customersTitle")}>
            {d.new_customers_total > 0 ? (
              <>
                <Metric label={t("supply.customers")} value={nf.format(d.new_customers_total)} />
                <SeriesBlock
                  series={d.new_customers}
                  bucket={d.bucket}
                  locale={locale}
                  name={t("supply.customersChart", { unit })}
                  valueLabel={t("supply.customersValue")}
                />
              </>
            ) : (
              <NoData />
            )}
          </Section>
        </>
      ) : null}
    </Frame>
  );
}

function ServiceTab({ window }: { window: ReportWindow }) {
  const t = useTranslations("adminReports");
  const locale = useLocale() as Loc;
  const q = useServiceReport(window);
  const d = q.data;
  const nf = new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN");
  const anySupport = d
    ? d.tickets_opened + d.tickets_open_now + d.grievances_received + d.grievances_open_now > 0
    : false;
  return (
    <Frame
      q={q}
      window={window}
      csvName={`reports-service-${window}.csv`}
      csv={() => (d ? serviceCsv(d) : "")}
    >
      {d ? (
        <>
          <Section title={t("service.supportTitle")}>
            {anySupport ? (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Metric label={t("service.ticketsOpened")} value={nf.format(d.tickets_opened)} />
                <Metric
                  label={t("service.ticketsOpen")}
                  value={nf.format(d.tickets_open_now)}
                  hint={t("common.snapshot")}
                />
                <Metric
                  label={t("service.grievancesReceived")}
                  value={nf.format(d.grievances_received)}
                />
                <Metric
                  label={t("service.grievancesOpen")}
                  value={nf.format(d.grievances_open_now)}
                  hint={t("common.snapshot")}
                />
              </div>
            ) : (
              <NoData />
            )}
            <h3 className="pt-2 text-sm font-medium">{t("service.breachesTitle")}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Metric label={t("service.ackOverdue")} value={nf.format(d.breaches.ack_overdue)} />
              <Metric
                label={t("service.resolveOverdue")}
                value={nf.format(d.breaches.resolve_overdue)}
              />
            </div>
          </Section>
          <Section title={t("service.searchTitle")}>
            {hasSearches(d) ? (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Metric label={t("service.searches")} value={nf.format(d.searches)} />
                  <Metric label={t("service.zero")} value={nf.format(d.searches_zero_result)} />
                  <Metric
                    label={t("service.zeroRate")}
                    value={formatPct(d.zero_result_pct, locale) ?? "-"}
                  />
                </div>
                {d.searches_log_from ? (
                  <p className="text-xs text-muted-foreground">
                    {t("service.logFrom", {
                      date: new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
                        dateStyle: "medium",
                        timeZone: "Asia/Kolkata",
                      }).format(new Date(d.searches_log_from)),
                    })}
                  </p>
                ) : null}
              </>
            ) : (
              <NoData />
            )}
          </Section>
        </>
      ) : null}
    </Frame>
  );
}

function NotMeasured() {
  const t = useTranslations("adminReports");
  return (
    <Card className="space-y-2 p-4">
      <h2 className="text-base font-semibold">{t("notMeasured.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("notMeasured.intro")}</p>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {(["onTime", "modes", "returns", "gmv"] as const).map((k) => (
          <li key={k}>{t(`notMeasured.${k}`)}</li>
        ))}
      </ul>
    </Card>
  );
}

export function ReportsView() {
  const t = useTranslations("adminReports");
  const [window, setWindow] = useState<ReportWindow>("last_30d");
  const [tab, setTab] = useState<ReportTab>("orders");
  return (
    <div className="space-y-6">
      <div role="group" aria-label={t("window.label")} className="flex flex-wrap gap-1">
        {REPORT_WINDOWS.map((w) => (
          <Button
            key={w.value}
            variant={w.value === window ? "default" : "outline"}
            className="min-h-11"
            aria-pressed={w.value === window}
            onClick={() => setWindow(w.value)}
          >
            {t(w.labelKey as never)}
          </Button>
        ))}
      </div>
      <div role="tablist" aria-label={t("tabs.label")} className="flex flex-wrap gap-2">
        {REPORT_TABS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn(
              "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
              tab === k
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background",
            )}
          >
            {t(`tabs.${k}`)}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === "orders" ? <OrdersTab window={window} /> : null}
        {tab === "supply" ? <SupplyTab window={window} /> : null}
        {tab === "service" ? <ServiceTab window={window} /> : null}
      </div>
      <NotMeasured />
    </div>
  );
}
