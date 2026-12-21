import { formatPaise } from "@korza/shared";
import {
  Card,
  Skeleton,
  buttonVariants,
  navIcons,
  useDelayed,
  type BottomNavItem,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import { useAgentOnly } from "../auth/seller-role";
import { useEarnings } from "../earnings/hooks";
import type { Earnings } from "../earnings/schema";
import { useSellerOrders } from "../orders/hooks";
import { useSellerProductsSummary } from "../products/hooks";
import { TrendCard } from "./trend/trend-card";

type IconComponent = BottomNavItem["icon"];

function Money({ paise }: { paise: number }) {
  const locale = useLocale() === "hi" ? "hi" : "en";
  return <span className="tabular-nums">{formatPaise(paise, locale)}</span>;
}

function CardSkeleton() {
  return <Skeleton className="h-32 w-full" />;
}

function CardHeading({ icon: Icon, children }: { icon: IconComponent; children: string }) {
  return (
    <h2 className="flex items-center gap-2 text-base font-semibold">
      <Icon aria-hidden="true" className="size-5 text-primary" />
      {children}
    </h2>
  );
}

/** The seller's most urgent task: shipments waiting on an accept/reject decision (migration 0038). */
function ActionNeededCard() {
  const t = useTranslations("dashboard");
  const q = useSellerOrders("confirmed", 1);
  const showSkeleton = useDelayed(q.isPending);

  if (q.isPending) return showSkeleton ? <CardSkeleton /> : null;

  return (
    <Card className="space-y-3 rounded-2xl p-4">
      <CardHeading icon={navIcons.orders}>{t("actionNeeded.title")}</CardHeading>
      {q.isError ? (
        <p className="text-sm text-muted-foreground">{t("actionNeeded.errorTitle")}</p>
      ) : q.data.total > 0 ? (
        <>
          <p>{t("actionNeeded.pending", { count: q.data.total })}</p>
          <Link
            to="/orders"
            search={{ status: "confirmed" }}
            className={buttonVariants({ size: "lg", block: true })}
          >
            {t("actionNeeded.cta")}
          </Link>
        </>
      ) : (
        <p className="text-muted-foreground">{t("actionNeeded.none")}</p>
      )}
    </Card>
  );
}

function CatalogBody({ counts }: { counts: Record<string, number> }) {
  const t = useTranslations("dashboard");
  const published = counts.published ?? 0;
  const inReview = counts.in_review ?? 0;
  const draft = counts.draft ?? 0;
  const rejected = counts.rejected ?? 0;
  const hasAny = Object.values(counts).some((n) => n > 0);

  if (!hasAny) {
    return (
      <>
        <p className="text-muted-foreground">{t("catalog.empty")}</p>
        <Link to="/products/new" className={buttonVariants({ size: "lg", block: true })}>
          {t("catalog.ctaAdd")}
        </Link>
      </>
    );
  }

  return (
    <>
      {/* One row of tiles instead of a list of lines: the counts are the point of this card. */}
      <ul className="grid grid-cols-3 gap-2 text-center text-sm">
        <li className="rounded-xl bg-secondary px-2 py-3 font-medium">
          {t("catalog.live", { count: published })}
        </li>
        <li className="rounded-xl bg-secondary px-2 py-3 font-medium">
          {t("catalog.inReview", { count: inReview })}
        </li>
        <li className="rounded-xl bg-secondary px-2 py-3 font-medium">
          {t("catalog.draft", { count: draft })}
        </li>
        {rejected > 0 ? (
          <li className="col-span-3 rounded-xl bg-warning/10 px-2 py-2 font-medium text-warning">
            {t("catalog.rejected", { count: rejected })}
          </li>
        ) : null}
      </ul>
      <Link
        to="/products"
        className={buttonVariants({ variant: "outline", size: "lg", block: true })}
      >
        {t("catalog.cta")}
      </Link>
    </>
  );
}

/** Status counts from the product list's own RPC (migration 0056); archived is left out, matching that screen. */
function CatalogCard() {
  const t = useTranslations("dashboard");
  const q = useSellerProductsSummary();
  const showSkeleton = useDelayed(q.isPending);

  if (q.isPending) return showSkeleton ? <CardSkeleton /> : null;

  return (
    <Card className="space-y-3 rounded-2xl p-4">
      <CardHeading icon={navIcons.catalog}>{t("catalog.title")}</CardHeading>
      {q.isError ? (
        <p className="text-sm text-muted-foreground">{t("catalog.errorTitle")}</p>
      ) : (
        <CatalogBody counts={q.data.counts} />
      )}
    </Card>
  );
}

function EarningsBody({ balances }: { balances: Earnings["balances"] }) {
  const t = useTranslations("dashboard");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const payable = balances.seller_payable;
  return (
    <>
      <div>
        <p className="text-sm text-muted-foreground">{t("earnings.owedToYou")}</p>
        <p className="text-xl font-semibold">
          <Money paise={payable?.posted_paise ?? 0} />
        </p>
        {payable && payable.pending_paise > 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("earnings.pending", { amount: formatPaise(payable.pending_paise, locale) })}
          </p>
        ) : null}
      </div>
      <Link
        to="/earnings"
        className={buttonVariants({ variant: "outline", size: "lg", block: true })}
      >
        {t("earnings.cta")}
      </Link>
    </>
  );
}

/** Reuses /earnings' own query (migration 0063): same cache key, no extra network call if that screen was open. */
function EarningsCard() {
  const t = useTranslations("dashboard");
  const q = useEarnings();
  const showSkeleton = useDelayed(q.isPending);

  if (q.isPending) return showSkeleton ? <CardSkeleton /> : null;

  return (
    <Card className="space-y-3 rounded-2xl p-4">
      <CardHeading icon={navIcons.payments}>{t("earnings.title")}</CardHeading>
      {q.isError ? (
        <p className="text-sm text-muted-foreground">
          {q.error.message === "not_found" ? t("earnings.noStore") : t("earnings.errorTitle")}
        </p>
      ) : (
        <EarningsBody balances={q.data.pages[0]!.balances} />
      )}
    </Card>
  );
}

/** What a delivery agent has to do: shipments packed and waiting to go out, and those already out. No prices, no catalog, no money (0005, 0089). */
function DeliveriesCard() {
  const t = useTranslations("dashboard");
  const packed = useSellerOrders("packed", 1);
  const out = useSellerOrders("out_for_delivery", 1);
  const showSkeleton = useDelayed(packed.isPending || out.isPending);

  if (packed.isPending || out.isPending) return showSkeleton ? <CardSkeleton /> : null;

  return (
    <Card className="space-y-3 rounded-2xl p-4">
      <CardHeading icon={navIcons.orders}>{t("deliveries.title")}</CardHeading>
      {packed.isError || out.isError ? (
        <p className="text-sm text-muted-foreground">{t("deliveries.errorTitle")}</p>
      ) : (
        <>
          <p>{t("deliveries.packed", { count: packed.data.total })}</p>
          <p>{t("deliveries.out", { count: out.data.total })}</p>
          <Link to="/orders" className={buttonVariants({ size: "lg", block: true })}>
            {t("deliveries.cta")}
          </Link>
        </>
      )}
    </Card>
  );
}

/** The seller's home screen: the one thing that needs a decision today, then a glance at catalog and earnings. A delivery agent gets deliveries only. */
export function DashboardView() {
  const { agentOnly, ready } = useAgentOnly();
  if (!ready) return <CardSkeleton />;
  if (agentOnly) {
    return (
      <div className="space-y-4">
        <DeliveriesCard />
      </div>
    );
  }
  // Phone: one column. From 768 px the three summary cards share a row and the trend chart spans it below.
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <ActionNeededCard />
      <CatalogCard />
      <EarningsCard />
      <div className="md:col-span-3">
        <TrendCard />
      </div>
    </div>
  );
}
