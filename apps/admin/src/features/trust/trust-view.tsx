import { Card, EmptyState, PaginationNav, StatusChip, buttonVariants, cn } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { offsetForPage, PAGE_SIZE, type TrustSearch, type TrustTabFilter } from "./filters";
import { listTrustCases, type TrustCase } from "./mock";

const TABS: TrustTabFilter[] = [
  "all",
  "cod_abuse",
  "return_abuse",
  "fake_review",
  "linked_accounts",
];

/** Builds a `/trust` search object for a Link, carrying the current tab forward and omitting any
 * key whose value is undefined (exactOptionalPropertyTypes forbids assigning `key: undefined` to
 * an optional field, same convention as ../grievances/grievances-view.tsx). */
function trustSearch(
  search: TrustSearch,
  overrides: { tab?: TrustTabFilter | undefined; page?: number } = {},
): TrustSearch {
  const tab = "tab" in overrides ? overrides.tab : search.tab;
  const page = overrides.page;
  const result: TrustSearch = {};
  if (tab && tab !== "all") result.tab = tab;
  if (page && page > 1) result.page = page;
  return result;
}

function pillClass(active: boolean) {
  return cn(
    "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
    active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
  );
}

function FilterTabs({ search }: { search: TrustSearch }) {
  const t = useTranslations("adminTrust");
  const current: TrustTabFilter = search.tab ?? "all";
  return (
    <div role="tablist" aria-label={t("tabFilterLabel")} className="flex flex-wrap gap-2">
      {TABS.map((tab) => (
        <Link
          key={tab}
          to="/trust"
          search={trustSearch(search, { tab })}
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

function SubjectCell({ c }: { c: TrustCase }) {
  const t = useTranslations("adminTrust");
  return (
    <>
      {c.customerName ?? c.sellerName}
      <p className="font-normal text-muted-foreground tabular-nums">
        {t("contactMasked", { contact: c.maskedContact })}
      </p>
    </>
  );
}

function Rows({ items }: { items: TrustCase[] }) {
  const t = useTranslations("adminTrust");
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.caseNo")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.type")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.subject")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.risk")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.status")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((c) => (
              <tr key={c.id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium tabular-nums">
                  <Link
                    to="/trust/$caseId"
                    params={{ caseId: c.id }}
                    className="inline-flex min-h-11 items-center rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {c.caseNo}
                  </Link>
                </th>
                <td className="px-3 py-2">{t(`type.${c.type}`)}</td>
                <td className="px-3 py-2">
                  <SubjectCell c={c} />
                </td>
                <td className="px-3 py-2">
                  <StatusChip
                    machine="trust_risk"
                    status={c.riskLevel}
                    label={t(`risk.${c.riskLevel}`)}
                  />
                </td>
                <td className="px-3 py-2">
                  <StatusChip
                    machine="trust_case"
                    status={c.status}
                    label={t(`status.trust_case.${c.status}`)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((c) => (
          <li key={c.id}>
            <Card className="space-y-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <Link
                  to="/trust/$caseId"
                  params={{ caseId: c.id }}
                  className="inline-flex min-h-11 items-center font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {c.caseNo}
                </Link>
                <StatusChip
                  machine="trust_case"
                  status={c.status}
                  label={t(`status.trust_case.${c.status}`)}
                />
              </div>
              <p className="text-sm text-muted-foreground">{t(`type.${c.type}`)}</p>
              <p className="text-sm">
                <SubjectCell c={c} />
              </p>
              <StatusChip
                machine="trust_risk"
                status={c.riskLevel}
                label={t(`risk.${c.riskLevel}`)}
              />
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

export function TrustView({ search }: { search: TrustSearch }) {
  const t = useTranslations("adminTrust");
  const page = search.page ?? 1;
  const tab: TrustTabFilter = search.tab ?? "all";
  const offset = offsetForPage(page);
  const { items, total } = listTrustCases(tab, offset, PAGE_SIZE);
  const hasPrev = page > 1;
  const hasNext = offset + items.length < total;
  const btn = (off: boolean) =>
    cn(buttonVariants({ variant: "outline", size: "sm" }), "min-h-11", off && "invisible");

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
                  to="/trust"
                  search={trustSearch(search, { page: page - 1 })}
                  rel="prev"
                  className={btn(!hasPrev)}
                  aria-hidden={!hasPrev}
                  tabIndex={hasPrev ? undefined : -1}
                >
                  {t("pager.previous")}
                </Link>
              ) : (
                <Link
                  to="/trust"
                  search={trustSearch(search, { page: page + 1 })}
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
