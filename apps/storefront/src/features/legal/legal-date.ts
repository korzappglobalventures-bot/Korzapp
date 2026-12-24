// Dates in the legal pages and grievance forms, in the Indian style ("12 December 2026", "12 दिसंबर 2026").
// The messages used to format them with ICU (`{date, date, long}`), which follows the translator's locale tag: a plain
// "en" printed the US order ("December 12, 2026"). Formatting here with en-IN / hi-IN works the same on the server and in
// the browser. Pure, so it is unit tested.
// Now the shared formatDate (wave 1 T5), which also pins the day to IST: a deadline at 23:30 UTC is the next day in India.
import { formatDate } from "@korza/ui";

export function legalDate(value: string | number | Date, locale: string): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return formatDate(d, locale === "hi" ? "hi" : "en", "long");
}
