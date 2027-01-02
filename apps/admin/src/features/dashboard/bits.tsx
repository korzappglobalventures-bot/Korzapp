import { Card, Skeleton, cn } from "@korza/ui";
import { useMemo } from "react";
import { useTranslations } from "use-intl";
import { sparkline, type Change, type Tone } from "./model";

const TONE_TEXT: Record<Tone, string> = {
  good: "text-success",
  bad: "text-destructive",
  neutral: "text-muted-foreground",
};

/**
 * How a number moved. The arrow and the words carry the meaning; the colour only backs them up (status is never shown
 * by colour alone). Nothing to compare shows a plain dash with its reason in the caption.
 */
export function DeltaChip({ change, tone }: { change: Change; tone: Tone }) {
  const t = useTranslations("adminDashboard.kpi.change");
  if (change.kind === "unavailable") return null;
  if (change.kind === "new") {
    return <span className="text-sm font-medium text-muted-foreground">{t("new")}</span>;
  }
  const arrow = change.direction === "up" ? "▲" : change.direction === "down" ? "▼" : "■";
  const value = t(change.unit === "percent" ? "percent" : "points", { amount: change.amount });
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-sm font-medium tabular-nums",
        TONE_TEXT[tone],
      )}
    >
      <span aria-hidden="true" className="text-[0.7rem] leading-none">
        {arrow}
      </span>
      <span>{value}</span>
      <span className="sr-only">{t(change.direction)}</span>
    </span>
  );
}

/** A small line under a tile's number. Decorative: the numbers are in the chart's own table, so it is hidden from screen readers. */
export function Sparkline({ values }: { values: readonly (number | null)[] }) {
  const s = useMemo(() => sparkline(values), [values]);
  if (!s) return <div aria-hidden="true" className="h-7" />;
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 100 28"
      preserveAspectRatio="none"
      className="h-7 w-full overflow-visible text-[var(--chart-data)]"
    >
      <path d={s.area} fill="currentColor" opacity="0.12" />
      <path
        d={s.line}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export interface StatTileProps {
  label: string;
  /** Already formatted; null shows a dash. */
  value: string | null;
  change?: Change | undefined;
  tone?: Tone | undefined;
  caption?: string | undefined;
  spark?: readonly (number | null)[] | undefined;
}

export function StatTile({
  label,
  value,
  change,
  tone = "neutral",
  caption,
  spark,
}: StatTileProps) {
  return (
    <Card className="flex min-w-0 flex-col gap-1 p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="truncate text-2xl font-semibold tabular-nums">{value ?? "—"}</p>
      <div className="flex min-h-5 flex-wrap items-center gap-x-2">
        {change ? <DeltaChip change={change} tone={tone} /> : null}
        {caption ? <span className="text-xs text-muted-foreground">{caption}</span> : null}
      </div>
      {spark ? <Sparkline values={spark} /> : null}
    </Card>
  );
}

/** A tile-sized frame that keeps its height while numbers load; drawn invisible until the loading delay passes. */
export function TileSkeleton({ visible }: { visible: boolean }) {
  return (
    <Skeleton aria-hidden="true" className={cn("h-[8.75rem] w-full", !visible && "invisible")} />
  );
}
