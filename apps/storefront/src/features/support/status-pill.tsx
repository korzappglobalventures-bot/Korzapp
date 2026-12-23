import type { TicketStatus } from "./categories";

// The status tokens of the shared chips (DESIGN 1.3), not raw palette colours: tickets have no entry in the status map.
const TONE: Record<TicketStatus, string> = {
  open: "border-border bg-muted text-foreground",
  pending_customer: "border-warning/50 bg-warning/10 text-foreground",
  pending_seller: "border-border bg-muted text-foreground",
  pending_internal: "border-border bg-muted text-foreground",
  resolved: "border-success/50 bg-success/10 text-foreground",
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
