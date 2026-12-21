import {
  Button,
  Card,
  EmptyState,
  Skeleton,
  StatusChip,
  buttonVariants,
  cn,
  navIcons,
  useDelayed,
} from "@korza/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { fetchReturnPickupStuck } from "../delivery-exceptions/rider-api";
import { useKycQueue } from "../kyc/hooks";
import { useModerationQueue } from "../moderation/hooks";
import { useAdminOrders, useOrderStatusLabel } from "../orders/hooks";
import { TrendCard } from "./trend/trend-card";

type IconComponent = typeof navIcons.kyc;

function CardSkeleton() {
  return <Skeleton className="h-40 w-full" />;
}

function CardHeading({ icon: Icon, children }: { icon: IconComponent; children: string }) {
  return (
    <h2 className="flex items-center gap-2 text-base font-semibold">
      <Icon aria-hidden="true" className="size-5 text-muted-foreground" />
      {children}
    </h2>
  );
}

function CtaLink({ to, children }: { to: "/kyc" | "/moderation" | "/orders"; children: string }) {
  return (
    <Link
      to={to}
      // Three cards each with a shortcut: outline, so no one of them shouts over the others (one primary action per screen).
      className={cn(
        buttonVariants({ variant: "outline", size: "sm", block: true }),
        "mt-auto min-h-11",
      )}
    >
      {children}
    </Link>
  );
}

/** How many sellers are waiting on a KYC decision (migration 0047 api.kyc_queue), oldest first page only. */
function KycCard() {
  const t = useTranslations("adminDashboard");
  const q = useKycQueue("kyc_pending");
  const showSkeleton = useDelayed(q.isPending);

  if (q.isPending) return showSkeleton ? <CardSkeleton /> : null;

  if (q.isError) {
    const forbidden = q.error.message === "forbidden";
    return (
      <Card className="flex flex-col gap-3 p-4">
        <CardHeading icon={navIcons.kyc}>{t("kyc.title")}</CardHeading>
        <p className="text-sm text-muted-foreground">
          {forbidden ? t("kyc.errorForbidden") : t("kyc.errorTitle")}
        </p>
        {!forbidden ? (
          <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
            {t("retry")}
          </Button>
        ) : null}
      </Card>
    );
  }

  const items = q.data.pages[0]?.items ?? [];
  const hasMore = q.data.pages[0]?.next != null;
  const oldestHours = items.length > 0 ? Math.max(...items.map((i) => i.age_hours)) : null;

  return (
    <Card className="flex flex-col gap-3 p-4">
      <CardHeading icon={navIcons.kyc}>{t("kyc.title")}</CardHeading>
      {items.length === 0 ? (
        <p className="text-muted-foreground">{t("kyc.empty")}</p>
      ) : (
        <div className="space-y-1">
          <p className="text-xl font-semibold tabular-nums">
            {t("kyc.pending", { count: hasMore ? `${items.length}+` : items.length })}
          </p>
          {oldestHours !== null ? (
            <p className="text-sm text-muted-foreground tabular-nums">
              {t("kyc.oldest", { hours: Math.round(oldestHours) })}
            </p>
          ) : null}
        </div>
      )}
      <CtaLink to="/kyc">{t("kyc.cta")}</CtaLink>
    </Card>
  );
}

/** How many listings are waiting for a decision (migration 0060 api.moderation_queue). */
function ModerationCard() {
  const t = useTranslations("adminDashboard");
  const q = useModerationQueue();
  const showSkeleton = useDelayed(q.isPending);

  if (q.isPending) return showSkeleton ? <CardSkeleton /> : null;

  if (q.isError) {
    const forbidden = q.error.message === "forbidden";
    return (
      <Card className="flex flex-col gap-3 p-4">
        <CardHeading icon={navIcons.moderation}>{t("moderation.title")}</CardHeading>
        <p className="text-sm text-muted-foreground">
          {forbidden ? t("moderation.errorForbidden") : t("moderation.errorTitle")}
        </p>
        {!forbidden ? (
          <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
            {t("retry")}
          </Button>
        ) : null}
      </Card>
    );
  }

  const page = q.data.pages[0];
  const total = page?.total ?? 0;
  // Resubmission count is only known for the items actually loaded (first page), not the total.
  const resubmitted = (page?.items ?? []).filter((i) => i.resubmission).length;

  return (
    <Card className="flex flex-col gap-3 p-4">
      <CardHeading icon={navIcons.moderation}>{t("moderation.title")}</CardHeading>
      {total === 0 ? (
        <p className="text-muted-foreground">{t("moderation.empty")}</p>
      ) : (
        <div className="space-y-1">
          <p className="text-xl font-semibold tabular-nums">
            {t("moderation.inReview", { count: total })}
          </p>
          {resubmitted > 0 ? (
            <p className="text-sm text-muted-foreground tabular-nums">
              {t("moderation.resubmitted", { count: resubmitted })}
            </p>
          ) : null}
        </div>
      )}
      <CtaLink to="/moderation">{t("moderation.cta")}</CtaLink>
    </Card>
  );
}

/** Platform-wide order count and the latest order's status (migration 0036 api.admin_orders, all statuses). */
function OrdersCard() {
  const t = useTranslations("adminDashboard");
  const label = useOrderStatusLabel();
  const q = useAdminOrders(undefined, 1);
  const showSkeleton = useDelayed(q.isPending);

  if (q.isPending) return showSkeleton ? <CardSkeleton /> : null;

  if (q.isError) {
    const forbidden = q.error.message === "forbidden";
    return (
      <Card className="flex flex-col gap-3 p-4">
        <CardHeading icon={navIcons.orders}>{t("orders.title")}</CardHeading>
        <p className="text-sm text-muted-foreground">
          {forbidden ? t("orders.errorForbidden") : t("orders.errorTitle")}
        </p>
        {!forbidden ? (
          <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
            {t("retry")}
          </Button>
        ) : null}
      </Card>
    );
  }

  const latest = q.data.items[0];

  return (
    <Card className="flex flex-col gap-3 p-4">
      <CardHeading icon={navIcons.orders}>{t("orders.title")}</CardHeading>
      {q.data.total === 0 ? (
        <p className="text-muted-foreground">{t("orders.empty")}</p>
      ) : (
        <div className="space-y-1">
          <p className="text-xl font-semibold tabular-nums">
            {t("orders.count", { count: q.data.total })}
          </p>
          {latest ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <span className="tabular-nums">{t("orders.latest", { no: latest.order_no })}</span>
              <StatusChip machine="order" status={latest.status} label={label(latest.status)} />
            </p>
          ) : null}
        </div>
      )}
      <CtaLink to="/orders">{t("orders.cta")}</CtaLink>
    </Card>
  );
}

/**
 * Rider pickups of returns that look stuck (migration 0198). Shown only when there is at least one: a person without the permission, a failed read or a count of zero
 * all show nothing, so the home screen stays quiet when the rider chain is off.
 */
function StuckPickupsNotice() {
  const t = useTranslations("adminDashboard");
  const q = useQuery({
    queryKey: ["admin-rider", "return-pickups-stuck"],
    queryFn: fetchReturnPickupStuck,
    retry: false,
  });
  if (!q.data || q.data.count === 0) return null;
  return (
    <Link
      to="/delivery-exceptions"
      className="flex min-h-11 items-center rounded-md border border-border bg-muted/40 px-3 py-2 text-sm font-medium underline"
    >
      {t("stuckPickups", { count: q.data.count })}
    </Link>
  );
}

interface WaitingRow {
  key: string;
  seller: string;
  product: string | null;
  category: string | null;
  statusNode: ReactNode;
  ageHours: number;
  review: { kind: "kyc"; sellerId: string } | { kind: "moderation"; productId: string };
}

/** The one review link a waiting row can point to; a literal `to` per kind keeps the router's route types. */
function ReviewLink({ row, className }: { row: WaitingRow; className?: string }) {
  const t = useTranslations("adminDashboard");
  return row.review.kind === "kyc" ? (
    <Link to="/kyc/$sellerId" params={{ sellerId: row.review.sellerId }} className={className}>
      {t("queue.review")}
    </Link>
  ) : (
    <Link
      to="/moderation/$productId"
      params={{ productId: row.review.productId }}
      className={className}
    >
      {t("queue.review")}
    </Link>
  );
}

/** The seller's self-view labels onboarding.status.badge differently; this is the admin's own view of the same states. */
function useSellerStatusLabel() {
  const ordersT = useTranslations("orders");
  return (status: string) => {
    const key = `status.seller.${status}`;
    return ordersT.has(key as never) ? ordersT(key as never) : status;
  };
}

function useProductStatusLabel() {
  const ordersT = useTranslations("orders");
  return (status: string) => {
    const key = `status.product.${status}`;
    return ordersT.has(key as never) ? ordersT(key as never) : status;
  };
}

/** Hours since `iso`, for a moderation item's submitted_at (no server-computed age_hours unlike KYC). */
function hoursSince(iso: string, now: Date = new Date()): number {
  return Math.max(0, (now.getTime() - new Date(iso).getTime()) / 3_600_000);
}

const MAX_WAITING_ROWS = 5;

/** The combined KYC + moderation queues, oldest-waiting first (capped), reusing the KPI cards' own queries. */
function WaitingQueue() {
  const t = useTranslations("adminDashboard");
  const sellerLabel = useSellerStatusLabel();
  const productLabel = useProductStatusLabel();
  const kyc = useKycQueue("kyc_pending");
  const moderation = useModerationQueue();
  const showSkeleton = useDelayed(kyc.isPending || moderation.isPending);

  if (kyc.isPending || moderation.isPending) {
    return showSkeleton ? (
      <Card className="space-y-2 p-4" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </Card>
    ) : null;
  }

  if (kyc.isError && moderation.isError) {
    const forbidden = kyc.error.message === "forbidden" && moderation.error.message === "forbidden";
    return (
      <EmptyState
        role="alert"
        title={t("queue.errorTitle")}
        action={
          forbidden ? undefined : (
            <Button
              onClick={() => {
                void kyc.refetch();
                void moderation.refetch();
              }}
            >
              {t("retry")}
            </Button>
          )
        }
      />
    );
  }

  const kycRows: WaitingRow[] = kyc.isError
    ? []
    : (kyc.data.pages[0]?.items ?? []).map((i) => ({
        key: `kyc-${i.seller_id}`,
        seller: i.display_name,
        product: t("queue.sellerApplication"),
        category: null,
        statusNode: (
          <StatusChip machine="seller" status="kyc_pending" label={sellerLabel("kyc_pending")} />
        ),
        ageHours: i.age_hours,
        review: { kind: "kyc", sellerId: i.seller_id },
      }));

  const moderationRows: WaitingRow[] = moderation.isError
    ? []
    : (moderation.data.pages[0]?.items ?? []).map((i) => ({
        key: `moderation-${i.product_id}`,
        seller: i.seller.display_name,
        product: i.title,
        category: i.category,
        statusNode: (
          <StatusChip machine="product" status="in_review" label={productLabel("in_review")} />
        ),
        ageHours: hoursSince(i.submitted_at),
        review: { kind: "moderation", productId: i.product_id },
      }));

  const rows = [...kycRows, ...moderationRows]
    .sort((a, b) => b.ageHours - a.ageHours)
    .slice(0, MAX_WAITING_ROWS);

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{t("queue.title")}</h2>
        <div className="flex items-center gap-4 text-sm">
          <Link
            to="/kyc"
            className="inline-flex min-h-11 items-center text-primary underline-offset-2 hover:underline"
          >
            {t("queue.kycLink")}
          </Link>
          <Link
            to="/moderation"
            className="inline-flex min-h-11 items-center text-primary underline-offset-2 hover:underline"
          >
            {t("queue.moderationLink")}
          </Link>
        </div>
      </div>
      {rows.length === 0 ? (
        <EmptyState title={t("queue.empty")} />
      ) : (
        <>
          <Card className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <caption className="sr-only">{t("queue.tableLabel")}</caption>
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("queue.columns.seller")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("queue.columns.product")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("queue.columns.category")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("queue.columns.status")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("queue.columns.age")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("queue.columns.action")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="border-b border-border last:border-0">
                    <th scope="row" className="px-3 py-2 text-left font-medium">
                      {r.seller}
                    </th>
                    <td className="px-3 py-2">{r.product ?? "—"}</td>
                    <td className="px-3 py-2">{r.category ?? "—"}</td>
                    <td className="px-3 py-2">{r.statusNode}</td>
                    <td className="px-3 py-2 tabular-nums">
                      {t("queue.age", { hours: Math.round(r.ageHours) })}
                    </td>
                    <td className="px-3 py-2">
                      <ReviewLink
                        row={r}
                        className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <ul className="space-y-2 md:hidden">
            {rows.map((r) => (
              <li key={r.key}>
                <Card className="space-y-1 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 truncate font-medium">{r.product ?? r.seller}</p>
                    {r.statusNode}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {r.seller}
                    {r.category ? ` · ${r.category}` : ""}
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm text-muted-foreground tabular-nums">
                      {t("queue.age", { hours: Math.round(r.ageHours) })}
                    </span>
                    <ReviewLink
                      row={r}
                      className="min-h-11 content-center font-medium text-primary underline-offset-2 hover:underline"
                    />
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/**
 * Links to the Group A desks that have no room in the 5-item bottom nav (docs: Batch 1
 * instructions, `BOTTOM_NAV_MAX_ITEMS`). Add a new `<li>` here, not a nav item, when a later
 * batch ships another desk.
 */
function OperationsLinks() {
  const t = useTranslations("adminDashboard");
  return (
    <Card className="space-y-3 p-4">
      <CardHeading icon={navIcons.delivery}>{t("operations.title")}</CardHeading>
      {/* A compact grid (it lists every desk the sidebar also has): about a third of the height of one long column. */}
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <li>
          <Link
            to="/delivery-exceptions"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.deliveryExceptions")}
          </Link>
        </li>
        <li>
          <Link
            to="/returns"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.returns")}
          </Link>
        </li>
        <li>
          <Link
            to="/coupons"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.coupons")}
          </Link>
        </li>
        <li>
          <Link
            to="/fees"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.fees")}
          </Link>
        </li>
        <li>
          <Link
            to="/sellers"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.sellers")}
          </Link>
        </li>
        <li>
          <Link
            to="/catalog-governance"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.catalogGovernance")}
          </Link>
        </li>
        <li>
          <Link
            to="/catalog-waves"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.catalogWaves")}
          </Link>
        </li>
        <li>
          <Link
            to="/grievances"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.grievances")}
          </Link>
        </li>
        <li>
          <Link
            to="/trust"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.trust")}
          </Link>
        </li>
        <li>
          <Link
            to="/compliance"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.compliance")}
          </Link>
        </li>
        <li>
          <Link
            to="/notifications"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.notifications")}
          </Link>
        </li>
        <li>
          <Link
            to="/search-synonyms"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.searchSynonyms")}
          </Link>
        </li>
        <li>
          <Link
            to="/brands"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.brands")}
          </Link>
        </li>
        <li>
          <Link
            to="/flags"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.flags")}
          </Link>
        </li>
        <li>
          <Link
            to="/admin-users"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.adminUsers")}
          </Link>
        </li>
        <li>
          <Link
            to="/customers"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.customers")}
          </Link>
        </li>
        <li>
          <Link
            to="/audit"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.audit")}
          </Link>
        </li>
        <li>
          <Link
            to="/cms"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.cms")}
          </Link>
        </li>
        <li>
          <Link
            to="/reports"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.reports")}
          </Link>
        </li>
        <li>
          <Link
            to="/content"
            className="flex h-full min-h-11 items-center justify-between rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("operations.content")}
          </Link>
        </li>
      </ul>
    </Card>
  );
}

/** The admin home screen: three KPI cards, then the oldest-waiting items across KYC and moderation. */
export function DashboardView() {
  const t = useTranslations("adminDashboard");
  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold md:text-2xl">{t("title")}</h1>
      <StuckPickupsNotice />
      <div className="grid gap-4 md:grid-cols-3">
        <KycCard />
        <ModerationCard />
        <OrdersCard />
      </div>
      <TrendCard />
      <WaitingQueue />
      <OperationsLinks />
    </div>
  );
}
