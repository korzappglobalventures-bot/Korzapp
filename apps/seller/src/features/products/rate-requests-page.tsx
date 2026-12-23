import { bpsToPercentText } from "@korza/shared";
import { Alert, Button, Card, EmptyState, Skeleton, useDelayed } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import { useAgentOnly } from "../auth/seller-role";
import { formatDay, mapRateRequestError, type RateRequest } from "./rate-requests";
import { useRateRequests, useWithdrawRateRequest } from "./rate-requests-hooks";

const KNOWN_STATUS = ["pending", "approved", "rejected", "withdrawn"];

function RequestCard({
  r,
  onWithdraw,
  busy,
}: {
  r: RateRequest;
  onWithdraw: () => void;
  busy: boolean;
}) {
  const t = useTranslations("sellerCommission");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const status = KNOWN_STATUS.includes(r.status) ? r.status : "unknown";
  return (
    <Card className="space-y-2 p-4">
      <div className="flex items-start justify-between gap-3">
        <Link
          to="/products/$productId"
          params={{ productId: r.product_id }}
          className="inline-flex min-h-12 items-center text-base font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {r.product_title || t("requests.untitled")}
        </Link>
        <span className="shrink-0 rounded-full border border-border bg-muted px-3 py-1 text-sm font-medium">
          {t(`requests.status.${status}`)}
        </span>
      </div>
      <p className="text-sm">
        {t("requests.rates", {
          proposed: bpsToPercentText(r.proposed_bps),
          current: bpsToPercentText(r.current_bps),
        })}
      </p>
      {r.reason ? (
        <p className="text-sm text-muted-foreground">
          {t("request.yourReason", { reason: r.reason })}
        </p>
      ) : null}
      {r.decision_reason && (r.status === "approved" || r.status === "rejected") ? (
        <p className="text-sm font-medium">
          {t("requests.decisionReason", { reason: r.decision_reason })}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {t("requests.asked", { date: formatDay(r.created_at, locale) })}
        {r.decided_at
          ? ` · ${t("requests.decided", { date: formatDay(r.decided_at, locale) })}`
          : ""}
      </p>
      {r.status === "pending" ? (
        <Button variant="outline" disabled={busy} onClick={onWithdraw}>
          {t("request.withdraw")}
        </Button>
      ) : null}
    </Card>
  );
}

/** /settings/commission: the shop's requests for a lower commission rate. Not shown to a delivery-agent-only person (no call). */
export function RateRequestsPage() {
  const t = useTranslations("sellerCommission");
  const { agentOnly, ready } = useAgentOnly();
  const q = useRateRequests(ready && !agentOnly);
  const withdraw = useWithdrawRateRequest();
  const showSkeleton = useDelayed(q.isPending);

  if (agentOnly) return <p className="text-base">{t("requests.agentNote")}</p>;
  const items = q.data?.items ?? [];
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("requests.explain")}</p>
      {withdraw.isError ? (
        <Alert variant="error">{t(`requestErrors.${mapRateRequestError(withdraw.error)}`)}</Alert>
      ) : null}
      {q.isError ? (
        <EmptyState
          role="alert"
          title={t("requests.errorTitle")}
          action={<Button onClick={() => void q.refetch()}>{t("requests.retry")}</Button>}
        />
      ) : !ready || q.isPending ? (
        showSkeleton ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : null
      ) : items.length === 0 ? (
        <EmptyState title={t("requests.empty")} />
      ) : (
        <ul className="space-y-3">
          {items.map((r) => (
            <li key={r.id}>
              <RequestCard
                r={r}
                busy={withdraw.isPending}
                onWithdraw={() => withdraw.mutate(r.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
