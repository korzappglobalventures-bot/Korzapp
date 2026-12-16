import {
  Alert,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Card,
  EmptyState,
  Field,
  Skeleton,
  Textarea,
  inputClassName,
} from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { bpsToPercent } from "./helpers";
import { useDecideProposal, usePermission, useProposals, useWithdrawProposal } from "./hooks";
import { PanelHeading, useDate, useErrorText, useTargetLabel } from "./parts";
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
  const errorText = useErrorText();
  const targetLabel = useTargetLabel();
  const decide = useDecideProposal();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reject = decision === "reject";
  return (
    <AlertDialog open onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t(reject ? "approvals.rejectTitle" : "approvals.approveTitle")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t(reject ? "approvals.rejectBody" : "approvals.approveBody", {
              target: targetLabel(proposal),
              rate: bpsToPercent(proposal.proposed_bps),
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Field
          label={t("reasonLabel")}
          hint={t(reject ? "reasonHintRequired" : "reasonHintOptional")}
          required={reject}
        >
          {(c) => <Textarea {...c} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
        {error ? <Alert variant="error">{errorText(error)}</Alert> : null}
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={decide.isPending}
            onClick={(e) => {
              e.preventDefault();
              const text = reason.trim();
              if (reject && text.length < 3) return setError("reason_required");
              decide.mutate(
                { id: proposal.id, decision, reason: text === "" ? null : text },
                { onSuccess: onClose, onError: (err) => setError(err.message) },
              );
            }}
          >
            {t(reject ? "approvals.reject" : "approvals.approve")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ApprovalsTab({ focus }: { focus: boolean }) {
  const t = useTranslations("adminFees");
  const errorText = useErrorText();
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
  const [error, setError] = useState<string | null>(null);
  const items = q.data ?? [];
  return (
    <section aria-labelledby="fees-approvals" className="space-y-3">
      <PanelHeading id="fees-approvals" focus={focus}>
        {t("approvals.heading")}
      </PanelHeading>
      <p className="text-sm text-muted-foreground">{t("approvals.hint")}</p>
      <Field label={t("approvals.statusLabel")}>
        {(c) => (
          <select
            {...c}
            className={inputClassName}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            {(["pending", "approved", "rejected", "withdrawn", "all"] as const).map((s) => (
              <option key={s} value={s}>
                {t(`approvals.statusOption.${s}`)}
              </option>
            ))}
          </select>
        )}
      </Field>
      {q.isPending ? <Skeleton className="h-16 w-full" /> : null}
      {q.isError ? (
        <Alert variant="error">
          {q.error.message === "forbidden" ? t("error.forbidden") : t("error.unknown")}
        </Alert>
      ) : null}
      {error ? <Alert variant="error">{errorText(error)}</Alert> : null}
      {q.data && items.length === 0 ? <EmptyState title={t("approvals.empty")} /> : null}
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
                    {p.status !== "pending" ? ` · ${t(`status.${p.status}`)}` : ""}
                  </p>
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
                        <Button
                          variant="outline"
                          disabled={withdraw.isPending}
                          onClick={() => {
                            setError(null);
                            withdraw.mutate(p.id, { onError: (e) => setError(e.message) });
                          }}
                        >
                          {t("approvals.withdraw")}
                        </Button>
                      ) : null
                    ) : canApprove.data ? (
                      <>
                        <Button onClick={() => setDialog({ p, decision: "approve" })}>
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
