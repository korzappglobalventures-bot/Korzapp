import { Card } from "@korza/ui";
import type { Locale } from "@korza/i18n";
import { noticesT } from "../seller-notices/notices-t";
import type { DeliveryEta } from "./delivery-eta";

/** "Expected between 4:00 pm and 6:00 pm" for each shop that entered a window (migration 0236). Plain words, not a promise. */
export function DeliveryEtaView({
  items,
  locale,
}: {
  items: { sellerName: string; eta: DeliveryEta }[];
  locale: Locale;
}) {
  if (items.length === 0) return null;
  const t = noticesT(locale);
  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
      timeZone: "Asia/Kolkata",
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(iso));
  return (
    <section aria-labelledby="delivery-eta-heading" className="flex flex-col gap-2">
      <h2 id="delivery-eta-heading" className="text-lg font-semibold">
        {t("deliveryEta.heading")}
      </h2>
      <ul className="flex flex-col gap-2">
        {items.map(({ sellerName, eta }) => (
          <li key={eta.shipmentId}>
            <Card className="flex flex-col gap-1 p-4">
              <p className="font-medium">{sellerName}</p>
              <p>{t("deliveryEta.line", { from: when(eta.from), to: when(eta.to) })}</p>
              <p className="text-sm text-muted-foreground">{t("deliveryEta.note")}</p>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}
