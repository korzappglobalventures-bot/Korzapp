import { Card } from "@korza/ui";
import type { Locale } from "@korza/i18n";
import type { OrdersT } from "./orders-t";
import type { RiderTracking } from "./rider-tracking";

/** Where the rider is, in plain words: status, the rider's first name, the partner's tracking link and the steps so far. */
export function RiderTrackingView({
  items,
  t,
  locale,
}: {
  items: { sellerName: string; tracking: RiderTracking }[];
  t: OrdersT;
  locale: Locale;
}) {
  if (items.length === 0) return null;
  const tt = t as unknown as (k: string, v?: Record<string, string>) => string;
  const known = ["booked", "assigned", "picked_up", "out_for_delivery", "delivered", "delayed"];
  const label = (s: string) => tt(`riderTracking.step.${known.includes(s) ? s : "unknown"}`);
  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
      timeZone: "Asia/Kolkata",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  return (
    <section aria-labelledby="rider-tracking-heading" className="flex flex-col gap-2">
      <h2 id="rider-tracking-heading" className="text-lg font-semibold">
        {tt("riderTracking.heading")}
      </h2>
      <ul className="flex flex-col gap-2">
        {items.map(({ sellerName, tracking }) => (
          <li key={tracking.shipmentId}>
            <Card className="flex flex-col gap-2 p-4">
              <p className="font-medium">{sellerName}</p>
              <p>
                {tracking.tracking
                  ? tt("riderTracking.now", { status: label(tracking.tracking.status) })
                  : tt("riderTracking.waiting")}
              </p>
              {tracking.tracking?.riderLabel ? (
                <p className="text-sm text-muted-foreground">
                  {tt("riderTracking.rider", { name: tracking.tracking.riderLabel })}
                </p>
              ) : null}
              {tracking.tracking?.trackingUrl ? (
                <a
                  href={tracking.tracking.trackingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center text-primary underline"
                >
                  {tt("riderTracking.link")}
                </a>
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
