import { useTranslations } from "use-intl";

/** A waiting time in words: hours up to two days, then days ("13 days", never "310h"). */
export function useAgeText() {
  const t = useTranslations("adminDashboard.age");
  return (hours: number) => {
    if (hours < 1) return t("underHour");
    if (hours < 48) return t("hours", { count: Math.round(hours) });
    return t("days", { count: Math.floor(hours / 24) });
  };
}
