import { StatusChip } from "@korza/ui";
import { useTranslations } from "use-intl";

/*
 * packages/ui has no `ticket` machine in its status map yet (wave 1 operations-6 asks for one). Until it does, each
 * ticket status and priority borrows the look of an existing entry with the same meaning, and always shows the
 * ticket's own words: waiting on staff = warning clock, waiting on someone else = info clock, resolved = success,
 * closed = muted; urgent = destructive, high = warning, normal and low = neutral.
 */
const STATUS_LOOK: Record<string, { machine: "grievance"; status: string }> = {
  open: { machine: "grievance", status: "received" },
  pending_internal: { machine: "grievance", status: "received" },
  pending_customer: { machine: "grievance", status: "acknowledged" },
  pending_seller: { machine: "grievance", status: "acknowledged" },
  resolved: { machine: "grievance", status: "resolved" },
  closed: { machine: "grievance", status: "rejected" },
};
const PRIORITY_LOOK: Record<string, { machine: "trust_risk"; status: string }> = {
  urgent: { machine: "trust_risk", status: "high" },
  high: { machine: "trust_risk", status: "medium" },
};

export function TicketStatusChip({ status }: { status: string }) {
  const t = useTranslations("adminSupport");
  const look = STATUS_LOOK[status];
  return (
    <StatusChip
      machine={look?.machine ?? "grievance"}
      status={look?.status ?? "other"}
      label={t.has(`status.${status}` as never) ? t(`status.${status}` as never) : undefined}
      fallbackLabel={t("status.other")}
    />
  );
}

export function TicketPriorityChip({ priority }: { priority: string }) {
  const t = useTranslations("adminSupport");
  const look = PRIORITY_LOOK[priority];
  return (
    <StatusChip
      machine={look?.machine ?? "trust_risk"}
      status={look?.status ?? "other"}
      label={
        t.has(`priority.${priority}` as never) ? t(`priority.${priority}` as never) : undefined
      }
      fallbackLabel={t("priority.other")}
    />
  );
}

/** The ticket's category in words; a category without a label reads "Other", never the raw code. */
export function useCategoryLabel() {
  const t = useTranslations("adminSupport");
  return (category: string) =>
    t.has(`categories.${category}` as never)
      ? t(`categories.${category}` as never)
      : t("categories.other");
}
