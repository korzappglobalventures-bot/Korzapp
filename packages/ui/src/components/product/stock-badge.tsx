import { cn } from "../../lib/cn";
import type { StatusToken } from "../../lib/status-map";

export type StockTone = "ok" | "warn" | "muted" | "info";

// Token mapping follows statusMap: ok -> success, warn -> warning, info -> info, muted -> muted.
// Full class strings so Tailwind can see them.
const toneClass: Record<StockTone, string> = {
  ok: "bg-success/10 text-success",
  warn: "bg-warning/10 text-warning",
  info: "bg-info/10 text-info",
  muted: "bg-muted text-muted-foreground",
};
export const stockToneToken: Record<StockTone, StatusToken> = {
  ok: "success",
  warn: "warning",
  info: "info",
  muted: "muted",
};

/** Text chip: the label is always present, so meaning never rests on colour alone. */
export function StockBadge({
  label,
  tone,
  className,
}: {
  label: string;
  tone: StockTone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium",
        toneClass[tone],
        className,
      )}
    >
      {label}
    </span>
  );
}
