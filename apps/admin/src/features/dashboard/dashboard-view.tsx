import { Button, Card, EmptyState, FilterPills, Skeleton, navIcons } from "@korza/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { AdminPage } from "../shell/admin-page";
import { useCanOpen, useNavGroups } from "../shell/use-nav-access";
import { AttentionCard } from "./attention-card";
import { KpiStrip } from "./kpi-strip";
import { StatusMix, TopShops, WaitingList } from "./panels";
import { useDashboardQueues, type QueueAccess } from "./queues";
import { SalesChart } from "./sales-chart";
import { isEmpty, WINDOWS, type Window } from "./trend/model";
import { useDashboardTrend } from "./use-trend";

export { useAgeText } from "./use-age-text";

const NONE: QueueAccess = {
  grievances: false,
  kyc: false,
  moderation: false,
  support: false,
  settlements: false,
  maker: false,
  stuckPickups: false,
};

/** When the newest number on the page arrived, in IST (every date in the admin is an IST date); null before any. */
function useUpdatedAt(locale: string): string | null {
  const client = useQueryClient();
  // Re-read on every render: each block re-renders when its own query answers, so this follows the newest answer.
  const newest = Math.max(
    0,
    ...client
      .getQueryCache()
      .findAll()
      .map((q) => q.state.dataUpdatedAt),
  );
  if (newest === 0) return null;
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  }).format(newest);
}

/** Every desk this person may open, named as the side nav names them: the way in for a role with no dashboard blocks. */
function DeskList() {
  const t = useTranslations("adminDashboard.operations");
  const nav = useTranslations("common.adminNav");
  const groups = useNavGroups()
    .map((g) => ({ ...g, items: g.items.filter((i) => i.to !== "/") }))
    .filter((g) => g.items.length > 0);
  if (groups.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<navIcons.dashboard />}
          title={t("none")}
          hint={t("noneHint")}
          className="py-8"
        />
      </Card>
    );
  }
  return (
    <section aria-labelledby="dashboard-desks" className="space-y-3">
      <h2 id="dashboard-desks" className="text-base font-semibold">
        {t("title")}
      </h2>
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
                      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                      {nav(`items.${item.key}` as never)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </Card>
    </section>
  );
}

/**
 * The admin home screen. One period for the whole page; every block appears only when this person may open what it
 * reads, so no role makes a call it would be refused. Blocks load and fail on their own.
 */
export function DashboardView() {
  const t = useTranslations("adminDashboard");
  const locale = useLocale();
  const { ready, has, canOpen } = useCanOpen();
  const [days, setDays] = useState<Window>(30);
  const client = useQueryClient();
  const updated = useUpdatedAt(locale);

  const access: QueueAccess = ready
    ? {
        grievances: canOpen("/grievances"),
        kyc: canOpen("/kyc"),
        moderation: canOpen("/moderation"),
        support: canOpen("/support"),
        settlements: has("settlement.prepare") || has("settlement.approve"),
        maker: canOpen("/maker-verifications"),
        stuckPickups: has("delivery.exceptions"),
      }
    : NONE;
  const showTrend = ready && has("orders.view");
  const showSupply = ready && has("reports.view");

  const queues = useDashboardQueues(access);
  const trend = useDashboardTrend(days, showTrend);
  const trendShown = showTrend && trend.state !== "forbidden";
  const anything = queues.sources.length > 0 || trendShown || showSupply;

  const refresh = (
    <div className="flex flex-wrap items-center gap-3">
      <FilterPills
        label={t("period.label")}
        hideLabel
        options={WINDOWS.map((w) => ({ value: String(w), label: t("period.days", { count: w }) }))}
        value={String(days)}
        onValueChange={(v) => setDays(Number(v) as Window)}
      />
      <Button variant="outline" size="sm" onClick={() => void client.invalidateQueries()}>
        {t("refresh")}
      </Button>
      {updated ? (
        <span className="text-sm text-muted-foreground tabular-nums">
          {t("updated", { time: updated })}
        </span>
      ) : null}
    </div>
  );

  const cur = trend.current;
  return (
    <AdminPage title={t("title")} actions={ready && anything ? refresh : undefined}>
      {!ready ? (
        <div className="space-y-4" aria-hidden="true">
          <Skeleton className="invisible h-40 w-full" />
          <Skeleton className="invisible h-36 w-full" />
        </div>
      ) : !anything ? (
        <DeskList />
      ) : (
        <div className="space-y-4">
          {queues.sources.length > 0 ? (
            <AttentionCard sources={queues.sources} pending={queues.pending} />
          ) : null}
          <KpiStrip days={days} trend={trend} showTrend={showTrend} showSupply={showSupply} />
          {trendShown ? (
            <div className="grid gap-4 xl:grid-cols-3">
              <div className="min-w-0 xl:col-span-2">
                <SalesChart trend={trend} />
              </div>
              {cur && !isEmpty(cur) ? <StatusMix trend={cur} /> : null}
            </div>
          ) : null}
          {queues.waiting.length > 0 || (trendShown && cur) ? (
            <div className="grid gap-4 xl:grid-cols-2">
              {queues.waiting.length > 0 ? <WaitingList items={queues.waiting} /> : null}
              {trendShown && cur ? <TopShops trend={cur} /> : null}
            </div>
          ) : null}
        </div>
      )}
    </AdminPage>
  );
}
