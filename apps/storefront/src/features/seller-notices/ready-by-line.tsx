import type { Locale } from "@korza/i18n";
import { getReadyBy } from "./api";
import { formatDay, noticesT } from "./notices-t";

/** A small server-rendered line on the product page for a made-to-order item: "Ready by 12 Jan" (migration 0230). Renders nothing otherwise. */
export async function ReadyByLine({ productId, locale }: { productId: string; locale: Locale }) {
  const r = await getReadyBy(productId);
  if (!r) return null;
  const t = noticesT(locale);
  const text =
    r.from === r.to
      ? t("readyBy.line", { date: formatDay(r.from, locale) })
      : t("readyBy.range", { from: formatDay(r.from, locale), to: formatDay(r.to, locale) });
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="font-medium">{text}</p>
      <p className="text-muted-foreground">{t("readyBy.hint")}</p>
      {r.capacityFullToday ? <p role="status">{t("readyBy.full")}</p> : null}
    </div>
  );
}
