import type { TicketStatus } from "./categories";

const TONE: Record<TicketStatus, string> = {
  open: "border-border bg-muted text-foreground",
  pending_customer: "border-amber-300 bg-amber-50 text-amber-900",
  pending_seller: "border-border bg-muted text-foreground",
  pending_internal: "border-border bg-muted text-foreground",
  resolved: "border-green-300 bg-green-50 text-green-900",
  closed: "border-border bg-background text-muted-foreground",
};

/** A ticket's status as a labelled pill; the text always carries the meaning, colour only helps. */
export function StatusPill({ status, label }: { status: TicketStatus; label: string }) {
  return (
    <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${TONE[status]}`}>
      {label}
    </span>
  );
}
