import {
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  PaginationNav,
  StatusChip,
  buttonVariants,
  cn,
  formatDateTime,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { offsetForPage, PAGE_SIZE, type SellersSearch, type SellersTab } from "./filters";
import {
  ONBOARDING_FUNNEL,
  isGstThresholdAlert,
  listFieldVisits,
  listSellers,
  type FieldVisit,
  type Seller,
  type SellerSegment,
  type SellerStatus,
} from "./mock";

const LOCALE = "en" as const;

/** Builds a `/sellers` search object for a Link/navigate call, carrying the current filters
 * forward and omitting any key whose value is undefined (exactOptionalPropertyTypes forbids
 * assigning `key: undefined` to an optional field, same convention as ../returns/returns-view.tsx). */
function directorySearch(
  search: SellersSearch,
  overrides: {
    status?: SellerStatus | undefined;
    segment?: SellerSegment | undefined;
    q?: string | undefined;
    page?: number;
  } = {},
): SellersSearch {
  const status = "status" in overrides ? overrides.status : search.status;
  const segment = "segment" in overrides ? overrides.segment : search.segment;
  const q = "q" in overrides ? overrides.q : search.q;
  const page = overrides.page;
  const result: SellersSearch = { tab: "directory" };
  if (status) result.status = status;
  if (segment) result.segment = segment;
  if (q) result.q = q;
  if (page && page > 1) result.page = page;
  return result;
}

const STATUSES: SellerStatus[] = ["approved", "live", "warned", "on_hold", "suspended", "closed"];
const SEGMENTS: SellerSegment[] = ["A", "B", "C"];

/** The seller's own self-view labels onboarding.status.badge differently; this is the admin's
 * view of the same states (same reuse as ../dashboard/dashboard-view.tsx's useSellerStatusLabel). */
function useSellerStatusLabel() {
  const ordersT = useTranslations("orders");
  return (status: string) => {
    const key = `status.seller.${status}`;
    return ordersT.has(key as never) ? ordersT(key as never) : status;
  };
}

export function VerifiedMakerBadge() {
  const t = useTranslations("adminSellers");
  return (
    <span className="inline-flex items-center rounded-md border border-success/50 bg-success/10 px-2 py-0.5 text-sm font-medium text-success">
      {t("directory.verifiedMaker")}
    </span>
  );
}

export function GstThresholdBadge({ pct }: { pct: number }) {
  const t = useTranslations("adminSellers");
  return (
    <span className="inline-flex items-center rounded-md border border-warning/50 bg-warning/10 px-2 py-0.5 text-sm font-medium text-warning">
      {t("directory.gstThresholdAlert", { pct })}
    </span>
  );
}

function SellerFlags({ s }: { s: Seller }) {
  if (!s.verifiedMaker && !isGstThresholdAlert(s)) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {s.verifiedMaker ? <VerifiedMakerBadge /> : null}
      {isGstThresholdAlert(s) ? <GstThresholdBadge pct={s.gstThresholdPct ?? 0} /> : null}
    </div>
  );
}

function CommissionOverrideCell({ s }: { s: Seller }) {
  const t = useTranslations("adminSellers");
  if (s.commissionOverride === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="tabular-nums">
      {t("directory.overrideLine", {
        label: s.commissionOverride.label,
        pct: (s.commissionOverride.rateBps / 100).toFixed(2),
      })}
    </span>
  );
}

function Rows({ items }: { items: Seller[] }) {
  const t = useTranslations("adminSellers");
  const statusLabel = useSellerStatusLabel();
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("directory.tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("directory.columns.seller")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("directory.columns.segment")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("directory.columns.status")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("directory.columns.flags")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("directory.columns.commissionOverride")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((s) => (
              <tr key={s.sellerId} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  <Link
                    to="/sellers/$sellerId"
                    params={{ sellerId: s.sellerId }}
                    className="rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {s.displayName}
                  </Link>
                  <p className="text-sm font-normal text-muted-foreground">{s.homeCity}</p>
                </th>
                <td className="px-3 py-2">{t(`segment.${s.segment}`)}</td>
                <td className="px-3 py-2">
                  <StatusChip machine="seller" status={s.status} label={statusLabel(s.status)} />
                </td>
                <td className="px-3 py-2">
                  <SellerFlags s={s} />
                </td>
                <td className="px-3 py-2">
                  <CommissionOverrideCell s={s} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((s) => (
          <li key={s.sellerId}>
            <Card className="space-y-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <Link
                  to="/sellers/$sellerId"
                  params={{ sellerId: s.sellerId }}
                  className="font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {s.displayName}
                </Link>
                <StatusChip machine="seller" status={s.status} label={statusLabel(s.status)} />
              </div>
              <p className="text-sm text-muted-foreground">
                {s.homeCity} · {t(`segment.${s.segment}`)}
              </p>
              <SellerFlags s={s} />
              <p className="text-sm">
                <CommissionOverrideCell s={s} />
              </p>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

function pillClass(active: boolean) {
  return cn(
    "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
    active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
  );
}

function FilterPills({ search }: { search: SellersSearch }) {
  const t = useTranslations("adminSellers");
  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label={t("directory.statusFilterLabel")}
        className="flex flex-wrap gap-2"
      >
        <Link
          to="/sellers"
          search={directorySearch(search, { status: undefined })}
          aria-current={search.status === undefined ? "true" : undefined}
          className={pillClass(search.status === undefined)}
        >
          {t("directory.filterAll")}
        </Link>
        {STATUSES.map((status) => (
          <Link
            key={status}
            to="/sellers"
            search={directorySearch(search, { status })}
            aria-current={search.status === status ? "true" : undefined}
            className={pillClass(search.status === status)}
          >
            {t(`status.${status}`)}
          </Link>
        ))}
      </div>
      <div
        role="group"
        aria-label={t("directory.segmentFilterLabel")}
        className="flex flex-wrap gap-2"
      >
        <Link
          to="/sellers"
          search={directorySearch(search, { segment: undefined })}
          aria-current={search.segment === undefined ? "true" : undefined}
          className={pillClass(search.segment === undefined)}
        >
          {t("directory.filterAll")}
        </Link>
        {SEGMENTS.map((segment) => (
          <Link
            key={segment}
            to="/sellers"
            search={directorySearch(search, { segment })}
            aria-current={search.segment === segment ? "true" : undefined}
            className={pillClass(search.segment === segment)}
          >
            {t(`segment.${segment}`)}
          </Link>
        ))}
      </div>
    </div>
  );
}

function SearchBox({ search }: { search: SellersSearch }) {
  const t = useTranslations("adminSellers");
  const navigate = useNavigate();
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const value = new FormData(e.currentTarget).get("q");
        const q = typeof value === "string" ? value : "";
        void navigate({
          to: "/sellers",
          search: directorySearch(search, { q: q.trim() || undefined }),
        });
      }}
    >
      <Field label={t("directory.searchLabel")}>
        {(c) => <Input {...c} type="search" name="q" defaultValue={search.q ?? ""} />}
      </Field>
      <Button type="submit" variant="outline">
        {t("directory.searchButton")}
      </Button>
    </form>
  );
}

function DirectoryTab({ search }: { search: SellersSearch }) {
  const t = useTranslations("adminSellers");
  const page = search.page ?? 1;
  const { items, total } = listSellers(
    { status: search.status, segment: search.segment, q: search.q },
    offsetForPage(page),
    PAGE_SIZE,
  );
  const offset = offsetForPage(page);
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
      <SearchBox search={search} />
      <FilterPills search={search} />
      {items.length === 0 ? (
        <EmptyState title={t("directory.empty")} hint={t("directory.emptyHint")} />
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
                  to="/sellers"
                  search={directorySearch(search, { page: page - 1 })}
                  rel="prev"
                  className={btn(!hasPrev)}
                  aria-hidden={!hasPrev}
                  tabIndex={hasPrev ? undefined : -1}
                >
                  {t("pager.previous")}
                </Link>
              ) : (
                <Link
                  to="/sellers"
                  search={directorySearch(search, { page: page + 1 })}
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

function FunnelStage({ count, label }: { count: number; label: string }) {
  return (
    <Card className="flex-1 space-y-1 p-3 text-center">
      <p className="text-2xl font-semibold tabular-nums">{count}</p>
      <p className="text-sm text-muted-foreground">{label}</p>
    </Card>
  );
}

function OnboardingFunnelCard() {
  const t = useTranslations("adminSellers");
  const f = ONBOARDING_FUNNEL;
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{t("success.funnelHeading")}</h2>
      <div className="flex flex-wrap gap-2">
        <FunnelStage count={f.lead} label={t("success.funnel.lead")} />
        <FunnelStage count={f.kyc} label={t("success.funnel.kyc")} />
        <FunnelStage count={f.firstListing} label={t("success.funnel.firstListing")} />
        <FunnelStage count={f.live5Plus} label={t("success.funnel.live5Plus")} />
        <FunnelStage count={f.firstSale} label={t("success.funnel.firstSale")} />
      </div>
    </section>
  );
}

function VisitRows({ items }: { items: FieldVisit[] }) {
  const t = useTranslations("adminSellers");
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("success.visitsTableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("success.columns.seller")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("success.columns.agent")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("success.columns.purpose")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("success.columns.outcome")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("success.columns.visitedAt")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((v) => (
              <tr key={v.id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  {v.sellerName}
                </th>
                <td className="px-3 py-2">{v.agentName}</td>
                <td className="px-3 py-2">{t(`success.purpose.${v.purpose}`)}</td>
                <td className="px-3 py-2">{v.outcome}</td>
                <td className="px-3 py-2 tabular-nums">{formatDateTime(v.visitedAt, LOCALE)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((v) => (
          <li key={v.id}>
            <Card className="space-y-1 p-3">
              <p className="font-medium">{v.sellerName}</p>
              <p className="text-sm text-muted-foreground">
                {v.agentName} · {t(`success.purpose.${v.purpose}`)}
              </p>
              <p className="text-sm">{v.outcome}</p>
              <p className="text-sm text-muted-foreground tabular-nums">
                {formatDateTime(v.visitedAt, LOCALE)}
              </p>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

function SuccessConsoleTab({ search }: { search: SellersSearch }) {
  const t = useTranslations("adminSellers");
  const page = search.page ?? 1;
  const { items, total } = listFieldVisits(offsetForPage(page), PAGE_SIZE);
  const offset = offsetForPage(page);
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
      <OnboardingFunnelCard />
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-muted-foreground">
          {t("success.visitsHeading")}
        </h2>
        <VisitRows items={items} />
        <PaginationNav
          label={t("pager.label")}
          prev={{ href: "#", label: t("pager.previous") }}
          next={{ href: "#", label: t("pager.next") }}
          status={t("showing", { shown: offset + items.length, total })}
          renderLink={({ side }) =>
            side === "prev" ? (
              <Link
                to="/sellers"
                search={{ tab: "success", ...(page > 2 ? { page: page - 1 } : {}) }}
                rel="prev"
                className={btn(!hasPrev)}
                aria-hidden={!hasPrev}
                tabIndex={hasPrev ? undefined : -1}
              >
                {t("pager.previous")}
              </Link>
            ) : (
              <Link
                to="/sellers"
                search={{ tab: "success", page: page + 1 }}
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
      </section>
    </div>
  );
}

function TabLink({ value, current }: { value: SellersTab; current: SellersTab }) {
  const t = useTranslations("adminSellers");
  return (
    <Link
      to="/sellers"
      search={{ tab: value }}
      role="tab"
      aria-selected={current === value}
      className={cn(
        "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
        current === value
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-background",
      )}
    >
      {t(`tabs.${value}`)}
    </Link>
  );
}

export function SellersView({ search }: { search: SellersSearch }) {
  const t = useTranslations("adminSellers");
  const tab: SellersTab = search.tab ?? "directory";
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={t("title")} className="flex flex-wrap gap-2">
        <TabLink value="directory" current={tab} />
        <TabLink value="success" current={tab} />
      </div>
      {tab === "directory" ? (
        <DirectoryTab search={search} />
      ) : (
        <SuccessConsoleTab search={search} />
      )}
    </div>
  );
}
