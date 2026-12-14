import { Card, EmptyState, PaginationNav, StatusChip, buttonVariants, cn } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslations } from "use-intl";
import {
  offsetForPage,
  PAGE_SIZE,
  type GrievanceTabFilter,
  type GrievancesSearch,
} from "./filters";
import {
  isAckOverdue,
  isResolveOverdue,
  listGrievances,
  type Grievance,
  type GrievanceTab,
} from "./mock";

const TABS: GrievanceTabFilter[] = ["open", "ack_due", "nch_escalated", "resolved", "closed"];

/** Builds a `/grievances` search object for a Link, carrying the current tab forward and omitting
 * any key whose value is undefined (exactOptionalPropertyTypes forbids assigning `key: undefined`
 * to an optional field, same convention as ../catalog-waves/catalog-waves-view.tsx). */
function grievancesSearch(
  search: GrievancesSearch,
  overrides: { tab?: GrievanceTabFilter | undefined; page?: number } = {},
): GrievancesSearch {
  const tab = "tab" in overrides ? overrides.tab : search.tab;
  const page = overrides.page;
  const result: GrievancesSearch = {};
  if (tab) result.tab = tab;
  if (page && page > 1) result.page = page;
  return result;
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
          search={grievancesSearch(search, { tab: tab === "open" ? undefined : tab })}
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

function SourceBadge({ source }: { source: Grievance["source"] }) {
  const t = useTranslations("adminGrievances");
  return (
    <span className="inline-flex items-center rounded-md border border-border bg-background px-2 py-0.5 text-xs font-medium">
      {t(`source.${source}`)}
    </span>
  );
}

function AckSlaCell({ g }: { g: Grievance }) {
  const t = useTranslations("adminGrievances");
  const [now] = useState(() => Date.now());
  if (g.status !== "received") return <span className="text-muted-foreground">—</span>;
  const overdue = isAckOverdue(g, now);
  const hours = Math.round(Math.abs(Date.parse(g.acknowledgeDueAt) - now) / 3_600_000);
  return (
    <span className={cn("tabular-nums", overdue ? "font-medium text-destructive" : undefined)}>
      {overdue ? t("ackOverdue", { hours }) : t("ackDue", { hours })}
    </span>
  );
}

function ResolveSlaCell({ g }: { g: Grievance }) {
  const t = useTranslations("adminGrievances");
  const [now] = useState(() => Date.now());
  if (g.status === "resolved" || g.status === "rejected") {
    return <span className="text-muted-foreground">—</span>;
  }
  const overdue = isResolveOverdue(g, now);
  const days = Math.round(Math.abs(Date.parse(g.resolveDueAt) - now) / 86_400_000);
  return (
    <span className={cn("tabular-nums", overdue ? "font-medium text-destructive" : undefined)}>
      {overdue ? t("resolveOverdue", { days }) : t("resolveDue", { days })}
    </span>
  );
}

function Rows({ items }: { items: Grievance[] }) {
  const t = useTranslations("adminGrievances");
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
                {t("columns.complainant")}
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
                    {g.grievanceNo}
                  </Link>
                </th>
                <td className="px-3 py-2">
                  {g.complainantName}
                  <p className="font-normal text-muted-foreground tabular-nums">
                    {t("contactMasked", { last4: g.complainantContactLast4 })}
                  </p>
                </td>
                <td className="px-3 py-2">{t(`against.${g.againstType}`)}</td>
                <td className="px-3 py-2">
                  <SourceBadge source={g.source} />
                </td>
                <td className="px-3 py-2">
                  <StatusChip
                    machine="grievance"
                    status={g.status}
                    label={t(`status.grievance.${g.status}`)}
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
                  {g.grievanceNo}
                </Link>
                <StatusChip
                  machine="grievance"
                  status={g.status}
                  label={t(`status.grievance.${g.status}`)}
                />
              </div>
              <p className="text-sm text-muted-foreground">
                {g.complainantName} · {t("contactMasked", { last4: g.complainantContactLast4 })}
              </p>
              <p className="text-sm">{t(`against.${g.againstType}`)}</p>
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

export function GrievancesView({ search }: { search: GrievancesSearch }) {
  const t = useTranslations("adminGrievances");
  const page = search.page ?? 1;
  const tab: GrievanceTab = search.tab ?? "open";
  const offset = offsetForPage(page);
  const { items, total } = listGrievances(tab, offset, PAGE_SIZE);
  const hasPrev = page > 1;
  const hasNext = offset + items.length < total;
  const btn = (off: boolean) =>
    cn(
      buttonVariants({ variant: "outline", size: "sm" }),
      "min-h-11 md:min-h-9",
      off && "invisible",
    );

  return (
    <div className="space-y-4">
      <FilterTabs search={search} />
      {items.length === 0 ? (
        <EmptyState title={t("empty")} hint={t("emptyHint")} />
      ) : (
        <>
          <Rows items={items} />
          <PaginationNav
            label={t("pager.label")}
            prev={{ href: "#", label: t("pager.previous") }}
            next={{ href: "#", label: t("pager.next") }}
            status={t("showing", { shown: offset + items.length, total })}
            renderLink={({ side }) =>
              side === "prev" ? (
                <Link
                  to="/grievances"
                  search={grievancesSearch(search, { page: page - 1 })}
                  rel="prev"
                  className={btn(!hasPrev)}
                  aria-hidden={!hasPrev}
                  tabIndex={hasPrev ? undefined : -1}
                >
                  {t("pager.previous")}
                </Link>
              ) : (
                <Link
                  to="/grievances"
                  search={grievancesSearch(search, { page: page + 1 })}
                  rel="next"
                  className={btn(!hasNext)}
                  aria-hidden={!hasNext}
                  tabIndex={hasNext ? undefined : -1}
                >
                  {t("pager.next")}
                </Link>
              )
            }
          />
        </>
      )}
    </div>
  );
}
