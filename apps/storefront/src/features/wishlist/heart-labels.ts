import type { Locale } from "@korza/i18n";
import { localePath } from "../catalog/paths";
import type { HeartLabels } from "./heart";
import { wishlistT } from "./wishlist-t";

/** The translated strings one heart needs (a client component gets them as props; it loads no message catalogue). */
export function heartLabels(
  locale: Locale,
  title: string,
): { labels: HeartLabels; loginPath: string } {
  const t = wishlistT(locale);
  return {
    labels: {
      label: t("heart.label", { title }),
      text: t("heart.text"),
      announceSaved: t("heart.announceSaved"),
      announceRemoved: t("heart.announceRemoved"),
      error: t("heart.error"),
      full: t("heart.full"),
    },
    loginPath: localePath(locale, "/login"),
  };
}
