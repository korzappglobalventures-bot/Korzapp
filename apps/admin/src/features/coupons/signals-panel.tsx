import { Button, Card, Skeleton } from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { useAbuseSignals } from "./hooks";

/** Counts only: how many tries and refusals, and which coupons are being redeemed fast. Never who. Read on demand. */
export function SignalsPanel() {
  const t = useTranslations("adminCoupons");
  const [open, setOpen] = useState(false);
  const q = useAbuseSignals(open);
  const s = q.data;
  return (
    <section aria-label={t("signals.title")} className="space-y-3">
      <Button variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {open ? t("signals.hide") : t("signals.show")}
      </Button>
      {open ? (
        <Card className="space-y-3 p-4">
          <h2 className="text-base font-semibold">{t("signals.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("signals.intro")}</p>
          {q.isPending ? <Skeleton className="h-24 w-full" /> : null}
          {q.isError ? (
            <DeskQueryError
              error={q.error}
              title={t("signals.error")}
              headingLevel={3}
              onRetry={() => void q.refetch()}
              retrying={q.isFetching}
            />
          ) : null}
          {s ? (
            <>
              <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                {(
                  [
                    ["triesHour", s.tries.tries_hour],
                    ["refusedHour", s.tries.refused_hour],
                    ["atLimit", s.tries.at_limit_hour],
                    ["refusedDay", s.tries.refused_day],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-muted-foreground">{t(`signals.${k}` as never)}</dt>
                    <dd className="text-lg font-semibold">{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-sm text-muted-foreground">
                {t("signals.limits", {
                  perMinute: s.limits.per_minute,
                  perHour: s.limits.failures_per_hour,
                  hours: s.limits.retention_hours,
                })}
              </p>
              <p className="text-sm text-muted-foreground">
                {s.burst_per_hour === null
                  ? t("signals.noBurstRule")
                  : t("signals.burstRule", { n: s.burst_per_hour })}
              </p>
              {s.coupons.length === 0 ? (
                <p>{t("signals.noRedemptions")}</p>
              ) : (
                <ul className="space-y-2">
                  {s.coupons.map((c) => (
                    <li key={c.coupon_id} className="rounded-md border p-2 text-sm">
                      <span className="font-semibold">{c.code}</span>
                      {c.burst ? (
                        <span className="ml-2 rounded bg-destructive/10 px-1.5 py-0.5 text-destructive">
                          {t("signals.burst")}
                        </span>
                      ) : null}
                      <div>
                        {t("signals.row", {
                          hour: c.redemptions_hour,
                          day: c.redemptions_day,
                          people: c.people_day,
                        })}
                        {c.budget_paise !== null && c.used_pct !== null
                          ? ` · ${t("signals.budget", { used: formatPaise(c.used_paise, "en"), total: formatPaise(c.budget_paise, "en"), pct: c.used_pct })}`
                          : ""}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : null}
        </Card>
      ) : null}
    </section>
  );
}
