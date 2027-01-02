import { formatPaise } from "@korza/shared";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { axisMax } from "./model";
import type { DayPoint } from "./trend/model";

// 12 px is the smallest text the admin app prints.
const AXIS = { fontSize: 12, fill: "var(--muted-foreground)" } as const;

export type Metric = "sales" | "orders";

/** One bar chart of the chosen metric per day; the highest day is darker. Loaded on demand (recharts is large). */
export default function ChartPlot({
  points,
  metric,
  locale,
  name,
}: {
  points: DayPoint[];
  metric: Metric;
  locale: "en" | "hi";
  name: string;
}) {
  const key = metric === "sales" ? "salesPaise" : "orders";
  const values = points.map((p) => p[key]);
  const peak = Math.max(0, ...values);
  const top = axisMax(metric === "sales" ? peak / 100 : peak, metric === "orders");
  const rupees = new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    style: "currency",
    currency: "INR",
    notation: "compact",
    maximumFractionDigits: 1,
  });
  const data = points.map((p) => ({
    ...p,
    value: metric === "sales" ? p.salesRupees : p.orders,
  }));
  const tick = Math.max(0, Math.ceil(points.length / 8) - 1);
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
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
          width={metric === "sales" ? 64 : 36}
          tickLine={false}
          axisLine={false}
          allowDecimals={false}
          domain={[0, top]}
          tickCount={5}
          tickFormatter={(v: number) => (metric === "sales" ? rupees.format(v) : String(v))}
        />
        <Tooltip
          cursor={{ fill: "var(--muted)", opacity: 0.4 }}
          contentStyle={{
            background: "var(--background)",
            border: "1px solid var(--border)",
            borderRadius: 8,
            color: "var(--foreground)",
          }}
          labelStyle={{ color: "var(--foreground)" }}
          formatter={(_v, _n, item) => [
            metric === "sales"
              ? formatPaise((item.payload as DayPoint).salesPaise, locale)
              : String((item.payload as DayPoint).orders),
            name,
          ]}
        />
        <Bar dataKey="value" radius={[3, 3, 0, 0]} isAnimationActive={false}>
          {data.map((d) => (
            <Cell
              key={d.day}
              fill={peak > 0 && d[key] === peak ? "var(--chart-peak)" : "var(--chart-data)"}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
