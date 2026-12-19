import { Card } from "@korza/ui";
import type { Locale } from "@korza/i18n";
import { CourierReply } from "./courier-reply";
import type { CourierTracking } from "./courier-tracking";
import type { OrdersT } from "./orders-t";

const KNOWN = [
  "booked",
  "pickup_scheduled",
  "picked_up",
  "in_transit",
  "out_for_delivery",
  "delivery_attempt_failed",
  "delivered",
  "rto_initiated",
  "rto_in_transit",
  "rto_delivered",
  "lost",
  "damaged",
  "delayed",
  "pickup_missed",
];

/** Where the parcel is, in plain words: status, waybill, the courier's link, the steps so far, and a question when a delivery failed. */
export function CourierTrackingView({
  items,
  orderId,
  t,
  locale,
}: {
  items: { sellerName: string; tracking: CourierTracking }[];
  orderId: string;
  t: OrdersT;
  locale: Locale;
}) {
  if (items.length === 0) return null;
  const tt = t as unknown as (k: string, v?: Record<string, string>) => string;
  const label = (s: string) => tt(`courierTracking.step.${KNOWN.includes(s) ? s : "unknown"}`);
  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
      timeZone: "Asia/Kolkata",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  return (
    <section aria-labelledby="courier-tracking-heading" className="flex flex-col gap-2">
      <h2 id="courier-tracking-heading" className="text-lg font-semibold">
        {tt("courierTracking.heading")}
      </h2>
      <ul className="flex flex-col gap-2">
        {items.map(({ sellerName, tracking }) => (
          <li key={tracking.shipmentId}>
            <Card className="flex flex-col gap-2 p-4">
              <p className="font-medium">{sellerName}</p>
              <p>
                {tracking.awb
                  ? tt("courierTracking.now", { status: label(tracking.awb.status) })
                  : tt("courierTracking.waiting")}
              </p>
              {tracking.awb ? (
                <p className="text-sm text-muted-foreground">
                  {tt("courierTracking.waybill", {
                    code: tracking.awb.code,
                    courier: tracking.awb.courierName,
                  })}
                </p>
              ) : null}
              {tracking.awb?.trackingUrl ? (
                <a
                  href={tracking.awb.trackingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center text-primary underline"
                >
                  {tt("courierTracking.link")}
                </a>
              ) : null}
              {tracking.question?.canReply ? (
                <div className="flex flex-col gap-2 rounded-md border border-border p-3">
                  <p className="font-medium">{tt("courierTracking.failedTitle")}</p>
                  <p className="text-sm">
                    {tracking.question.replyBy
                      ? tt("courierTracking.failedHint", { by: when(tracking.question.replyBy) })
                      : tt("courierTracking.failedHintNoTime")}
                  </p>
                  <CourierReply
                    locale={locale}
                    orderId={orderId}
                    shipmentId={tracking.shipmentId}
                  />
                </div>
              ) : null}
              {tracking.events.length > 0 ? (
                <ol className="flex flex-col gap-1 text-sm">
                  {tracking.events.map((e, i) => (
                    <li key={`${e.status}-${e.at}-${i}`}>
                      {label(e.status)}
                      <span className="text-muted-foreground"> · {when(e.at)}</span>
                    </li>
                  ))}
                </ol>
              ) : null}
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}
