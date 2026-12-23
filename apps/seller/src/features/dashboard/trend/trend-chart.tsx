import { formatPaise } from "@korza/shared";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { DayPoint } from "./model";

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

function tickInterval(count: number) {
  return Math.max(0, Math.ceil(count / 7) - 1);
}

/**
 * One bar of the sales chart. The day with the highest sales carries its own small dark callout
 * (amount + date) drawn right above it, always visible rather than hover-only, so the headline
 * number in the mockup reads at a glance. Every other bar is the plain brand fill.
 */
function SalesBar(props: {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  payload?: DayPoint;
  peakDay?: string | undefined;
  locale: "en" | "hi";
}) {
  const { x = 0, y = 0, width = 0, height = 0, payload, peakDay, locale } = props;
  const isPeak = payload !== undefined && payload.day === peakDay;
  if (!payload || !isPeak) {
    return <rect x={x} y={y} width={width} height={height} fill="var(--primary)" rx={3} ry={3} />;
  }
  const amount = formatPaise(payload.salesPaise, locale);
  const bubbleW = Math.max(60, Math.max(amount.length, payload.label.length) * 7 + 16);
  const bubbleX = x + width / 2 - bubbleW / 2;
  const bubbleY = Math.max(0, y - 34);
  return (
    <g>
      <rect x={x} y={y} width={width} height={height} fill="var(--primary-hover)" rx={3} ry={3} />
      <rect x={bubbleX} y={bubbleY} width={bubbleW} height={28} rx={6} fill="var(--foreground)" />
      <text
        x={bubbleX + bubbleW / 2}
        y={bubbleY + 12}
        textAnchor="middle"
        fontSize={10}
        fontWeight={600}
        fill="var(--background)"
      >
        {amount}
      </text>
      <text
        x={bubbleX + bubbleW / 2}
        y={bubbleY + 23}
        textAnchor="middle"
        fontSize={9}
        fill="var(--background)"
        opacity={0.75}
      >
        {payload.label}
      </text>
    </g>
  );
}

/** Sales per day: teal bars, the tallest one called out with its exact amount and date (docs/DESIGN.md 6.4: role="img" + a text summary). */
export function SalesChart({
  points,
  locale,
  label,
}: {
  points: DayPoint[];
  locale: "en" | "hi";
  label: string;
}) {
  const peak = points.reduce<DayPoint | null>(
    (best, p) => (!best || p.salesPaise > best.salesPaise ? p : best),
    null,
  );
  return (
    <div className="h-56 w-full" role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={points} margin={{ top: 28, right: 4, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="label"
            tick={AXIS}
            interval={tickInterval(points.length)}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
          />
          <YAxis tick={AXIS} width={48} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip
            {...TOOLTIP}
            formatter={(_v, _n, item) => [
              formatPaise((item.payload as DayPoint).salesPaise, locale),
              label,
            ]}
          />
          <Bar
            dataKey="salesRupees"
            isAnimationActive={false}
            shape={(p: object) => <SalesBar {...p} peakDay={peak?.day} locale={locale} />}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Orders per day: green bars, no tooltip (the mockup reads it alongside the sales chart above). */
export function OrdersChart({ points, label }: { points: DayPoint[]; label: string }) {
  return (
    <div className="h-36 w-full" role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={points} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="label"
            tick={AXIS}
            interval={tickInterval(points.length)}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
          />
          <YAxis tick={AXIS} width={32} tickLine={false} axisLine={false} allowDecimals={false} />
          <Bar
            dataKey="orders"
            fill="var(--success)"
            radius={[3, 3, 0, 0]}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
