import { Card } from "@korza/ui";
import type { Locale } from "@korza/i18n";
import { shipmentNextKey } from "./next-step";
import { closeStepGaps } from "./timeline-steps";
import type { OrdersT } from "./orders-t";
import type { OrderTimeline } from "./tracking-api";

function formatDate(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

/**
 * Per-shipment progress built only from recorded events (migration 0059). A step with no event reads
 * "Not yet" with no date; the status is always text, never colour alone. An ordered list, so a screen
 * reader announces the position. A cancelled shipment shows what happened and then its end.
 */
export function OrderTimelineView({
  timeline,
  t,
  locale,
}: {
  timeline: OrderTimeline;
  t: OrdersT;
  locale: Locale;
}) {
  const step = (key: string) => (t as unknown as (k: string) => string)(`timeline.steps.${key}`);
  return (
    <section aria-labelledby="timeline-heading" className="flex flex-col gap-2">
      <h2 id="timeline-heading" className="text-lg font-semibold">
        {t("timeline.heading")}
      </h2>
      {timeline.shipments.map((s) => {
        const steps = closeStepGaps(s.steps);
        const shown = s.terminal ? steps.filter((x) => x.state === "done") : steps;
        return (
          <Card key={s.shipmentId} className="flex flex-col gap-3 p-4">
            {timeline.shipments.length > 1 || s.sellerName ? (
              <p className="font-medium">{t("timeline.from", { seller: s.sellerName })}</p>
            ) : null}
            <ol className="flex flex-col gap-3">
              {shown.map((x) => (
                <li
                  key={x.key}
                  aria-current={x.state === "current" ? "step" : undefined}
                  className="flex flex-wrap items-baseline justify-between gap-x-3"
                >
                  <span className={x.state === "pending" ? "text-muted-foreground" : "font-medium"}>
                    {step(x.key)}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {x.state === "done" && x.at ? (
                      <>
                        <span className="sr-only">{t("timeline.done")}: </span>
                        <time dateTime={x.at}>{formatDate(x.at, locale)}</time>
                      </>
                    ) : x.state === "done" ? (
                      // Done, but the event was not recorded (a gap closed by closeStepGaps): no date to show.
                      t("timeline.done")
                    ) : x.state === "current" ? (
                      t("timeline.next")
                    ) : (
                      t("timeline.notYet")
                    )}
                  </span>
                </li>
              ))}
              {s.terminal && s.terminalAt ? (
                <li className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-medium">{step("cancelled")}</span>
                  <span className="text-sm text-muted-foreground">
                    <time dateTime={s.terminalAt}>{formatDate(s.terminalAt, locale)}</time>
                  </span>
                </li>
              ) : null}
            </ol>
            {s.terminal ? (
              <p className="text-sm text-muted-foreground">{t("timeline.cancelledNote")}</p>
            ) : timeline.shipments.length > 1 ? (
              <p className="text-sm text-muted-foreground">
                {t(`next.${shipmentNextKey(s) ?? "unknown"}`)}
              </p>
            ) : null}
          </Card>
        );
      })}
      {timeline.refundedAt ? (
        <p className="text-sm">
          {t("timeline.refunded")} ·{" "}
          <time dateTime={timeline.refundedAt}>{formatDate(timeline.refundedAt, locale)}</time>
        </p>
      ) : null}
    </section>
  );
}
