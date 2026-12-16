import { Alert, Button, Card, EmptyState, Skeleton, useDelayed } from "@korza/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useMarkRead, useNotifications } from "./hooks";
import { commissionParamsOf, paramsOf } from "./link";
import { NOTIFICATION_KINDS, type SellerNotification } from "./schema";

function when(iso: string, locale: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleString(locale === "hi" ? "hi-IN" : "en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

/** The seller's notification list: unread first in the filter, tap a row to mark it read and open what it is about. */
export function NotificationsView() {
  const t = useTranslations("notifications");
  const tt = t as unknown as (key: string, values?: Record<string, string>) => string;
  const locale = useLocale();
  const navigate = useNavigate();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const q = useNotifications(unreadOnly);
  const mark = useMarkRead();
  const showSkeleton = useDelayed(q.isPending);

  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const unread = q.data?.pages[0]?.unread_count ?? 0;

  const open = (n: SellerNotification) => {
    if (!n.read) mark.mutate([n.id]);
    if (n.entity_type === "return")
      void navigate({ to: "/returns/$returnId", params: { returnId: n.entity_id } });
    else if (n.kind === "review_new") void navigate({ to: "/reviews" });
    else if (n.kind === "coupon_decided")
      void navigate({
        to: "/coupons/$couponId",
        params: { couponId: String(n.params.coupon_id ?? "") },
      });
    else if (n.kind === "commission_change") void navigate({ to: "/products" });
    else if (n.kind === "commission_request_decided")
      void (n.params.decision === "approved"
        ? navigate({ to: "/products/$productId", params: { productId: n.entity_id } })
        : navigate({ to: "/settings/commission" }));
    else if (n.entity_type === "shipment")
      void navigate({ to: "/orders/$shipmentId", params: { shipmentId: n.entity_id } });
    else if (n.entity_type === "product")
      void navigate({ to: "/products/$productId", params: { productId: n.entity_id } });
    else if (n.kind.startsWith("maker_")) void navigate({ to: "/settings/maker" });
    else void navigate({ to: "/onboarding/status" });
  };

  const known = (k: string) => (NOTIFICATION_KINDS as readonly string[]).includes(k);
  const statusText = (status: string) =>
    t.has(`status.${status}` as never) ? tt(`status.${status}`) : status;
  const lang = locale === "hi" ? "hi" : "en";
  const decided = (n: SellerNotification) =>
    n.params.decision === "approved"
      ? "Approved"
      : n.params.decision === "rejected"
        ? "Rejected"
        : "";
  const title = (n: SellerNotification) => {
    if (n.kind === "commission_request_decided" && decided(n))
      return tt(`kinds.${n.kind}.title${decided(n)}`, commissionParamsOf(n, lang));
    if (n.kind === "commission_request_decided") return tt("kinds.generic.title");
    return tt(known(n.kind) ? `kinds.${n.kind}.title` : "kinds.generic.title", paramsOf(n));
  };
  const body = (n: SellerNotification) => {
    const p = paramsOf(n);
    if (!known(n.kind)) return tt("kinds.generic.body");
    if (n.kind === "coupon_decided") {
      const d = ["approved", "rejected", "paused", "ended", "released"].includes(
        String(n.params.decision),
      )
        ? String(n.params.decision)
        : "other";
      return tt(`kinds.coupon_decided.body.${d}`, p);
    }
    if (n.kind === "commission_change") {
      const c = commissionParamsOf(n, lang);
      return tt(c.now ? "kinds.commission_change.bodyNow" : "kinds.commission_change.body", c);
    }
    if (n.kind === "commission_request_decided") {
      const c = commissionParamsOf(n, lang);
      if (n.params.decision === "approved" && !c.now)
        return tt("kinds.commission_request_decided.bodyApprovedFrom", c);
      return tt(
        n.params.decision === "approved"
          ? "kinds.commission_request_decided.bodyApproved"
          : "kinds.commission_request_decided.bodyRejected",
        c,
      );
    }
    if (n.kind === "order_update" || n.kind === "account_alert")
      return tt(`kinds.${n.kind}.body`, { status: statusText(p.status ?? "") });
    if (
      (n.kind === "product_rejected" ||
        n.kind === "kyc_rejected" ||
        n.kind === "kyc_info_needed" ||
        n.kind === "maker_rejected" ||
        n.kind === "maker_revoked") &&
      !p.reason
    )
      return tt(`kinds.${n.kind}.bodyNoReason`);
    return tt(`kinds.${n.kind}.body`, p);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex min-h-12 cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-5"
            checked={unreadOnly}
            onChange={(e) => setUnreadOnly(e.target.checked)}
          />
          {t("unreadOnly")}
        </label>
        <Button
          variant="outline"
          disabled={unread === 0 || mark.isPending}
          onClick={() => mark.mutate(null)}
        >
          {t("markAll")}
        </Button>
      </div>
      {mark.isError ? <Alert variant="error">{t("markError")}</Alert> : null}

      {q.isError ? (
        <EmptyState
          role="alert"
          title={t("errorTitle")}
          action={<Button onClick={() => void q.refetch()}>{t("retry")}</Button>}
        />
      ) : q.isPending ? (
        showSkeleton ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : null
      ) : items.length === 0 ? (
        <EmptyState title={unreadOnly ? t("emptyUnread") : t("empty")} />
      ) : (
        <ul className="space-y-3">
          {items.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                onClick={() => open(n)}
                className="block w-full rounded-lg text-left outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Card className={`space-y-1 p-4 ${n.read ? "" : "border-primary"}`}>
                  <p className="flex items-center gap-2 text-base font-medium">
                    {n.read ? null : (
                      <span
                        className="inline-block size-2 rounded-full bg-primary"
                        aria-hidden="true"
                      />
                    )}
                    {title(n)}
                    {n.read ? null : <span className="sr-only">{t("unread")}</span>}
                  </p>
                  <p className="text-sm text-muted-foreground">{body(n)}</p>
                  <p className="text-xs text-muted-foreground">{when(n.created_at, locale)}</p>
                </Card>
              </button>
            </li>
          ))}
        </ul>
      )}
      {q.hasNextPage ? (
        <Button
          variant="outline"
          className="w-full"
          disabled={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          {q.isFetchingNextPage ? t("loading") : t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}
