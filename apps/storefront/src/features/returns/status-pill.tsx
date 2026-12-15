const TONE: Record<string, string> = {
  return_requested: "border-border bg-muted text-foreground",
  pickup_scheduled: "border-border bg-muted text-foreground",
  dropoff_pending: "border-border bg-muted text-foreground",
  refunded: "border-green-300 bg-green-50 text-green-900",
  pickup_rejected: "border-amber-300 bg-amber-50 text-amber-900",
  qc_failed_claim: "border-amber-300 bg-amber-50 text-amber-900",
  refund_denied: "border-amber-300 bg-amber-50 text-amber-900",
  return_cancelled: "border-border bg-background text-muted-foreground",
};

/** A return's status as a labelled pill; the text always carries the meaning, colour only helps. */
export function ReturnStatusPill({ status, label }: { status: string; label: string }) {
  return (
    <span
      className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${TONE[status] ?? "border-border bg-muted text-foreground"}`}
    >
      {label}
    </span>
  );
}
