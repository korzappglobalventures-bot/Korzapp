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
import { DeskLoadError } from "../shell/admin-page";
import { useCanOpen, useNavGroups } from "../shell/use-nav-access";
import { RoleQueueCards } from "./role-cards";
import { TrendCard } from "./trend/trend-card";

type IconComponent = typeof navIcons.kyc;

/**
 * Every KPI card has the same height from the first frame: the skeleton is the card's own size and is drawn
 * invisible until the loading delay passes, so nothing below it jumps (admin-platform-9).
 */
const CARD_HEIGHT = "min-h-44";

function CardSkeleton({ visible }: { visible: boolean }) {
  return <Skeleton aria-hidden="true" className={cn("h-44 w-full", !visible && "invisible")} />;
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

/**
 * A waiting time in words: hours up to two days, then days ("13 days", never "310h"; admin-platform-10).
 * Exported for the unit test.
 */
export function useAgeText() {
  const t = useTranslations("adminDashboard.age");
  return (hours: number) => {
    if (hours < 1) return t("underHour");
    if (hours < 48) return t("hours", { count: Math.round(hours) });
    return t("days", { count: Math.floor(hours / 24) });
  };
}

/** One KPI card's failure: the card's name stays, one outline retry, or no retry when access is refused. */
function CardError({
  icon,
  title,
  message,
  forbidden,
  onRetry,
}: {
  icon: IconComponent;
  title: string;
  message: string;
  forbidden: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations("adminDashboard");
  return (
    <Card className={cn("flex flex-col gap-3 p-4", CARD_HEIGHT)}>
      <CardHeading icon={icon}>{title}</CardHeading>
      <p role="alert" className="text-sm text-muted-foreground">
        {message}
      </p>
      {!forbidden ? (
        <Button variant="outline" size="sm" className="mt-auto" onClick={onRetry}>
          {t("retry")}
        </Button>
      ) : null}
    </Card>
  );
}

/** How many sellers are waiting on a KYC decision (migration 0047 api.kyc_queue), oldest first page only. */
function KycCard() {
  const t = useTranslations("adminDashboard");
  const age = useAgeText();
  const q = useKycQueue("kyc_pending");
  const showSkeleton = useDelayed(q.isPending);

  if (q.isPending) return <CardSkeleton visible={showSkeleton} />;

  if (q.isError) {
    const forbidden = q.error.message === "forbidden";
    return (
      <CardError
        icon={navIcons.kyc}
        title={t("kyc.title")}
        message={forbidden ? t("kyc.errorForbidden") : t("kyc.errorTitle")}
        forbidden={forbidden}
        onRetry={() => void q.refetch()}
      />
    );
  }

  const items = q.data.pages[0]?.items ?? [];
  const hasMore = q.data.pages[0]?.next != null;
  const oldestHours = items.length > 0 ? Math.max(...items.map((i) => i.age_hours)) : null;

  return (
    <Card className={cn("flex flex-col gap-3 p-4", CARD_HEIGHT)}>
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
              {t("kyc.oldest", { age: age(oldestHours) })}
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

  if (q.isPending) return <CardSkeleton visible={showSkeleton} />;

  if (q.isError) {
    const forbidden = q.error.message === "forbidden";
    return (
      <CardError
        icon={navIcons.moderation}
        title={t("moderation.title")}
        message={forbidden ? t("moderation.errorForbidden") : t("moderation.errorTitle")}
        forbidden={forbidden}
        onRetry={() => void q.refetch()}
      />
    );
  }

  const page = q.data.pages[0];
  const total = page?.total ?? 0;
  // Resubmission count is only known for the items actually loaded (first page), not the total.
  const resubmitted = (page?.items ?? []).filter((i) => i.resubmission).length;

  return (
    <Card className={cn("flex flex-col gap-3 p-4", CARD_HEIGHT)}>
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

  if (q.isPending) return <CardSkeleton visible={showSkeleton} />;

  if (q.isError) {
    const forbidden = q.error.message === "forbidden";
    return (
      <CardError
        icon={navIcons.orders}
        title={t("orders.title")}
        message={forbidden ? t("orders.errorForbidden") : t("orders.errorTitle")}
        forbidden={forbidden}
        onRetry={() => void q.refetch()}
      />
    );
  }

  const latest = q.data.items[0];

  return (
    <Card className={cn("flex flex-col gap-3 p-4", CARD_HEIGHT)}>
      <CardHeading icon={navIcons.orders}>{t("orders.title")}</CardHeading>
      {q.data.total === 0 ? (
        <p className="text-muted-foreground">{t("orders.empty")}</p>
      ) : (
        <div className="space-y-1">
          <p className="text-xl font-semibold tabular-nums">
            {t("orders.count", { count: q.data.total })}
          </p>
          {latest ? (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
              <span className="tabular-nums">{t("orders.latest", { no: latest.order_no })}</span>
              <StatusChip
                machine="order"
                status={latest.status}
                label={label(latest.status)}
                fallbackLabel={t("unknownStatus")}
              />
            </p>
          ) : null}
        </div>
      )}
      <CtaLink to="/orders">{t("orders.cta")}</CtaLink>
    </Card>
  );
}

/**
 * Rider pickups of returns that look stuck (migration 0198). Shown only when there is at least one: a failed read
 * or a count of zero show nothing, so the home screen stays quiet when the rider chain is off. Mounted only for a
 * person who may open the delivery exceptions desk, so no other role makes a call it would be refused.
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
  item: string | null;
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
    return ordersT.has(key as never) ? ordersT(key as never) : undefined;
  };
}

function useProductStatusLabel() {
  const ordersT = useTranslations("orders");
  return (status: string) => {
    const key = `status.product.${status}`;
    return ordersT.has(key as never) ? ordersT(key as never) : undefined;
  };
}

/** Hours since `iso`, for a moderation item's submitted_at (no server-computed age_hours unlike KYC). */
function hoursSince(iso: string, now: Date = new Date()): number {
  return Math.max(0, (now.getTime() - new Date(iso).getTime()) / 3_600_000);
}

const MAX_WAITING_ROWS = 5;

function WaitingHeader({ kycOpen, moderationOpen }: { kycOpen: boolean; moderationOpen: boolean }) {
  const t = useTranslations("adminDashboard");
  const link = "inline-flex min-h-11 items-center text-primary underline-offset-2 hover:underline";
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-base font-semibold">{t("queue.title")}</h2>
      <div className="flex items-center gap-4 text-sm">
        {kycOpen ? (
          <Link to="/kyc" className={link}>
            {t("queue.kycLink")}
          </Link>
        ) : null}
        {moderationOpen ? (
          <Link to="/moderation" className={link}>
            {t("queue.moderationLink")}
          </Link>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The combined KYC + moderation queues, oldest-waiting first (capped), reusing the KPI cards' own queries. Only the
 * queues this person may open are asked for (a grievance officer asks for neither, and this block is not drawn).
 */
function WaitingQueue({ kycOpen, moderationOpen }: { kycOpen: boolean; moderationOpen: boolean }) {
  const t = useTranslations("adminDashboard");
  const age = useAgeText();
  const sellerLabel = useSellerStatusLabel();
  const productLabel = useProductStatusLabel();
  const kyc = useKycQueue("kyc_pending", { enabled: kycOpen });
  const moderation = useModerationQueue({ enabled: moderationOpen });
  const kycPending = kycOpen && kyc.isPending;
  const moderationPending = moderationOpen && moderation.isPending;
  const showSkeleton = useDelayed(kycPending || moderationPending);
  const kycFailed = !kycOpen || kyc.isError;
  const moderationFailed = !moderationOpen || moderation.isError;

  if (kycPending || moderationPending) {
    // Same frame as the loaded table (heading + five rows), invisible until the delay, so nothing jumps.
    return (
      <section className="space-y-3" aria-busy="true">
        <WaitingHeader kycOpen={kycOpen} moderationOpen={moderationOpen} />
        <Card className={cn("space-y-2 p-4", !showSkeleton && "invisible")}>
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </Card>
      </section>
    );
  }

  if (kycFailed && moderationFailed) {
    // The cards above carry the retry for these same queries: one retry per failed block, not a second one here.
    return (
      <section className="space-y-3">
        <WaitingHeader kycOpen={kycOpen} moderationOpen={moderationOpen} />
        <DeskLoadError title={t("queue.errorTitle")} hint={t("queue.errorHint")} headingLevel={3} />
      </section>
    );
  }

  const kycRows: WaitingRow[] =
    kycOpen && kyc.isSuccess
      ? (kyc.data.pages[0]?.items ?? []).map((i) => ({
          key: `kyc-${i.seller_id}`,
          seller: i.display_name,
          item: t("queue.sellerApplication"),
          category: null,
          statusNode: (
            <StatusChip
              machine="seller"
              status="kyc_pending"
              label={sellerLabel("kyc_pending")}
              fallbackLabel={t("unknownStatus")}
            />
          ),
          ageHours: i.age_hours,
          review: { kind: "kyc", sellerId: i.seller_id },
        }))
      : [];

  const moderationRows: WaitingRow[] =
    moderationOpen && moderation.isSuccess
      ? (moderation.data.pages[0]?.items ?? []).map((i) => ({
          key: `moderation-${i.product_id}`,
          seller: i.seller.display_name,
          item: i.title,
          category: i.category,
          statusNode: (
            <StatusChip
              machine="product"
              status="in_review"
              label={productLabel("in_review")}
              fallbackLabel={t("unknownStatus")}
            />
          ),
          ageHours: hoursSince(i.submitted_at),
          review: { kind: "moderation", productId: i.product_id },
        }))
      : [];

  const rows = [...kycRows, ...moderationRows]
    .sort((a, b) => b.ageHours - a.ageHours)
    .slice(0, MAX_WAITING_ROWS);

  return (
    <section className="space-y-3">
      <WaitingHeader kycOpen={kycOpen} moderationOpen={moderationOpen} />
      {rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={<navIcons.dashboard />}
            title={t("queue.empty")}
            hint={t("queue.emptyHint")}
            className="py-8"
          />
        </Card>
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
                    {t("queue.columns.item")}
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
                    <td className="px-3 py-2">{r.item ?? "—"}</td>
                    <td className="px-3 py-2">{r.category ?? "—"}</td>
                    <td className="px-3 py-2">{r.statusNode}</td>
                    <td className="px-3 py-2 tabular-nums">{age(r.ageHours)}</td>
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
                    <p className="min-w-0 truncate font-medium">{r.item ?? r.seller}</p>
                    {r.statusNode}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {r.seller}
                    {r.category ? ` · ${r.category}` : ""}
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm text-muted-foreground tabular-nums">
                      {age(r.ageHours)}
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
 * Every desk this person may open, grouped as in the side nav and named exactly as the side nav names them (one
 * name per desk). A role sees only its own desks, so this is each role's way into its work.
 */
function YourDesks() {
  const t = useTranslations("adminDashboard");
  const nav = useTranslations("common.adminNav");
  const groups = useNavGroups()
    .map((g) => ({ ...g, items: g.items.filter((i) => i.to !== "/") }))
    .filter((g) => g.items.length > 0);

  return (
    <section aria-labelledby="dashboard-desks" className="space-y-3">
      <h2 id="dashboard-desks" className="text-base font-semibold">
        {t("operations.title")}
      </h2>
      {groups.length === 0 ? (
        <Card>
          <EmptyState
            icon={<navIcons.dashboard />}
            title={t("operations.none")}
            hint={t("operations.noneHint")}
            className="py-8"
          />
        </Card>
      ) : (
        <Card className="space-y-4 p-4">
          {groups.map((g) => (
            <div key={g.key} className="space-y-2">
              <h3 className="text-sm font-medium text-muted-foreground">
                {nav(`navGroups.${g.key}` as never)}
              </h3>
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {g.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.key}>
                      <Link
                        to={item.to}
                        className="flex h-full min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm font-medium hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        <Icon
                          aria-hidden="true"
                          className="size-4 shrink-0 text-muted-foreground"
                        />
                        {nav(`items.${item.key}` as never)}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </Card>
      )}
    </section>
  );
}

/**
 * The admin home screen, by role (wave 1 T7): the queue cards, the waiting list and the order trend appear only for a
 * person who may open those desks, so no role makes a call it would be refused; then every desk this person may open.
 * Until the permission answers arrive the card row keeps its height (no jump).
 */
export function DashboardView() {
  const { ready, has, canOpen } = useCanOpen();
  const kycOpen = canOpen("/kyc");
  const moderationOpen = canOpen("/moderation");
  const ordersOpen = canOpen("/orders");
  const cards = [kycOpen, moderationOpen, ordersOpen].filter(Boolean).length;

  return (
    <div className="space-y-6">
      {ready && has("delivery.exceptions") ? <StuckPickupsNotice /> : null}
      {!ready ? (
        <div className="grid gap-4 md:grid-cols-3" aria-hidden="true">
          <CardSkeleton visible={false} />
          <CardSkeleton visible={false} />
          <CardSkeleton visible={false} />
        </div>
      ) : cards > 0 ? (
        <div className="grid gap-4 md:grid-cols-3">
          {kycOpen ? <KycCard /> : null}
          {moderationOpen ? <ModerationCard /> : null}
          {ordersOpen ? <OrdersCard /> : null}
        </div>
      ) : null}
      {ready ? (
        <RoleQueueCards
          support={canOpen("/support")}
          grievances={canOpen("/grievances")}
          settlements={has("settlement.prepare") || has("settlement.approve")}
          maker={canOpen("/maker-verifications")}
        />
      ) : null}
      {ready && (kycOpen || moderationOpen) ? (
        <WaitingQueue kycOpen={kycOpen} moderationOpen={moderationOpen} />
      ) : null}
      {/* The trend reads api.admin_ops_trend, which checks orders.view. */}
      {ready && has("orders.view") ? <TrendCard /> : null}
      {ready ? <YourDesks /> : null}
    </div>
  );
}
