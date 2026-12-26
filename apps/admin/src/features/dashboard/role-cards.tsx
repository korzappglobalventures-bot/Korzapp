import { Card, Skeleton, buttonVariants, cn, navIcons, useDelayed } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { useQueue as useSettlementQueue } from "../finance/hooks";
import { useGrievanceQueue } from "../grievances/hooks";
import { useMakerQueue } from "../maker-verifications/hooks";
import { useSupportQueue } from "../support/hooks";

// A useful home per role (class A 18): besides the KYC, listing and order cards, each queue-owning desk gets one small
// card with its waiting count, drawn only for a person who may open that desk, so no role calls what it would be
// refused (a grievance officer sees Grievances, finance sees payout requests, a field agent the maker requests).

type Icon = typeof navIcons.kyc;
type Paged = {
  isPending: boolean;
  isError: boolean;
  hasNextPage: boolean;
  data?: { pages: { items: unknown[] }[] } | undefined;
};

/** Loaded rows over every page, with "+" when more pages exist (the queues return no total). */
function pagedCount(q: Paged): string | null {
  if (!q.data) return null;
  const n = q.data.pages.reduce((sum, p) => sum + p.items.length, 0);
  return q.hasNextPage ? `${n}+` : String(n);
}

function QueueCard({
  icon: IconC,
  title,
  to,
  cta,
  pending,
  failed,
  children,
}: {
  icon: Icon;
  title: string;
  to: "/support" | "/grievances" | "/finance" | "/maker-verifications";
  cta: string;
  pending: boolean;
  failed: boolean;
  children: ReactNode;
}) {
  const t = useTranslations("adminDashboard.roleCards");
  const show = useDelayed(pending);
  return (
    <Card className="flex min-h-36 flex-col gap-2 p-4">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <IconC aria-hidden="true" className="size-5 text-muted-foreground" />
        {title}
      </h2>
      {pending ? (
        <Skeleton aria-hidden="true" className={cn("h-7 w-32", !show && "invisible")} />
      ) : failed ? (
        <p className="text-sm text-muted-foreground">{t("failed")}</p>
      ) : (
        children
      )}
      <Link
        to={to}
        className={cn(
          buttonVariants({ variant: "outline", size: "sm", block: true }),
          "mt-auto min-h-11",
        )}
      >
        {cta}
      </Link>
    </Card>
  );
}

function SupportCard() {
  const t = useTranslations("adminDashboard.roleCards");
  const nav = useTranslations("common.adminNav.items");
  const q = useSupportQueue(null, "unassigned");
  const n = pagedCount(q);
  return (
    <QueueCard
      icon={navIcons.support}
      title={nav("support")}
      to="/support"
      cta={t("support.cta")}
      pending={q.isPending}
      failed={q.isError}
    >
      <p className="text-xl font-semibold tabular-nums">
        {n === "0" ? t("support.none") : t("support.count", { count: n ?? "0" })}
      </p>
    </QueueCard>
  );
}

function GrievancesCard() {
  const t = useTranslations("adminDashboard.roleCards");
  const nav = useTranslations("common.adminNav.items");
  const q = useGrievanceQueue(null, "breached");
  const breached = q.data?.pages[0]?.breached_count ?? 0;
  return (
    <QueueCard
      icon={navIcons.grievances}
      title={nav("grievances")}
      to="/grievances"
      cta={t("grievances.cta")}
      pending={q.isPending}
      failed={q.isError}
    >
      <p className="text-xl font-semibold tabular-nums">
        {breached === 0 ? t("grievances.none") : t("grievances.count", { count: breached })}
      </p>
    </QueueCard>
  );
}

function SettlementsCard() {
  const t = useTranslations("adminDashboard.roleCards");
  const q = useSettlementQueue("pending");
  const n = pagedCount(q);
  return (
    <QueueCard
      icon={navIcons.payments}
      title={t("settlements.title")}
      to="/finance"
      cta={t("settlements.cta")}
      pending={q.isPending}
      failed={q.isError}
    >
      <p className="text-xl font-semibold tabular-nums">
        {n === "0" ? t("settlements.none") : t("settlements.count", { count: n ?? "0" })}
      </p>
    </QueueCard>
  );
}

function MakerCard() {
  const t = useTranslations("adminDashboard.roleCards");
  const nav = useTranslations("common.adminNav.items");
  const q = useMakerQueue("pending");
  const n = pagedCount(q);
  return (
    <QueueCard
      icon={navIcons.maker}
      title={nav("maker")}
      to="/maker-verifications"
      cta={t("maker.cta")}
      pending={q.isPending}
      failed={q.isError}
    >
      <p className="text-xl font-semibold tabular-nums">
        {n === "0" ? t("maker.none") : t("maker.count", { count: n ?? "0" })}
      </p>
    </QueueCard>
  );
}

/** The role's own queues, after the KPI cards. Renders nothing for a person with none of them. */
export function RoleQueueCards({
  support,
  grievances,
  settlements,
  maker,
}: {
  support: boolean;
  grievances: boolean;
  settlements: boolean;
  maker: boolean;
}) {
  if (!support && !grievances && !settlements && !maker) return null;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {support ? <SupportCard /> : null}
      {grievances ? <GrievancesCard /> : null}
      {settlements ? <SettlementsCard /> : null}
      {maker ? <MakerCard /> : null}
    </div>
  );
}
