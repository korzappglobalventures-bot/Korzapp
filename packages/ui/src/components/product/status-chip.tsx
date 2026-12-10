import { MinusCircle } from "lucide-react";
import { cn } from "../../lib/cn";
import { statusMap, type Machine, type StatusEntry, type StatusToken } from "../../lib/status-map";

// Full class strings so Tailwind can see them. Text stays foreground for contrast; the token
// colours the tint, border and icon (docs/DESIGN.md 1.3). Meaning never rests on colour alone.
const tokenClass: Record<StatusToken, { box: string; icon: string }> = {
  success: { box: "border-success/50 bg-success/10", icon: "text-success" },
  warning: { box: "border-warning/50 bg-warning/10", icon: "text-warning" },
  destructive: { box: "border-destructive/50 bg-destructive/10", icon: "text-destructive" },
  info: { box: "border-info/50 bg-info/10", icon: "text-info" },
  muted: { box: "border-border bg-muted", icon: "text-muted-foreground" },
  sponsored: { box: "border-border bg-muted", icon: "text-muted-foreground" },
};

const fallback: StatusEntry = { token: "muted", icon: MinusCircle, labelKey: "status.unknown" };

/** The shared appearance for a status; an unknown status renders neutral instead of throwing. */
export function statusAppearance(machine: Machine, status: string): StatusEntry {
  return statusMap[machine]?.[status] ?? fallback;
}

/** Status chip: icon + visible label from the shared status map. `label` is already translated. */
export function StatusChip({
  machine,
  status,
  label,
  className,
}: {
  machine: Machine;
  status: string;
  label: string;
  className?: string;
}) {
  const { token, icon: Icon } = statusAppearance(machine, status);
  const c = tokenClass[token];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-sm font-medium",
        c.box,
        className,
      )}
    >
      <Icon aria-hidden="true" className={cn("size-4 shrink-0", c.icon)} />
      {label}
    </span>
  );
}
