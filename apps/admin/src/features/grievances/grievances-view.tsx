import {
  Button,
  Card,
  EmptyState,
  Skeleton,
  StatusChip,
  cn,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { STATUS_FOR_TAB, type GrievanceTabFilter, type GrievancesSearch } from "./filters";
import { useGrievanceQueue } from "./hooks";
import type { QueueItem } from "./schema";

const TABS: GrievanceTabFilter[] = ["open", "ack_due", "nch_escalated", "resolved", "closed"];

/** Builds a `/grievances` search object for a Link; the default tab is left out of the URL
 * (exactOptionalPropertyTypes forbids assigning `key: undefined`, same convention as
 * ../catalog-waves/catalog-waves-view.tsx). */
function grievancesSearch(tab: GrievanceTabFilter): GrievancesSearch {
  return tab === "open" ? {} : { tab };
}

function pillClass(active: boolean) {
  return cn(
    "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
    active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
  );
}

function FilterTabs({ search }: { search: GrievancesSearch }) {
  const t = useTranslations("adminGrievances");
  const current: GrievanceTabFilter = search.tab ?? "open";
  return (
    <div role="tablist" aria-label={t("tabFilterLabel")} className="flex flex-wrap gap-2">
      {TABS.map((tab) => (
        <Link
          key={tab}
          to="/grievances"
          search={grievancesSearch(tab)}
          role="tab"
          aria-selected={current === tab}
          className={pillClass(current === tab)}
        >
          {t(`tabs.${tab}`)}
        </Link>
      ))}
    </div>
  );
}

function SourceBadge({ source }: { source: QueueItem["source"] }) {
  const t = useTranslations("adminGrievances");
  return (
    <span className="inline-flex items-center rounded-md border border-border bg-background px-2 py-0.5 text-xs font-medium">
      {t(`source.${source}` as never)}
    </span>
  );
}

/** The server computes "overdue" from its own clock; the hours are only for the label. */
function AckSlaCell({ g }: { g: QueueItem }) {
  const t = useTranslations("adminGrievances");
  const [now] = useState(() => Date.now());
  if (g.status !== "received") return <span className="text-muted-foreground">—</span>;
  const hours = Math.round(Math.abs(Date.parse(g.acknowledge_due_at) - now) / 3_600_000);
  return (
    <span
      className={cn("tabular-nums", g.ack_overdue ? "font-medium text-destructive" : undefined)}
    >
      {g.ack_overdue ? t("ackOverdue", { hours }) : t("ackDue", { hours })}
    </span>
  );
}

function ResolveSlaCell({ g }: { g: QueueItem }) {
  const t = useTranslations("adminGrievances");
  const [now] = useState(() => Date.now());
  if (g.status === "resolved" || g.status === "rejected") {
    return <span className="text-muted-foreground">—</span>;
  }
  const days = Math.round(Math.abs(Date.parse(g.resolve_due_at) - now) / 86_400_000);
  return (
    <span
      className={cn("tabular-nums", g.resolve_overdue ? "font-medium text-destructive" : undefined)}
    >
      {g.resolve_overdue ? t("resolveOverdue", { days }) : t("resolveDue", { days })}
    </span>
  );
}

function Rows({ items }: { items: QueueItem[] }) {
  const t = useTranslations("adminGrievances");
  const locale = useLocale() === "hi" ? "hi" : "en";
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.grievanceNo")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.received")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.against")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.source")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.status")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.ackSla")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.resolveSla")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((g) => (
              <tr key={g.id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium tabular-nums">
                  <Link
                    to="/grievances/$grievanceId"
                    params={{ grievanceId: g.id }}
                    className="rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {g.grievance_no}
                  </Link>
                </th>
                <td className="px-3 py-2 tabular-nums">{formatDateTime(g.received_at, locale)}</td>
                <td className="px-3 py-2">{t(`against.${g.against_type}` as never)}</td>
                <td className="px-3 py-2">
                  <SourceBadge source={g.source} />
                </td>
                <td className="px-3 py-2">
                  <StatusChip
                    machine="grievance"
                    status={g.status}
                    label={t(`status.grievance.${g.status}` as never)}
                  />
                </td>
                <td className="px-3 py-2">
                  <AckSlaCell g={g} />
                </td>
                <td className="px-3 py-2">
                  <ResolveSlaCell g={g} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((g) => (
          <li key={g.id}>
            <Card className="space-y-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <Link
                  to="/grievances/$grievanceId"
                  params={{ grievanceId: g.id }}
                  className="font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {g.grievance_no}
                </Link>
                <StatusChip
                  machine="grievance"
                  status={g.status}
                  label={t(`status.grievance.${g.status}` as never)}
                />
              </div>
              <p className="text-sm text-muted-foreground tabular-nums">
                {formatDateTime(g.received_at, locale)}
              </p>
              <p className="text-sm">{t(`against.${g.against_type}` as never)}</p>
              <SourceBadge source={g.source} />
              <p className="text-sm">
                <AckSlaCell g={g} />
              </p>
              <p className="text-sm">
                <ResolveSlaCell g={g} />
              </p>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Open grievances by tab, nearest resolution deadline first (the order comes from the RPC).
 * The list carries no personal data; the complainant's name and contact are on the audited detail. */
export function GrievancesView({ search }: { search: GrievancesSearch }) {
  const t = useTranslations("adminGrievances");
  const tab: GrievanceTabFilter = search.tab ?? "open";
  const q = useGrievanceQueue(STATUS_FOR_TAB[tab], "all");
  const showSkeleton = useDelayed(q.isPending);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-4">
      <FilterTabs search={search} />
      {q.isError ? (
        <EmptyState
          role="alert"
          title={t(q.error.message === "forbidden" ? "forbidden" : "loadError")}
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
        <EmptyState title={t("empty")} hint={t("emptyHint")} />
      ) : (
        <Rows items={items} />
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
