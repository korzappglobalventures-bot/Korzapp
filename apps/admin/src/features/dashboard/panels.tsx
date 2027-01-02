import { formatPaise } from "@korza/shared";
import { Card, ChartData, cn, humaniseCode } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { useLocale, useTranslations } from "use-intl";
import { hoursSince, oldestFirst } from "./model";
import type { WaitingItem } from "./queues";
import { statusBars } from "./trend/model";
import type { Trend } from "./trend/schema";
import { useAgeText } from "./use-age-text";

const SHADES = [1, 0.75, 0.55, 0.4, 0.28, 0.18];
const BAD = new Set(["cancelled", "payment_failed", "failed", "delivery_failed", "rto"]);

function swatch(status: string, index: number): { background: string; opacity: number } {
  return BAD.has(status)
    ? { background: "var(--destructive)", opacity: 1 }
    : {
        background: "var(--chart-data)",
        opacity: SHADES[Math.min(index, SHADES.length - 1)] ?? 0.18,
      };
}

/** Shipments by status in the window: one stacked bar, and a legend with the number and share (never colour alone). */
export function StatusMix({ trend }: { trend: Trend }) {
  const t = useTranslations("adminDashboard.mix");
  const o = useTranslations("orders");
  const label = (s: string) =>
    o.has(`shipmentStatus.${s}` as never) ? o(`shipmentStatus.${s}` as never) : humaniseCode(s);
  const rows = useMemo(() => statusBars(trend.status), [trend.status]);
  const total = rows.reduce((n, r) => n + r.count, 0);
  if (total === 0) return null;
  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("title")}</h2>
      <div aria-hidden="true" className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
        {rows.map((r, i) => (
          <span
            key={r.status}
            style={{ width: `${(r.count / total) * 100}%`, ...swatch(r.status, i) }}
          />
        ))}
      </div>
      <ul className="space-y-1.5">
        {rows.map((r, i) => (
          <li key={r.status} className="flex items-center gap-2 text-sm">
            <span
              aria-hidden="true"
              className="size-3 shrink-0 rounded-sm"
              style={swatch(r.status, i)}
            />
            <span className="min-w-0 flex-1 truncate">{label(r.status)}</span>
            <span className="tabular-nums text-muted-foreground">
              {Math.round((r.count / total) * 100)}%
            </span>
            <span className="w-12 text-right font-medium tabular-nums">{r.count}</span>
          </li>
        ))}
      </ul>
      <ChartData
        summary={t("total", { count: total })}
        caption={t("title")}
        toggle={t("showData")}
        columns={[t("status"), t("count")]}
        rows={rows.map((r) => [label(r.status), String(r.count)])}
      />
    </Card>
  );
}

/** The five shops with most sales in the window, with each one's share of the top-five total. */
export function TopShops({ trend }: { trend: Trend }) {
  const t = useTranslations("adminDashboard.shops");
  const locale = useLocale() as "en" | "hi";
  const shops = trend.top_sellers;
  const top = Math.max(0, ...shops.map((s) => s.sales_paise));
  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("title")}</h2>
      {shops.length === 0 ? (
        <p className="py-4 text-muted-foreground">{t("empty")}</p>
      ) : (
        <ol className="space-y-3">
          {shops.map((s, i) => (
            <li key={s.seller_id} className="space-y-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate font-medium">
                  <span className="mr-2 text-muted-foreground tabular-nums">{i + 1}</span>
                  {s.seller_name ?? t("unnamed")}
                </span>
                <span className="shrink-0 font-semibold tabular-nums">
                  {formatPaise(s.sales_paise, locale)}
                </span>
              </div>
              <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-[var(--chart-data)]"
                  style={{ width: `${top > 0 ? (s.sales_paise / top) * 100 : 0}%` }}
                />
              </div>
              <p className="text-xs text-muted-foreground">{t("orders", { count: s.orders })}</p>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

const MAX_WAITING = 6;

function ItemLink({
  item,
  className,
  children,
}: {
  item: WaitingItem;
  className?: string;
  children: string;
}) {
  const l = item.link;
  switch (l.to) {
    case "/kyc/$sellerId":
      return (
        <Link to={l.to} params={l.params} className={className}>
          {children}
        </Link>
      );
    case "/moderation/$productId":
      return (
        <Link to={l.to} params={l.params} className={className}>
          {children}
        </Link>
      );
    case "/support/$ticketId":
      return (
        <Link to={l.to} params={l.params} className={className}>
          {children}
        </Link>
      );
    case "/grievances/$grievanceId":
      return (
        <Link to={l.to} params={l.params} className={className}>
          {children}
        </Link>
      );
    case "/maker-verifications/$id":
      return (
        <Link to={l.to} params={l.params} className={className}>
          {children}
        </Link>
      );
    case "/finance":
      return (
        <Link to={l.to} className={className}>
          {children}
        </Link>
      );
  }
}

/** The longest-waiting items across every queue this person may open, oldest first. */
export function WaitingList({ items }: { items: readonly WaitingItem[] }) {
  const t = useTranslations("adminDashboard.waiting");
  const names = useTranslations("adminDashboard.attention.names");
  const age = useAgeText();
  const rows = useMemo(() => oldestFirst(items, MAX_WAITING), [items]);
  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("title")}</h2>
      {rows.length === 0 ? (
        <p className="py-4 text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((i) => {
            const h = hoursSince(i.since);
            return (
              <li
                key={`${i.source}-${i.id}`}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{i.title}</p>
                  <p className="truncate text-sm text-muted-foreground">
                    {names(i.source as never)}
                    {i.from ? ` · ${i.from}` : ""}
                  </p>
                </div>
                {i.overdue ? (
                  <span className="text-sm font-semibold text-destructive">▲ {t("overdue")}</span>
                ) : null}
                <span className={cn("text-sm tabular-nums text-muted-foreground")}>
                  {h === null ? "—" : age(h)}
                </span>
                <ItemLink
                  item={i}
                  className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline"
                >
                  {t("open")}
                </ItemLink>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
