import type { Locale } from "@korza/i18n";
import { formatDay, noticesT } from "./notices-t";

/** "This shop is on holiday" notice for the shop page and product page (migration 0233). Plain text only; listings stay visible. */
export function HolidayNotice({
  holiday,
  locale,
}: {
  holiday: { fromDay: string; toDay: string; message: string | null } | null;
  locale: Locale;
}) {
  if (!holiday) return null;
  const t = noticesT(locale);
  return (
    <div
      role="status"
      className="flex flex-col gap-1 rounded-xl border border-border bg-muted/40 p-3 text-sm"
    >
      <p className="font-semibold">{t("shopHoliday.title")}</p>
      <p>
        {t("shopHoliday.range", {
          from: formatDay(holiday.fromDay, locale),
          to: formatDay(holiday.toDay, locale),
        })}
      </p>
      {holiday.message ? <p className="[overflow-wrap:anywhere]">{holiday.message}</p> : null}
    </div>
  );
}
