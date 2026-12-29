import { formatPaise } from "@korza/shared";
import type { Locale } from "@korza/i18n";
import { Alert, Card } from "@korza/ui";
import type { ReturnsT } from "./returns-t";
import { DestinationForm } from "./destination-form";
import { maskedTail, type RefundDestination } from "./destination";

const METHODS: Record<string, string> = { upi: "UPI", imps: "IMPS", neft: "NEFT" };

function day(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso + (iso.length === 10 ? "T00:00:00+05:30" : "")));
}

/**
 * The "Where to send your refund" section of a cash-on-delivery return. A prepaid return, a closed one, or a failed read shows nothing
 * (the refund goes back where it came from). Before the check passed it says only what will happen next; no money is promised. Once the money
 * is sent it shows how much, how, when and the reference; the details are then locked.
 */
export function RefundDestinationPanel({
  returnId,
  d,
  t,
  locale = "en",
}: {
  returnId: string;
  d: RefundDestination | null;
  t: ReturnsT;
  locale?: Locale;
}) {
  if (!d || !d.applies) return null;
  const sent = d.refund?.stage === "sent" ? d.refund : null;
  if (d.state === "closed" && !sent) return null;
  const money = (p: number) => formatPaise(p, locale);
  return (
    <section
      aria-labelledby="ret-destination"
      className="flex flex-col gap-2"
      data-testid="return-destination"
    >
      <h2 id="ret-destination" className="text-lg font-semibold">
        {t("destination.heading")}
      </h2>
      {sent ? (
        <Card className="flex flex-col gap-2 p-4" data-testid="destination-sent">
          <p className="font-medium">
            {sent.amountPaise !== null
              ? t("destination.sent", { amount: money(sent.amountPaise) })
              : t("destination.sentNoAmount")}
          </p>
          <p className="text-sm text-muted-foreground">
            {[
              sent.method ? (METHODS[sent.method] ?? sent.method.toUpperCase()) : null,
              sent.transferDate ? day(sent.transferDate, locale) : null,
              d.last4 ? t("destination.sentTo", { tail: maskedTail(d.last4) }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {sent.utr ? (
            <p className="text-sm text-muted-foreground">
              {t("destination.sentReference", { reference: sent.utr })}
            </p>
          ) : null}
        </Card>
      ) : d.state === "not_yet" ? (
        <p className="text-sm text-muted-foreground">{t("destination.notYet")}</p>
      ) : (
        <>
          {d.refund?.stage === "could_not_pay" ? (
            <Alert variant="error">{t("destination.couldNotPay")}</Alert>
          ) : d.state === "needed" ? (
            <p className="text-sm text-muted-foreground">{t("destination.intro")}</p>
          ) : d.refund?.stage === "with_us" ? (
            <p className="text-sm text-muted-foreground" data-testid="destination-with-us">
              {d.refund.amountPaise !== null
                ? t("destination.withUsAmount", { amount: money(d.refund.amountPaise) })
                : t("destination.withUs")}
            </p>
          ) : null}
          <DestinationForm returnId={returnId} d={d} />
        </>
      )}
    </section>
  );
}
