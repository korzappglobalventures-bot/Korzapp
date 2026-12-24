import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

// 12 px is the smallest text the admin app prints (admin-platform-16).
const AXIS = { fontSize: 12, fill: "var(--muted-foreground)" } as const;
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

/** One bar chart of a count per period. Loaded lazily (recharts is large); the numbers are also in a table next to it. */
export default function SeriesChart({
  points,
  name,
  valueLabel,
}: {
  points: { label: string; value: number }[];
  name: string;
  valueLabel: string;
}) {
  const tick = Math.max(0, Math.ceil(points.length / 7) - 1);
  return (
    <div className="h-48 w-full" role="img" aria-label={name}>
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
          <YAxis tick={AXIS} width={40} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip {...TOOLTIP} formatter={(v) => [String(v), valueLabel]} />
          <Bar
            dataKey="value"
            fill="var(--primary)"
            radius={[3, 3, 0, 0]}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
