import { StatusChip } from "@korza/ui";

/**
 * A return's status as the shared StatusChip (wave 1 T4): icon, token colour from the one status map, and the
 * translated words; an unknown status gets the neutral look and never shows its code.
 */
export function ReturnStatusPill({ status, label }: { status: string; label: string }) {
  return <StatusChip machine="return" status={status} label={label} />;
}
