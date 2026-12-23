import { formatPaise } from "@korza/shared";
import {
  Button,
  Card,
  ChartData,
  FilterPills,
  Skeleton,
  Tabs,
  cn,
  formatDate,
  humaniseCode,
  useDelayed,
} from "@korza/ui";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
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

/** The one metric look in the admin app: label above, number below, left aligned (admin-platform-15). */
function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="space-y-1 p-3">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-xl font-semibold tabular-nums">{value}</p>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </Card>
  );
}

/**
 * Every state of a report tab (loading, error, no access, loaded) starts at this height, so switching or loading a
 * tab does not move the page (admin-platform-9).
 */
const TAB_MIN_HEIGHT = "min-h-[32rem]";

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
  const nf = new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN");
  const points = series.map((p) => ({
    label: periodLabel(p.period, bucket, locale),
    value: p.value,
  }));
  const best = points.reduce<(typeof points)[number] | null>(
    (b, p) => (!b || p.value > b.value ? p : b),
    null,
  );
  const summary = best ? t("common.peak", { name: best.label, value: nf.format(best.value) }) : "";
  return (
    <div className="space-y-2">
      <Suspense fallback={<Skeleton className="h-48 w-full" />}>
        <SeriesChart points={points} name={`${name}. ${summary}`} valueLabel={valueLabel} />
      </Suspense>
      {/* The same "Show the numbers" control as the dashboard charts (admin-platform-15). */}
      <ChartData
        summary={summary}
        caption={name}
        toggle={t("common.showNumbers")}
        columns={[t("common.periodColumn"), valueLabel]}
        rows={points.map((p) => [p.label, nf.format(p.value)])}
      />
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
    return (
      <Skeleton
        className={cn(TAB_MIN_HEIGHT, "w-full", !slow && "invisible")}
        aria-label={t("common.loading")}
      />
    );
  if (q.isError || !q.data) {
    return (
      <div className={TAB_MIN_HEIGHT}>
        <DeskQueryError
          error={q.error}
          title={t("common.error")}
          onRetry={() => void q.refetch()}
        />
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
    <div className={cn("space-y-6", TAB_MIN_HEIGHT)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5 text-sm text-muted-foreground">
          <p>
            {t("common.period", {
              from: formatDate(d.from, locale),
              to: formatDate(d.to, locale),
            })}
          </p>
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
    t.has(`orders.modeNames.${m}` as never) ? t(`orders.modeNames.${m}` as never) : humaniseCode(m);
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
                      <td className="py-1.5 text-right tabular-nums">{m.median_hours ?? "—"}</td>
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
                    value={formatPct(d.cancellation_rate_pct, locale) ?? "—"}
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
                    value={formatPct(d.zero_result_pct, locale) ?? "—"}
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

export function ReportsView() {
  const t = useTranslations("adminReports");
  const [window, setWindow] = useState<ReportWindow>("last_30d");
  const [tab, setTab] = useState<ReportTab>("orders");
  return (
    <div className="space-y-4">
      <FilterPills
        label={t("window.label")}
        options={REPORT_WINDOWS.map((w) => ({ value: w.value, label: t(w.labelKey as never) }))}
        value={window}
        onValueChange={setWindow}
      />
      <Tabs
        label={t("tabs.label")}
        tabs={REPORT_TABS.map((k) => ({ value: k, label: t(`tabs.${k}`) }))}
        value={tab}
        onValueChange={setTab}
      >
        {tab === "orders" ? <OrdersTab window={window} /> : null}
        {tab === "supply" ? <SupplyTab window={window} /> : null}
        {tab === "service" ? <ServiceTab window={window} /> : null}
      </Tabs>
    </div>
  );
}
