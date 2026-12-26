import type { Locale } from "@korza/i18n";
import { noticesT } from "./notices-t";
import { WEEKDAYS, type PickupHours } from "./pickup-hours";

/** The shop's own pickup hours on the shop page (migration 0234). Plain text, one line a day; renders nothing without hours. */
export function PickupHoursBlock({ hours, locale }: { hours: PickupHours | null; locale: Locale }) {
  if (!hours) return null;
  const t = noticesT(locale);
  return (
    <section aria-labelledby="shop-pickup-hours" className="flex flex-col gap-2 text-sm">
      <h2 id="shop-pickup-hours" className="text-base font-semibold">
        {t("shopPickup.title")}
      </h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {WEEKDAYS.filter((d) => hours[d]).map((d) => (
          <div key={d} className="contents">
            <dt className="text-muted-foreground">{t(`shopPickup.day.${d}`)}</dt>
            <dd className="[overflow-wrap:anywhere]">{hours[d]}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground">{t("shopPickup.note")}</p>
    </section>
  );
}
