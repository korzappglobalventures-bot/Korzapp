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
import { useBatchItems, useBatches, useDecideBulk, usePermission, useWithdrawBulk } from "./hooks";
import { useDate, useErrorText } from "./parts";
import type { Batch } from "./schema";

function BatchDialog({
  batch,
  decision,
  onClose,
}: {
  batch: Batch;
  decision: "approve" | "reject";
  onClose: () => void;
}) {
  const t = useTranslations("adminFees");
  const errorText = useErrorText();
  const decide = useDecideBulk();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reject = decision === "reject";
  return (
    <AlertDialog open onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t(reject ? "bulk.rejectTitle" : "bulk.approveTitle")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t(reject ? "bulk.rejectBody" : "bulk.approveBody", {
              target: batch.target_label ?? t("unknownTarget"),
              rate: bpsToPercent(batch.proposed_bps),
              count: batch.members,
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
              if (reject && (text.length < 3 || text.length > 500)) {
                return setError("reason_required");
              }
              if (text.length > 500) return setError("invalid_input");
              decide.mutate(
                { id: batch.id, decision, reason: text === "" ? null : text },
                { onSuccess: onClose, onError: (err) => setError(err.message) },
              );
            }}
          >
            {t(reject ? "bulk.reject" : "bulk.approve")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function BatchMembers({ batchId }: { batchId: string }) {
  const t = useTranslations("adminFees");
  const q = useBatchItems(batchId, true);
  if (q.isPending) return <Skeleton className="h-8 w-full" />;
  if (q.isError) return <Alert variant="error">{t("error.unknown")}</Alert>;
  return (
    <ul className="space-y-1 text-sm">
      {q.data.items.map((i) => (
        <li key={i.product_id} className="tabular-nums">
          {t("bulk.memberLine", {
            title: i.title ?? t("unknownTarget"),
            from: i.current_bps === null ? t("approvals.noCurrent") : bpsToPercent(i.current_bps),
            to: bpsToPercent(i.proposed_bps),
          })}
        </li>
      ))}
      {q.data.total !== undefined && q.data.total > q.data.items.length ? (
        <li className="text-muted-foreground">
          {t("bulk.membersPartial", { shown: q.data.items.length, total: q.data.total })}
        </li>
      ) : null}
    </ul>
  );
}

function BatchCard({
  batch,
  onDecide,
}: {
  batch: Batch;
  onDecide: (d: "approve" | "reject") => void;
}) {
  const t = useTranslations("adminFees");
  const date = useDate();
  const errorText = useErrorText();
  const canEdit = usePermission("fees.edit");
  const canApprove = usePermission("fees.approve");
  const withdraw = useWithdrawBulk();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = batch.status === "pending";
  return (
    <Card className="space-y-2 p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <p className="font-medium">
            <span className="text-xs text-muted-foreground">{t(`bulk.kind.${batch.kind}`)}</span>
            <br />
            {batch.target_label ?? t("unknownTarget")}
          </p>
          <p className="tabular-nums">
            {t("bulk.newRate", { rate: bpsToPercent(batch.proposed_bps), count: batch.members })}
          </p>
          <p className="text-muted-foreground">
            {batch.valid_from
              ? t("approvals.startsOn", { date: date(batch.valid_from) })
              : t("approvals.startsOnApproval")}
            {batch.mine ? ` · ${t("approvals.yours")}` : ""}
            {!pending ? ` · ${t(`status.${batch.status}`)}` : ""}
          </p>
          <p>{batch.increase ? t("bulk.isIncrease") : t("bulk.notIncrease")}</p>
          <p className="text-muted-foreground">
            {t("bulk.skipped", {
              unchanged: batch.skipped.unchanged,
              blocked: batch.skipped.blocked,
            })}
          </p>
          {batch.reason ? (
            <p className="text-muted-foreground">
              {t("approvals.reasonLine", { reason: batch.reason })}
            </p>
          ) : null}
          {batch.decision_reason ? (
            <p className="text-muted-foreground">
              {t("approvals.decisionLine", { reason: batch.decision_reason })}
            </p>
          ) : null}
        </div>
        {pending ? (
          <div className="flex flex-wrap gap-2">
            {batch.mine ? (
              canEdit.data ? (
                <Button
                  variant="outline"
                  disabled={withdraw.isPending}
                  onClick={() => {
                    setError(null);
                    withdraw.mutate(batch.id, { onError: (e) => setError(e.message) });
                  }}
                >
                  {t("approvals.withdraw")}
                </Button>
              ) : null
            ) : canApprove.data ? (
              <>
                <Button onClick={() => onDecide("approve")}>{t("bulk.approve")}</Button>
                <Button variant="outline" onClick={() => onDecide("reject")}>
                  {t("bulk.reject")}
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
      {pending && batch.mine ? (
        <p className="text-muted-foreground">{t("approvals.mineNote")}</p>
      ) : null}
      {pending && !batch.mine && canApprove.data === false ? (
        <p className="text-muted-foreground">{t("approvals.noApprovePermission")}</p>
      ) : null}
      {error ? <Alert variant="error">{errorText(error)}</Alert> : null}
      <Button variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t("bulk.members")}
      </Button>
      {open ? <BatchMembers batchId={batch.id} /> : null}
    </Card>
  );
}

export function BatchList() {
  const t = useTranslations("adminFees");
  const [status, setStatus] = useState("pending");
  const q = useBatches(status);
  const [dialog, setDialog] = useState<{ b: Batch; decision: "approve" | "reject" } | null>(null);
  const items = q.data ?? [];
  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold">{t("bulk.listHeading")}</h3>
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
      {q.data && items.length === 0 ? <EmptyState title={t("bulk.empty")} /> : null}
      <ul className="space-y-2">
        {items.map((b) => (
          <li key={b.id}>
            <BatchCard batch={b} onDecide={(decision) => setDialog({ b, decision })} />
          </li>
        ))}
      </ul>
      {dialog ? (
        <BatchDialog batch={dialog.b} decision={dialog.decision} onClose={() => setDialog(null)} />
      ) : null}
    </div>
  );
}
