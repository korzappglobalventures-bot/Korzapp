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

// ---- Dates, slots and IST input helpers (docs/DESIGN.md 1.6, wave 1 T5) ----
// Unlike formatDateTime above, these pin the time zone to India Standard Time, so a screen shows the same
// day and hour the seller or customer booked, whatever the device clock says.

const IST = "Asia/Kolkata";
const IST_OFFSET_MINUTES = 330; // +05:30, no daylight saving
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** A Date for a timestamp, or for a calendar day ("2026-12-12") read as that day in IST. */
function toDate(value: string | Date): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  // A bare day is a calendar date, not an instant: noon IST keeps it on the same day in every zone used below.
  const d = DATE_ONLY.test(value) ? new Date(`${value}T12:00:00+05:30`) : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * A date without a time, in IST: "12 Dec 2026" (`style: "medium"`, default), "12 December 2026" (`"long"`) or
 * "12 Dec" (`"short"`, no year). Accepts an ISO timestamp, a bare day ("2026-12-12") or a Date; "" when invalid.
 * Never prints a raw ISO string.
 *
 * @example formatDate(order.placed_at, locale) // "12 Dec 2026" / "12 दिस॰ 2026"
 */
export function formatDate(
  value: string | Date,
  locale: TimeLocale,
  style: "short" | "medium" | "long" = "medium",
): string {
  const d = toDate(value);
  if (!d) return "";
  return new Intl.DateTimeFormat(tag(locale), {
    day: "numeric",
    month: style === "long" ? "long" : "short",
    ...(style === "short" ? {} : { year: "numeric" as const }),
    timeZone: IST,
  }).format(d);
}

/**
 * A delivery window on one day, in IST: "12 Dec, 5–7 pm" (en-IN) / "12 दिस॰, 5–7 pm" (hi-IN). Minutes appear only
 * when either end is off the hour ("12 Dec, 5:00–7:30 pm"). An end on another day prints both dates. "" when either
 * value is invalid.
 *
 * @example formatTimeRange(slot.start, slot.end, locale)
 */
export function formatTimeRange(
  start: string | Date,
  end: string | Date,
  locale: TimeLocale,
): string {
  const a = toDate(start);
  const b = toDate(end);
  if (!a || !b) return "";
  const whole = (d: Date) => (d.getUTCMinutes() + IST_OFFSET_MINUTES) % 60 === 0;
  return new Intl.DateTimeFormat(tag(locale), {
    day: "numeric",
    month: "short",
    hour: "numeric",
    ...(whole(a) && whole(b) ? {} : { minute: "2-digit" as const }),
    timeZone: IST,
  })
    .formatRange(a, b)
    .replace(/[\u202f\u2009]/g, " "); // ICU's narrow spaces become plain ones, so text matches and wraps alike
}

/**
 * A booked slot as the database stores it (an IST day plus "HH:MM" times, migration 0109) in the same words as
 * formatTimeRange: formatSlot("2026-12-12", "17:00", "19:00", "en") === "12 Dec, 5–7 pm". "" when invalid.
 */
export function formatSlot(day: string, from: string, to: string, locale: TimeLocale): string {
  const hhmm = /^\d{2}:\d{2}(:\d{2})?$/;
  if (!DATE_ONLY.test(day) || !hhmm.test(from) || !hhmm.test(to)) return "";
  return formatTimeRange(
    `${day}T${from.slice(0, 5)}:00+05:30`,
    `${day}T${to.slice(0, 5)}:00+05:30`,
    locale,
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The value for an `<input type="datetime-local">` that shows an instant in IST, whatever the browser's zone:
 * toIstInputValue("2026-12-12T12:00:00Z") === "2026-12-12T17:30". "" for an empty or invalid value.
 */
export function toIstInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const ist = new Date(d.getTime() + IST_OFFSET_MINUTES * 60_000);
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}T${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}`;
}

/**
 * Reads a `datetime-local` value typed in IST and returns the instant as a UTC ISO string:
 * fromIstInputValue("2026-12-12T17:30") === "2026-12-12T12:00:00.000Z". null for an empty or malformed value, so a
 * banner schedule is never saved in the browser's own zone by accident.
 */
export function fromIstInputValue(value: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value ?? "");
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const utc = Date.UTC(y, mo - 1, d, h, mi, Number.isNaN(s) ? 0 : s) - IST_OFFSET_MINUTES * 60_000;
  const out = new Date(utc);
  // Reject days that roll over (31 February).
  if (toIstInputValue(out.toISOString()).slice(0, 10) !== `${m[1]}-${m[2]}-${m[3]}`) return null;
  return out.toISOString();
}
