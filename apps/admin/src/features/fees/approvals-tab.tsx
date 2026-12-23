import { Button, Card, EmptyState, Skeleton } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { bpsToPercent } from "./helpers";
import { useDecideProposal, usePermission, useProposals, useWithdrawProposal } from "./hooks";
import { DeskQueryError } from "../shell/admin-page";
import {
  DecisionConfirm,
  FeeStatus,
  PanelHeading,
  StatusPills,
  WithdrawButton,
  useDate,
  useTargetLabel,
} from "./parts";
import type { Proposal } from "./schema";

function DecisionDialog({
  proposal,
  decision,
  onClose,
}: {
  proposal: Proposal;
  decision: "approve" | "reject";
  onClose: () => void;
}) {
  const t = useTranslations("adminFees");
  const targetLabel = useTargetLabel();
  const decide = useDecideProposal();
  const reject = decision === "reject";
  return (
    <DecisionConfirm
      reject={reject}
      title={t(reject ? "approvals.rejectTitle" : "approvals.approveTitle")}
      description={t(reject ? "approvals.rejectBody" : "approvals.approveBody", {
        target: targetLabel(proposal),
        rate: bpsToPercent(proposal.proposed_bps),
      })}
      confirmLabel={t(reject ? "approvals.rejectConfirm" : "approvals.approveConfirm")}
      onClose={onClose}
      onConfirm={(reason) => decide.mutateAsync({ id: proposal.id, decision, reason })}
    />
  );
}

export function ApprovalsTab({ focus }: { focus: boolean }) {
  const t = useTranslations("adminFees");
  const date = useDate();
  const targetLabel = useTargetLabel();
  const canEdit = usePermission("fees.edit");
  const canApprove = usePermission("fees.approve");
  const [status, setStatus] = useState("pending");
  const q = useProposals(status);
  const withdraw = useWithdrawProposal();
  const [dialog, setDialog] = useState<{ p: Proposal; decision: "approve" | "reject" } | null>(
    null,
  );
  const items = q.data ?? [];
  return (
    <section aria-labelledby="fees-approvals" className="space-y-3">
      <PanelHeading id="fees-approvals" focus={focus}>
        {t("approvals.heading")}
      </PanelHeading>
      <p className="text-sm text-muted-foreground">{t("approvals.hint")}</p>
      <StatusPills value={status} onChange={setStatus} />
      {q.isPending ? <Skeleton className="h-48 w-full" /> : null}
      {q.isError ? (
        <DeskQueryError
          error={q.error}
          title={t("loadFailed.approvals")}
          onRetry={() => void q.refetch()}
        />
      ) : null}
      {q.data && items.length === 0 ? (
        <EmptyState
          title={status === "pending" ? t("approvals.empty") : t("approvals.emptyFiltered")}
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
        {items.map((p) => (
          <li key={p.id}>
            <Card className="space-y-2 p-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-0.5">
                  <p className="font-medium">
                    <span className="text-xs text-muted-foreground">{t(`scope.${p.scope}`)}</span>
                    <br />
                    {targetLabel(p)}
                  </p>
                  <p className="tabular-nums">
                    {t("approvals.change", {
                      from:
                        p.current_bps === null
                          ? t("approvals.noCurrent")
                          : bpsToPercent(p.current_bps),
                      to: bpsToPercent(p.proposed_bps),
                    })}
                  </p>
                  <p className="text-muted-foreground">
                    {p.valid_from
                      ? t("approvals.startsOn", { date: date(p.valid_from) })
                      : t("approvals.startsOnApproval")}
                    {p.mine ? ` · ${t("approvals.yours")}` : ""}
                  </p>
                  {p.status !== "pending" ? (
                    <FeeStatus machine="commission_rate_request" status={p.status} />
                  ) : null}
                  <p>
                    {p.increase
                      ? t("approvals.increase", {
                          rising: p.rising_listings,
                          affected: p.affected_listings,
                        })
                      : t("approvals.notIncrease", { affected: p.affected_listings })}
                  </p>
                  <p className="text-muted-foreground">
                    {t("approvals.reasonLine", { reason: p.reason })}
                  </p>
                  {p.decision_reason ? (
                    <p className="text-muted-foreground">
                      {t("approvals.decisionLine", { reason: p.decision_reason })}
                    </p>
                  ) : null}
                </div>
                {p.status === "pending" ? (
                  <div className="flex flex-wrap gap-2">
                    {p.mine ? (
                      canEdit.data ? (
                        <WithdrawButton
                          title={t("approvals.withdrawTitle", { target: targetLabel(p) })}
                          onConfirm={() => withdraw.mutateAsync(p.id)}
                        />
                      ) : null
                    ) : canApprove.data ? (
                      <>
                        <Button
                          variant="outline"
                          onClick={() => setDialog({ p, decision: "approve" })}
                        >
                          {t("approvals.approve")}
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => setDialog({ p, decision: "reject" })}
                        >
                          {t("approvals.reject")}
                        </Button>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </div>
              {p.status === "pending" && p.mine ? (
                <p className="text-muted-foreground">{t("approvals.mineNote")}</p>
              ) : null}
              {p.status === "pending" && !p.mine && canApprove.data === false ? (
                <p className="text-muted-foreground">{t("approvals.noApprovePermission")}</p>
              ) : null}
            </Card>
          </li>
        ))}
      </ul>
      {dialog ? (
        <DecisionDialog
          proposal={dialog.p}
          decision={dialog.decision}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </section>
  );
}
