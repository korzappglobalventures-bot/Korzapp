import { Button, Card, StatusChip, humaniseCode } from "@korza/ui";
import { DeskQueryError } from "../shell/admin-page";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";

export function useDateFormat() {
  const locale = useLocale();
  const tag = locale === "hi" ? "hi-IN" : "en-IN";
  return {
    date: (iso: string | null) =>
      iso ? new Date(iso).toLocaleDateString(tag, { dateStyle: "medium" }) : "—",
    dateTime: (iso: string | null) =>
      iso ? new Date(iso).toLocaleString(tag, { dateStyle: "medium", timeStyle: "short" }) : "—",
  };
}

type ChipLook = {
  machine: "erasure_request" | "staff_membership" | "dark_pattern_audit" | "feature_flag";
  status: string;
};

/**
 * A request's state as the shared status chip (admin-platform-12): waiting is amber, in progress blue, done green,
 * failed red, ended grey. The shared map has no export or erasure-run machine, so these borrow the looks of
 * machines that have the same meaning (an icon plus a word, never colour alone).
 */
const LOOK: Record<string, ChipLook> = {
  pending: { machine: "erasure_request", status: "pending" },
  requested: { machine: "erasure_request", status: "pending" },
  processing: { machine: "staff_membership", status: "invited" },
  building: { machine: "staff_membership", status: "invited" },
  completed: { machine: "erasure_request", status: "completed" },
  ready: { machine: "erasure_request", status: "completed" },
  failed: { machine: "dark_pattern_audit", status: "fail" },
  expired: { machine: "feature_flag", status: "disabled" },
  cancelled: { machine: "feature_flag", status: "disabled" },
};

export function StateBadge({ status }: { status: string }) {
  const t = useTranslations("adminCompliance");
  const key = `status.${status}`;
  const look = LOOK[status] ?? { machine: "feature_flag", status: "disabled" };
  return (
    <StatusChip
      machine={look.machine}
      status={look.status}
      label={t.has(key as never) ? t(key as never) : humaniseCode(status)}
    />
  );
}

export function SectionCard({
  heading,
  hint,
  children,
}: {
  heading: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <Card className="space-y-3 p-4">
      <div className="space-y-1">
        <h2 className="text-base font-semibold">{heading}</h2>
        {hint ? <p className="max-w-prose text-sm text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </Card>
  );
}

/** A section's read failed: no retry when access is refused, one outline retry otherwise (wave 1 T7). */
export function QueryError({
  error,
  onRetry,
  retrying,
}: {
  error: Error;
  onRetry: () => void;
  retrying?: boolean;
}) {
  const t = useTranslations("adminCompliance");
  return (
    <DeskQueryError
      error={error}
      title={t("errorTitle")}
      onRetry={onRetry}
      retrying={retrying}
      headingLevel={3}
    />
  );
}

export function PageFooter({
  shown,
  total,
  capped,
  hasNext,
  loading,
  onMore,
}: {
  shown: number;
  total: number;
  capped: boolean;
  hasNext: boolean;
  loading: boolean;
  onMore: () => void;
}) {
  const t = useTranslations("adminCompliance");
  return (
    <div className="flex flex-col items-center gap-2">
      <p className="text-sm text-muted-foreground" role="status">
        {capped ? t("showingCapped", { shown, total }) : t("showing", { shown, total })}
      </p>
      {hasNext ? (
        <Button variant="outline" onClick={onMore} loading={loading}>
          {t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}
