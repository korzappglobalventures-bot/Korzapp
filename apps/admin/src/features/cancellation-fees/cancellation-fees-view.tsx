import { Button, Card, ConfirmDialog, Field, Skeleton, Textarea, formatDateTime } from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { useFees, useWaiveFee } from "./hooks";
import { mapFeesError } from "./model";
import { FEE_STATUSES, type FeeItem, type FeeStatus } from "./schema";

const REASON_MAX = 500;

/** Forgive one owed fee: a reason of 3 to 500 characters is required, one person decides (migration 0300). */
function WaiveDialog({ fee, onClose }: { fee: FeeItem; onClose: () => void }) {
  const t = useTranslations("adminCancellationFees");
  const locale = useLocale() as "en" | "hi";
  const waive = useWaiveFee();
  const [reason, setReason] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  const bad = reason.trim().length < 3;
  return (
    <ConfirmDialog
      open
      onOpenChange={(next) => (!next ? onClose() : undefined)}
      title={t("waive.title", { orderNo: fee.order_no })}
      description={t("waive.body", { amount: formatPaise(fee.amount_paise, locale) })}
      confirmLabel={t("waive.confirm")}
      cancelLabel={t("waive.cancel")}
      tone="destructive"
      pending={waive.isPending}
      error={waive.error ? t(`errors.${mapFeesError(waive.error)}`) : null}
      onConfirm={() => {
        if (bad) {
          setShowErrors(true);
          return;
        }
        waive.mutate(
          { feeId: fee.id, reason: reason.trim(), idempotencyKey: key },
          { onSuccess: onClose },
        );
      }}
    >
      <Field
        label={t("waive.reasonLabel")}
        error={showErrors && bad ? t("waive.reasonInvalid") : undefined}
        required
      >
        {(c) => (
          <Textarea
            {...c}
            value={reason}
            maxLength={REASON_MAX}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>
    </ConfirmDialog>
  );
}

/** Read-only list and summary of the repeat-cancellation fees (migration 0299). Nothing here changes a fee. */
export function CancellationFeesView() {
  const t = useTranslations("adminCancellationFees");
  const locale = useLocale() as "en" | "hi";
  const [status, setStatus] = useState<FeeStatus | null>(null);
  const [waiving, setWaiving] = useState<FeeItem | null>(null);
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
  const canWaive = pages[0]?.can_waive === true;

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
                {f.status === "waived" && f.waive_reason ? (
                  <p className="text-muted-foreground">
                    {t("row.waivedReason", { reason: f.waive_reason })}
                  </p>
                ) : null}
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
                {f.status === "owed" && canWaive ? (
                  <Button variant="outline" onClick={() => setWaiving(f)}>
                    {t("waive.button")}
                  </Button>
                ) : null}
              </div>
            </Card>
          </li>
        ))}
      </ul>

      {waiving ? <WaiveDialog fee={waiving} onClose={() => setWaiving(null)} /> : null}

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
