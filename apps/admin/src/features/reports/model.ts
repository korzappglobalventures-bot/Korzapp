import type { OrdersReport, ServiceReport, SupplyReport } from "./schema";

export type ReportWindow = "last_7d" | "last_30d" | "current_fy";

export const REPORT_WINDOWS: { value: ReportWindow; labelKey: string }[] = [
  { value: "last_7d", labelKey: "window.last7d" },
  { value: "last_30d", labelKey: "window.last30d" },
  { value: "current_fy", labelKey: "window.currentFy" },
];

export type ReportTab = "orders" | "supply" | "service";
export const REPORT_TABS: ReportTab[] = ["orders", "supply", "service"];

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
  "जुलाई",
  "अग॰",
  "सित॰",
  "अक्टू॰",
  "नव॰",
  "दिस॰",
];

/** "2026-12-05" -> "5 Dec" (a day) or "Dec 2026" (a month). Read as written, never through a time zone (these are IST calendar days). */
export function periodLabel(period: string, bucket: "day" | "month", locale: "en" | "hi"): string {
  const [y, m, d] = period.split("-");
  const month = (locale === "hi" ? MONTHS_HI : MONTHS_EN)[Number(m) - 1] ?? "";
  return bucket === "month" ? `${month} ${y}` : `${Number(d)} ${month}`;
}

/** The share as written on the screen; null (no data) is not a number. */
export function formatPct(n: number | null, locale: "en" | "hi"): string | null {
  if (n === null) return null;
  return `${new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN", { maximumFractionDigits: 1 }).format(n)}%`;
}

export const hasOrders = (d: OrdersReport) => d.orders_placed > 0;
export const hasDelivery = (d: OrdersReport) => d.delivered_by_mode.length > 0;
export const hasCancellations = (d: OrdersReport) => d.shipments_confirmed > 0;
export const hasSearches = (d: ServiceReport) => d.searches > 0;

/** CSV, one row per aggregate figure: section, metric, group, period, value. Text is quoted; a leading = + - @ is neutralised so a spreadsheet never runs it. */
export type CsvRow = [
  section: string,
  metric: string,
  group: string,
  period: string,
  value: string | number | null,
];

export function csvCell(v: string | number | null): string {
  if (v === null) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export function toCsv(rows: CsvRow[]): string {
  const header: CsvRow = ["section", "metric", "group", "period", "value"];
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

function head(d: {
  window: string;
  from: string;
  to: string;
  fy: string | null;
  as_of: string;
}): CsvRow[] {
  return [
    ["report", "window", "", `${d.from} to ${d.to}`, d.window],
    ["report", "as_of_ist", "", "", d.as_of],
    ...(d.fy ? ([["report", "financial_year", "", "", d.fy]] as CsvRow[]) : []),
  ];
}

export function ordersCsv(d: OrdersReport): string {
  const rows: CsvRow[] = [
    ...head(d),
    ["orders", "orders_placed", "", "", d.orders_placed],
    ["orders", "orders_cod", "", "", d.orders_cod],
    ["orders", "orders_prepaid", "", "", d.orders_prepaid],
    ["orders", "item_value_paise", "", "", d.item_value_paise],
    ...d.series.map((p): CsvRow => ["orders", "orders_placed_by_period", "", p.period, p.value]),
    ...d.delivered_by_mode.flatMap((m): CsvRow[] => [
      ["delivery", "delivered", m.mode, "", m.delivered],
      ["delivery", "median_hours_order_to_delivery", m.mode, "", m.median_hours],
    ]),
    ...d.failed_by_mode.map((m): CsvRow => ["delivery", "failed_attempts", m.mode, "", m.failed]),
    ["delivery", "codes_locked_now", "snapshot", "", d.codes_locked_now],
    ["cancellations", "shipments_confirmed", "", "", d.shipments_confirmed],
    ["cancellations", "shipments_cancelled", "", "", d.shipments_cancelled],
    ["cancellations", "cancellation_rate_pct", "", "", d.cancellation_rate_pct],
    ...(Object.entries(d.cancelled_by) as [string, number][]).map(([who, n]): CsvRow => [
      "cancellations",
      "cancelled_by",
      who,
      "",
      n,
    ]),
  ];
  return toCsv(rows);
}

export function supplyCsv(d: SupplyReport): string {
  const rows: CsvRow[] = [
    ...head(d),
    ...(Object.entries(d.sellers_by_segment) as [string, number][]).map(([seg, n]): CsvRow => [
      "sellers",
      "approved_sellers",
      `segment_${seg}`,
      "snapshot",
      n,
    ]),
    ["sellers", "active_sellers", "", "", d.active_sellers],
    ["catalog", "live_products", "snapshot", "", d.live_products],
    ["catalog", "products_in_review", "snapshot", "", d.listings_in_review],
    ["catalog", "products_rejected", "snapshot", "", d.listings_rejected],
    ["customers", "new_customers", "", "", d.new_customers_total],
    ...d.new_customers.map((p): CsvRow => [
      "customers",
      "new_customers_by_period",
      "",
      p.period,
      p.value,
    ]),
  ];
  return toCsv(rows);
}

export function serviceCsv(d: ServiceReport): string {
  const rows: CsvRow[] = [
    ...head(d),
    ["support", "tickets_opened", "", "", d.tickets_opened],
    ["support", "tickets_open_now", "snapshot", "", d.tickets_open_now],
    ["support", "grievances_received", "", "", d.grievances_received],
    ["support", "grievances_open_now", "snapshot", "", d.grievances_open_now],
    ["support", "breaches_ack_overdue", "", "", d.breaches.ack_overdue],
    ["support", "breaches_resolve_overdue", "", "", d.breaches.resolve_overdue],
    ["search", "searches", "", "", d.searches],
    ["search", "searches_zero_result", "", "", d.searches_zero_result],
    ["search", "zero_result_pct", "", "", d.zero_result_pct],
    ["search", "search_log_from", "", "", d.searches_log_from],
  ];
  return toCsv(rows);
}
