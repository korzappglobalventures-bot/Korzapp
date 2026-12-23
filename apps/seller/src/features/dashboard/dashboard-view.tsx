import { maskIndianMobile } from "@korza/shared";
import { Card, Skeleton, buttonVariants, navIcons, useDelayed } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { useAgentOnly } from "../auth/seller-role";
import { useEarnings } from "../earnings/hooks";
import { useSellerOrders } from "../orders/hooks";
import { HeroBanner } from "./hero-banner";
import { KpiRow } from "./kpi-row";
import { OrdersPerDayCard } from "./trend/orders-per-day-card";
import { SalesOverviewCard } from "./trend/sales-overview-card";
import { useTrend } from "./trend/use-trend";
import { WINDOWS, type Window } from "./trend/model";

function CardSkeleton() {
  return <Skeleton className="h-32 w-full" />;
}

function CardHeading({
  icon: Icon,
  children,
}: {
  icon: (typeof navIcons)[keyof typeof navIcons];
  children: string;
}) {
  return (
    <h2 className="flex items-center gap-2 text-base font-semibold">
      <Icon aria-hidden="true" className="size-5 text-primary" />
      {children}
    </h2>
  );
}

/** Compact version of the old "needs your action" card, for the bottom-right stack next to Earnings. */
function ActionNeededCompact() {
  const t = useTranslations("dashboard");
  const q = useSellerOrders("confirmed", 1);
  const showSkeleton = useDelayed(q.isPending);

  if (q.isPending) return showSkeleton ? <CardSkeleton /> : null;

  return (
    <Card className="space-y-2 rounded-2xl p-4">
      <CardHeading icon={navIcons.orders}>{t("actionNeeded.title")}</CardHeading>
      {q.isError ? (
        <p className="text-sm text-muted-foreground">{t("actionNeeded.errorTitle")}</p>
      ) : q.data.total > 0 ? (
        <>
          <p className="text-sm text-muted-foreground">
            {t("actionNeeded.pending", { count: q.data.total })}
          </p>
          <Link to="/orders" search={{ status: "confirmed" }} className={buttonVariants()}>
            {t("actionNeeded.cta")}
          </Link>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t("actionNeeded.none")}</p>
      )}
    </Card>
  );
}

/** Compact version of the old earnings card: the amount itself now lives in the hero banner, this is just the way to the full screen. */
function EarningsCompact() {
  const t = useTranslations("dashboard");
  const q = useEarnings();
  const showSkeleton = useDelayed(q.isPending);

  if (q.isPending) return showSkeleton ? <CardSkeleton /> : null;

  return (
    <Card className="space-y-2 rounded-2xl p-4">
      <CardHeading icon={navIcons.payments}>{t("earnings.title")}</CardHeading>
      {q.isError ? (
        <p className="text-sm text-muted-foreground">
          {q.error.message === "not_found" ? t("earnings.noStore") : t("earnings.errorTitle")}
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t("earnings.cycleNote")}</p>
          <Link to="/earnings" className={buttonVariants({ variant: "outline" })}>
            {t("earnings.cta")}
          </Link>
        </>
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

/** The seller owner's home screen: hero banner, the Orders/Sales/Catalog KPI row, the Sales overview chart, then orders-per-day beside the two compact follow-up cards. One shared 7/30/90-day window drives the KPI row and both charts. */
function SellerHome({ phone }: { phone: string }) {
  const [days, setDays] = useState<Window>(WINDOWS[1]);
  const trendQuery = useTrend(days);

  return (
    <div className="space-y-6">
      <HeroBanner phone={phone} />
      <KpiRow trendQuery={trendQuery} days={days} />
      <SalesOverviewCard trendQuery={trendQuery} days={days} setDays={setDays} />
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <OrdersPerDayCard trendQuery={trendQuery} />
        <div className="space-y-4">
          <ActionNeededCompact />
          <EarningsCompact />
        </div>
      </div>
    </div>
  );
}

/** The seller's home screen. A delivery agent gets deliveries only; everyone else gets the hero/KPI/trend layout above. */
export function DashboardView({ phone }: { phone: string }) {
  const { agentOnly, ready } = useAgentOnly();
  const t = useTranslations("dashboard");
  // Always visible on the very first render, never gated behind an async check: the hero banner
  // carries this same line once the owner's view is ready, but until then (or for an agent, who
  // never sees the hero banner) this plain line is the only place it appears.
  const greeting = (
    <p className="text-sm text-muted-foreground">
      {t("greeting", { phone: maskIndianMobile(phone) })}
    </p>
  );
  if (!ready) {
    return (
      <div className="space-y-4">
        {greeting}
        <CardSkeleton />
      </div>
    );
  }
  if (agentOnly) {
    return (
      <div className="space-y-4">
        {greeting}
        <DeliveriesCard />
      </div>
    );
  }
  return <SellerHome phone={phone} />;
}
