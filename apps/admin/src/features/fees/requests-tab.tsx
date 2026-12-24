import { Alert, Button, Card, EmptyState, Skeleton } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { bpsToPercent } from "./helpers";
import { useDecideRequest, usePermission, useSellerRequests } from "./hooks";
import { DeskQueryError } from "../shell/admin-page";
import { DecisionConfirm, FeeStatus, PanelHeading, StatusPills, useDate } from "./parts";
import type { SellerRequest } from "./schema";

function RequestDialog({
  request,
  decision,
  onClose,
}: {
  request: SellerRequest;
  decision: "approve" | "reject";
  onClose: () => void;
}) {
  const t = useTranslations("adminFees");
  const decide = useDecideRequest();
  const reject = decision === "reject";
  return (
    <DecisionConfirm
      reject={reject}
      title={t(reject ? "requests.rejectTitle" : "requests.approveTitle")}
      description={t(reject ? "requests.rejectBody" : "requests.approveBody", {
        product: request.product_title ?? t("unknownTarget"),
        rate: bpsToPercent(request.proposed_bps),
      })}
      confirmLabel={t(reject ? "requests.rejectConfirm" : "requests.approveConfirm")}
      onClose={onClose}
      onConfirm={(reason) => decide.mutateAsync({ id: request.id, decision, reason })}
    />
  );
}

export function RequestsTab({ focus }: { focus: boolean }) {
  const t = useTranslations("adminFees");
  const date = useDate();
  const canApprove = usePermission("fees.approve");
  const [status, setStatus] = useState("pending");
  const q = useSellerRequests(status);
  const [dialog, setDialog] = useState<{
    r: SellerRequest;
    decision: "approve" | "reject";
  } | null>(null);
  const items = q.data ?? [];
  return (
    <section aria-labelledby="fees-requests" className="space-y-3">
      <PanelHeading id="fees-requests" focus={focus}>
        {t("requests.heading")}
      </PanelHeading>
      <p className="text-sm text-muted-foreground">{t("requests.hint")}</p>
      <StatusPills value={status} onChange={setStatus} />
      {q.isPending ? <Skeleton className="h-48 w-full" /> : null}
      {q.isError ? (
        <DeskQueryError
          error={q.error}
          title={t("loadFailed.requests")}
          onRetry={() => void q.refetch()}
        />
      ) : null}
      {q.data && items.length === 0 ? (
        <EmptyState
          title={status === "pending" ? t("requests.empty") : t("approvals.emptyFiltered")}
          secondaryAction={
            status !== "pending" ? (
              <Button variant="outline" onClick={() => setStatus("pending")}>
                {t("approvals.showPending")}
              </Button>
            ) : undefined
          }
        />
      ) : null}
      <ul className="space-y-2">
        {items.map((r) => {
          const moved = r.rate_now_bps !== null && r.rate_now_bps <= r.proposed_bps;
          return (
            <li key={r.id}>
              <Card className="space-y-2 p-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <p className="font-medium">{r.product_title ?? t("unknownTarget")}</p>
                    <p className="text-muted-foreground">
                      {t("requests.seller", { seller: r.seller_name ?? t("unknownTarget") })}
                    </p>
                    <p className="tabular-nums">
                      {t("requests.change", {
                        from: bpsToPercent(r.current_bps),
                        to: bpsToPercent(r.proposed_bps),
                      })}
                    </p>
                    <p className="tabular-nums">
                      {r.rate_now_bps === null
                        ? t("requests.nowUnknown")
                        : t("requests.now", { rate: bpsToPercent(r.rate_now_bps) })}
                    </p>
                    <p className="text-muted-foreground">
                      {t("requests.asked", { date: date(r.created_at) })}
                    </p>
                    {r.status !== "pending" ? (
                      <FeeStatus machine="commission_rate_request" status={r.status} />
                    ) : null}
                    {r.reason ? (
                      <p className="text-muted-foreground">
                        {t("approvals.reasonLine", { reason: r.reason })}
                      </p>
                    ) : null}
                    {r.decision_reason ? (
                      <p className="text-muted-foreground">
                        {t("approvals.decisionLine", { reason: r.decision_reason })}
                      </p>
                    ) : null}
                  </div>
                  {r.status === "pending" && canApprove.data ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        onClick={() => setDialog({ r, decision: "approve" })}
                      >
                        {t("requests.approve")}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => setDialog({ r, decision: "reject" })}
                      >
                        {t("requests.reject")}
                      </Button>
                    </div>
                  ) : null}
                </div>
                {r.status === "pending" && moved ? (
                  <Alert variant="info">{t("requests.moved")}</Alert>
                ) : null}
                {r.status === "pending" && canApprove.data === false ? (
                  <p className="text-muted-foreground">{t("approvals.noApprovePermission")}</p>
                ) : null}
              </Card>
            </li>
          );
        })}
      </ul>
      {dialog ? (
        <RequestDialog
          request={dialog.r}
          decision={dialog.decision}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </section>
  );
}
