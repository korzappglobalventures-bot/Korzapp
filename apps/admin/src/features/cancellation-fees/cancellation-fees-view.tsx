import { Button, Card, Skeleton, formatDateTime } from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { useFees } from "./hooks";
import { FEE_STATUSES, type FeeStatus } from "./schema";

/** Read-only list and summary of the repeat-cancellation fees (migration 0299). Nothing here changes a fee. */
export function CancellationFeesView() {
  const t = useTranslations("adminCancellationFees");
  const locale = useLocale() as "en" | "hi";
  const [status, setStatus] = useState<FeeStatus | null>(null);
  const q = useFees(status);

  if (q.isLoading) return <Skeleton className="h-64 w-full" />;
  if (q.isError)
    return (
      <DeskQueryError
        error={q.error}
        title={t("loadError")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );

  const pages = q.data?.pages ?? [];
  const summary = pages[0]?.summary;
  const items = pages.flatMap((p) => p.items);

  return (
    <div className="space-y-4">
      {summary ? (
        <>
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {FEE_STATUSES.map((s) => (
              <Card key={s} className="space-y-1 p-4">
                <dt className="text-sm text-muted-foreground">{t(`statuses.${s}`)}</dt>
                <dd className="text-xl font-semibold tabular-nums">
                  {formatPaise(summary[s].paise, locale)}
                </dd>
                <dd className="text-xs text-muted-foreground">
                  {t("summary.count", { count: summary[s].count })}
                </dd>
              </Card>
            ))}
          </dl>
          {summary.oldest_owed_at ? (
            <p className="text-sm text-muted-foreground">
              {t("summary.oldestOwed", { when: formatDateTime(summary.oldest_owed_at, locale) })}
            </p>
          ) : null}
        </>
      ) : null}

      <div className="flex flex-wrap gap-2" role="group" aria-label={t("filterLabel")}>
        <Button variant={status === null ? "default" : "outline"} onClick={() => setStatus(null)}>
          {t("statusAll")}
        </Button>
        {FEE_STATUSES.map((s) => (
          <Button
            key={s}
            variant={status === s ? "default" : "outline"}
            onClick={() => setStatus(s)}
          >
            {t(`statuses.${s}`)}
          </Button>
        ))}
      </div>

      {items.length === 0 ? <p className="text-sm text-muted-foreground">{t("empty")}</p> : null}

      <ul className="space-y-2">
        {items.map((f) => (
          <li key={f.id}>
            <Card className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
              <div className="space-y-1">
                <p className="font-medium">
                  <Link
                    to="/orders/$orderId"
                    params={{ orderId: f.order_id }}
                    className="underline"
                  >
                    {f.order_no}
                  </Link>
                  {f.seller_name ? ` · ${f.seller_name}` : ""}
                </p>
                <p className="text-muted-foreground">
                  {t("row.charged", { when: formatDateTime(f.created_at, locale) })}
                </p>
                {f.carried_by_order_id && f.carried_by_order_no ? (
                  <p className="text-muted-foreground">
                    {t("row.carriedBy")}{" "}
                    <Link
                      to="/orders/$orderId"
                      params={{ orderId: f.carried_by_order_id }}
                      className="underline"
                    >
                      {f.carried_by_order_no}
                    </Link>
                  </p>
                ) : null}
              </div>
              <div className="text-right">
                <p className="font-semibold tabular-nums">{formatPaise(f.amount_paise, locale)}</p>
                <p className="text-muted-foreground">{t(`statuses.${f.status}`)}</p>
              </div>
            </Card>
          </li>
        ))}
      </ul>

      {q.hasNextPage ? (
        <Button
          variant="outline"
          onClick={() => void q.fetchNextPage()}
          loading={q.isFetchingNextPage}
        >
          {t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}
