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

/**
 * True when a "label" is really a code or a message key that leaked through a missing translation:
 * `kyc_pending`, `status.seller.kyc_pending`, `adminFinance.tabs.x`. Real words in any language return false.
 */
export function isRawCode(label: string): boolean {
  const s = label.trim();
  if (!s) return true;
  if (/^[a-z][\w-]*(\.[\w-]+)+$/i.test(s)) return true; // message key with dots
  return /^[a-z0-9]+(_[a-z0-9]+)+$/.test(s); // snake_case code
}

/**
 * Last-resort words for a code: the last segment of a dotted key, underscores to spaces, first letter capital.
 * "kyc_pending" -> "Kyc pending", "status.seller.on_hold" -> "On hold". Prefer a translated label or fallback.
 */
export function humaniseCode(code: string): string {
  const last = code.trim().split(".").pop() ?? "";
  const words = last.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
}

/** The words a chip shows: the label when it is real text, else the fallback, else the humanised status. */
export function statusChipText(status: string, label?: string, fallbackLabel?: string): string {
  if (label && !isRawCode(label) && label !== status) return label;
  if (fallbackLabel && !isRawCode(fallbackLabel)) return fallbackLabel;
  return humaniseCode(status);
}

/**
 * Status chip: icon + visible label from the shared status map (docs/DESIGN.md 1.3). It never prints a raw code:
 * when `label` is missing, equals the status, or looks like a code or a message key, it shows `fallbackLabel`
 * (translated by the app, e.g. "Other status"), and only as a last resort a humanised status ("Kyc pending").
 * An unknown status gets the neutral look. Waiting states use a clock icon, never a spinner.
 *
 * @example <StatusChip machine="seller" status={s.status} label={t(`status.seller.${s.status}`)} fallbackLabel={t("status.unknown")} />
 */
export function StatusChip({
  machine,
  status,
  label,
  fallbackLabel,
  className,
}: {
  machine: Machine;
  status: string;
  /** Already translated. */
  label?: string | undefined;
  /** Already translated words for an unknown status or a missing translation. */
  fallbackLabel?: string | undefined;
  className?: string | undefined;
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
      {statusChipText(status, label, fallbackLabel)}
    </span>
  );
}
