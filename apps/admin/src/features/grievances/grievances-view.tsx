import {
  Alert,
  Card,
  EmptyState,
  FilterPills,
  Skeleton,
  StatusChip,
  buttonVariants,
  cn,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { QueueFooter } from "../shell/queue-footer";
import { AdminPage, DeskQueryError } from "../shell/admin-page";
import {
  SCOPES,
  STATUS_FOR_TAB,
  type GrievanceScopeFilter,
  type GrievanceTabFilter,
  type GrievancesSearch,
} from "./filters";
import { useCurrentUserId, useGrievanceQueue, useGrievanceStaff } from "./hooks";
import type { QueueItem, StaffMember } from "./schema";

const TABS: GrievanceTabFilter[] = ["open", "ack_due", "nch_escalated", "resolved", "closed"];

/** Builds a `/grievances` search object for a Link; the default tab is left out of the URL
 * (exactOptionalPropertyTypes forbids assigning `key: undefined`, same convention as
 * ../catalog-waves/catalog-waves-view.tsx). */
function grievancesSearch(tab: GrievanceTabFilter, scope: GrievanceScopeFilter): GrievancesSearch {
  return {
    ...(tab === "open" ? {} : { tab }),
    ...(scope === "all" ? {} : { scope }),
  };
}

/** Two labelled filter groups (status, who has it); both live in the URL (DESIGN 2.4). */
function Filters({ search }: { search: GrievancesSearch }) {
  const t = useTranslations("adminGrievances");
  const navigate = useNavigate();
  const current: GrievanceTabFilter = search.tab ?? "open";
  const scope: GrievanceScopeFilter = search.scope ?? "all";
  return (
    <div className="space-y-3">
      <FilterPills
        label={t("tabFilterLabel")}
        options={TABS.map((tab) => ({ value: tab, label: t(`tabs.${tab}`) }))}
        value={current}
        onValueChange={(tab) =>
          void navigate({ to: "/grievances", search: grievancesSearch(tab, scope) })
        }
      />
      <FilterPills
        label={t("scopeFilterLabel")}
        options={SCOPES.map((s) => ({ value: s, label: t(`scopes.${s}`) }))}
        value={scope}
        onValueChange={(s) =>
          void navigate({ to: "/grievances", search: grievancesSearch(current, s) })
        }
      />
    </div>
  );
}

/** Who has it: "You", a colleague's name from the picker list, or a fallback when the list could not load. */
function AssigneeText({
  id,
  me,
  staff,
}: {
  id: string | null | undefined;
  me: string | undefined;
  staff: StaffMember[];
}) {
  const t = useTranslations("adminGrievances");
  if (!id) return <span className="text-muted-foreground">{t("unassigned")}</span>;
  if (id === me) return <span>{t("assignedToMe")}</span>;
  const found = staff.find((m) => m.id === id);
  if (!found) return <span>{t("assignedToOther")}</span>;
  return <span>{found.name ?? t("staffNoName", { suffix: id.slice(-4) })}</span>;
}

/** A recorded breach is evidence and never goes away; the live "overdue" colour is separate. */
function BreachBadges({ g }: { g: QueueItem }) {
  const t = useTranslations("adminGrievances");
  return (
    <>
      {g.ack_breached ? (
        <span className="mt-1 block text-xs font-medium text-destructive">
          {t("breachBadge.acknowledge")}
        </span>
      ) : null}
      {g.resolve_breached ? (
        <span className="mt-1 block text-xs font-medium text-destructive">
          {t("breachBadge.resolve")}
        </span>
      ) : null}
    </>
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

/** The detail is a sheet on its own route, so closing it remounts this list. Focus goes back to the row that opened it. */
let lastOpened: string | null = null;
function restoreOpenedFocus() {
  const id = lastOpened;
  lastOpened = null;
  if (!id) return;
  for (const link of document.querySelectorAll<HTMLElement>(`a[data-grievance-id="${id}"]`)) {
    if (link.offsetParent !== null) {
      link.focus();
      return;
    }
  }
}

function Rows({ items, behindSheet }: { items: QueueItem[]; behindSheet: boolean }) {
  const t = useTranslations("adminGrievances");
  // Behind an open sheet the list stays put; focus goes back to the row once the sheet closes and the list remounts.
  useEffect(() => {
    if (!behindSheet) restoreOpenedFocus();
  }, [behindSheet]);
  const locale = useLocale() === "hi" ? "hi" : "en";
  const me = useCurrentUserId().data;
  const staff = useGrievanceStaff().data ?? [];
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
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.assigned")}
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
                    data-grievance-id={g.id}
                    onClick={() => (lastOpened = g.id)}
                    className="inline-flex min-h-11 items-center rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
                  {g.ack_breached ? <BreachBadges g={{ ...g, resolve_breached: false }} /> : null}
                </td>
                <td className="px-3 py-2">
                  <ResolveSlaCell g={g} />
                  {g.resolve_breached ? <BreachBadges g={{ ...g, ack_breached: false }} /> : null}
                </td>
                <td className="px-3 py-2">
                  <AssigneeText id={g.assigned_to} me={me} staff={staff} />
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
                  data-grievance-id={g.id}
                  onClick={() => (lastOpened = g.id)}
                  className="inline-flex min-h-11 items-center font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
              <BreachBadges g={g} />
              <p className="text-sm">
                <AssigneeText id={g.assigned_to} me={me} staff={staff} />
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
export function GrievancesView({
  search,
  behindSheet = false,
}: {
  search: GrievancesSearch;
  /** True when drawn behind an open grievance's sheet. */
  behindSheet?: boolean;
}) {
  const t = useTranslations("adminGrievances");
  const tab: GrievanceTabFilter = search.tab ?? "open";
  const scope: GrievanceScopeFilter = search.scope ?? "all";
  const q = useGrievanceQueue(STATUS_FOR_TAB[tab], scope);
  const showSkeleton = useDelayed(q.isPending);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const breachedCount = q.data?.pages[0]?.breached_count ?? 0;
  const filtered = search.tab !== undefined || search.scope !== undefined;

  return (
    <div className="space-y-4">
      <Filters search={search} />
      {breachedCount > 0 ? (
        <Alert variant="error">{t("breachedBanner", { count: breachedCount })}</Alert>
      ) : null}
      {q.isError && !q.data ? (
        <DeskQueryError
          error={q.error}
          title={t("loadError")}
          onRetry={() => void q.refetch()}
          retrying={q.isRefetching}
        />
      ) : q.isPending ? (
        showSkeleton ? (
          <div className="space-y-2" aria-busy="true">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : (
          <div className="h-64" aria-hidden="true" />
        )
      ) : items.length === 0 ? (
        <EmptyState
          title={filtered ? t("empty") : t("emptyAll")}
          hint={filtered ? t("emptyFilteredHint") : t("emptyHint")}
          secondaryAction={
            filtered ? (
              <Link to="/grievances" search={{}} className={buttonVariants({ variant: "outline" })}>
                {t("clearFilters")}
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <Rows items={items} behindSheet={behindSheet} />
          <QueueFooter
            status={t("showing", { shown: items.length })}
            hasMore={q.hasNextPage}
            loading={q.isFetchingNextPage}
            failed={q.isFetchNextPageError}
            onMore={() => void q.fetchNextPage()}
            moreLabel={t("loadMore")}
            loadingLabel={t("loadingMore")}
            failedLabel={t("loadMoreFailed")}
          />
        </>
      )}
    </div>
  );
}

/** /grievances: the page (heading, intro and queue). Also drawn behind an open grievance's sheet, with its filters. */
export function GrievancesPage({
  search,
  behindSheet = false,
}: {
  search: GrievancesSearch;
  behindSheet?: boolean;
}) {
  const t = useTranslations("adminGrievances");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <GrievancesView search={search} behindSheet={behindSheet} />
    </AdminPage>
  );
}
