import { Button, Card, cn } from "@korza/ui";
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

/** A plain text badge (the status machines of StatusChip do not cover these request states). */
export function StateBadge({ status }: { status: string }) {
  const t = useTranslations("adminCompliance");
  const key = `status.${status}`;
  const tone =
    status === "failed" || status === "expired"
      ? "border-destructive/50 text-destructive"
      : status === "completed" || status === "ready"
        ? "border-success/50 text-success"
        : "border-border text-foreground";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-2 py-0.5 text-sm font-medium",
        tone,
      )}
    >
      {t.has(key as never) ? t(key as never) : status}
    </span>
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
        {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </Card>
  );
}

export function QueryError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const t = useTranslations("adminCompliance");
  return (
    <div role="alert" className="space-y-2 rounded-md border border-destructive/50 p-3">
      <p className="font-medium">{t("errorTitle")}</p>
      <p className="text-sm text-muted-foreground">
        {error.message === "forbidden" ? t("errorForbidden") : t("errorHint")}
      </p>
      {error.message === "forbidden" ? null : (
        <Button variant="outline" onClick={onRetry}>
          {t("retry")}
        </Button>
      )}
    </div>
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
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-sm text-muted-foreground" role="status">
        {capped ? t("showingCapped", { shown, total }) : t("showing", { shown, total })}
      </p>
      {hasNext ? (
        <Button variant="outline" onClick={onMore} disabled={loading}>
          {t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}

export const selectClass =
  "h-11 min-w-40 rounded-md border border-input bg-background px-3 text-base";
