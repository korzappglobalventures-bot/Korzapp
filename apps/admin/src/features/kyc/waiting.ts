import { useTranslations } from "use-intl";

/** Whole hours from an ISO time until now (never negative). */
export function hoursSince(iso: string, now: Date = new Date()): number {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return 0;
  return Math.max(0, Math.floor((now.getTime() - t) / 3_600_000));
}

/**
 * How long something has waited, in words staff read at a glance (backlog people-catalog-23): "Under an hour",
 * "5 hours", "2 days". Days from 24 hours on, so a queue never shows "310h".
 */
export function useWaitingLabel() {
  const t = useTranslations("onboarding");
  return (hours: number): string => {
    if (hours < 1) return t("kyc.waiting.underHour");
    if (hours < 24) return t("kyc.waiting.hours", { count: hours });
    return t("kyc.waiting.days", { count: Math.floor(hours / 24) });
  };
}
