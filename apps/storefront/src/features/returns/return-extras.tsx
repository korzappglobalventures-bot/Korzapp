import { formatPaise } from "@korza/shared";
import type { Locale } from "@korza/i18n";
import { Alert, Card } from "@korza/ui";
import { refundView } from "./core";
import type { ReturnsT } from "./returns-t";
import type { ReturnDetail, ReturnRider } from "./types";

function fmt(iso: string, locale: Locale, time: boolean): string {
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    ...(time ? { timeStyle: "short" as const } : {}),
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

/** The code the customer shows at hand-over. The page is private and uncached; the code is rendered only, never logged or stored. */
export function PickupCodePanel({
  r,
  t,
  locale,
}: {
  r: Pick<ReturnDetail, "pickupCode" | "customerChoice">;
  t: ReturnsT;
  locale: Locale;
}) {
  const c = r.pickupCode;
  if (!c) return null;
  // The database returns `locked_until` only while the lock is still in force.
  const locked = c.lockedUntil !== null;
  return (
    <section aria-labelledby="ret-code" className="flex flex-col gap-2" data-testid="return-code">
      <h2 id="ret-code" className="text-lg font-semibold">
        {t("pickupCode.heading")}
      </h2>
      <Card className="flex flex-col items-center gap-2 px-4 py-5">
        <p
          className="font-mono text-4xl font-bold tracking-[0.3em]"
          aria-label={c.code.split("").join(" ")}
        >
          {c.code}
        </p>
        <p className="text-center text-sm text-muted-foreground">
          {r.customerChoice === "dropoff"
            ? t("pickupCode.dropoffHelp")
            : t("pickupCode.pickupHelp")}
        </p>
        {locked && c.lockedUntil ? (
          <Alert variant="info">
            {t("pickupCode.locked", { time: fmt(c.lockedUntil, locale, true) })}
          </Alert>
        ) : c.attemptsLeft !== null && c.attemptsLeft <= 2 ? (
          <p className="text-sm text-muted-foreground">
            {t("pickupCode.attemptsLeft", { count: c.attemptsLeft })}
          </p>
        ) : null}
      </Card>
    </section>
  );
}

/** The Refund section: built only from the `refund` object and the status; a date is shown only when the database gave one. */
export function RefundPanel({
  r,
  t,
  locale,
}: {
  r: Pick<ReturnDetail, "refund" | "status">;
  t: ReturnsT;
  locale: Locale;
}) {
  const v = refundView(r.refund, r.status);
  if (v.kind === "hidden") return null;
  const money = (p: number) => formatPaise(p, locale);
  let body: string;
  let extra: string | null = null;
  switch (v.kind) {
    case "starts_after_check":
      body = t("refund.startsAfterCheck");
      break;
    case "on_its_way":
      body =
        v.amountPaise !== null
          ? t("refund.onItsWay", { amount: money(v.amountPaise) })
          : t("refund.onItsWayNoAmount");
      extra = v.dueAt ? t("refund.expectedBy", { date: fmt(v.dueAt, locale, false) }) : null;
      break;
    case "done":
      body =
        v.amountPaise === null
          ? t("refund.doneNoAmount")
          : v.processedAt
            ? t("refund.done", {
                amount: money(v.amountPaise),
                date: fmt(v.processedAt, locale, false),
              })
            : t("refund.doneNoDate", { amount: money(v.amountPaise) });
      break;
    default:
      body = t("refund.looking");
  }
  return (
    <section
      aria-labelledby="ret-refund"
      className="flex flex-col gap-2"
      data-testid="return-refund"
    >
      <h2 id="ret-refund" className="text-lg font-semibold">
        {t("refund.heading")}
      </h2>
      <Card className="flex flex-col gap-1 px-4 py-3">
        <p>{body}</p>
        {extra ? <p className="text-sm text-muted-foreground">{extra}</p> : null}
      </Card>
    </section>
  );
}

/** A rider is collecting the parcel (HYPERLOCAL returns). Only what the customer needs: the stage, the rider's first name and the tracking link. */
export function RiderPickupLine({ rider, t }: { rider: ReturnRider | null; t: ReturnsT }) {
  if (!rider || rider.status === "cancelled" || rider.status === "failed") return null;
  return (
    <section aria-labelledby="ret-rider" className="flex flex-col gap-2" data-testid="return-rider">
      <h2 id="ret-rider" className="text-lg font-semibold">
        {t("riderPickup.heading")}
      </h2>
      <Card className="flex flex-col gap-1 px-4 py-3 text-sm">
        <p className="font-medium">{t(`riderPickup.status.${rider.status}` as never)}</p>
        {rider.riderLabel ? <p>{t("riderPickup.rider", { name: rider.riderLabel })}</p> : null}
        {rider.trackingUrl ? (
          <a
            className="underline"
            href={rider.trackingUrl}
            target="_blank"
            rel="noreferrer noopener"
          >
            {t("riderPickup.track")}
          </a>
        ) : null}
        <p className="text-muted-foreground">{t("riderPickup.keepCode")}</p>
      </Card>
    </section>
  );
}
