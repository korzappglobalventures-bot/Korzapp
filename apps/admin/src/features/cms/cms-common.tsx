import { EmptyState, Skeleton, StatusChip, cn } from "@korza/ui";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";

/**
 * A banner's or collection's state as a chip (admin-platform-12): shown now (green), active but waiting for its
 * start (blue clock), not shown (neutral). The shared status map has no home-banner machine, so this borrows the
 * commission-rate display states, which have exactly these three looks.
 */
export function CmsStatusChip({ state }: { state: "live" | "scheduled" | "inactive" }) {
  const t = useTranslations("adminCms");
  const look = { live: "active", scheduled: "scheduled", inactive: "expired" } as const;
  return <StatusChip machine="commission_rate" status={look[state]} label={t(`status.${state}`)} />;
}

/** The panel's read failed: forbidden has no retry, a load error one outline retry (wave 1 T7). */
export function CmsLoadError({
  error,
  onRetry,
  retrying,
}: {
  error: unknown;
  onRetry: () => void;
  retrying: boolean;
}) {
  const t = useTranslations("adminCms");
  return (
    <DeskQueryError error={error} title={t("errorTitle")} onRetry={onRetry} retrying={retrying} />
  );
}

/** A list's loading frame, as tall as a few rows, invisible until the loading delay (no flash, no jump). */
export function CmsListSkeleton({ visible }: { visible: boolean }) {
  return (
    <div aria-hidden="true" className={cn("space-y-3", !visible && "invisible")}>
      <Skeleton className="h-11 w-40" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

/** An empty list in a card with an icon and the next step. */
export function CmsEmpty({ title, hint, icon }: { title: string; hint: string; icon: ReactNode }) {
  return <EmptyState icon={icon} title={title} hint={hint} className="py-8" />;
}
