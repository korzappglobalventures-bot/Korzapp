import { formatPaise } from "@korza/shared";
import { ChartData } from "@korza/ui";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { dayPoints, statusBars } from "./model";
import type { Trend } from "./schema";

// 12 px is the smallest text the admin app prints (admin-platform-16).
const AXIS = { fontSize: 12, fill: "var(--muted-foreground)" } as const;

/** "₹1,000" on the sales axis: rupees grouped the Indian way, no paise (admin-platform-10). */
function rupeeTick(locale: "en" | "hi") {
  const f = new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  });
  return (v: number) => f.format(v);
}
const TOOLTIP = {
  contentStyle: {
    background: "var(--background)",
    border: "1px solid var(--border)",
    borderRadius: 8,
    color: "var(--foreground)",
  },
  labelStyle: { color: "var(--foreground)" },
  cursor: { fill: "var(--muted)", opacity: 0.4 },
} as const;

/** The two charts of the seller dashboard: sales per day and orders per day, plus the status mix. Colours are theme variables, so Light and Dark both work. */
export default function TrendChart({
  trend,
  locale,
  labels,
}: {
  trend: Trend;
  locale: "en" | "hi";
  labels: {
    sales: string;
    orders: string;
    statusName: (s: string) => string;
    salesChart: string;
    ordersChart: string;
    statusChart: string;
    showData: string;
    day: string;
    statusHead: string;
    peak: (name: string, value: string) => string;
  };
}) {
  const points = dayPoints(trend, locale);
  const bars = statusBars(trend.status).map((b) => ({ ...b, name: labels.statusName(b.status) }));
  const top = (rows: { name: string; n: number; text: string }[]) => {
    const best = rows.reduce<(typeof rows)[number] | null>(
      (b, r) => (!b || r.n > b.n ? r : b),
      null,
    );
    return best ? labels.peak(best.name, best.text) : "";
  };
  const salesSummary = top(
    points.map((p) => ({
      name: p.label,
      n: p.salesPaise,
      text: formatPaise(p.salesPaise, locale),
    })),
  );
  const ordersSummary = top(
    points.map((p) => ({ name: p.label, n: p.orders, text: String(p.orders) })),
  );
  const statusSummary = top(bars.map((b) => ({ name: b.name, n: b.count, text: String(b.count) })));
  const tick = Math.max(0, Math.ceil(points.length / 7) - 1);
  return (
    <div className="space-y-4">
      <figure aria-label={labels.salesChart} className="space-y-1">
        <figcaption className="text-sm font-medium">{labels.salesChart}</figcaption>
        <div
          className="h-48 w-full"
          role="img"
          aria-label={`${labels.salesChart}. ${salesSummary}`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={points} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis
                dataKey="label"
                tick={AXIS}
                interval={tick}
                tickLine={false}
                axisLine={{ stroke: "var(--border)" }}
              />
              <YAxis
                tick={AXIS}
                width={72}
                tickLine={false}
                axisLine={false}
                allowDecimals={false}
                tickFormatter={rupeeTick(locale)}
              />
              <Tooltip
                {...TOOLTIP}
                formatter={(_v, _n, item) => [
                  formatPaise((item.payload as { salesPaise: number }).salesPaise, locale),
                  labels.sales,
                ]}
              />
              <Bar
                dataKey="salesRupees"
                fill="var(--primary)"
                radius={[3, 3, 0, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <ChartData
          summary={salesSummary}
          caption={labels.salesChart}
          toggle={labels.showData}
          columns={[labels.day, labels.sales]}
          rows={points.map((p) => [p.label, formatPaise(p.salesPaise, locale)])}
        />
      </figure>
      <figure aria-label={labels.ordersChart} className="space-y-1">
        <figcaption className="text-sm font-medium">{labels.ordersChart}</figcaption>
        <div
          className="h-36 w-full"
          role="img"
          aria-label={`${labels.ordersChart}. ${ordersSummary}`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={points} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis
                dataKey="label"
                tick={AXIS}
                interval={tick}
                tickLine={false}
                axisLine={{ stroke: "var(--border)" }}
              />
              <YAxis
                tick={AXIS}
                width={32}
                tickLine={false}
                axisLine={false}
                allowDecimals={false}
              />
              <Tooltip {...TOOLTIP} formatter={(v) => [String(v), labels.orders]} />
              <Bar
                dataKey="orders"
                fill="var(--success)"
                radius={[3, 3, 0, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <ChartData
          summary={ordersSummary}
          caption={labels.ordersChart}
          toggle={labels.showData}
          columns={[labels.day, labels.orders]}
          rows={points.map((p) => [p.label, String(p.orders)])}
        />
      </figure>
      <figure aria-label={labels.statusChart} className="space-y-1">
        <figcaption className="text-sm font-medium">{labels.statusChart}</figcaption>
        <div
          className="w-full"
          style={{ height: Math.max(80, bars.length * 32) }}
          role="img"
          aria-label={`${labels.statusChart}. ${statusSummary}`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={bars}
              layout="vertical"
              margin={{ top: 0, right: 40, bottom: 0, left: 0 }}
            >
              <XAxis type="number" hide allowDecimals={false} />
              <YAxis
                type="category"
                dataKey="name"
                tick={AXIS}
                width={110}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip {...TOOLTIP} />
              <Bar
                dataKey="count"
                fill="var(--primary)"
                radius={[0, 3, 3, 0]}
                isAnimationActive={false}
              >
                {/* The count beside each bar, so the mix reads without opening the table (admin-platform-10). */}
                <LabelList
                  dataKey="count"
                  position="right"
                  style={{ fontSize: 12, fill: "var(--foreground)" }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <ChartData
          summary={statusSummary}
          caption={labels.statusChart}
          toggle={labels.showData}
          columns={[labels.statusHead, labels.orders]}
          rows={bars.map((b) => [b.name, String(b.count)])}
        />
      </figure>
    </div>
  );
}
