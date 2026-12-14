import { Button, Card } from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { getReportSnapshot, REPORT_WINDOWS, type DeliveryMode, type ReportWindow } from "./mock";

function MetricCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="space-y-1 p-3 text-center">
      <p className="text-xl font-semibold tabular-nums">{value}</p>
      <p className="text-sm text-muted-foreground">{label}</p>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </Card>
  );
}

function DeliveryModeCard({
  mode,
  orders,
  onTimePct,
  avgDeliveryHours,
}: {
  mode: DeliveryMode;
  orders: number;
  onTimePct: number;
  avgDeliveryHours: number;
}) {
  const t = useTranslations("adminReports");
  return (
    <Card className="space-y-2 p-3">
      <h3 className="text-sm font-semibold">{t(`delivery.mode.${mode}` as never)}</h3>
      <dl className="grid grid-cols-3 gap-2 text-center">
        <div>
          <dt className="text-xs text-muted-foreground">{t("delivery.orders")}</dt>
          <dd className="text-lg font-semibold tabular-nums">{orders}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t("delivery.onTimePct")}</dt>
          <dd className="text-lg font-semibold tabular-nums">{onTimePct.toFixed(1)}%</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t("delivery.avgHours")}</dt>
          <dd className="text-lg font-semibold tabular-nums">{avgDeliveryHours.toFixed(1)}h</dd>
        </div>
      </dl>
    </Card>
  );
}

export function ReportsView() {
  const t = useTranslations("adminReports");
  const [window, setWindow] = useState<ReportWindow>("last_30d");
  const snapshot = getReportSnapshot(window);

  return (
    <div className="space-y-6">
      <p className="rounded-md border border-dashed border-muted-foreground/40 bg-muted/40 p-2 text-sm text-muted-foreground">
        {t("placeholderNotice")}
      </p>

      <div role="group" aria-label={t("window.label")} className="flex gap-1">
        {REPORT_WINDOWS.map((w) => (
          <Button
            key={w.value}
            variant={w.value === window ? "default" : "outline"}
            aria-pressed={w.value === window}
            onClick={() => setWindow(w.value)}
          >
            {t(w.labelKey as never)}
          </Button>
        ))}
      </div>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t("delivery.title")}</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {snapshot.deliveryByMode.map((d) => (
            <DeliveryModeCard key={d.mode} {...d} />
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t("funnel.title")}</h2>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <MetricCard label={t("funnel.placed")} value={String(snapshot.funnel.placed)} />
          <MetricCard label={t("funnel.confirmed")} value={String(snapshot.funnel.confirmed)} />
          <MetricCard label={t("funnel.delivered")} value={String(snapshot.funnel.delivered)} />
          <MetricCard
            label={t("funnel.cancellationPct")}
            value={`${snapshot.funnel.cancellationPct.toFixed(1)}%`}
          />
          <MetricCard
            label={t("funnel.returnPct")}
            value={`${snapshot.funnel.returnPct.toFixed(1)}%`}
          />
          <MetricCard label={t("funnel.rtoPct")} value={`${snapshot.funnel.rtoPct.toFixed(1)}%`} />
        </div>
        <MetricCard label={t("funnel.gmv")} value={formatPaise(snapshot.funnel.gmvPaise, "en")} />
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t("supply.title")}</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <MetricCard
            label={t("supply.activeSellers")}
            value={String(snapshot.sellerSupply.activeSellers)}
          />
          <MetricCard
            label={t("supply.listingsLive")}
            value={String(snapshot.sellerSupply.listingsLive)}
          />
          <MetricCard label={t("supply.segmentA")} value={String(snapshot.sellerSupply.segmentA)} />
          <MetricCard label={t("supply.segmentB")} value={String(snapshot.sellerSupply.segmentB)} />
          <MetricCard label={t("supply.segmentC")} value={String(snapshot.sellerSupply.segmentC)} />
        </div>
      </section>
    </div>
  );
}
