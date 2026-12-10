// Date helpers for list/detail screens. Intl only, no date library. The active locale is
// "en" or "hi"; both render with the Indian regional variant and Asia/Kolkata is left to the
// viewer's timezone (the marketplace is India-only).
export type TimeLocale = "en" | "hi";

const tag = (locale: TimeLocale) => (locale === "hi" ? "hi-IN" : "en-IN");

/** Exact local date and time, e.g. "10 Dec 2026, 4:05 pm". Returns "" for an invalid input. */
export function formatDateTime(iso: string, locale: TimeLocale): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(tag(locale), { dateStyle: "medium", timeStyle: "short" }).format(
    d,
  );
}

const STEPS: ReadonlyArray<[Intl.RelativeTimeFormatUnit, number]> = [
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
];

/** "5 minutes ago" / "yesterday"; falls back to "now" under a minute. `now` is injectable for tests. */
export function formatRelative(iso: string, locale: TimeLocale, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const rtf = new Intl.RelativeTimeFormat(tag(locale), { numeric: "auto" });
  const seconds = Math.round((d.getTime() - now.getTime()) / 1000);
  for (const [unit, size] of STEPS) {
    if (Math.abs(seconds) >= size) return rtf.format(Math.trunc(seconds / size), unit);
  }
  return rtf.format(0, "second");
}
