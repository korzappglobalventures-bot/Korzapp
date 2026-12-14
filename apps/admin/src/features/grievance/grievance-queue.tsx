import { Button, Card, EmptyState, Skeleton, formatDateTime, useDelayed } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useGrievanceQueue } from "./hooks";
import {
  GRIEVANCE_STATUSES,
  QUEUE_SCOPES,
  type GrievanceStatus,
  type QueueItem,
  type QueueScope,
} from "./schema";

const selectClass = "h-11 rounded-md border border-border bg-background px-3 text-sm md:h-9";

export const asLocale = (l: string) => (l === "hi" ? "hi" : "en");

/** Text plus a border, never colour alone: an overdue clock is named. */
export function OverdueBadges({ ack, resolve }: { ack: boolean; resolve: boolean }) {
  const t = useTranslations("adminGrievance");
  if (!ack && !resolve) return null;
  return (
    <>
      {ack ? (
        <span className="rounded-full border border-destructive px-2 py-0.5 text-xs font-medium text-destructive">
          {t("overdue.ack")}
        </span>
      ) : null}
      {resolve ? (
        <span className="rounded-full border border-destructive px-2 py-0.5 text-xs font-medium text-destructive">
          {t("overdue.resolve")}
        </span>
      ) : null}
    </>
  );
}

function Row({ item }: { item: QueueItem }) {
  const t = useTranslations("adminGrievance");
  const locale = asLocale(useLocale());
  const open = item.status !== "resolved" && item.status !== "rejected";
  const overdue = item.ack_overdue || item.resolve_overdue;
  return (
    <li>
      <Link
        to="/grievance/$grievanceId"
        params={{ grievanceId: item.id }}
        aria-label={t("queue.rowLabel", { no: item.grievance_no })}
        className="block rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Card className={`space-y-1 p-4 ${overdue ? "border-destructive" : ""}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-base font-medium">
              {item.grievance_no} · {t(`against.${item.against_type}` as never)}
            </p>
            <span className="flex flex-wrap gap-2 text-xs">
              <OverdueBadges ack={item.ack_overdue} resolve={item.resolve_overdue} />
              <span className="rounded-full bg-muted px-2 py-0.5">
                {t(`status.${item.status}` as never)}
              </span>
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {t("queue.received", { when: formatDateTime(item.received_at, locale) })}
            {" · "}
            {t(`source.${item.source}` as never)}
          </p>
          {open ? (
            <p className="text-xs text-muted-foreground">
              {item.acknowledged_at
                ? t("queue.ackedAt", { when: formatDateTime(item.acknowledged_at, locale) })
                : t("queue.ackDue", { when: formatDateTime(item.acknowledge_due_at, locale) })}
              {" · "}
              {t("queue.resolveDue", { when: formatDateTime(item.resolve_due_at, locale) })}
            </p>
          ) : null}
        </Card>
      </Link>
    </li>
  );
}

/** Open grievances, nearest resolution deadline first (the order comes from the RPC). No personal data here. */
export function GrievanceQueue() {
  const t = useTranslations("adminGrievance");
  const [status, setStatus] = useState<GrievanceStatus | "">("");
  const [scope, setScope] = useState<QueueScope>("all");
  const q = useGrievanceQueue(status === "" ? null : status, scope);
  const showSkeleton = useDelayed(q.isPending);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <label className="space-y-1 text-sm">
          <span className="block font-medium">{t("queue.statusFilter")}</span>
          <select
            className={selectClass}
            value={status}
            onChange={(e) => setStatus(e.target.value as GrievanceStatus | "")}
          >
            <option value="">{t("queue.allOpen")}</option>
            {GRIEVANCE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}` as never)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="block font-medium">{t("queue.scopeFilter")}</span>
          <select
            className={selectClass}
            value={scope}
            onChange={(e) => setScope(e.target.value as QueueScope)}
          >
            {QUEUE_SCOPES.map((s) => (
              <option key={s} value={s}>
                {t(`scope.${s}` as never)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {q.isError ? (
        <EmptyState
          role="alert"
          title={t(q.error.message === "forbidden" ? "forbidden" : "errorTitle")}
          action={<Button onClick={() => void q.refetch()}>{t("retry")}</Button>}
        />
      ) : q.isPending ? (
        showSkeleton ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : null
      ) : items.length === 0 ? (
        <EmptyState title={t("queue.empty")} />
      ) : (
        <ul className="space-y-3">
          {items.map((i) => (
            <Row key={i.id} item={i} />
          ))}
        </ul>
      )}
      {q.hasNextPage ? (
        <Button
          variant="outline"
          className="w-full"
          disabled={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          {q.isFetchingNextPage ? t("working") : t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}
