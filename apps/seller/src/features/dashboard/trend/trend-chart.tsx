import { formatPaise } from "@korza/shared";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { dayPoints, statusBars } from "./model";
import type { Trend } from "./schema";

const AXIS = { fontSize: 11, fill: "var(--muted-foreground)" } as const;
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
  };
}) {
  const points = dayPoints(trend, locale);
  const bars = statusBars(trend.status).map((b) => ({ ...b, name: labels.statusName(b.status) }));
  const tick = Math.max(0, Math.ceil(points.length / 7) - 1);
  return (
    <div className="space-y-4">
      <figure aria-label={labels.salesChart} className="space-y-1">
        <figcaption className="text-sm font-medium">{labels.salesChart}</figcaption>
        <div className="h-48 w-full" role="img" aria-label={labels.salesChart}>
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
                width={48}
                tickLine={false}
                axisLine={false}
                allowDecimals={false}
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
      </figure>
      <figure aria-label={labels.ordersChart} className="space-y-1">
        <figcaption className="text-sm font-medium">{labels.ordersChart}</figcaption>
        <div className="h-36 w-full" role="img" aria-label={labels.ordersChart}>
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
      </figure>
      <figure aria-label={labels.statusChart} className="space-y-1">
        <figcaption className="text-sm font-medium">{labels.statusChart}</figcaption>
        <div
          className="w-full"
          style={{ height: Math.max(80, bars.length * 32) }}
          role="img"
          aria-label={labels.statusChart}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={bars}
              layout="vertical"
              margin={{ top: 0, right: 8, bottom: 0, left: 0 }}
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
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </figure>
    </div>
  );
}
