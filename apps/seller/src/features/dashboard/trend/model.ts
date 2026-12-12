import type { Trend } from "./schema";

export const WINDOWS = [7, 30, 90] as const;
export type Window = (typeof WINDOWS)[number];

export interface DayPoint {
  day: string;
  label: string;
  orders: number;
  salesPaise: number;
  /** The same sales in rupees, only for the axis scale: every number the screen prints comes from paise. */
  salesRupees: number;
}

const MONTHS_EN = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const MONTHS_HI = [
  "जन॰",
  "फ़र॰",
  "मार्च",
  "अप्रैल",
  "मई",
  "जून",
  "जुला॰",
  "अग॰",
  "सित॰",
  "अक्तू॰",
  "नव॰",
  "दिस॰",
];

/** "2026-12-05" -> "5 Dec". The date is read as written (an IST calendar day), never through a timezone. */
export function dayLabel(day: string, locale: "en" | "hi"): string {
  const [, m, d] = day.split("-");
  const month = (locale === "hi" ? MONTHS_HI : MONTHS_EN)[Number(m) - 1] ?? "";
  return `${Number(d)} ${month}`;
}

export function dayPoints(trend: Trend, locale: "en" | "hi"): DayPoint[] {
  return trend.days.map((d) => ({
    day: d.day,
    label: dayLabel(d.day, locale),
    orders: d.orders,
    salesPaise: d.sales_paise,
    salesRupees: d.sales_paise / 100,
  }));
}

/** Status mix, biggest first; statuses nobody has are not listed. */
export function statusBars(status: Record<string, number>): { status: string; count: number }[] {
  return Object.entries(status)
    .filter(([, n]) => n > 0)
    .map(([s, count]) => ({ status: s, count }))
    .sort((a, b) => b.count - a.count || a.status.localeCompare(b.status));
}

/** Nothing to draw: no shipment at all in the window. */
export const isEmpty = (trend: Trend) =>
  Object.values(trend.status).every((n) => n === 0) && trend.total_orders === 0;
