import { Card, ErrorState, Skeleton, cn, useDelayed } from "@korza/ui";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { usePerformance } from "./hooks";
import { PERFORMANCE_WINDOWS, type Performance, type PerformanceWindow } from "./schema";

function dayText(day: string, locale: "en" | "hi"): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))));
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string | undefined }) {
  return (
    <div className="space-y-1 rounded-2xl border border-border bg-card p-4">
      <p className="text-sm font-medium text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function Tiles({ p }: { p: Performance }) {
  const t = useTranslations("wave3Seller");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const onTime = p.on_time;
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {t("performance.range", {
          from: dayText(p.from_day, locale),
          to: dayText(p.to_day, locale),
        })}
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Tile label={t("performance.orders")} value={String(p.orders)} />
        <Tile label={t("performance.delivered")} value={String(p.delivered)} />
        <Tile label={t("performance.cancelled")} value={String(p.cancelled)} />
        <Tile label={t("performance.returns")} value={String(p.returns)} />
        {onTime.available && onTime.on_time !== null ? (
          <Tile
            label={t("performance.onTime")}
            value={t("performance.onTimeValue", {
              onTime: onTime.on_time,
              total: onTime.delivered_with_promise,
            })}
            hint={t("performance.onTimeHint")}
          />
        ) : (
          <Tile
            label={t("performance.onTime")}
            value={t("performance.notAvailable")}
            hint={t("performance.onTimeMissing")}
          />
        )}
        {p.reviews.count > 0 && p.reviews.average !== null ? (
          <Tile
            label={t("performance.reviews")}
            value={t("performance.reviewsValue", {
              average: p.reviews.average.toFixed(1),
              count: p.reviews.count,
            })}
          />
        ) : (
          <Tile
            label={t("performance.reviews")}
            value={t("performance.noReviews")}
            hint={t("performance.noReviewsHint")}
          />
        )}
      </div>
    </>
  );
}

/** /performance (migration 0232): plain counts for the last 7, 30 or 90 days. No target, grade or ranking is shown, because none is defined. */
export function PerformanceView() {
  const t = useTranslations("wave3Seller");
  const [windowDays, setWindowDays] = useState<PerformanceWindow>(30);
  const q = usePerformance(windowDays);
  const showSkeleton = useDelayed(q.isPending);

  return (
    <div className="space-y-4">
      <div role="group" aria-label={t("performance.windowLabel")} className="flex flex-wrap gap-2">
        {PERFORMANCE_WINDOWS.map((w) => (
          <button
            key={w}
            type="button"
            aria-pressed={w === windowDays}
            onClick={() => setWindowDays(w)}
            className={cn(
              "min-h-11 rounded-full border px-4 text-sm font-medium",
              w === windowDays
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card hover:bg-accent",
            )}
          >
            {t("performance.window", { days: w })}
          </button>
        ))}
      </div>
      {q.isError ? (
        q.error.message === "not_found" ? (
          <Card className="p-4" role="status">
            <p>{t("performance.notFound")}</p>
          </Card>
        ) : (
          <ErrorState
            headingLevel={2}
            title={t("performance.errorTitle")}
            hint={t("performance.errorHint")}
            retryLabel={t("performance.retry")}
            onRetry={() => void q.refetch()}
            retrying={q.isFetching}
          />
        )
      ) : q.isPending ? (
        <div aria-busy="true" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {showSkeleton
            ? [0, 1, 2, 3, 4, 5].map((i) => (
                <Skeleton key={i} className="h-24 w-full rounded-2xl" />
              ))
            : null}
        </div>
      ) : (
        <Tiles p={q.data} />
      )}
      <Card className="p-4">
        <p className="text-sm text-muted-foreground">{t("performance.note")}</p>
      </Card>
    </div>
  );
}
